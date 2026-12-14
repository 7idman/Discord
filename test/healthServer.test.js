import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { buildHourlyBuckets, startHealthServer } from "../src/healthServer.js";

test("reports liveness separately from Supabase readiness", async (context) => {
  const state = {
    supabaseReady: false,
    lastMemberJoinAt: null,
  };
  const clientManager = {
    listStatuses: () => [],
  };
  const server = startHealthServer({ port: 0, state, clientManager });
  context.after(
    () => new Promise((resolve) => server.close(() => resolve())),
  );

  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const healthResponse = await fetch(`${baseUrl}/health`);
  assert.equal(healthResponse.status, 200);
  const healthBody = await healthResponse.json();
  assert.equal(healthBody.status, "ok");
  assert.equal(healthBody.supabaseReady, false);
  assert.equal(healthBody.clientsReady, 0);
  assert.deepEqual(healthBody.clients, []);

  const notReadyResponse = await fetch(`${baseUrl}/ready`);
  assert.equal(notReadyResponse.status, 503);

  state.supabaseReady = true;
  const readyResponse = await fetch(`${baseUrl}/ready`);
  assert.equal(readyResponse.status, 200);
  assert.equal((await readyResponse.json()).status, "ready");
});

test("builds 24 rolling hourly buckets for the exact last 24 hours", () => {
  const now = new Date("2026-12-12T12:30:00.000Z");
  const cutoff = now.getTime() - 24 * 60 * 60 * 1000;
  const events = [
    { joined_at: new Date(cutoff - 1).toISOString() },
    { joined_at: new Date(cutoff).toISOString() },
    { joined_at: new Date(cutoff + 60 * 60 * 1000).toISOString() },
    { joined_at: now.toISOString() },
    { joined_at: new Date(now.getTime() + 1).toISOString() },
    { joined_at: "not-a-date" },
  ];

  const result = buildHourlyBuckets(events, now);

  assert.equal(result.hourlyBuckets.length, 24);
  assert.equal(result.joinsLast24h, 3);
  assert.equal(result.hourlyBuckets[0].count, 1);
  assert.equal(result.hourlyBuckets[1].count, 1);
  assert.equal(result.hourlyBuckets[23].count, 1);
  assert.equal(
    result.hourlyBuckets.reduce((total, bucket) => total + bucket.count, 0),
    result.joinsLast24h,
  );
});

test("settings updates preserve the backup Admin DM unless explicitly changed", async (context) => {
  const tenant = {
    tenantId: "444444444444444444",
    ignoreBots: true,
    monitorDestinationServer: false,
    adminDmUserId: "555555555555555555",
  };
  let lastPatch = null;
  const store = {
    getTenant: async () => ({ ...tenant }),
    updateSettings: async (_tenantId, patch) => {
      lastPatch = patch;
      Object.assign(tenant, patch);
      return { ...tenant };
    },
  };
  const webAuth = {
    readSession: () => ({
      userId: tenant.tenantId,
      username: "tester",
      accessToken: "test-token",
    }),
  };
  const server = startHealthServer({
    port: 0,
    state: { supabaseReady: true, lastMemberJoinAt: null },
    store,
    webAuth,
  });
  context.after(
    () => new Promise((resolve) => server.close(() => resolve())),
  );

  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/me/settings`;

  const partialUpdate = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ignoreBots: false }),
  });
  assert.equal(partialUpdate.status, 200);
  assert.equal("adminDmUserId" in lastPatch, false);
  assert.equal(tenant.adminDmUserId, "555555555555555555");
  assert.equal(tenant.ignoreBots, false);

  const explicitClear = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ adminDmUserId: "" }),
  });
  assert.equal(explicitClear.status, 200);
  assert.equal(lastPatch.adminDmUserId, null);
  assert.equal(tenant.adminDmUserId, null);
});
