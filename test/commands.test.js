import test from "node:test";
import assert from "node:assert/strict";
import { handleSelfMessageCommand } from "../src/commands.js";
import { createRouteStore } from "../src/routeStore.js";

function createFakeStore() {
  let savedDestination = null;
  const serverRows = new Map();

  return createRouteStore({
    database: {
      getGlobalDestination: async () => savedDestination,
      saveGlobalDestination: async (dest) => {
        savedDestination = dest;
        return dest;
      },
      clearGlobalDestination: async () => {
        savedDestination = null;
      },
      listMonitoredServers: async () => [...serverRows.values()],
      upsertMonitoredServers: async (servers) => {
        for (const s of servers) serverRows.set(s.guildId, s);
        return servers;
      },
      deleteMonitoredServers: async (guildIds) => {
        for (const id of guildIds) serverRows.delete(id);
      },
    },
  });
}

function createFixtures() {
  const sentMessages = [];
  const selfUserId = "444444444444444444";

  const sourceGuild = {
    id: "111111111111111111",
    name: "Source Community",
    ownerId: "888888888888888888",
    memberCount: 25,
    members: {
      cache: new Map(),
      fetch: async () => null,
    },
  };

  const destChannel = {
    id: "333333333333333333",
    name: "admins-private",
    guildId: "222222222222222222",
    isTextBased: () => true,
    send: async (payload) => {
      sentMessages.push(payload);
    },
    permissionsFor: () => ({ has: () => false }),
  };

  const destGuild = {
    id: "222222222222222222",
    name: "Admins Server",
    ownerId: "999999999999999999",
  };

  const client = {
    user: { id: selfUserId, username: "self_user" },
    guilds: {
      cache: new Map([
        [sourceGuild.id, sourceGuild],
        [destGuild.id, destGuild],
      ]),
      fetch: async (id) =>
        id === sourceGuild.id
          ? sourceGuild
          : id === destGuild.id
            ? destGuild
            : null,
    },
    channels: {
      fetch: async (id) => (id === destChannel.id ? destChannel : null),
    },
    users: {
      fetch: async () => null,
    },
  };

  return {
    selfUserId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  };
}

function createMessage({
  content,
  client,
  guild,
  channel,
  author,
  member,
}) {
  const actions = [];
  return {
    content,
    client,
    guild,
    channel,
    author,
    member,
    actions,
    edit: async (text) => {
      actions.push({ type: "edit", content: text });
    },
    reply: async (payload) => {
      actions.push({ type: "reply", content: payload });
    },
  };
}

test("self-bot owner can set destination, test, view status, and remove servers via prefix commands", async () => {
  const {
    selfUserId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  } = createFixtures();
  const routeStore = createFakeStore();
  const config = { commandPrefix: "!" };

  const selfUser = {
    id: selfUserId,
    username: "self_user",
    discriminator: "0",
    bot: false,
    createdAt: new Date("2026-08-01T00:00:00Z"),
    displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
  };
  const nonAdminMember = {
    permissions: { has: () => false },
    roles: { cache: new Map() },
  };

  const setDest = createMessage({
    content: "!set-destination",
    client,
    guild: destGuild,
    channel: destChannel,
    author: selfUser,
    member: nonAdminMember,
  });

  await handleSelfMessageCommand(setDest, {
    client,
    routeStore,
    config,
  });

  assert.equal(setDest.actions[0].type, "edit");
  assert.match(setDest.actions[0].content, /Global destination saved/);
  assert.match(setDest.actions[0].content, /1\/100/);
  assert.equal(routeStore.isGuildMonitored(sourceGuild.id), true);
  assert.equal(routeStore.isGuildMonitored(destGuild.id), false);

  const statusMsg = createMessage({
    content: "!notify-status",
    client,
    guild: destGuild,
    channel: destChannel,
    author: selfUser,
    member: nonAdminMember,
  });
  await handleSelfMessageCommand(statusMsg, {
    client,
    routeStore,
    config,
  });
  assert.match(statusMsg.actions[0].content, /1\/100/);
  assert.match(statusMsg.actions[0].content, /Source Community/);

  const testMsg = createMessage({
    content: "!notify-test",
    client,
    guild: destGuild,
    channel: destChannel,
    author: selfUser,
    member: nonAdminMember,
  });
  await handleSelfMessageCommand(testMsg, {
    client,
    routeStore,
    config,
  });
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].content, new RegExp(`<@${selfUserId}>`));
  assert.match(testMsg.actions[0].content, /Sent to <#333333333333333333>/);

  const removeMsg = createMessage({
    content: `!server-remove ${sourceGuild.id}`,
    client,
    guild: destGuild,
    channel: destChannel,
    author: selfUser,
    member: nonAdminMember,
  });
  await handleSelfMessageCommand(removeMsg, {
    client,
    routeStore,
    config,
  });
  assert.match(removeMsg.actions[0].content, /0\/100/);
  assert.equal(routeStore.isGuildMonitored(sourceGuild.id), false);

  const reAddMsg = createMessage({
    content: `!server-add ${sourceGuild.id}`,
    client,
    guild: destGuild,
    channel: destChannel,
    author: selfUser,
    member: nonAdminMember,
  });
  await handleSelfMessageCommand(reAddMsg, {
    client,
    routeStore,
    config,
  });
  assert.match(reAddMsg.actions[0].content, /Monitoring \*\*Source Community\*\*/);
  assert.equal(routeStore.isGuildMonitored(sourceGuild.id), true);
});

test("ignores commands sent by other users", async () => {
  const { destGuild, destChannel, client } = createFixtures();
  const routeStore = createFakeStore();

  const strangerMsg = createMessage({
    content: "!set-destination",
    client,
    guild: destGuild,
    channel: destChannel,
    author: { id: "777777777777777777", username: "stranger" },
    member: { permissions: { has: () => true } },
  });

  await handleSelfMessageCommand(strangerMsg, {
    client,
    routeStore,
    config: { commandPrefix: "!" },
  });

  assert.equal(strangerMsg.actions.length, 0);
});
