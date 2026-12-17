import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createClientManager } from "../src/clientManager.js";
import { startHealthServer } from "../src/healthServer.js";
import { createWebAuth } from "../src/webAuth.js";
import { adminClientScript } from "../src/web/adminClientScript.js";

test("admin console browser script parses cleanly with valid JS syntax", () => {
  assert.doesNotThrow(() => new Function(adminClientScript()));
});

test("admin console enforces operator ACL, returns fleet metrics & diagnostics, and supports tenant reconnect/disconnect", async (context) => {
  const adminId = "444444444444444444";
  const nonAdminId = "555555555555555555";
  const secretToken = "super-secret-tenant-user-token-9999";

  const tenants = new Map([
    [
      adminId,
      {
        tenantId: adminId,
        username: "alice_op",
        globalName: "Alice Operator",
        avatarUrl: null,
        destinationGuildId: "222222222222222222",
        destinationGuildName: "Ops HQ",
        destinationChannelId: "333333333333333333",
        destinationChannelName: "join-alerts",
        adminDmUserId: null,
        maxSourceServers: 100,
        monitorDestinationServer: false,
        ignoreBots: true,
        hasToken: true,
        tokenLast4: "9999",
        clientStatus: "offline",
        clientStatusMessage: null,
        clientReadyAt: null,
        tokenUpdatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    [
      nonAdminId,
      {
        tenantId: nonAdminId,
        username: "bob_user",
        globalName: "Bob",
        avatarUrl: null,
        destinationGuildId: null,
        destinationGuildName: null,
        destinationChannelId: null,
        destinationChannelName: null,
        adminDmUserId: null,
        maxSourceServers: 100,
        monitorDestinationServer: false,
        ignoreBots: true,
        hasToken: false,
        tokenLast4: null,
        clientStatus: "offline",
        clientStatusMessage: null,
        clientReadyAt: null,
        tokenUpdatedAt: null,
        updatedAt: new Date().toISOString(),
      },
    ],
  ]);

  const tenantServers = new Map([
    [
      adminId,
      [
        {
          guildId: "111111111111111111",
          guildName: "Community A",
          addedAt: new Date().toISOString(),
        },
        {
          guildId: "777777777777777777",
          guildName: "Missing Guild",
          addedAt: new Date().toISOString(),
        },
      ],
    ],
    [nonAdminId, []],
  ]);

  const events = [
    {
      event_id: "ev-1",
      tenant_id: adminId,
      guild_id: "111111111111111111",
      guild_name: "Community A",
      user_id: "888888888888888888",
      username: "joiner1",
      display_name: "Joiner 1",
      is_admin: false,
      is_guild_owner: false,
      joined_at: new Date().toISOString(),
      admin_channel_message_sent: true,
      admin_dm_sent: false,
      delivery_errors: [],
    },
    {
      event_id: "ev-2",
      tenant_id: adminId,
      guild_id: "111111111111111111",
      guild_name: "Community A",
      user_id: "888888888888888889",
      username: "joiner2",
      display_name: "Joiner 2",
      is_admin: true,
      is_guild_owner: false,
      joined_at: new Date().toISOString(),
      admin_channel_message_sent: false,
      admin_dm_sent: false,
      delivery_errors: [{ destination: "admin_log_channel", message: "Missing Permissions" }],
    },
  ];

  const store = {
    verifyConnection: async () => {},
    getTenant: async (id) => tenants.get(id) ?? null,
    getServers: async (id) => tenantServers.get(id) ?? [],
    listEvents: async (id) => events.filter((e) => e.tenant_id === id),
    listTenantsForAdmin: async () => [...tenants.values()],
    listAllServersForAdmin: async () => {
      const out = [];
      for (const [tid, list] of tenantServers.entries()) {
        for (const s of list) out.push({ tenantId: tid, ...s });
      }
      return out;
    },
    listRecentEventsForAdmin: async () => events,
    getTenantTokenForReconnect: async (id) =>
      id === adminId ? secretToken : null,
    setClientStatus: async (id, status, message = null) => {
      const t = tenants.get(id);
      if (t) {
        t.clientStatus = status;
        t.clientStatusMessage = message;
      }
    },
    deleteTenant: async (id) => {
      tenants.delete(id);
      tenantServers.delete(id);
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i].tenant_id === id) events.splice(i, 1);
      }
      return { deleted: true, tenantId: id };
    },
  };

  const destChannel = {
    id: "333333333333333333",
    name: "join-alerts",
    guildId: "222222222222222222",
    isTextBased: () => true,
    send: async () => {},
  };

  const clientManager = createClientManager({
    store,
    readyGraceMs: 30,
    onStatusChange: (id, status, message) => store.setClientStatus(id, status, message),
    clientFactory: async () => {
      const c = new EventEmitter();
      c.user = { id: adminId, tag: "AliceSelf#0001" };
      c.ws = { ping: 42 };
      c.guilds = {
        cache: new Map([
          ["111111111111111111", { id: "111111111111111111", name: "Community A" }],
          ["222222222222222222", { id: "222222222222222222", name: "Ops HQ" }],
        ]),
      };
      c.channels = {
        fetch: async (id) => (id === destChannel.id ? destChannel : null),
      };
      c.login = async () => {
        c.emit("ready");
      };
      c.destroy = () => {};
      return c;
    },
  });

  await clientManager.startClient(adminId, secretToken);

  const config = {
    discordApplicationId: "999999999999999999",
    discordClientSecret: "secret-abc",
    sessionSecret: "test-session-secret-000111222333",
    publicBaseUrl: "https://joinwatch.example.com",
    maxSourceServers: 100,
    adminUserIds: [adminId],
    port: 0,
  };

  const webAuth = createWebAuth({ config });
  const state = { supabaseReady: true, lastMemberJoinAt: events[0].joined_at };
  const server = startHealthServer({
    port: 0,
    state,
    config,
    store,
    webAuth,
    clientManager,
  });
  context.after(async () => {
    await clientManager.destroyAll();
    await new Promise((resolve) => server.close(() => resolve()));
  });

  await once(server, "listening");
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const makeCookie = (uid, username) => {
    const header = webAuth.createSessionCookie(
      { userId: uid, username, accessToken: "tok" },
      { headers: { host: `127.0.0.1:${port}` } },
    ).cookieHeader;
    return header.split(";")[0];
  };
  const adminCookie = makeCookie(adminId, "alice_op");
  const userCookie = makeCookie(nonAdminId, "bob_user");

  // Unauthenticated /api/admin/overview -> 401; /admin -> redirect.
  assert.equal((await fetch(`${baseUrl}/api/admin/overview`)).status, 401);
  const unauthPage = await fetch(`${baseUrl}/admin`, { redirect: "manual" });
  assert.equal(unauthPage.status, 302);

  // Non-admin user gets 403 across admin UI and endpoints, and no Admin link on /dashboard.
  const forbiddenPage = await fetch(`${baseUrl}/admin`, {
    headers: { Cookie: userCookie },
  });
  assert.equal(forbiddenPage.status, 403);
  const forbiddenHtml = await forbiddenPage.text();
  assert.equal(forbiddenHtml.includes(nonAdminId), false);
  assert.equal(forbiddenHtml.includes("ADMIN_USER_ID"), false);
  assert.equal(
    (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: userCookie } })).status,
    403,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/admin/diagnostics`, {
        method: "POST",
        headers: { Cookie: userCookie, "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  const userDash = await (
    await fetch(`${baseUrl}/dashboard`, { headers: { Cookie: userCookie } })
  ).text();
  assert.equal(userDash.includes('href="/admin"'), false);

  // Admin sees Admin link on /dashboard and can open /admin.
  const adminDash = await (
    await fetch(`${baseUrl}/dashboard`, { headers: { Cookie: adminCookie } })
  ).text();
  assert.equal(adminDash.includes('href="/admin"'), true);

  const adminPage = await fetch(`${baseUrl}/admin`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(adminPage.status, 200);
  const adminHtml = await adminPage.text();
  assert.match(adminHtml, /id="adminTenantsTable"/);
  assert.match(adminHtml, /id="runDiagBtn"/);
  assert.match(adminHtml, /id="tenantInspector"/);

  // Overview returns fleet metrics & telemetry without leaking raw token.
  const overviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Cookie: adminCookie },
  });
  assert.equal(overviewRes.status, 200);
  const overview = await overviewRes.json();
  assert.equal(overview.metrics.totalTenants, 2);
  assert.equal(overview.metrics.tenantsWithToken, 1);
  assert.equal(overview.metrics.clientsReady, 1);
  assert.equal(overview.metrics.totalMonitoredServers, 2);
  assert.equal(overview.metrics.deliverySuccessCount, 1);
  assert.equal(overview.metrics.deliveryFailureCount, 1);
  assert.equal(overview.metrics.deliverySuccessRate, 50);
  assert.equal(overview.tenants[0].wsPingMs, 42);
  assert.equal(JSON.stringify(overview).includes(secretToken), false);

  // Cross-site Fetch Metadata blocked on admin POST.
  const crossSite = await fetch(`${baseUrl}/api/admin/diagnostics`, {
    method: "POST",
    headers: {
      Cookie: adminCookie,
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "cross-site",
    },
    body: "{}",
  });
  assert.equal(crossSite.status, 403);

  // Diagnostics probe reports Supabase pass and flags missing guild reachability.
  const diagRes = await fetch(`${baseUrl}/api/admin/diagnostics`, {
    method: "POST",
    headers: { Cookie: adminCookie, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(diagRes.status, 200);
  const diag = await diagRes.json();
  assert.equal(diag.overallStatus, "warn");
  assert.equal(diag.checks.find((c) => c.id === "supabase").status, "pass");
  assert.equal(diag.checks.find((c) => c.id === "routing").status, "warn");
  assert.ok(diag.tenantIssues.some((i) => i.issue.includes("Missing Guild")));

  // Single-tenant diagnostics inspector checks destination & monitored server reachability.
  const inspectRes = await fetch(
    `${baseUrl}/api/admin/tenants/${adminId}/diagnostics`,
    { headers: { Cookie: adminCookie } },
  );
  assert.equal(inspectRes.status, 200);
  const inspected = await inspectRes.json();
  assert.equal(inspected.destinationCheck.status, "ok");
  assert.equal(inspected.serverChecks[0].reachable, true);
  assert.equal(inspected.serverChecks[1].reachable, false);
  assert.equal(inspected.recentErrors.length, 1);

  // Admin can disconnect and reconnect a tenant's runtime client.
  const discRes = await fetch(
    `${baseUrl}/api/admin/tenants/${adminId}/disconnect`,
    {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(discRes.status, 200);
  assert.equal(clientManager.getClient(adminId), null);

  const reconnRes = await fetch(
    `${baseUrl}/api/admin/tenants/${adminId}/reconnect`,
    {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(reconnRes.status, 200);
  const reconnJson = await reconnRes.json();
  assert.equal(reconnJson.ok, true);
  assert.equal(reconnJson.clientStatus, "ready");
  assert.equal(JSON.stringify(reconnJson).includes(secretToken), false);

  // Active connections list shows both Alice and Bob online after visiting /dashboard.
  const overviewWithActive = await (
    await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: adminCookie },
    })
  ).json();
  assert.equal(overviewWithActive.metrics.onlineUsersCount, 2);
  assert.equal(overviewWithActive.metrics.activeConnectionsCount, 2);
  assert.ok(
    overviewWithActive.activeConnections.some((c) => c.userId === nonAdminId && c.webOnline),
  );

  // Admin cannot kick or remove themselves.
  assert.equal(
    (
      await fetch(`${baseUrl}/api/admin/tenants/${adminId}/kick`, {
        method: "POST",
        headers: { Cookie: adminCookie, "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/api/admin/tenants/${adminId}`, {
        method: "DELETE",
        headers: { Cookie: adminCookie },
      })
    ).status,
    400,
  );

  // Admin kicks Bob -> Bob's active cookie is immediately revoked (401) and Bob leaves activeConnections.
  const kickRes = await fetch(
    `${baseUrl}/api/admin/tenants/${nonAdminId}/kick`,
    {
      method: "POST",
      headers: { Cookie: adminCookie, "Content-Type": "application/json" },
      body: "{}",
    },
  );
  assert.equal(kickRes.status, 200);
  assert.equal((await kickRes.json()).kicked, nonAdminId);
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: { Cookie: userCookie } })).status,
    401,
  );

  const afterKickOverview = await (
    await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: adminCookie },
    })
  ).json();
  assert.equal(afterKickOverview.metrics.onlineUsersCount, 1);
  assert.equal(
    afterKickOverview.activeConnections.some((c) => c.userId === nonAdminId),
    false,
  );

  // Admin permanently removes Bob -> tenant & servers deleted and revoked cookie cannot resurrect row.
  const removeRes = await fetch(
    `${baseUrl}/api/admin/tenants/${nonAdminId}`,
    {
      method: "DELETE",
      headers: { Cookie: adminCookie },
    },
  );
  assert.equal(removeRes.status, 200);
  assert.equal((await removeRes.json()).removed, nonAdminId);
  assert.equal(tenants.has(nonAdminId), false);
  assert.equal(
    (await fetch(`${baseUrl}/api/me`, { headers: { Cookie: userCookie } })).status,
    401,
  );
  assert.equal(tenants.has(nonAdminId), false);
});
