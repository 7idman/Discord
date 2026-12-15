import test from "node:test";
import assert from "node:assert/strict";
import { notifyAdmin } from "../src/discordNotification.js";

const ADMINISTRATOR_PERMISSION = 1n << 3n;

function createMember({ isAdmin = false } = {}) {
  return {
    displayName: "New *Member*",
    guild: {
      id: "123456789012345678",
      name: "Test_Server",
      ownerId: "999999999999999999",
      memberCount: 42,
    },
    user: {
      id: "223456789012345678",
      username: "new_member",
      discriminator: "0",
      bot: false,
      createdAt: new Date("2026-08-01T00:00:00Z"),
      displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
    },
    permissions: {
      has: (flag) =>
        isAdmin && flag === ADMINISTRATOR_PERMISSION,
    },
    roles: {
      cache: new Map(),
    },
  };
}

test("attaches clickable @mention, handle, and non-admin status to admin destinations", async () => {
  const sent = [];
  const client = {
    users: {
      fetch: async () => ({
        send: async (message) => sent.push({ destination: "dm", message }),
      }),
    },
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async (message) =>
          sent.push({ destination: "channel", message }),
      }),
    },
  };
  const config = {
    adminUserId: "323456789012345678",
    adminLogChannelId: "423456789012345678",
  };

  const result = await notifyAdmin({
    client,
    member: createMember({ isAdmin: false }),
    config,
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });

  assert.equal(result.adminDmSent, true);
  assert.equal(result.adminChannelMessageSent, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.routeResults.length, 2);
  assert.equal(sent.length, 2);

  const delivered = sent[0].message;
  assert.deepEqual(delivered.allowedMentions, {
    parse: [],
    users: ["223456789012345678"],
  });
  assert.match(delivered.content, /<@223456789012345678>/);
  assert.match(delivered.content, /@new\\_member/);
  assert.match(delivered.content, /Not an admin \(Regular member\)/);
  assert.equal(delivered.embeds[0].title, "New member joined");
  assert.ok(
    delivered.embeds[0].description.includes("<@223456789012345678>"),
  );
  assert.ok(
    delivered.embeds[0].description.includes("New \\*Member\\*"),
  );
  const adminField = delivered.embeds[0].fields.find(
    (field) => field.name === "Admin status",
  );
  assert.equal(adminField?.value, "Not an admin (Regular member)");
});

test("also sends alerts when the joined user IS an admin and supports test mode", async () => {
  const sent = [];
  const client = {
    users: { fetch: async () => null },
    channels: {
      fetch: async (id) => ({
        isTextBased: () => true,
        send: async (message) => sent.push({ channelId: id, message }),
      }),
    },
  };

  const result = await notifyAdmin({
    client,
    member: createMember({ isAdmin: true }),
    destinations: {
      channels: [
        {
          channelId: "523456789012345678",
          destinationGuildId: "623456789012345678",
          routeId: "route-1",
        },
      ],
      dmUsers: [],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
    isTest: true,
  });

  assert.equal(result.adminChannelMessageSent, true);
  assert.equal(result.adminDmSent, false);
  assert.equal(result.routeResults[0].route_id, "route-1");
  assert.match(sent[0].message.content, /^\[TEST\] /);
  assert.match(sent[0].message.content, /— \*\*Admin\*\*$/);
  assert.equal(sent[0].message.embeds[0].title, "Test member join alert");
});

test("reports one failed destination without blocking the other", async () => {
  let dmSent = false;
  const client = {
    users: {
      fetch: async () => ({
        send: async () => {
          dmSent = true;
        },
      }),
    },
    channels: {
      fetch: async () => null,
    },
  };

  const result = await notifyAdmin({
    client,
    member: createMember(),
    config: {
      adminUserId: "323456789012345678",
      adminLogChannelId: "423456789012345678",
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });

  assert.equal(dmSent, true);
  assert.equal(result.adminDmSent, true);
  assert.equal(result.adminChannelMessageSent, false);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].destination, "admin_log_channel");
  assert.match(result.errors[0].message, /sendable text channel/);
});

test("supports discord.js-selfbot-v13 isText() channels, rejects voice channels, and guards missing avatar/displayName", async () => {
  const sent = [];
  const textChannelV13 = {
    id: "523456789012345678",
    guildId: "623456789012345678",
    type: "GUILD_TEXT",
    isText: () => true,
    isVoice: () => false,
    send: async (message) => sent.push(message),
  };
  const voiceChannelV13 = {
    id: "523456789012345679",
    guildId: "623456789012345678",
    type: "GUILD_VOICE",
    isText: () => true,
    isVoice: () => true,
    send: async (message) => sent.push(message),
  };

  const client = {
    users: { fetch: async () => null },
    channels: {
      fetch: async (id) =>
        id === textChannelV13.id ? textChannelV13 : voiceChannelV13,
    },
  };

  const partialMember = {
    displayName: undefined,
    guild: { id: "111111111111111111", name: undefined, ownerId: null, memberCount: 3 },
    user: {
      id: "223456789012345678",
      username: "partial_user",
      discriminator: "0",
      bot: false,
      createdAt: new Date("2026-08-01T00:00:00Z"),
      displayAvatarURL: () => null,
    },
    permissions: { has: () => false },
    roles: { cache: new Map() },
  };

  const okRes = await notifyAdmin({
    client,
    member: partialMember,
    destinations: {
      channels: [{ channelId: textChannelV13.id, destinationGuildId: "623456789012345678" }],
      dmUsers: [],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe4",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });
  assert.equal(okRes.adminChannelMessageSent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].thumbnail, null);

  const voiceRes = await notifyAdmin({
    client,
    member: createMember(),
    destinations: {
      channels: [{ channelId: voiceChannelV13.id, destinationGuildId: "623456789012345678" }],
      dmUsers: [],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe5",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });
  assert.equal(voiceRes.adminChannelMessageSent, false);
  assert.match(voiceRes.errors[0].message, /sendable text channel/);
});

test("falls back to plain text on generic embed rejections (400/50035) but rethrows 429 rate limits", async () => {
  const sent = [];
  const embedRejectedChannel = {
    id: "523456789012345680",
    type: "GUILD_TEXT",
    isText: () => true,
    isVoice: () => false,
    send: async (payload) => {
      if (payload.embeds?.length) {
        throw new Error("Invalid Form Body (50035): embeds disabled");
      }
      sent.push(payload);
    },
  };
  const rateLimitedChannel = {
    id: "523456789012345681",
    type: "GUILD_TEXT",
    isText: () => true,
    isVoice: () => false,
    send: async () => {
      const err = new Error("You are being rate limited.");
      err.status = 429;
      err.retryAfter = 1.5;
      throw err;
    },
  };

  const client = {
    users: { fetch: async () => null },
    channels: {
      fetch: async (id) =>
        id === embedRejectedChannel.id
          ? embedRejectedChannel
          : rateLimitedChannel,
    },
  };

  const fallbackRes = await notifyAdmin({
    client,
    member: createMember(),
    destinations: {
      channels: [{ channelId: embedRejectedChannel.id }],
      dmUsers: [],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe6",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });
  assert.equal(fallbackRes.adminChannelMessageSent, true);
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /User ID:/);

  const rlRes = await notifyAdmin({
    client,
    member: createMember(),
    destinations: {
      channels: [{ channelId: rateLimitedChannel.id }],
      dmUsers: [],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe7",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });
  assert.equal(rlRes.adminChannelMessageSent, false);
  assert.match(rlRes.errors[0].message, /rate limited/i);
});

test("uses cached channel before REST fetch, prioritizes channel before DM, and enforces ~1s default queue spacing", async () => {
  const { createDeliveryQueue } = await import("../src/deliveryQueue.js");
  const order = [];
  let fetchCalled = false;

  const cachedChannel = {
    id: "523456789012345690",
    guildId: "623456789012345678",
    type: "GUILD_TEXT",
    isText: () => true,
    isVoice: () => false,
    send: async () => {
      order.push("channel");
    },
  };

  const dmUser = {
    id: "323456789012345678",
    send: async () => {
      order.push("dm");
    },
  };

  const sleepDelays = [];
  const queue = createDeliveryQueue({
    sleepFn: async (ms) => {
      sleepDelays.push(ms);
    },
  });

  const client = {
    channels: {
      cache: new Map([[cachedChannel.id, cachedChannel]]),
      fetch: async () => {
        fetchCalled = true;
        return null;
      },
    },
    users: {
      cache: new Map([[dmUser.id, dmUser]]),
      fetch: async () => {
        fetchCalled = true;
        return null;
      },
    },
  };

  const res = await notifyAdmin({
    client,
    member: createMember(),
    destinations: {
      channels: [{ channelId: cachedChannel.id, destinationGuildId: "623456789012345678" }],
      dmUsers: [{ userId: dmUser.id }],
    },
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe8",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
    deliveryQueue: queue,
  });

  assert.equal(fetchCalled, false);
  assert.equal(res.adminChannelMessageSent, true);
  assert.equal(res.adminDmSent, true);
  assert.deepEqual(order, ["channel", "dm"]);
  assert.equal(sleepDelays.length, 1);
  assert.ok(sleepDelays[0] >= 500 && sleepDelays[0] <= 1_000);
});
