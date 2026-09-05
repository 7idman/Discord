import test from "node:test";
import assert from "node:assert/strict";
import {
  accountAgeInDays,
  buildMemberJoinRecord,
  toDiscordTimestamp,
} from "../src/memberEvent.js";

test("formats Discord timestamps using whole Unix seconds", () => {
  assert.equal(
    toDiscordTimestamp(new Date("2026-09-04T12:00:00.999Z"), "R"),
    "<t:1788523200:R>",
  );
});

test("calculates account age without returning a negative value", () => {
  assert.equal(
    accountAgeInDays(
      new Date("2026-08-01T00:00:00Z"),
      new Date("2026-09-04T00:00:00Z"),
    ),
    34,
  );
  assert.equal(
    accountAgeInDays(
      new Date("2026-09-05T00:00:00Z"),
      new Date("2026-09-04T00:00:00Z"),
    ),
    0,
  );
});

test("builds a database row matching the migration columns", () => {
  const joinedAt = new Date("2026-09-04T12:00:00Z");
  const member = {
    displayName: "New Member",
    guild: {
      id: "123456789012345678",
      name: "Test Server",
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
  const delivery = {
    adminDmSent: true,
    adminChannelMessageSent: false,
    errors: [
      { destination: "admin_log_channel", message: "Missing Access" },
    ],
  };

  const record = buildMemberJoinRecord({
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    member,
    delivery,
    joinedAt,
  });

  assert.deepEqual(record, {
    event_id: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    guild_id: "123456789012345678",
    guild_name: "Test Server",
    user_id: "223456789012345678",
    username: "new_member",
    display_name: "New Member",
    avatar_url: "https://cdn.discordapp.com/avatar.png",
    is_bot: false,
    account_created_at: "2026-08-01T00:00:00.000Z",
    joined_at: "2026-09-04T12:00:00.000Z",
    member_count: 42,
    admin_dm_sent: true,
    admin_channel_message_sent: false,
    delivery_errors: [
      { destination: "admin_log_channel", message: "Missing Access" },
    ],
  });
});
