import test from "node:test";
import assert from "node:assert/strict";
import { createRouteStore } from "../src/routeStore.js";

function createInMemoryDb() {
  let savedDestination = null;
  const serverRows = new Map();

  return {
    getGlobalDestination: async () => savedDestination,
    saveGlobalDestination: async (dest) => {
      savedDestination = dest;
      return dest;
    },
    clearGlobalDestination: async () => {
      savedDestination = null;
    },
    listMonitoredServers: async () => [...serverRows.values()],
    upsertMonitoredServers: async (servers) => {
      for (const s of servers) serverRows.set(s.guildId, s);
      return servers;
    },
    deleteMonitoredServers: async (guildIds) => {
      for (const id of guildIds) serverRows.delete(id);
    },
  };
}

test("enforces a maximum of 40 automatically monitored source servers", async () => {
  const store = createRouteStore({ database: createInMemoryDb() });
  assert.equal(store.maxSourceServers, 40);

  const guilds = [];
  for (let i = 1; i <= 41; i += 1) {
    guilds.push({
      id: `1000000000000000${String(i).padStart(2, "0")}`,
      name: `Server ${i}`,
    });
  }
  const destinationGuild = {
    id: "999999999999999999",
    name: "Destination Admins",
  };

  await store.setDestination({
    destinationGuildId: destinationGuild.id,
    destinationGuildName: destinationGuild.name,
    destinationChannelId: "888888888888888888",
    destinationChannelName: "admins-private",
    updatedByUserId: "777777777777777777",
  });

  const syncResult = await store.syncGuilds([...guilds, destinationGuild], {
    excludedGuildId: destinationGuild.id,
    includeDestinationServer: false,
  });

  assert.equal(syncResult.activeServers.length, 40);
  assert.equal(syncResult.skippedServers.length, 1);
  assert.equal(syncResult.capacityReached, true);
  assert.equal(syncResult.skippedServers[0].guildId, guilds[40].id);
  assert.equal(store.isGuildMonitored(destinationGuild.id), false);
  assert.equal(store.isGuildMonitored(guilds[0].id), true);
  assert.equal(store.isGuildMonitored(guilds[40].id), false);

  const server42 = { id: "200000000000000042", name: "Server 42" };
  const addFull = await store.registerGuild(server42, {
    excludedGuildId: destinationGuild.id,
  });
  assert.equal(addFull.status, "capacity_full");

  await store.unregisterGuild(guilds[0].id);
  const addAfterFree = await store.registerGuild(server42, {
    excludedGuildId: destinationGuild.id,
  });
  assert.equal(addAfterFree.status, "added");
  assert.equal(addAfterFree.count, 40);
  assert.equal(store.isGuildMonitored(server42.id), true);
});

test("resolves destination from command override or env fallback for monitored servers only", async () => {
  const store = createRouteStore({
    database: createInMemoryDb(),
    maxSourceServers: 40,
  });

  await store.registerGuild(
    { id: "111111111111111111", name: "Community A" },
    { excludedGuildId: "222222222222222222" },
  );

  const envConfig = {
    guildId: null,
    adminLogChannelId: "333333333333333333",
    adminUserId: "444444444444444444",
  };

  const fromEnv = store.resolveDestinations({
    memberGuildId: "111111111111111111",
    config: envConfig,
    resolvedEnvDestinationGuildId: "222222222222222222",
  });
  assert.equal(fromEnv.channels[0].channelId, "333333333333333333");
  assert.equal(fromEnv.dmUsers[0].userId, "444444444444444444");

  const unmonitored = store.resolveDestinations({
    memberGuildId: "999999999999999999",
    config: envConfig,
  });
  assert.deepEqual(unmonitored, { channels: [], dmUsers: [] });

  await store.setDestination({
    destinationGuildId: "222222222222222222",
    destinationGuildName: "Admins Server",
    destinationChannelId: "555555555555555555",
    destinationChannelName: "alerts",
    adminUserId: "666666666666666666",
    updatedByUserId: "666666666666666666",
  });

  const fromCommand = store.resolveDestinations({
    memberGuildId: "111111111111111111",
    config: envConfig,
  });
  assert.equal(fromCommand.channels[0].channelId, "555555555555555555");
  assert.equal(fromCommand.channels[0].source, "command");
  assert.equal(fromCommand.dmUsers[0].userId, "666666666666666666");
});
