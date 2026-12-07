import { MAX_SOURCE_SERVERS_LIMIT } from "./config.js";

function isEligibleSourceGuild(
  guildId,
  { excludedGuildId = null, includeDestinationServer = false, singleGuildId = null },
) {
  if (singleGuildId && guildId !== singleGuildId) {
    return false;
  }

  if (
    !includeDestinationServer &&
    excludedGuildId &&
    guildId === excludedGuildId
  ) {
    return false;
  }

  return true;
}

export function createRouteStore({
  database,
  maxSourceServers = MAX_SOURCE_SERVERS_LIMIT,
}) {
  let destination = null;
  let monitoredServers = [];
  let skippedGuilds = [];
  let hydrated = false;

  async function safePersistServers(toUpsert, toDeleteIds) {
    try {
      if (toDeleteIds.length > 0) {
        await database.deleteMonitoredServers(toDeleteIds);
      }
      if (toUpsert.length > 0) {
        await database.upsertMonitoredServers(toUpsert);
      }
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  return Object.freeze({
    maxSourceServers,

    isHydrated() {
      return hydrated;
    },

    async refresh() {
      const [loadedDestination, loadedServers] = await Promise.all([
        database.getGlobalDestination(),
        database.listMonitoredServers(),
      ]);

      destination = loadedDestination ?? null;
      monitoredServers = (loadedServers ?? []).slice(0, maxSourceServers);
      hydrated = true;

      return {
        destination,
        monitoredServers: [...monitoredServers],
      };
    },

    getMonitoredServers() {
      return [...monitoredServers];
    },

    getSkippedGuilds() {
      return [...skippedGuilds];
    },

    isGuildMonitored(guildId) {
      return monitoredServers.some((server) => server.guildId === guildId);
    },

    getEffectiveDestination({ config, resolvedEnvDestinationGuildId = null }) {
      const channelId =
        destination?.destinationChannelId ?? config?.adminLogChannelId ?? null;
      const destinationGuildId =
        destination?.destinationGuildId ?? resolvedEnvDestinationGuildId ?? null;
      const destinationGuildName = destination?.destinationGuildName ?? null;
      const destinationChannelName =
        destination?.destinationChannelName ?? null;
      const adminUserId =
        destination?.adminUserId ?? config?.adminUserId ?? null;

      return {
        channelId,
        destinationGuildId,
        destinationGuildName,
        destinationChannelName,
        adminUserId,
        source: destination?.destinationChannelId ? "command" : "env",
      };
    },

    async setDestination({
      destinationGuildId,
      destinationGuildName,
      destinationChannelId,
      destinationChannelName,
      adminUserId = null,
      updatedByUserId,
      includeDestinationServer = false,
    }) {
      const saved = await database.saveGlobalDestination({
        destinationGuildId,
        destinationGuildName,
        destinationChannelId,
        destinationChannelName,
        adminUserId,
        updatedByUserId,
        updatedAt: new Date().toISOString(),
      });

      destination = saved;
      hydrated = true;

      if (!includeDestinationServer && destinationGuildId) {
        const hadDestination = monitoredServers.some(
          (server) => server.guildId === destinationGuildId,
        );
        if (hadDestination) {
          monitoredServers = monitoredServers.filter(
            (server) => server.guildId !== destinationGuildId,
          );
          await safePersistServers([], [destinationGuildId]);
        }
      }

      return saved;
    },

    async clearDestination() {
      await database.clearGlobalDestination();
      destination = null;
      hydrated = true;
    },

    async syncGuilds(
      guilds,
      {
        excludedGuildId = null,
        includeDestinationServer = false,
        singleGuildId = null,
      } = {},
    ) {
      const eligibleById = new Map();
      for (const guild of guilds ?? []) {
        if (
          isEligibleSourceGuild(guild.id, {
            excludedGuildId,
            includeDestinationServer,
            singleGuildId,
          })
        ) {
          eligibleById.set(guild.id, guild.name ?? "Unknown Server");
        }
      }

      const nextMonitored = [];
      const toUpsert = [];
      const toDeleteIds = [];
      const seenIds = new Set();

      for (const existing of monitoredServers) {
        const liveName = eligibleById.get(existing.guildId);
        if (!liveName) {
          toDeleteIds.push(existing.guildId);
          continue;
        }

        seenIds.add(existing.guildId);
        const updated =
          liveName !== existing.guildName
            ? { ...existing, guildName: liveName }
            : existing;
        nextMonitored.push(updated);
        if (liveName !== existing.guildName) {
          toUpsert.push(updated);
        }
      }

      const nextSkipped = [];
      const baseTime = Date.now();
      let offset = 0;

      for (const [guildId, guildName] of eligibleById.entries()) {
        if (seenIds.has(guildId)) continue;

        if (nextMonitored.length < maxSourceServers) {
          const entry = {
            guildId,
            guildName,
            addedAt: new Date(baseTime + offset).toISOString(),
          };
          offset += 1;
          nextMonitored.push(entry);
          toUpsert.push(entry);
          seenIds.add(guildId);
        } else {
          nextSkipped.push({ guildId, guildName });
        }
      }

      monitoredServers = nextMonitored;
      skippedGuilds = nextSkipped;

      const persistenceError = await safePersistServers(toUpsert, toDeleteIds);

      return {
        activeServers: [...monitoredServers],
        addedServers: toUpsert,
        removedIds: toDeleteIds,
        skippedServers: [...skippedGuilds],
        capacityReached: skippedGuilds.length > 0,
        persistenceError,
      };
    },

    async registerGuild(
      guild,
      {
        excludedGuildId = null,
        includeDestinationServer = false,
        singleGuildId = null,
      } = {},
    ) {
      if (
        !isEligibleSourceGuild(guild.id, {
          excludedGuildId,
          includeDestinationServer,
          singleGuildId,
        })
      ) {
        return {
          status: "ignored",
          count: monitoredServers.length,
          maxSourceServers,
        };
      }

      const existingIndex = monitoredServers.findIndex(
        (server) => server.guildId === guild.id,
      );
      if (existingIndex >= 0) {
        const existing = monitoredServers[existingIndex];
        const guildName = guild.name ?? existing.guildName;
        if (guildName !== existing.guildName) {
          const updated = { ...existing, guildName };
          monitoredServers[existingIndex] = updated;
          await safePersistServers([updated], []);
        }
        return {
          status: "already_monitored",
          count: monitoredServers.length,
          maxSourceServers,
        };
      }

      if (monitoredServers.length >= maxSourceServers) {
        if (!skippedGuilds.some((entry) => entry.guildId === guild.id)) {
          skippedGuilds = [
            ...skippedGuilds,
            { guildId: guild.id, guildName: guild.name ?? "Unknown Server" },
          ];
        }
        return {
          status: "capacity_full",
          count: monitoredServers.length,
          maxSourceServers,
          guild: {
            guildId: guild.id,
            guildName: guild.name ?? "Unknown Server",
          },
        };
      }

      const entry = {
        guildId: guild.id,
        guildName: guild.name ?? "Unknown Server",
        addedAt: new Date().toISOString(),
      };
      monitoredServers = [...monitoredServers, entry];
      skippedGuilds = skippedGuilds.filter(
        (skipped) => skipped.guildId !== guild.id,
      );
      const persistenceError = await safePersistServers([entry], []);

      return {
        status: "added",
        count: monitoredServers.length,
        maxSourceServers,
        guild: entry,
        persistenceError,
      };
    },

    async unregisterGuild(guildId) {
      const existed = monitoredServers.some(
        (server) => server.guildId === guildId,
      );
      monitoredServers = monitoredServers.filter(
        (server) => server.guildId !== guildId,
      );
      skippedGuilds = skippedGuilds.filter(
        (skipped) => skipped.guildId !== guildId,
      );
      const persistenceError = existed
        ? await safePersistServers([], [guildId])
        : null;

      return {
        removed: existed,
        count: monitoredServers.length,
        maxSourceServers,
        persistenceError,
      };
    },

    resolveDestinations({
      memberGuildId,
      config,
      resolvedEnvDestinationGuildId = null,
    }) {
      if (config?.guildId && memberGuildId !== config.guildId) {
        return { channels: [], dmUsers: [] };
      }

      if (!this.isGuildMonitored(memberGuildId)) {
        return { channels: [], dmUsers: [] };
      }

      const effective = this.getEffectiveDestination({
        config,
        resolvedEnvDestinationGuildId,
      });

      const channels = effective.channelId
        ? [
            {
              channelId: effective.channelId,
              destinationGuildId: effective.destinationGuildId,
              destinationGuildName: effective.destinationGuildName,
              destinationChannelName: effective.destinationChannelName,
              routeId: null,
              source: effective.source,
            },
          ]
        : [];

      const dmUsers = effective.adminUserId
        ? [
            {
              userId: effective.adminUserId,
              routeId: null,
              source: effective.source,
            },
          ]
        : [];

      return { channels, dmUsers };
    },
  });
}
