import test from "node:test";
import assert from "node:assert/strict";
import { MessageFlags } from "discord.js";
import {
  handleAutocomplete,
  handleCommandInteraction,
} from "../src/commands.js";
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
  const controllerId = "444444444444444444";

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
    // Intentionally grants zero permissions via permissionsFor to verify setup
    // does NOT block saving destination channels on permission pre-checks.
    permissionsFor: () => ({ has: () => false }),
  };

  const destGuild = {
    id: "222222222222222222",
    name: "Admins Server",
    ownerId: "999999999999999999",
  };

  const client = {
    application: {
      owner: { id: controllerId },
    },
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
    controllerId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  };
}

function createInteraction({
  commandName,
  guild,
  channel,
  user,
  member,
  strings = {},
  channels = {},
  users = {},
  booleans = {},
}) {
  const replies = [];
  return {
    commandName,
    inGuild: () => Boolean(guild),
    guild,
    guildId: guild?.id ?? null,
    channel,
    channelId: channel?.id ?? null,
    user,
    member,
    replies,
    options: {
      getString: (name) => strings[name] ?? null,
      getChannel: (name) => channels[name] ?? null,
      getUser: (name) => users[name] ?? null,
      getBoolean: (name) => booleans[name] ?? null,
    },
    deferReply: async (opts) => {
      replies.push({ type: "defer", opts });
    },
    editReply: async (content) => {
      replies.push({ type: "edit", content });
    },
    reply: async (payload) => {
      replies.push({ type: "reply", payload });
    },
  };
}

test("bot controller without server admin permissions can set destination, test, view status, and remove servers", async () => {
  const {
    controllerId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  } = createFixtures();
  const routeStore = createFakeStore();

  const controllerUser = {
    id: controllerId,
    username: "bot_controller",
    discriminator: "0",
    bot: false,
    createdAt: new Date("2026-08-01T00:00:00Z"),
    displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
  };
  // Deliberately has NO ManageGuild / Administrator permissions in either server.
  const nonAdminMember = {
    permissions: { has: () => false },
    roles: { cache: new Map() },
  };

  const setDest = createInteraction({
    commandName: "set-destination",
    guild: destGuild,
    channel: destChannel,
    user: controllerUser,
    member: nonAdminMember,
  });

  await handleCommandInteraction(setDest, {
    client,
    routeStore,
    config: {},
  });

  assert.equal(setDest.replies[0].opts.flags, MessageFlags.Ephemeral);
  assert.match(setDest.replies[1].content, /Global destination saved/);
  assert.match(setDest.replies[1].content, /1\/40/);
  assert.equal(routeStore.isGuildMonitored(sourceGuild.id), true);
  assert.equal(routeStore.isGuildMonitored(destGuild.id), false);

  const statusInteraction = createInteraction({
    commandName: "notify-status",
    guild: destGuild,
    channel: destChannel,
    user: controllerUser,
    member: nonAdminMember,
  });
  await handleCommandInteraction(statusInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.match(statusInteraction.replies[1].content, /1\/40/);
  assert.match(statusInteraction.replies[1].content, /Source Community/);

  const testInteraction = createInteraction({
    commandName: "notify-test",
    guild: destGuild,
    channel: destChannel,
    user: controllerUser,
    member: nonAdminMember,
  });
  await handleCommandInteraction(testInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].content, new RegExp(`<@${controllerId}>`));
  assert.match(testInteraction.replies[1].content, /Sent to <#333333333333333333>/);

  const removeInteraction = createInteraction({
    commandName: "server-remove",
    guild: destGuild,
    channel: destChannel,
    user: controllerUser,
    member: nonAdminMember,
    strings: { server: sourceGuild.id },
  });
  await handleCommandInteraction(removeInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.match(removeInteraction.replies[1].content, /0\/40/);
  assert.equal(routeStore.isGuildMonitored(sourceGuild.id), false);
});

test("rejects non-controller users from changing the bot destination", async () => {
  const { destGuild, destChannel, client } = createFixtures();
  const routeStore = createFakeStore();

  const strangerInteraction = createInteraction({
    commandName: "set-destination",
    guild: destGuild,
    channel: destChannel,
    user: { id: "777777777777777777", username: "stranger" },
    member: { permissions: { has: () => true } },
  });

  await handleCommandInteraction(strangerInteraction, {
    client,
    routeStore,
    config: {},
  });

  assert.equal(strangerInteraction.replies[0].type, "reply");
  assert.match(
    strangerInteraction.replies[0].payload.content,
    /Only the bot controller/,
  );
});

test("autocomplete lists monitored source servers", async () => {
  const { sourceGuild } = createFixtures();
  const routeStore = createFakeStore();
  await routeStore.registerGuild(sourceGuild);

  let choices = [];
  await handleAutocomplete(
    {
      commandName: "server-remove",
      options: { getFocused: () => "source" },
      respond: async (result) => {
        choices = result;
      },
    },
    { routeStore },
  );

  assert.equal(choices.length, 1);
  assert.equal(choices[0].value, sourceGuild.id);
});
