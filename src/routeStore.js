import { MAX_SOURCE_SERVERS_LIMIT } from "./config.js";

function isEligibleSourceGuild(
  guildId,
  {
    excludedGuildId = null,
    includeDestinationServer = false,
    singleGuildId = null,
  },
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

  // Multi-tenant isolated state:
  const tenantsById = new Map();
  const tenantServersByTenantId = new Map();
  const tenantIdsByGuildId = new Map();

  function rebuildTenantGuildIndex() {
    tenantIdsByGuildId.clear();

    for (const [tenantId, tenant] of tenantsById.entries()) {
      const servers = tenantServersByTenantId.get(tenantId) ?? [];
      for (const server of servers) {
        if (!tenantIdsByGuildId.has(server.guildId)) {
          tenantIdsByGuildId.set(server.guildId, new Set());
        }
        tenantIdsByGuildId.get(server.guildId).add(tenantId);
      }

      if (tenant.monitorDestinationServer && tenant.destinationGuildId) {
        if (!tenantIdsByGuildId.has(tenant.destinationGuildId)) {
          tenantIdsByGuildId.set(tenant.destinationGuildId, new Set());
        }
        tenantIdsByGuildId.get(tenant.destinationGuildId).add(tenantId);
      }
    }
  }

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
      const [
        loadedDestination,
        loadedServers,
        loadedTenants,
        loadedTenantServers,
      ] = await Promise.all([
        database.getGlobalDestination?.() ?? null,
        database.listMonitoredServers?.() ?? [],
        database.listTenants?.() ?? [],
        database.listAllTenantServers?.() ?? [],
      ]);

      destination = loadedDestination ?? null;
      monitoredServers = (loadedServers ?? []).slice(0, maxSourceServers);

      tenantsById.clear();
      tenantServersByTenantId.clear();

      for (const tenant of loadedTenants ?? []) {
        tenantsById.set(tenant.tenantId, tenant);
        tenantServersByTenantId.set(tenant.tenantId, []);
      }

      for (const server of loadedTenantServers ?? []) {
        if (!tenantsById.has(server.tenantId)) continue;
        const list = tenantServersByTenantId.get(server.tenantId);
        const cap =
          tenantsById.get(server.tenantId)?.maxSourceServers ??
          maxSourceServers;
        if (list.length < cap) {
          list.push(server);
        }
      }

      rebuildTenantGuildIndex();
      hydrated = true;

      return {
        destination,
        monitoredServers: [...monitoredServers],
        tenantsCount: tenantsById.size,
      };
    },

    // ── Multi-tenant methods ───────────────────────────────────────────────────
    getTenant(tenantId) {
      const tenant = tenantsById.get(tenantId);
      if (!tenant) return null;

      return {
        ...tenant,
        monitoredServers: [...(tenantServersByTenantId.get(tenantId) ?? [])],
      };
    },

    listTenants() {
      return [...tenantsById.values()].map((tenant) => ({
        ...tenant,
        monitoredServers: [
          ...(tenantServersByTenantId.get(tenant.tenantId) ?? []),
        ],
      }));
    },

    async ensureTenant({ tenantId, username, globalName = null, avatarUrl = null }) {
      const existing = tenantsById.get(tenantId);
      const next = {
        tenantId,
        username: username ?? existing?.username ?? "unknown",
        globalName: globalName ?? existing?.globalName ?? null,
        avatarUrl: avatarUrl ?? existing?.avatarUrl ?? null,
        destinationGuildId: existing?.destinationGuildId ?? null,
        destinationGuildName: existing?.destinationGuildName ?? null,
        destinationChannelId: existing?.destinationChannelId ?? null,
        destinationChannelName: existing?.destinationChannelName ?? null,
        adminDmUserId: existing?.adminDmUserId ?? null,
        maxSourceServers: existing?.maxSourceServers ?? maxSourceServers,
        monitorDestinationServer: existing?.monitorDestinationServer ?? false,
        ignoreBots: existing?.ignoreBots ?? true,
        updatedAt: new Date().toISOString(),
      };

      const saved = database.upsertTenant
        ? await database.upsertTenant(next)
        : next;
      tenantsById.set(tenantId, saved);
      if (!tenantServersByTenantId.has(tenantId)) {
        tenantServersByTenantId.set(tenantId, []);
      }
      rebuildTenantGuildIndex();
      hydrated = true;
      return this.getTenant(tenantId);
    },

    async updateTenantSettings(tenantId, patch) {
      const existing = tenantsById.get(tenantId);
      if (!existing) {
        throw new Error(`Tenant ${tenantId} does not exist.`);
      }

      const next = {
        ...existing,
        ...patch,
        tenantId,
        maxSourceServers: existing.maxSourceServers ?? maxSourceServers,
        updatedAt: new Date().toISOString(),
      };

      const saved = database.upsertTenant
        ? await database.upsertTenant(next)
        : next;
      tenantsById.set(tenantId, saved);

      if (!saved.monitorDestinationServer && saved.destinationGuildId) {
        const list = tenantServersByTenantId.get(tenantId) ?? [];
        const hadDestination = list.some(
          (entry) => entry.guildId === saved.destinationGuildId,
        );
        if (hadDestination) {
          tenantServersByTenantId.set(
            tenantId,
            list.filter((entry) => entry.guildId !== saved.destinationGuildId),
          );
          if (database.deleteTenantServer) {
            await database.deleteTenantServer({
              tenantId,
              guildId: saved.destinationGuildId,
            });
          }
        }
      }

      rebuildTenantGuildIndex();
      return this.getTenant(tenantId);
    },

    async addTenantServer(tenantId, { guildId, guildName }) {
      const tenant = tenantsById.get(tenantId);
      if (!tenant) {
        throw new Error(`Tenant ${tenantId} does not exist.`);
      }

      if (
        !tenant.monitorDestinationServer &&
        tenant.destinationGuildId &&
        guildId === tenant.destinationGuildId
      ) {
        return {
          status: "ignored_destination",
          count: (tenantServersByTenantId.get(tenantId) ?? []).length,
          maxSourceServers: tenant.maxSourceServers ?? maxSourceServers,
        };
      }

      const list = [...(tenantServersByTenantId.get(tenantId) ?? [])];
      const cap = tenant.maxSourceServers ?? maxSourceServers;
      const existingIndex = list.findIndex((entry) => entry.guildId === guildId);

      if (existingIndex >= 0) {
        const existing = list[existingIndex];
        const nextName = guildName ?? existing.guildName;
        if (nextName !== existing.guildName) {
          const updated = database.upsertTenantServer
            ? await database.upsertTenantServer({
                tenantId,
                guildId,
                guildName: nextName,
                addedAt: existing.addedAt,
              })
            : { ...existing, guildName: nextName };
          list[existingIndex] = updated;
          tenantServersByTenantId.set(tenantId, list);
          rebuildTenantGuildIndex();
        }
        return {
          status: "already_monitored",
          count: list.length,
          maxSourceServers: cap,
          server: list[existingIndex],
        };
      }

      if (list.length >= cap) {
        return {
          status: "capacity_full",
          count: list.length,
          maxSourceServers: cap,
        };
      }

      const added = database.upsertTenantServer
        ? await database.upsertTenantServer({
            tenantId,
            guildId,
            guildName: guildName ?? "Unknown Server",
            addedAt: new Date().toISOString(),
          })
        : {
            tenantId,
            guildId,
            guildName: guildName ?? "Unknown Server",
            addedAt: new Date().toISOString(),
          };

      list.push(added);
      tenantServersByTenantId.set(tenantId, list);
      rebuildTenantGuildIndex();

      return {
        status: "added",
        count: list.length,
        maxSourceServers: cap,
        server: added,
      };
    },

    async removeTenantServer(tenantId, guildId) {
      const list = tenantServersByTenantId.get(tenantId) ?? [];
      const existed = list.some((entry) => entry.guildId === guildId);
      if (!existed) {
        return { removed: false, count: list.length };
      }

      if (database.deleteTenantServer) {
        await database.deleteTenantServer({ tenantId, guildId });
      }
      const next = list.filter((entry) => entry.guildId !== guildId);
      tenantServersByTenantId.set(tenantId, next);
      rebuildTenantGuildIndex();

      return { removed: true, count: next.length };
    },

    async removeGuildFromAllTenants(guildId) {
      const affectedTenants = tenantIdsByGuildId.get(guildId);
      if (!affectedTenants || affectedTenants.size === 0) return [];

      const removedFor = [];
      for (const tenantId of [...affectedTenants]) {
        const result = await this.removeTenantServer(tenantId, guildId);
        if (result.removed) {
          removedFor.push(tenantId);
        }
      }
      return removedFor;
    },

    resolveTenantDeliveries({ memberGuildId, isBot }) {
      const tenantIds = tenantIdsByGuildId.get(memberGuildId);
      if (!tenantIds || tenantIds.size === 0) return [];

      const deliveries = [];
      for (const tenantId of tenantIds) {
        const tenant = tenantsById.get(tenantId);
        if (!tenant) continue;
        if (tenant.ignoreBots && isBot) continue;

        const channels = tenant.destinationChannelId
          ? [
              {
                channelId: tenant.destinationChannelId,
                destinationGuildId: tenant.destinationGuildId,
                destinationGuildName: tenant.destinationGuildName,
                destinationChannelName: tenant.destinationChannelName,
                routeId: null,
                source: "tenant",
              },
            ]
          : [];

        const dmUsers = tenant.adminDmUserId
          ? [
              {
                userId: tenant.adminDmUserId,
                routeId: null,
                source: "tenant",
              },
            ]
          : [];

        if (channels.length === 0 && dmUsers.length === 0) continue;

        deliveries.push({
          tenantId,
          destinations: { channels, dmUsers },
        });
      }

      return deliveries;
    },

    // ── Legacy global / .env / slash-command mode ─────────────────────────────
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
