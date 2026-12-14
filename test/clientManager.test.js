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
