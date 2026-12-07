import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import { notifyAdmin } from "../src/discordNotification.js";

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
        isAdmin && flag === PermissionFlagsBits.Administrator,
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
  assert.equal(delivered.embeds[0].data.title, "New member joined");
  assert.ok(
    delivered.embeds[0].data.description.includes("<@223456789012345678>"),
  );
  assert.ok(
    delivered.embeds[0].data.description.includes("New \\*Member\\*"),
  );
  const adminField = delivered.embeds[0].data.fields.find(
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
  assert.equal(sent[0].message.embeds[0].data.title, "Test member join alert");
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
