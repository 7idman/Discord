import test from "node:test";
import assert from "node:assert/strict";
import { notifyAdmin } from "../src/discordNotification.js";

function createMember() {
  return {
    displayName: "New *Member*",
    guild: {
      id: "123456789012345678",
      name: "Test_Server",
      memberCount: 42,
    },
    user: {
      id: "223456789012345678",
      username: "new_member",
      bot: false,
      createdAt: new Date("2026-08-01T00:00:00Z"),
      displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
    },
  };
}

test("delivers the same safe embed to the admin DM and log channel", async () => {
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
    member: createMember(),
    config,
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    joinedAt: new Date("2026-09-04T12:00:00Z"),
  });

  assert.deepEqual(result, {
    adminDmSent: true,
    adminChannelMessageSent: true,
    errors: [],
  });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].message.allowedMentions, { parse: [] });
  assert.equal(sent[0].message.embeds[0].data.title, "New member joined");
  assert.ok(
    sent[0].message.embeds[0].data.description.includes("New \\*Member\\*"),
  );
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
