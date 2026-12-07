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

test("checks tables, inserts member joins, and manages routes through Supabase REST", async (context) => {
  const requests = [];
  const sampleRouteRow = {
    route_id: "90f92e4e-9e52-42b7-bce6-0fda55740fe3",
    source_guild_id: "111111111111111111",
    source_guild_name: "Source Server",
    destination_guild_id: "222222222222222222",
    destination_guild_name: "Admins Server",
    destination_channel_id: "333333333333333333",
    destination_channel_name: "admins-private",
    admin_user_id: null,
    configured_by_user_id: "444444444444444444",
    enabled: true,
    created_at: "2026-12-07T00:00:00Z",
    updated_at: "2026-12-07T00:00:00Z",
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

    if (
      request.method === "GET" &&
      request.url.startsWith("/rest/v1/discord_notification_routes")
    ) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify([sampleRouteRow]));
      return;
    }

    if (
      request.method === "POST" &&
      request.url.startsWith("/rest/v1/discord_notification_routes")
    ) {
      response.writeHead(201, { "Content-Type": "application/json" });
      response.end(JSON.stringify(sampleRouteRow));
      return;
    }

    if (
      request.method === "DELETE" &&
      request.url.startsWith("/rest/v1/discord_notification_routes")
    ) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify([sampleRouteRow]));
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
  const row = {
    event_id: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    guild_id: "123456789012345678",
  };

  await logger.verifyConnection();
  await logger.logMemberJoin(row);
  const routes = await logger.listRoutes();
  const upserted = await logger.upsertRoute({
    routeId: sampleRouteRow.route_id,
    sourceGuildId: sampleRouteRow.source_guild_id,
    sourceGuildName: sampleRouteRow.source_guild_name,
    destinationGuildId: sampleRouteRow.destination_guild_id,
    destinationGuildName: sampleRouteRow.destination_guild_name,
    destinationChannelId: sampleRouteRow.destination_channel_id,
    destinationChannelName: sampleRouteRow.destination_channel_name,
    adminUserId: null,
    configuredByUserId: sampleRouteRow.configured_by_user_id,
  });
  const deleted = await logger.deleteRoute({
    sourceGuildId: sampleRouteRow.source_guild_id,
    destinationChannelId: sampleRouteRow.destination_channel_id,
  });

  assert.equal(routes.length, 1);
  assert.equal(routes[0].sourceGuildId, sampleRouteRow.source_guild_id);
  assert.equal(upserted.destinationChannelId, sampleRouteRow.destination_channel_id);
  assert.equal(deleted.length, 1);

  assert.equal(requests[0].method, "GET");
  assert.match(requests[0].url, /^\/rest\/v1\/discord_member_events/);
  assert.equal(requests[1].method, "GET");
  assert.match(requests[1].url, /^\/rest\/v1\/discord_notification_routes/);
  assert.equal(requests[2].method, "POST");
  assert.deepEqual(JSON.parse(requests[2].body), row);

  for (const request of requests) {
    assert.equal(request.apiKey, "server-only-test-key");
    assert.equal(request.authorization, "Bearer server-only-test-key");
  }
});
