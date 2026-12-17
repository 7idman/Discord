import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { EventEmitter } from "node:events";
import { startHealthServer } from "../src/healthServer.js";
import { createClientManager } from "../src/clientManager.js";
import { createWebAuth, parseCookies } from "../src/webAuth.js";
import { dashboardClientScript } from "../src/web/clientScript.js";

function createTestHarness() {
  const sentMessages = [];
  const tenants = new Map();
  const tenantTokens = new Map();
  const tenantServers = new Map();
  const eventsByTenant = new Map();

  const store = {
    getTenant: async (tenantId) => tenants.get(tenantId) ?? null,
    upsertTenantProfile: async ({ tenantId, username, globalName, avatarUrl }) => {
      const existing = tenants.get(tenantId);
      const next = {
        tenantId,
        username: username || "unknown",
        globalName: globalName ?? null,
        avatarUrl: avatarUrl ?? null,
        destinationGuildId: existing?.destinationGuildId ?? null,
        destinationGuildName: existing?.destinationGuildName ?? null,
        destinationChannelId: existing?.destinationChannelId ?? null,
        destinationChannelName: existing?.destinationChannelName ?? null,
        adminDmUserId: existing?.adminDmUserId ?? null,
        maxSourceServers: existing?.maxSourceServers ?? 100,
        monitorDestinationServer: existing?.monitorDestinationServer ?? false,
        ignoreBots: existing?.ignoreBots ?? true,
        hasToken: Boolean(tenantTokens.get(tenantId)),
        tokenLast4: tenantTokens.get(tenantId)
          ? String(tenantTokens.get(tenantId)).slice(-4)
          : null,
        clientStatus: existing?.clientStatus ?? "offline",
        clientStatusMessage: existing?.clientStatusMessage ?? null,
        clientReadyAt: existing?.clientReadyAt ?? null,
        tokenUpdatedAt: existing?.tokenUpdatedAt ?? null,
      };
      tenants.set(tenantId, next);
      return next;
    },
    listTenantsWithTokens: async () => [],
    saveUserToken: async (tenantId, token) => {
      const existing = tenants.get(tenantId);
      tenantTokens.set(tenantId, token);
      const next = {
        ...existing,
        hasToken: true,
        tokenLast4: token.slice(-4),
        clientStatus: "connecting",
        clientStatusMessage: null,
        tokenUpdatedAt: new Date().toISOString(),
      };
      tenants.set(tenantId, next);
      return next;
    },
    clearUserToken: async (tenantId) => {
      const existing = tenants.get(tenantId);
      tenantTokens.delete(tenantId);
      const next = {
        ...existing,
        hasToken: false,
        tokenLast4: null,
        clientStatus: "offline",
        clientStatusMessage: null,
        clientReadyAt: null,
      };
      tenants.set(tenantId, next);
      return next;
    },
    setClientStatus: async (tenantId, status, message = null) => {
      const existing = tenants.get(tenantId);
      if (!existing) return;
      tenants.set(tenantId, {
        ...existing,
        clientStatus: status,
        clientStatusMessage: message,
        clientReadyAt:
          status === "ready" ? new Date().toISOString() : existing.clientReadyAt,
      });
    },
    setDestination: async (tenantId, dest) => {
      const existing = tenants.get(tenantId);
      const next = {
        ...existing,
        destinationGuildId: dest.destinationGuildId ?? null,
        destinationGuildName: dest.destinationGuildName ?? null,
        destinationChannelId: dest.destinationChannelId ?? null,
        destinationChannelName: dest.destinationChannelName ?? null,
        adminDmUserId:
          dest.adminDmUserId !== undefined
            ? dest.adminDmUserId
            : existing.adminDmUserId,
      };
      tenants.set(tenantId, next);
      return next;
    },
    updateSettings: async (tenantId, patch) => {
      const existing = tenants.get(tenantId);
      const next = { ...existing, ...patch };
      tenants.set(tenantId, next);
      return next;
    },
    getServers: async (tenantId) => [...(tenantServers.get(tenantId)?.values() ?? [])],
    addServer: async (tenantId, { guildId, guildName }) => {
      if (!tenantServers.has(tenantId)) tenantServers.set(tenantId, new Map());
      const item = {
        guildId,
        guild_id: guildId,
        guildName,
        guild_name: guildName,
        addedAt: new Date().toISOString(),
      };
      tenantServers.get(tenantId).set(guildId, item);
      return item;
    },
    removeServer: async (tenantId, guildId) => {
      tenantServers.get(tenantId)?.delete(guildId);
    },
    listEvents: async (tenantId) => eventsByTenant.get(tenantId) ?? [],
    appendEvent: async (tenantId, event) => {
      if (!eventsByTenant.has(tenantId)) eventsByTenant.set(tenantId, []);
      const row = { ...event };
      eventsByTenant.get(tenantId).unshift(row);
      return row;
    },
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

  const clientManager = createClientManager({
    store,
    readyGraceMs: 50,
    onStatusChange: (tenantId, status, message) =>
      store.setClientStatus(tenantId, status, message),
    clientFactory: async () => {
      const client = new EventEmitter();
      client.user = { id: "444444444444444444", tag: "AliceSelf#0001" };
      client.guilds = {
        cache: new Map([
          [sourceGuild.id, sourceGuild],
          [destGuild.id, destGuild],
        ]),
      };
      client.channels = {
        fetch: async (id) => (id === destChannel.id ? destChannel : null),
      };
      client.users = { fetch: async () => null };
      client.login = async (token) => {
        if (token.startsWith("bad-")) {
          throw new Error("An invalid token was provided.");
        }
        client.emit("ready");
      };
      client.destroy = () => {};
      return client;
    },
  });

  const config = {
    discordApplicationId: "999999999999999999",
    discordClientSecret: "secret-abc",
    sessionSecret: "test-session-secret-000111222333",
    maxSourceServers: 100,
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

  return {
    config,
    store,
    clientManager,
    webAuth,
    sentMessages,
    eventsByTenant,
    tenantTokens,
  };
}

test("dashboard CSS wraps server rows cleanly without horizontal overflow", async () => {
  const { CSS } = await import("../src/web/layout.js");
  assert.match(CSS, /\.server-list\{[^}]*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(CSS, /\.server-row\{[^}]*flex-wrap:wrap/);
  assert.match(CSS, /\.server-name span\{[^}]*overflow-wrap:anywhere/);
  assert.match(CSS, /\.cols-main,\.cols-2\{grid-template-columns:minmax\(0,1fr\)\}/);
});

test("dashboard browser script parses cleanly with valid JS syntax", () => {
  assert.doesNotThrow(() => new Function(dashboardClientScript()));
});

test("multi-tenant token saving, client connection, isolation, and destination/server routing work end-to-end", async (context) => {
  const harness = createTestHarness();
  const state = {
    supabaseReady: true,
    lastMemberJoinAt: null,
  };

  const server = startHealthServer({
    port: 0,
    state,
    config: harness.config,
    store: harness.store,
    webAuth: harness.webAuth,
    clientManager: harness.clientManager,
  });
  context.after(async () => {
    await harness.clientManager.destroyAll();
    await new Promise((resolve) => server.close(() => resolve()));
  });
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

  // Beginner guide includes the step-by-step Discord user token instructions.
  const guide = await fetch(`${baseUrl}/guide`);
  assert.equal(guide.status, 200);
  const guideHtml = await guide.text();
  assert.match(guideHtml, /How to find your Discord user token/);

  // Unauthenticated /api/me returns 401.
  const unauthApi = await fetch(`${baseUrl}/api/me`);
  assert.equal(unauthApi.status, 401);

  await harness.store.upsertTenantProfile({
    tenantId: "444444444444444444",
    username: "alice",
    globalName: "Alice",
  });
  await harness.store.upsertTenantProfile({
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

  // Dashboard renders for Alice including token form.
  const dash = await fetch(`${baseUrl}/dashboard`, {
    headers: { Cookie: aliceCookiePair },
  });
  assert.equal(dash.status, 200);
  const dashHtml = await dash.text();
  assert.match(dashHtml, /id="tokenForm"/);
  assert.match(dashHtml, /id="discordUserToken"/);
  assert.match(dashHtml, /Monitored Source Servers/);
  assert.match(dashHtml, /Destination Private Channel/);

  // Rejects invalid short token.
  const shortTokenRes = await fetch(`${baseUrl}/api/me/token`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ token: "too-short" }),
  });
  assert.equal(shortTokenRes.status, 400);

  // Alice saves a valid token and connects her isolated client.
  const saveTokenRes = await fetch(`${baseUrl}/api/me/token`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ token: "alice-valid-discord-user-token-9876" }),
  });
  assert.equal(saveTokenRes.status, 200);
  const saveTokenJson = await saveTokenRes.json();
  assert.equal(saveTokenJson.ok, true);
  assert.equal(saveTokenJson.hasToken, true);
  assert.equal(saveTokenJson.tokenLast4, "9876");
  assert.equal(saveTokenJson.clientStatus, "ready");
  assert.equal(saveTokenJson.botOnline, true);
  assert.equal(saveTokenJson.botTag, "AliceSelf#0001");
  assert.equal(
    harness.tenantTokens.get("444444444444444444"),
    "alice-valid-discord-user-token-9876",
  );
  // Raw token is never returned to browser.
  assert.equal(JSON.stringify(saveTokenJson).includes("alice-valid-discord"), false);

  // Alice lists guilds and channels from her connected client.
  const serversRes = await fetch(`${baseUrl}/api/me/servers`, {
    headers: { Cookie: aliceCookiePair },
  });
  assert.equal(serversRes.status, 200);
  const serversJson = await serversRes.json();
  assert.equal(serversJson.destinationCandidates.length, 2);
  assert.equal(serversJson.availableToMonitor.length, 2);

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
  const saveDestJson = await saveDest.json();
  assert.equal(saveDestJson.tenant.destinationGuildName, "Admins Server");
  assert.equal(saveDestJson.tenant.destinationChannelName, "admins-private");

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

  // Tenant isolation check: Bob sees 0 monitored servers, no token, and 0 events from Alice.
  const bobMe = await fetch(`${baseUrl}/api/me`, {
    headers: { Cookie: bobCookiePair },
  });
  const bobMeJson = await bobMe.json();
  assert.equal(bobMeJson.hasToken, false);
  assert.equal(bobMeJson.botOnline, false);
  assert.equal(bobMeJson.tenant.monitoredServers.length, 0);
  assert.equal(bobMeJson.tenant.destinationChannelId, null);

  const bobEvents = await fetch(`${baseUrl}/api/me/events`, {
    headers: { Cookie: bobCookiePair },
  });
  assert.equal((await bobEvents.json()).events.length, 0);

  const aliceEvents = await fetch(`${baseUrl}/api/me/events`, {
    headers: { Cookie: aliceCookiePair },
  });
  assert.equal((await aliceEvents.json()).events.length, 2);

  // Alice clears her token and stops her client.
  const clearTokenRes = await fetch(`${baseUrl}/api/me/token`, {
    method: "POST",
    headers: {
      Cookie: aliceCookiePair,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ clear: true }),
  });
  assert.equal(clearTokenRes.status, 200);
  const clearJson = await clearTokenRes.json();
  assert.equal(clearJson.hasToken, false);
  assert.equal(clearJson.clientStatus, "offline");
  assert.equal(harness.tenantTokens.has("444444444444444444"), false);
  assert.equal(harness.clientManager.getClient("444444444444444444"), null);
});

test("excludes voice channels, validates v13 isText() channels in /destination, and clamps non-numeric event limits", async (context) => {
  const harness = createTestHarness();
  let capturedListLimit = null;
  const origListEvents = harness.store.listEvents;
  harness.store.listEvents = async (tenantId, opts) => {
    capturedListLimit = opts?.limit ?? null;
    return origListEvents(tenantId, opts);
  };

  const voiceChannel = {
    id: "333333333333333340",
    name: "General Voice",
    guildId: "222222222222222222",
    type: "GUILD_VOICE",
    rawPosition: 0,
    isText: () => true,
    isVoice: () => true,
    send: async () => {},
  };
  const v13TextChannel = {
    id: "333333333333333341",
    name: "v13-admin-thread",
    guildId: "222222222222222222",
    type: "GUILD_NEWS_THREAD",
    rawPosition: 1,
    isText: () => true,
    isVoice: () => false,
    send: async () => {},
  };

  const customClientManager = createClientManager({
    store: harness.store,
    readyGraceMs: 20,
    clientFactory: async () => {
      const c = new EventEmitter();
      c.user = { id: "444444444444444444", tag: "AliceV13#0001" };
      const guild = {
        id: "222222222222222222",
        name: "Ops Guild",
        channels: {
          cache: new Map([
            [voiceChannel.id, voiceChannel],
            [v13TextChannel.id, v13TextChannel],
          ]),
        },
      };
      c.guilds = { cache: new Map([[guild.id, guild]]) };
      c.channels = {
        fetch: async (id) =>
          id === voiceChannel.id
            ? voiceChannel
            : id === v13TextChannel.id
              ? v13TextChannel
              : null,
      };
      c.login = async () => c.emit("ready");
      c.destroy = () => {};
      return c;
    },
  });

  await harness.store.upsertTenantProfile({
    tenantId: "444444444444444444",
    username: "alice",
    globalName: "Alice",
  });
  await customClientManager.startClient(
    "444444444444444444",
    "alice-valid-discord-user-token-9876",
  );

  const server = startHealthServer({
    port: 0,
    state: { supabaseReady: true },
    config: harness.config,
    store: harness.store,
    webAuth: harness.webAuth,
    clientManager: customClientManager,
  });
  context.after(async () => {
    await customClientManager.destroyAll();
    await new Promise((resolve) => server.close(() => resolve()));
  });
  await once(server, "listening");

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const cookieHeader = harness.webAuth.createSessionCookie(
    { userId: "444444444444444444", username: "alice", accessToken: "tok" },
    { headers: { host: `127.0.0.1:${port}` } },
  ).cookieHeader;
  const cookiePair = cookieHeader.split(";")[0];

  const channelsRes = await fetch(
    `${baseUrl}/api/me/guilds/222222222222222222/channels`,
    { headers: { Cookie: cookiePair } },
  );
  assert.equal(channelsRes.status, 200);
  const { channels } = await channelsRes.json();
  assert.equal(channels.length, 1);
  assert.equal(channels[0].id, v13TextChannel.id);
  assert.equal(channels[0].typeLabel, "Announcement thread");

  // Voice channel cannot be set as destination even though isText() is true in selfbot v13.
  const badDest = await fetch(`${baseUrl}/api/me/destination`, {
    method: "POST",
    headers: { Cookie: cookiePair, "Content-Type": "application/json" },
    body: JSON.stringify({
      destinationGuildId: "222222222222222222",
      destinationChannelId: voiceChannel.id,
    }),
  });
  assert.equal(badDest.status, 400);

  // Valid v13 announcement thread succeeds.
  const goodDest = await fetch(`${baseUrl}/api/me/destination`, {
    method: "POST",
    headers: { Cookie: cookiePair, "Content-Type": "application/json" },
    body: JSON.stringify({
      destinationGuildId: "222222222222222222",
      destinationChannelId: v13TextChannel.id,
    }),
  });
  assert.equal(goodDest.status, 200);

  // Malformed ?limit=abc falls back cleanly to 50 instead of NaN.
  const evRes = await fetch(`${baseUrl}/api/me/events?limit=abc`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(evRes.status, 200);
  assert.equal(capturedListLimit, 50);

  // Secure HTTPS clearSessionCookies clears both __Host- and fallback non-Host cookies.
  const clearHttps = harness.webAuth.clearSessionCookies({
    headers: { "x-forwarded-proto": "https" },
  });
  assert.ok(clearHttps.some((c) => c.startsWith("__Host-dj_session=")));
  assert.ok(clearHttps.some((c) => c.startsWith("dj_session=")));
});
