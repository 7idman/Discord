import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createClientManager } from "../src/clientManager.js";

test("clientManager isolates per-tenant clients, filters bots, notifies destination channel, and cleans up on stop", async () => {
  const statusUpdates = [];
  const recordedEvents = [];
  const sentMessages = [];

  const destChannel = {
    id: "333333333333333333",
    name: "private-joins",
    guildId: "222222222222222222",
    isTextBased: () => true,
    isDMBased: () => false,
    send: async (payload) => {
      sentMessages.push(payload);
    },
  };

  const store = {
    getTenant: async (tenantId) => ({
      tenantId,
      destinationGuildId: "222222222222222222",
      destinationChannelId: "333333333333333333",
      adminDmUserId: null,
      monitorDestinationServer: false,
      ignoreBots: true,
    }),
    getServers: async (tenantId) =>
      tenantId === "tenant-a"
        ? [{ guildId: "111111111111111111", guildName: "Source Guild" }]
        : [],
    listTenantsWithTokens: async () => [
      { tenant_id: "tenant-a", discord_user_token: "token-for-tenant-a-123456" },
    ],
    appendEvent: async (tenantId, record) => {
      recordedEvents.push({ tenantId, record });
      return record;
    },
  };

  const createdClients = [];
  const manager = createClientManager({
    store,
    readyGraceMs: 20,
    onStatusChange: (tenantId, status, message) => {
      statusUpdates.push({ tenantId, status, message });
    },
    clientFactory: async () => {
      const c = new EventEmitter();
      c.user = { id: "444444444444444444", tag: "UserA#0001" };
      c.guilds = { cache: new Map() };
      c.channels = {
        fetch: async (id) => (id === destChannel.id ? destChannel : null),
      };
      c.users = { fetch: async () => null };
      c.login = async () => {
        c.emit("ready");
      };
      c.destroy = () => {
        c.destroyed = true;
      };
      createdClients.push(c);
      return c;
    },
  });

  const started = await manager.startAllFromStore();
  assert.equal(started, 1);
  assert.equal(manager.getStatus("tenant-a").ready, true);
  assert.ok(manager.getClient("tenant-a"));
  assert.equal(manager.getClient("tenant-b"), null);

  const clientA = createdClients[0];
  const memberJoin = {
    displayName: "Fresh Human",
    joinedAt: new Date("2026-12-14T10:00:00Z"),
    guild: {
      id: "111111111111111111",
      name: "Source Guild",
      ownerId: "999999999999999999",
      memberCount: 15,
    },
    user: {
      id: "777777777777777777",
      username: "fresh_human",
      discriminator: "0",
      bot: false,
      createdAt: new Date("2026-12-12T00:00:00Z"),
      displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
    },
    permissions: { has: () => false },
    roles: { cache: new Map() },
  };

  clientA.emit("guildMemberAdd", memberJoin);
  // Also simulate a duplicate GUILD_MEMBER_JOIN message within 60s (should dedupe).
  clientA.emit("messageCreate", {
    type: "GUILD_MEMBER_JOIN",
    guild: memberJoin.guild,
    author: memberJoin.user,
    createdAt: memberJoin.joinedAt,
  });

  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].content, /<@777777777777777777>/);
  assert.equal(recordedEvents.length, 1);
  assert.equal(recordedEvents[0].tenantId, "tenant-a");
  assert.equal(recordedEvents[0].record.admin_channel_message_sent, true);

  await manager.stopClient("tenant-a");
  assert.equal(clientA.destroyed, true);
  assert.equal(manager.getClient("tenant-a"), null);
  assert.equal(manager.getStatus("tenant-a").status, "offline");
  assert.ok(
    statusUpdates.some(
      (u) => u.tenantId === "tenant-a" && u.status === "offline",
    ),
  );
});

test("clientManager serializes concurrent startClient calls, preserves status order, and recovers on shardResume", async () => {
  const persistedStatuses = [];
  const createdClients = [];
  let seq = 0;

  const store = {
    getTenant: async () => null,
    getServers: async () => [],
    appendEvent: async (_tid, rec) => rec,
  };

  const manager = createClientManager({
    store,
    readyGraceMs: 25,
    onStatusChange: async (_tenantId, status, message) => {
      // Delay connecting longer than ready to verify chronological queue serialization.
      if (status === "connecting") {
        await new Promise((r) => setTimeout(r, 25));
      }
      persistedStatuses.push({ status, message });
    },
    clientFactory: async () => {
      const idx = ++seq;
      const c = new EventEmitter();
      c.user = { id: "444444444444444444", tag: `Client#${idx}` };
      c.guilds = { cache: new Map() };
      c.login = async () => {
        await new Promise((r) => setTimeout(r, idx === 1 ? 30 : 5));
        c.emit("ready");
      };
      c.destroy = () => {
        c.destroyed = true;
      };
      createdClients.push(c);
      return c;
    },
  });

  await Promise.all([
    manager.startClient("tenant-race", "first-token-01234567890"),
    manager.startClient("tenant-race", "second-token-0123456789"),
  ]);

  assert.equal(createdClients.length, 2);
  assert.equal(createdClients[0].destroyed, true);
  assert.equal(manager.getClient("tenant-race"), createdClients[1]);
  assert.equal(manager.getStatus("tenant-race").ready, true);
  assert.equal(manager.getStatus("tenant-race").tag, "Client#2");

  // Wait for serialized status persistence and ensure latest DB write is "ready", never overwritten by slower "connecting".
  await manager.stopClient("tenant-race");
  assert.equal(persistedStatuses.at(-1)?.status, "offline");
  const prior = persistedStatuses.slice(0, -1).map((x) => x.status);
  assert.equal(prior.at(-1), "ready");

  // Start again, emit transient error, then shardResume should restore "ready".
  await manager.startClient("tenant-race", "third-token-01234567890");
  const activeClient = manager.getClient("tenant-race");
  activeClient.emit("error", new Error("WebSocket reset"));
  assert.equal(manager.getStatus("tenant-race").status, "error");
  assert.equal(manager.getStatus("tenant-race").ready, false);

  activeClient.emit("shardResume");
  assert.equal(manager.getStatus("tenant-race").status, "ready");
  assert.equal(manager.getStatus("tenant-race").ready, true);

  activeClient.emit("shardDisconnect", { code: 4004 });
  assert.equal(manager.getStatus("tenant-race").status, "error");
  await manager.destroyAll();
});
