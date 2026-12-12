import test from "node:test";
import assert from "node:assert/strict";
import { createMemberMonitor } from "../src/memberMonitor.js";

test("deduplicates join events within 60 seconds and tracks raid velocity", () => {
  let now = 1_000_000;
  const monitor = createMemberMonitor({
    client: { guilds: { cache: new Map() } },
    nowFn: () => now,
  });

  assert.equal(monitor.shouldProcessJoin("guild-1", "user-1"), true);
  assert.equal(monitor.shouldProcessJoin("guild-1", "user-1"), false);

  now += 61_000;
  assert.equal(monitor.shouldProcessJoin("guild-1", "user-1"), true);

  assert.equal(monitor.recordGuildJoinVelocity("guild-1"), 1);
  assert.equal(monitor.recordGuildJoinVelocity("guild-1"), 2);
  now += 61_000;
  assert.equal(monitor.recordGuildJoinVelocity("guild-1"), 1);
});

test("resolves fallback member structure from GUILD_MEMBER_JOIN system messages", async () => {
  const monitor = createMemberMonitor({
    client: { guilds: { cache: new Map() } },
  });

  const member = await monitor.resolveMemberFromJoinMessage({
    type: "GUILD_MEMBER_JOIN",
    createdAt: new Date("2026-12-12T12:00:00Z"),
    guild: {
      id: "111111111111111111",
      name: "Big Community",
      ownerId: "999999999999999999",
      memberCount: 5000,
      members: { cache: new Map(), fetch: async () => null },
    },
    author: {
      id: "222222222222222222",
      username: "fresh_joiner",
      globalName: "Fresh Joiner",
      discriminator: "0",
      bot: false,
      createdAt: new Date("2026-12-10T00:00:00Z"),
    },
  });

  assert.equal(member.user.id, "222222222222222222");
  assert.equal(member.displayName, "Fresh Joiner");
  assert.equal(member.guild.id, "111111111111111111");
});
