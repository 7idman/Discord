import test from "node:test";
import assert from "node:assert/strict";
import { createRouteStore } from "../src/routeStore.js";

function createInMemoryDb() {
  let savedDestination = null;
  const serverRows = new Map();
  const tenants = new Map();
  const tenantServers = new Map();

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
    listTenants: async () => [...tenants.values()],
    upsertTenant: async (tenant) => {
      tenants.set(tenant.tenantId, tenant);
      return tenant;
    },
    listAllTenantServers: async () => [...tenantServers.values()],
    upsertTenantServer: async (row) => {
      tenantServers.set(`${row.tenantId}:${row.guildId}`, row);
      return row;
    },
    deleteTenantServer: async ({ tenantId, guildId }) => {
      tenantServers.delete(`${tenantId}:${guildId}`);
    },
  };
}

test("enforces a maximum of 100 automatically monitored source servers in global mode", async () => {
  const store = createRouteStore({ database: createInMemoryDb() });
  assert.equal(store.maxSourceServers, 100);

  const guilds = [];
  for (let i = 1; i <= 101; i += 1) {
    guilds.push({
      id: `1000000000000000${String(i).padStart(3, "0")}`,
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

  assert.equal(syncResult.activeServers.length, 100);
  assert.equal(syncResult.skippedServers.length, 1);
  assert.equal(syncResult.capacityReached, true);
  assert.equal(store.isGuildMonitored(destinationGuild.id), false);

  const server102 = { id: "200000000000000102", name: "Server 102" };
  const addFull = await store.registerGuild(server102, {
    excludedGuildId: destinationGuild.id,
  });
  assert.equal(addFull.status, "capacity_full");

  await store.unregisterGuild(guilds[0].id);
  const addAfterFree = await store.registerGuild(server102, {
    excludedGuildId: destinationGuild.id,
  });
  assert.equal(addAfterFree.status, "added");
  assert.equal(addAfterFree.count, 100);
});

test("isolates multi-tenant destinations, 100-server caps, bot filtering, and guild cleanup", async () => {
  const db = createInMemoryDb();
  const store = createRouteStore({ database: db });

  await store.ensureTenant({ tenantId: "tenant-a", username: "alice" });
  await store.ensureTenant({ tenantId: "tenant-b", username: "bob" });

  await store.updateTenantSettings("tenant-a", {
    destinationGuildId: "900000000000000001",
    destinationGuildName: "Alice Private",
    destinationChannelId: "910000000000000001",
    destinationChannelName: "alice-alerts",
    ignoreBots: true,
  });

  await store.updateTenantSettings("tenant-b", {
    destinationGuildId: "900000000000000002",
    destinationGuildName: "Bob Private",
    destinationChannelId: "910000000000000002",
    destinationChannelName: "bob-alerts",
    ignoreBots: false,
  });

  for (let i = 1; i <= 100; i += 1) {
    const res = await store.addTenantServer("tenant-a", {
      guildId: `300000000000000${String(i).padStart(3, "0")}`,
      guildName: `Alice Server ${i}`,
    });
    assert.equal(res.status, "added");
  }

  const overCap = await store.addTenantServer("tenant-a", {
    guildId: "300000000000000999",
    guildName: "Alice Server 101",
  });
  assert.equal(overCap.status, "capacity_full");

  // Tenant B has its own independent 100-server quota and watches Server 1 too.
  const bobAdd = await store.addTenantServer("tenant-b", {
    guildId: "300000000000000001",
    guildName: "Shared Community",
  });
  assert.equal(bobAdd.status, "added");
  assert.equal(bobAdd.count, 1);

  const humanDeliveries = store.resolveTenantDeliveries({
    memberGuildId: "300000000000000001",
    isBot: false,
  });
  assert.equal(humanDeliveries.length, 2);
  assert.equal(
    humanDeliveries.find((d) => d.tenantId === "tenant-a").destinations
      .channels[0].channelId,
    "910000000000000001",
  );
  assert.equal(
    humanDeliveries.find((d) => d.tenantId === "tenant-b").destinations
      .channels[0].channelId,
    "910000000000000002",
  );

  // Bot joins skip Alice (ignoreBots=true) but still alert Bob (ignoreBots=false).
  const botDeliveries = store.resolveTenantDeliveries({
    memberGuildId: "300000000000000001",
    isBot: true,
  });
  assert.equal(botDeliveries.length, 1);
  assert.equal(botDeliveries[0].tenantId, "tenant-b");

  // Reloading from database preserves tenant isolation.
  const reloadedStore = createRouteStore({ database: db });
  await reloadedStore.refresh();
  assert.equal(reloadedStore.getTenant("tenant-a").monitoredServers.length, 100);
  assert.equal(reloadedStore.getTenant("tenant-b").monitoredServers.length, 1);

  const cleaned = await reloadedStore.removeGuildFromAllTenants(
    "300000000000000001",
  );
  assert.deepEqual(cleaned.sort(), ["tenant-a", "tenant-b"]);
  assert.equal(reloadedStore.getTenant("tenant-a").monitoredServers.length, 99);
  assert.equal(reloadedStore.getTenant("tenant-b").monitoredServers.length, 0);
});
