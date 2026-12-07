import test from "node:test";
import assert from "node:assert/strict";
import { createRouteStore } from "../src/routeStore.js";

test("hydrates, updates, removes, and deduplicates routes with env fallback", async () => {
  const initialRoute = {
    routeId: "route-1",
    sourceGuildId: "111111111111111111",
    sourceGuildName: "Community Server",
    destinationGuildId: "222222222222222222",
    destinationGuildName: "Admins Server",
    destinationChannelId: "333333333333333333",
    destinationChannelName: "admins-private",
    adminUserId: "444444444444444444",
    configuredByUserId: "444444444444444444",
    enabled: true,
  };

  let failRefresh = false;
  const database = {
    listRoutes: async () => {
      if (failRefresh) throw new Error("temporary db outage");
      return [initialRoute];
    },
    upsertRoute: async (route) => route,
    deleteRoute: async () => [initialRoute],
  };

  const store = createRouteStore({ database });
  assert.equal(store.isHydrated(), false);

  await store.refresh();
  assert.equal(store.isHydrated(), true);
  assert.equal(store.getAllRoutes().length, 1);

  failRefresh = true;
  await assert.rejects(() => store.refresh(), /temporary db outage/);
  assert.equal(store.getAllRoutes().length, 1);

  const merged = store.resolveDestinations({
    memberGuildId: "111111111111111111",
    config: {
      guildId: null,
      adminLogChannelId: "333333333333333333",
      adminUserId: "555555555555555555",
    },
  });
  assert.equal(merged.channels.length, 1);
  assert.equal(merged.channels[0].routeId, "route-1");
  assert.deepEqual(
    merged.dmUsers.map((entry) => entry.userId),
    ["444444444444444444", "555555555555555555"],
  );

  const filteredOutByGuildId = store.resolveDestinations({
    memberGuildId: "999999999999999999",
    config: {
      guildId: "111111111111111111",
      adminLogChannelId: "333333333333333333",
      adminUserId: "555555555555555555",
    },
  });
  assert.deepEqual(filteredOutByGuildId, { channels: [], dmUsers: [] });

  await store.upsertRoute({
    sourceGuildId: "111111111111111111",
    sourceGuildName: "Community Server Renamed",
    destinationGuildId: "222222222222222222",
    destinationGuildName: "Admins Server",
    destinationChannelId: "333333333333333333",
    destinationChannelName: "admins-private",
    adminUserId: null,
    configuredByUserId: "444444444444444444",
  });
  assert.equal(store.getAllRoutes().length, 1);
  assert.equal(store.getAllRoutes()[0].routeId, "route-1");
  assert.equal(store.getAllRoutes()[0].sourceGuildName, "Community Server Renamed");

  const { incoming, outgoing } = store.getRoutesForGuild("222222222222222222");
  assert.equal(incoming.length, 1);
  assert.equal(outgoing.length, 0);

  await store.removeRoute({
    sourceGuildId: "111111111111111111",
    destinationChannelId: "333333333333333333",
  });
  assert.equal(store.getAllRoutes().length, 0);
});
