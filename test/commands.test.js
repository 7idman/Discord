import test from "node:test";
import assert from "node:assert/strict";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import {
  handleAutocomplete,
  handleCommandInteraction,
} from "../src/commands.js";
import { createRouteStore } from "../src/routeStore.js";

function createGuildMember({ id, isAdmin = false, canManage = false } = {}) {
  return {
    id,
    displayName: "Admin User",
    user: {
      id,
      username: "admin_user",
      discriminator: "0",
      bot: false,
      createdAt: new Date("2026-08-01T00:00:00Z"),
      displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
    },
    permissions: {
      has: (flag) =>
        (isAdmin && flag === PermissionFlagsBits.Administrator) ||
        (canManage && flag === PermissionFlagsBits.ManageGuild),
    },
    roles: { cache: new Map() },
  };
}

function createFakeStore() {
  const rows = [];
  return createRouteStore({
    database: {
      listRoutes: async () => [...rows],
      upsertRoute: async (route) => {
        const index = rows.findIndex(
          (entry) =>
            entry.sourceGuildId === route.sourceGuildId &&
            entry.destinationChannelId === route.destinationChannelId,
        );
        if (index >= 0) {
          rows[index] = route;
        } else {
          rows.push(route);
        }
        return route;
      },
      deleteRoute: async ({ sourceGuildId, destinationChannelId }) => {
        const removed = rows.filter(
          (entry) =>
            entry.sourceGuildId === sourceGuildId &&
            (!destinationChannelId ||
              entry.destinationChannelId === destinationChannelId),
        );
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (
            rows[i].sourceGuildId === sourceGuildId &&
            (!destinationChannelId ||
              rows[i].destinationChannelId === destinationChannelId)
          ) {
            rows.splice(i, 1);
          }
        }
        return removed;
      },
    },
  });
}

function createGuildFixtures({ botMissingPermissions = false } = {}) {
  const sentMessages = [];
  const adminUserId = "444444444444444444";
  const botId = "999999999999999999";

  const sourceMember = createGuildMember({
    id: adminUserId,
    canManage: true,
  });
  const sourceGuild = {
    id: "111111111111111111",
    name: "Source Community",
    ownerId: "888888888888888888",
    memberCount: 15,
    members: {
      cache: new Map([[adminUserId, sourceMember]]),
      fetch: async (id) =>
        id === adminUserId ? sourceMember : null,
    },
  };
  sourceMember.guild = sourceGuild;

  const destChannel = {
    id: "333333333333333333",
    name: "admins-private",
    guildId: "222222222222222222",
    isTextBased: () => true,
    isThread: () => false,
    send: async (payload) => {
      sentMessages.push(payload);
    },
    permissionsFor: () => ({
      has: (bit) => {
        if (botMissingPermissions && bit === PermissionFlagsBits.EmbedLinks) {
          return false;
        }
        return true;
      },
    }),
  };

  const botMember = { id: botId };
  const destMember = createGuildMember({ id: botId, isAdmin: true });
  const destGuild = {
    id: "222222222222222222",
    name: "Admins Server",
    ownerId: adminUserId,
    channels: {
      cache: new Map([[destChannel.id, destChannel]]),
    },
    members: {
      me: botMember,
      cache: new Map([[botId, botMember]]),
      fetch: async () => destMember,
    },
  };

  const client = {
    user: { id: botId },
    guilds: {
      cache: new Map([
        [sourceGuild.id, sourceGuild],
        [destGuild.id, destGuild],
      ]),
      fetch: async (id) =>
        id === sourceGuild.id ? sourceGuild : id === destGuild.id ? destGuild : null,
    },
    channels: {
      fetch: async (id) => (id === destChannel.id ? destChannel : null),
    },
    users: {
      fetch: async () => null,
    },
  };

  return {
    adminUserId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  };
}

function createCommandInteraction({
  commandName,
  guild,
  channel,
  user,
  member,
  strings = {},
  channels = {},
  users = {},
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
    deferred: false,
    replies,
    options: {
      getString: (name) => strings[name] ?? null,
      getChannel: (name) => channels[name] ?? null,
      getUser: (name) => users[name] ?? null,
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

test("/notify-link links two servers, /notify-test sends @mention alert, /notify-status & /notify-unlink work", async () => {
  const {
    adminUserId,
    sourceGuild,
    destGuild,
    destChannel,
    client,
    sentMessages,
  } = createGuildFixtures();
  const routeStore = createFakeStore();
  const invoker = {
    id: adminUserId,
    username: "owner_admin",
    discriminator: "0",
    bot: false,
    createdAt: new Date("2026-08-01T00:00:00Z"),
    displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
  };
  const invokerMember = createGuildMember({ id: adminUserId, isAdmin: true });

  const linkInteraction = createCommandInteraction({
    commandName: "notify-link",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
    strings: { source_server: sourceGuild.id },
  });

  await handleCommandInteraction(linkInteraction, {
    client,
    routeStore,
    config: {},
  });

  assert.equal(linkInteraction.replies[0].opts.flags, MessageFlags.Ephemeral);
  assert.match(
    linkInteraction.replies[1].content,
    /Cross-server join notifications linked/,
  );
  assert.equal(routeStore.getAllRoutes().length, 1);

  const statusInteraction = createCommandInteraction({
    commandName: "notify-status",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
  });
  await handleCommandInteraction(statusInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.match(statusInteraction.replies[1].content, /Source Community/);
  assert.match(statusInteraction.replies[1].content, /\[Ready\]/);

  const testInteraction = createCommandInteraction({
    commandName: "notify-test",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
  });
  await handleCommandInteraction(testInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].content, new RegExp(`<@${adminUserId}>`));
  assert.match(testInteraction.replies[1].content, /Sent to <#333333333333333333>/);

  const unlinkInteraction = createCommandInteraction({
    commandName: "notify-unlink",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
    strings: { source_server: sourceGuild.id },
  });
  await handleCommandInteraction(unlinkInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.match(unlinkInteraction.replies[1].content, /Unlinked join notifications/);
  assert.equal(routeStore.getAllRoutes().length, 0);
});

test("/notify-link rejects missing bot permissions and non-admin callers", async () => {
  const { adminUserId, sourceGuild, destGuild, destChannel, client } =
    createGuildFixtures({ botMissingPermissions: true });
  const routeStore = createFakeStore();
  const invoker = { id: adminUserId, username: "owner_admin" };
  const invokerMember = createGuildMember({ id: adminUserId, isAdmin: true });

  const missingPermInteraction = createCommandInteraction({
    commandName: "notify-link",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
    strings: { source_server: sourceGuild.id },
  });
  await handleCommandInteraction(missingPermInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.match(
    missingPermInteraction.replies[1].content,
    /Embed Links/,
  );
  assert.equal(routeStore.getAllRoutes().length, 0);

  const regularMember = createGuildMember({
    id: "777777777777777777",
    isAdmin: false,
    canManage: false,
  });
  const unauthorizedInteraction = createCommandInteraction({
    commandName: "notify-link",
    guild: destGuild,
    channel: destChannel,
    user: { id: "777777777777777777", username: "regular" },
    member: regularMember,
    strings: { source_server: sourceGuild.id },
  });
  await handleCommandInteraction(unauthorizedInteraction, {
    client,
    routeStore,
    config: {},
  });
  assert.equal(unauthorizedInteraction.replies[0].type, "reply");
  assert.match(
    unauthorizedInteraction.replies[0].payload.content,
    /Manage Server/,
  );
});

test("autocomplete prioritizes other servers for /notify-link", async () => {
  const { adminUserId, sourceGuild, destGuild, client } = createGuildFixtures();
  const routeStore = createFakeStore();
  let choices = [];

  await handleAutocomplete(
    {
      commandName: "notify-link",
      guildId: destGuild.id,
      user: { id: adminUserId },
      options: { getFocused: () => "" },
      respond: async (result) => {
        choices = result;
      },
    },
    { client, routeStore },
  );

  assert.equal(choices.length, 2);
  assert.equal(choices[0].value, sourceGuild.id);
  assert.equal(choices[1].value, destGuild.id);
});

test("/notify-link also resolves an exact source server name when not selected from autocomplete", async () => {
  const { adminUserId, destGuild, destChannel, client } = createGuildFixtures();
  const routeStore = createFakeStore();
  const invoker = { id: adminUserId, username: "owner_admin" };
  const invokerMember = createGuildMember({ id: adminUserId, isAdmin: true });

  const linkByName = createCommandInteraction({
    commandName: "notify-link",
    guild: destGuild,
    channel: destChannel,
    user: invoker,
    member: invokerMember,
    strings: { source_server: "source community" },
  });

  await handleCommandInteraction(linkByName, {
    client,
    routeStore,
    config: {},
  });

  assert.match(
    linkByName.replies[1].content,
    /Cross-server join notifications linked/,
  );
  assert.equal(routeStore.getAllRoutes().length, 1);
  assert.equal(routeStore.getAllRoutes()[0].sourceGuildId, "111111111111111111");
});
