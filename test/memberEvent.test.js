import test from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits } from "discord.js";
import {
  accountAgeInDays,
  buildMemberJoinRecord,
  formatUserHandle,
  inspectMemberAdminStatus,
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

test("formats modern and legacy Discord handles", () => {
  assert.equal(
    formatUserHandle({ username: "alice", discriminator: "0" }),
    "@alice",
  );
  assert.equal(
    formatUserHandle({ username: "bob", discriminator: "1234" }),
    "@bob#1234",
  );
});

test("detects owner, administrator, and regular non-admin members with roles", () => {
  const regular = inspectMemberAdminStatus({
    guild: { id: "100", ownerId: "999" },
    user: { id: "200" },
    permissions: { has: () => false },
    roles: {
      cache: new Map([
        ["100", { id: "100", name: "@everyone", position: 0 }],
        ["301", { id: "301", name: "Member", position: 1 }],
        ["302", { id: "302", name: "VIP", position: 5 }],
      ]),
    },
  });
  assert.deepEqual(regular, {
    isAdmin: false,
    isOwner: false,
    hasAdministrator: false,
    roles: ["VIP", "Member"],
    label: "Not an admin (Regular member)",
  });

  const admin = inspectMemberAdminStatus({
    guild: { id: "100", ownerId: "999" },
    user: { id: "201" },
    permissions: {
      has: (flag) => flag === PermissionFlagsBits.Administrator,
    },
  });
  assert.equal(admin.isAdmin, true);
  assert.equal(admin.isOwner, false);
  assert.equal(admin.label, "Admin");

  const owner = inspectMemberAdminStatus({
    guild: { id: "100", ownerId: "999" },
    user: { id: "999" },
    permissions: { has: () => false },
  });
  assert.equal(owner.isAdmin, true);
  assert.equal(owner.isOwner, true);
  assert.equal(owner.label, "Server Owner (Admin)");
});

test("builds a database row matching the migration columns", () => {
  const joinedAt = new Date("2026-09-04T12:00:00Z");
  const member = {
    displayName: "New Member",
    guild: {
      id: "123456789012345678",
      name: "Test Server",
      ownerId: "999999999999999999",
      memberCount: 42,
    },
    user: {
      id: "223456789012345678",
      username: "new_member",
      bot: false,
      createdAt: new Date("2026-08-01T00:00:00Z"),
      displayAvatarURL: () => "https://cdn.discordapp.com/avatar.png",
    },
    permissions: { has: () => false },
    roles: {
      cache: new Map([
        ["123456789012345678", { id: "123456789012345678", name: "@everyone", position: 0 }],
        ["555", { id: "555", name: "Verified", position: 2 }],
      ]),
    },
  };
  const delivery = {
    adminDmSent: true,
    adminChannelMessageSent: false,
    routeResults: [
      {
        route_id: null,
        destination_type: "dm",
        destination_guild_id: null,
        destination_id: "323456789012345678",
        sent: true,
        error: null,
      },
    ],
    errors: [
      { destination: "admin_log_channel", message: "Missing Access" },
    ],
  };

  const record = buildMemberJoinRecord({
    eventId: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    tenantId: "999999999999999999",
    member,
    delivery,
    joinedAt,
  });

  assert.deepEqual(record, {
    event_id: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    tenant_id: "999999999999999999",
    guild_id: "123456789012345678",
    guild_name: "Test Server",
    user_id: "223456789012345678",
    username: "new_member",
    display_name: "New Member",
    avatar_url: "https://cdn.discordapp.com/avatar.png",
    is_bot: false,
    is_admin: false,
    is_guild_owner: false,
    roles: ["Verified"],
    account_created_at: "2026-08-01T00:00:00.000Z",
    joined_at: "2026-09-04T12:00:00.000Z",
    member_count: 42,
    admin_dm_sent: true,
    admin_channel_message_sent: false,
    route_results: [
      {
        route_id: null,
        destination_type: "dm",
        destination_guild_id: null,
        destination_id: "323456789012345678",
        sent: true,
        error: null,
      },
    ],
    delivery_errors: [
      { destination: "admin_log_channel", message: "Missing Access" },
    ],
  });
});
