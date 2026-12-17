import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createSupabaseLogger } from "../src/supabaseLogger.js";

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

test("checks all tables, inserts events, and manages global and multi-tenant data through Supabase REST", async (context) => {
  const requests = [];
  const sampleSetting = {
    setting_key: "global_destination",
    destination_guild_id: "222222222222222222",
    destination_guild_name: "Admins Server",
    destination_channel_id: "333333333333333333",
    destination_channel_name: "admins-private",
    admin_user_id: "444444444444444444",
    updated_by_user_id: "444444444444444444",
    updated_at: "2026-12-07T00:00:00Z",
  };
  const sampleTenant = {
    tenant_id: "444444444444444444",
    username: "alice",
    global_name: "Alice",
    avatar_url: "https://cdn.discordapp.com/avatar.png",
    destination_guild_id: "222222222222222222",
    destination_guild_name: "Admins Server",
    destination_channel_id: "333333333333333333",
    destination_channel_name: "admins-private",
    admin_dm_user_id: null,
    max_source_servers: 100,
    monitor_destination_server: false,
    ignore_bots: true,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
  };
  const sampleTenantServer = {
    tenant_id: "444444444444444444",
    guild_id: "111111111111111111",
    guild_name: "Source Server",
    added_at: "2026-12-08T00:00:00Z",
  };

  const server = createServer(async (request, response) => {
    const body = await readBody(request);
    requests.push({
      method: request.method,
      url: request.url,
      apiKey: request.headers.apikey,
      authorization: request.headers.authorization,
      accept: request.headers.accept,
      body,
    });

    const isSingle = request.headers.accept?.includes(
      "application/vnd.pgrst.object+json",
    );

    if (request.url.startsWith("/rest/v1/discord_bot_settings")) {
      if (request.method === "DELETE") {
        response.writeHead(204);
        response.end();
        return;
      }
      response.writeHead(request.method === "POST" ? 201 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify(isSingle ? sampleSetting : [sampleSetting]),
      );
      return;
    }

    if (request.url.startsWith("/rest/v1/discord_tenants")) {
      response.writeHead(request.method === "POST" ? 201 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify(isSingle ? sampleTenant : [sampleTenant]),
      );
      return;
    }

    if (request.url.startsWith("/rest/v1/discord_tenant_servers")) {
      if (request.method === "DELETE") {
        response.writeHead(204);
        response.end();
        return;
      }
      response.writeHead(request.method === "POST" ? 201 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        JSON.stringify(isSingle ? sampleTenantServer : [sampleTenantServer]),
      );
      return;
    }

    response.writeHead(request.method === "POST" ? 201 : 200, {
      "Content-Type": "application/json",
    });
    response.end(request.method === "POST" ? "" : "[]");
  });

  server.listen(0, "127.0.0.1");
  context.after(
    () => new Promise((resolve) => server.close(() => resolve())),
  );
  await once(server, "listening");

  const address = server.address();
  assert.ok(address && typeof address === "object");

  const logger = createSupabaseLogger({
    supabaseUrl: `http://127.0.0.1:${address.port}`,
    supabaseServiceRoleKey: "server-only-test-key",
  });

  await logger.verifyConnection();
  await logger.logMemberJoin({
    event_id: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    tenant_id: sampleTenant.tenant_id,
    guild_id: "111111111111111111",
  });

  const tenants = await logger.listTenants();
  const tenant = await logger.getTenant(sampleTenant.tenant_id);
  const savedTenant = await logger.upsertTenant({
    tenantId: sampleTenant.tenant_id,
    username: "alice",
  });
  const tenantServers = await logger.listAllTenantServers();
  const savedServer = await logger.upsertTenantServer({
    tenantId: sampleTenant.tenant_id,
    guildId: sampleTenantServer.guild_id,
    guildName: sampleTenantServer.guild_name,
  });
  await logger.deleteTenantServer({
    tenantId: sampleTenant.tenant_id,
    guildId: sampleTenantServer.guild_id,
  });
  const events = await logger.listMemberEventsForTenant(sampleTenant.tenant_id);

  assert.equal(tenants.length, 1);
  assert.equal(tenant.username, "alice");
  assert.equal(savedTenant.tenantId, sampleTenant.tenant_id);
  assert.equal(tenantServers.length, 1);
  assert.equal(savedServer.guildId, sampleTenantServer.guild_id);
  assert.ok(Array.isArray(events));

  assert.match(requests[0].url, /^\/rest\/v1\/discord_member_events/);
  assert.match(requests[1].url, /^\/rest\/v1\/discord_bot_settings/);
  assert.match(requests[2].url, /^\/rest\/v1\/discord_monitored_servers/);
  assert.match(requests[3].url, /^\/rest\/v1\/discord_tenants/);
  assert.match(requests[4].url, /^\/rest\/v1\/discord_tenant_servers/);
});
