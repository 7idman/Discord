import { randomUUID } from "node:crypto";

export function createRouteStore({ database }) {
  let routes = [];
  let hydrated = false;

  return Object.freeze({
    isHydrated() {
      return hydrated;
    },

    async refresh() {
      const loaded = await database.listRoutes();
      routes = loaded.filter((route) => route.enabled !== false);
      hydrated = true;
      return [...routes];
    },

    getAllRoutes() {
      return [...routes];
    },

    getRoutesForSourceGuild(sourceGuildId) {
      return routes.filter(
        (route) => route.enabled !== false && route.sourceGuildId === sourceGuildId,
      );
    },

    getRoutesForGuild(guildId) {
      return {
        incoming: routes.filter(
          (route) =>
            route.enabled !== false && route.destinationGuildId === guildId,
        ),
        outgoing: routes.filter(
          (route) => route.enabled !== false && route.sourceGuildId === guildId,
        ),
      };
    },

    async upsertRoute(input) {
      const existing = routes.find(
        (route) =>
          route.sourceGuildId === input.sourceGuildId &&
          route.destinationChannelId === input.destinationChannelId,
      );

      const saved = await database.upsertRoute({
        routeId: existing?.routeId ?? input.routeId ?? randomUUID(),
        sourceGuildId: input.sourceGuildId,
        sourceGuildName: input.sourceGuildName,
        destinationGuildId: input.destinationGuildId,
        destinationGuildName: input.destinationGuildName,
        destinationChannelId: input.destinationChannelId,
        destinationChannelName: input.destinationChannelName,
        adminUserId: input.adminUserId ?? null,
        configuredByUserId: input.configuredByUserId,
        enabled: true,
        updatedAt: new Date().toISOString(),
      });

      const nextRoutes = routes.filter(
        (route) =>
          !(
            route.sourceGuildId === saved.sourceGuildId &&
            route.destinationChannelId === saved.destinationChannelId
          ),
      );
      nextRoutes.push(saved);
      routes = nextRoutes;
      hydrated = true;
      return saved;
    },

    async removeRoute({ sourceGuildId, destinationChannelId }) {
      const removed = await database.deleteRoute({
        sourceGuildId,
        destinationChannelId,
      });

      routes = routes.filter((route) => {
        if (route.sourceGuildId !== sourceGuildId) return true;
        if (!destinationChannelId) return false;
        return route.destinationChannelId !== destinationChannelId;
      });
      hydrated = true;
      return removed;
    },

    resolveDestinations({ memberGuildId, config }) {
      const channelsById = new Map();
      const dmUsersById = new Map();

      for (const route of routes) {
        if (route.enabled === false || route.sourceGuildId !== memberGuildId) {
          continue;
        }

        if (!channelsById.has(route.destinationChannelId)) {
          channelsById.set(route.destinationChannelId, {
            channelId: route.destinationChannelId,
            destinationGuildId: route.destinationGuildId,
            destinationGuildName: route.destinationGuildName,
            destinationChannelName: route.destinationChannelName,
            routeId: route.routeId,
            source: "route",
          });
        }

        if (route.adminUserId && !dmUsersById.has(route.adminUserId)) {
          dmUsersById.set(route.adminUserId, {
            userId: route.adminUserId,
            routeId: route.routeId,
            source: "route",
          });
        }
      }

      const envAppliesToGuild =
        !config?.guildId || config.guildId === memberGuildId;

      if (envAppliesToGuild) {
        if (
          config?.adminLogChannelId &&
          !channelsById.has(config.adminLogChannelId)
        ) {
          channelsById.set(config.adminLogChannelId, {
            channelId: config.adminLogChannelId,
            destinationGuildId: null,
            destinationGuildName: null,
            destinationChannelName: null,
            routeId: null,
            source: "env",
          });
        }

        if (config?.adminUserId && !dmUsersById.has(config.adminUserId)) {
          dmUsersById.set(config.adminUserId, {
            userId: config.adminUserId,
            routeId: null,
            source: "env",
          });
        }
      }

      return {
        channels: [...channelsById.values()],
        dmUsers: [...dmUsersById.values()],
      };
    },
  });
}
