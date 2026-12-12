const DEDUPE_TTL_MS = 60_000;
const RAID_WINDOW_MS = 60_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createMemberMonitor({ client, nowFn = () => Date.now() }) {
  const recentJoins = new Map();
  const guildJoinTimestamps = new Map();
  const subscribedGuildIds = new Set();

  function pruneMap(map, cutoff) {
    for (const [key, ts] of map.entries()) {
      if (ts < cutoff) map.delete(key);
    }
  }

  function shouldProcessJoin(guildId, userId) {
    const now = nowFn();
    pruneMap(recentJoins, now - DEDUPE_TTL_MS);
    const key = `${guildId}:${userId}`;
    if (recentJoins.has(key)) {
      return false;
    }
    recentJoins.set(key, now);
    return true;
  }

  function recordGuildJoinVelocity(guildId) {
    const now = nowFn();
    const cutoff = now - RAID_WINDOW_MS;
    const existing = guildJoinTimestamps.get(guildId) ?? [];
    const active = existing.filter((ts) => ts >= cutoff);
    active.push(now);
    guildJoinTimestamps.set(guildId, active);
    return active.length;
  }

  function subscribeGuild(guild) {
    if (!guild?.id || subscribedGuildIds.has(guild.id)) return false;
    subscribedGuildIds.add(guild.id);

    try {
      if (typeof guild.members?.fetchMemberList === "function") {
        void guild.members.fetchMemberList().catch(() => {});
        return true;
      }
    } catch {
      // Ignore unsupported subscription on small/unavailable guilds
    }
    return false;
  }

  async function subscribeMany(guildIds) {
    for (const guildId of guildIds) {
      const guild = client?.guilds?.cache?.get?.(guildId);
      if (!guild) continue;
      if (subscribeGuild(guild)) {
        await sleep(350 + Math.floor(Math.random() * 400));
      }
    }
  }

  async function resolveMemberFromJoinMessage(message) {
    if (!message?.guild || !message?.author) return null;
    const guild = message.guild;
    const user = message.author;

    const cached = guild.members?.cache?.get?.(user.id);
    if (cached) return cached;

    if (typeof guild.members?.fetch === "function") {
      const fetched = await guild.members.fetch(user.id).catch(() => null);
      if (fetched) return fetched;
    }

    return {
      displayName: user.globalName ?? user.username ?? "Unknown",
      joinedAt: message.createdAt ?? new Date(nowFn()),
      guild,
      user: {
        id: user.id,
        username: user.username ?? "unknown",
        discriminator: user.discriminator ?? "0",
        bot: Boolean(user.bot),
        createdAt: user.createdAt ?? new Date(nowFn()),
        displayAvatarURL:
          typeof user.displayAvatarURL === "function"
            ? (opts) => user.displayAvatarURL(opts)
            : () => null,
      },
      permissions: { has: () => false },
      roles: { cache: new Map() },
    };
  }

  return Object.freeze({
    shouldProcessJoin,
    recordGuildJoinVelocity,
    subscribeGuild,
    subscribeMany,
    resolveMemberFromJoinMessage,
  });
}
