import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createTenantStore } from "../src/tenantStore.js";

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

test("tenantStore verifies token columns, saves/clears per-user tokens without leaking raw tokens, and records events", async (context) => {
  const rows = new Map();
  const servers = new Map();
  const events = [];
  const selectQueries = [];

  const server = createServer(async (request, response) => {
    const rawBody = await readBody(request);
    const body = rawBody ? JSON.parse(rawBody) : null;
    const url = new URL(request.url, "http://127.0.0.1");
    const isSingle = request.headers.accept?.includes(
      "application/vnd.pgrst.object+json",
    );

    if (request.method === "GET") {
      selectQueries.push(`${url.pathname}${url.search}`);
    }

    if (url.pathname === "/rest/v1/discord_tenants") {
      const tenantFilter = url.searchParams.get("tenant_id")?.replace(/^eq\./, "");
      if (request.method === "GET") {
        if (url.searchParams.get("discord_user_token") === "not.is.null") {
          const list = [...rows.values()].filter((r) => Boolean(r.discord_user_token));
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify(list));
          return;
        }
        const match = tenantFilter ? rows.get(tenantFilter) : [...rows.values()][0];
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(isSingle ? (match ?? null) : match ? [match] : []));
        return;
      }
      if (request.method === "POST") {
        const current = rows.get(body.tenant_id) ?? {
          tenant_id: body.tenant_id,
          username: "unknown",
          global_name: null,
          avatar_url: null,
          destination_guild_id: null,
          destination_guild_name: null,
          destination_channel_id: null,
          destination_channel_name: null,
          admin_dm_user_id: null,
          max_source_servers: 100,
          monitor_destination_server: false,
          ignore_bots: true,
          discord_user_token: null,
          token_updated_at: null,
          client_status: "offline",
          client_status_message: null,
          client_ready_at: null,
          created_at: new Date().toISOString(),
        };
        const merged = { ...current, ...body };
        rows.set(merged.tenant_id, merged);
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify(isSingle ? merged : [merged]));
        return;
      }
      if (request.method === "PATCH") {
        const current = rows.get(tenantFilter);
        const merged = { ...current, ...body };
        rows.set(tenantFilter, merged);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(isSingle ? merged : [merged]));
        return;
      }
      if (request.method === "DELETE") {
        rows.delete(tenantFilter);
        for (const key of [...servers.keys()]) {
          if (key.startsWith(`${tenantFilter}:`)) servers.delete(key);
        }
        response.writeHead(204);
        response.end();
        return;
      }
    }

    if (url.pathname === "/rest/v1/discord_tenant_servers") {
      if (request.method === "GET") {
        const tenantFilter = url.searchParams.get("tenant_id")?.replace(/^eq\./, "");
        const list = [...servers.values()].filter((s) => s.tenant_id === tenantFilter);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(list));
        return;
      }
      if (request.method === "POST") {
        servers.set(`${body.tenant_id}:${body.guild_id}`, body);
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify(isSingle ? body : [body]));
        return;
      }
    }

    if (url.pathname === "/rest/v1/discord_member_events") {
      if (request.method === "GET") {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(events));
        return;
      }
      if (request.method === "POST") {
        events.unshift(body);
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify(isSingle ? body : [body]));
        return;
      }
      if (request.method === "DELETE") {
        const tenantFilter = url.searchParams.get("tenant_id")?.replace(/^eq\./, "");
        for (let i = events.length - 1; i >= 0; i -= 1) {
          if (events[i].tenant_id === tenantFilter) events.splice(i, 1);
        }
        response.writeHead(204);
        response.end();
        return;
      }
    }

    response.writeHead(200, { "Content-Type": "application/json" });
    response.end("[]");
  });

  server.listen(0, "127.0.0.1");
  context.after(() => new Promise((resolve) => server.close(() => resolve())));
  await once(server, "listening");

  const address = server.address();
  const store = createTenantStore({
    supabaseUrl: `http://127.0.0.1:${address.port}`,
    supabaseServiceRoleKey: "service-role-test",
    maxSourceServers: 100,
  });

  await store.verifyConnection();
  assert.ok(selectQueries.some((q) => q.includes("discord_user_token")));

  await store.upsertTenantProfile({
    tenantId: "444444444444444444",
    username: "alice",
    globalName: "Alice",
  });

  const saved = await store.saveUserToken(
    "444444444444444444",
    '  "secret-discord-user-token-123456"  ',
  );
  assert.equal(saved.hasToken, true);
  assert.equal(saved.tokenLast4, "3456");
  assert.equal(saved.clientStatus, "connecting");
  assert.equal("discord_user_token" in saved, false);

  const rawRows = await store.listTenantsWithTokens();
  assert.equal(rawRows.length, 1);
  assert.equal(rawRows[0].discord_user_token, "secret-discord-user-token-123456");

  await store.setClientStatus("444444444444444444", "ready", "Connected as Alice#0001");
  const afterReady = await store.getTenant("444444444444444444");
  assert.equal(afterReady.clientStatus, "ready");
  assert.ok(afterReady.clientReadyAt);

  const appended = await store.appendEvent("444444444444444444", {
    guild_id: "111111111111111111",
    guild_name: "Test Guild",
    user_id: "777777777777777777",
    username: "newbie",
    is_admin: true,
    is_guild_owner: false,
    roles: ["Moderator"],
    admin_channel_message_sent: true,
  });
  assert.equal(appended.is_admin, true);
  assert.deepEqual(appended.roles, ["Moderator"]);
  assert.equal(appended.admin_channel_message_sent, true);

  const cleared = await store.clearUserToken("444444444444444444");
  assert.equal(cleared.hasToken, false);
  assert.equal(cleared.tokenLast4, null);
  assert.equal(cleared.clientStatus, "offline");
  assert.equal((await store.listTenantsWithTokens()).length, 0);

  const deleted = await store.deleteTenant("444444444444444444");
  assert.deepEqual(deleted, { deleted: true, tenantId: "444444444444444444" });
  assert.equal(await store.getTenant("444444444444444444"), null);
  assert.equal((await store.listRecentEventsForAdmin()).length, 0);
});
