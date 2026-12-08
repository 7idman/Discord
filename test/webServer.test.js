import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { startHealthServer } from "../src/healthServer.js";
import { createRouteStore } from "../src/routeStore.js";
import { createWebAuth, parseCookies } from "../src/webAuth.js";
import { dashboardClientScript } from "../src/web/clientScript.js";

function createTestHarness() {
  const sentMessages = [];
  const tenants = new Map();
  const tenantServers = new Map();
  const eventsByTenant = new Map();

  const database = {
    getGlobalDestination: async () => null,
    listMonitoredServers: async () => [],
    listTenants: async () => [...tenants.values()],
    upsertTenant: async (t) => {
      tenants.set(t.tenantId, t);
      return t;
    },
    listAllTenantServers: async () => [...tenantServers.values()],
    upsertTenantServer: async (s) => {
      tenantServers.set(`${s.tenantId}:${s.guildId}`, s);
      return s;
    },
    deleteTenantServer: async ({ tenantId, guildId }) => {
      tenantServers.delete(`${tenantId}:${guildId}`);
    },
    listMemberEventsForTenant: async (tenantId) =>
      eventsByTenant.get(tenantId) ?? [],
  };

  const destChannel = {
    id: "333333333333333333",
    name: "admins-private",
    guildId: "222222222222222222",
    type: 0,
    rawPosition: 1,
    isTextBased: () => true,
    isDMBased: () => false,
    send: async (msg) => {
      sentMessages.push(msg);
    },
  };

  const sourceGuild = {
    id: "111111111111111111",
    name: "Community A",
    ownerId: "888888888888888888",
    memberCount: 20,
    channels: { cache: new Map() },
    members: { cache: new Map(), fetch: async () => null },
  };
  const destGuild = {
    id: "222222222222222222",
    name: "Admins Server",
    ownerId: "888888888888888888",
    memberCount: 5,
    channels: { cache: new Map([[destChannel.id, destChannel]]) },
    members: { cache: new Map(), fetch: async () => null },
  };

  const client = {
    user: { id: "999999999999999999", tag: "JoinWatch#0001" },
    application: { id: "999999999999999999" },
    guilds: {
      cache: new Map([
        [sourceGuild.id, sourceGuild],
        [destGuild.id, destGuild],
      ]),
    },
    channels: {
      fetch: async (id) => (id === destChannel.id ? destChannel : null),
    },
    users: { fetch: async () => null },
  };

  const config = {
    discordApplicationId: "999999999999999999",
    discordClientSecret: "secret-abc",
    sessionSecret: "test-session-secret-000111222333",
    maxSourceServers: 40,
    port: 0,
  };

  const webAuth = createWebAuth({
    config,
    fetchImpl: async (url) => {
      if (url.endsWith("/users/@me/guilds")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { id: sourceGuild.id, name: sourceGuild.name, permissions: "0" },
            { id: destGuild.id, name: destGuild.name, permissions: "0" },
          ],
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const routeStore = createRouteStore({ database });

  return {
    config,
    client,
    webAuth,
    routeStore,
    database,
    sentMessages,
    eventsByTenant,
  };
}

test("dashboard browser script parses cleanly with valid JS syntax", () => {
  assert.doesNotThrow(() => new Function(dashboardClientScript()));
});

test("multi-tenant web UI serves Lights-MD layout, enforces tenant isolation, and saves destinations/servers", async (context) => {
  const harness = createTestHarness();
  const state = {
    discordReady: true,
    supabaseReady: true,
    lastMemberJoinAt: null,
  };

  const server = startHealthServer({
    port: 0,
    state,
    config: harness.config,
    client: harness.client,
    routeStore: harness.routeStore,
    database: harness.database,
    webAuth: harness.webAuth,
  });
  context.after(
    () => new Promise((resolve) => server.close(() => resolve())),
  );
  await once(server, "listening");

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  // Unauthenticated landing page works with strict CSP nonce.
  const landing = await fetch(`${baseUrl}/`);
  assert.equal(landing.status, 200);
  const landingHtml = await landing.text();
  assert.match(landingHtml, /Continue with Discord/);
  assert.match(
    landing.headers.get("content-security-policy"),
    /script-src 'nonce-/,
  );

  // Unauthenticated /api/me returns 401.
  const unauthApi = await fetch(`${baseUrl}/api/me`);
  assert.equal(unauthApi.status, 401);

  // Seed Alice and Bob as isolated tenants.
  await harness.routeStore.ensureTenant({
    tenantId: "444444444444444444",
    username: "alice",
    globalName: "Alice",
  });
  await harness.routeStore.ensureTenant({
    tenantId: "555555555555555555",
    username: "bob",
    globalName: "Bob",
  });
  harness.eventsByTenant.set("444444444444444444", [
    {
      event_id: "ev-alice",
      username: "new_joiner",
      display_name: "New Joiner",
      user_id: "777777777777777777",
      guild_id: "111111111111111111",
      guild_name: "Community A",
      is_admin: false,
      is_guild_owner: false,
      roles: [],
      joined_at: new Date().toISOString(),
      admin_channel_message_sent: true,
      admin_dm_sent: false,
      delivery_errors: [],
    },
  ]);

  const aliceCookie = harness.webAuth.createSessionCookie(
    {
      userId: "444444444444444444",
      username: "alice",
      globalName: "Alice",
      accessToken: "alice-token",
    },
    { headers: { host: `127.0.0.1:${address.port}` } },
  ).cookieHeader;
  const bobCookie = harness.webAuth.createSessionCookie(
    {
      userId: "555555555555555555",
      username: "bob",
      globalName: "Bob",
      accessToken: "bob-token",
    },
    { headers: { host: `127.0.0.1:${address.port}` } },
  ).cookieHeader;

  const aliceCookiePair = `dj_session=${encodeURIComponent(parseCookies(aliceCookie.split(";")[0]).dj_session)}`;
  const bobCookiePair = `dj_session=${encodeURIComponent(parseCookies(bobCookie.split(";")[0]).dj_session)}`;

  // Dashboard renders for Alice.
  const dash = await fetch(`${baseUrl}/dashboard`, {
    headers: { Cookie: aliceCookiePair },
  });
  assert.equal(dash.status, 200);
  const dashHtml = await dash.text();
  assert.match(dashHtml, /Monitored Source Servers/);
  assert.match(dashHtml, /Destination Private Channel/);

  // Alice can list channels for Admins Server without having ManageGuild.
  const channelsRes = await fetch(
    `${baseUrl}/api/me/guilds/222222222222222222/channels`,
    { headers: { Cookie: aliceCookiePair } },
  );
  assert.equal(channelsRes.status, 200);
  const channelsJson = await channelsRes.json();
  assert.equal(channelsJson.channels[0].id, "333333333333333333");

  // Fetch Metadata blocks cross-site POST mutations.
  const crossSite = await fetch(`${baseUrl}/api/me/destination`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "cross-site",
    },
    body: JSON.stringify({
      destinationGuildId: "222222222222222222",
      destinationChannelId: "333333333333333333",
    }),
  });
  assert.equal(crossSite.status, 403);

  // Alice saves destination channel and adds Community A.
  const saveDest = await fetch(`${baseUrl}/api/me/destination`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      destinationGuildId: "222222222222222222",
      destinationChannelId: "333333333333333333",
    }),
  });
  assert.equal(saveDest.status, 200);

  const addServer = await fetch(`${baseUrl}/api/me/servers`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ guildId: "111111111111111111" }),
  });
  assert.equal(addServer.status, 200);
  assert.equal((await addServer.json()).status, "added");

  // Alice triggers a real test notification with @mention.
  const testAlert = await fetch(`${baseUrl}/api/me/test`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(testAlert.status, 200);
  assert.equal(harness.sentMessages.length, 1);
  assert.match(harness.sentMessages[0].content, /<@444444444444444444>/);

  // Tenant isolation check: Bob sees 0 monitored servers and 0 events from Alice.
  const bobMe = await fetch(`${baseUrl}/api/me`, {
    headers: { Cookie: bobCookiePair },
  });
  const bobMeJson = await bobMe.json();
  assert.equal(bobMeJson.tenant.monitoredServers.length, 0);
  assert.equal(bobMeJson.tenant.destinationChannelId, null);

  const bobEvents = await fetch(`${baseUrl}/api/me/events`, {
    headers: { Cookie: bobCookiePair },
  });
  assert.equal((await bobEvents.json()).events.length, 0);

  const aliceEvents = await fetch(`${baseUrl}/api/me/events`, {
    headers: { Cookie: aliceCookiePair },
  });
  assert.equal((await aliceEvents.json()).events.length, 1);
});
