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

test("checks tables, inserts member joins, and manages global settings & monitored servers", async (context) => {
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
  const sampleServer = {
    guild_id: "111111111111111111",
    guild_name: "Source Server",
    added_at: "2026-12-07T00:00:00Z",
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

    if (request.url.startsWith("/rest/v1/discord_bot_settings")) {
      if (request.method === "GET") {
        const isSingle = request.headers.accept?.includes(
          "application/vnd.pgrst.object+json",
        );
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify(isSingle ? sampleSetting : [sampleSetting]),
        );
        return;
      }

      if (request.method === "POST") {
        response.writeHead(201, { "Content-Type": "application/json" });
        response.end(JSON.stringify(sampleSetting));
        return;
      }

      response.writeHead(204);
      response.end();
      return;
    }

    if (request.url.startsWith("/rest/v1/discord_monitored_servers")) {
      response.writeHead(request.method === "POST" ? 201 : 200, {
        "Content-Type": "application/json",
      });
      response.end(
        request.method === "DELETE" ? "" : JSON.stringify([sampleServer]),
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
  const row = {
    event_id: "86f92e4e-9e52-42b7-bce6-0fda55740fe3",
    guild_id: "123456789012345678",
  };

  await logger.verifyConnection();
  await logger.logMemberJoin(row);
  const setting = await logger.getGlobalDestination();
  const savedSetting = await logger.saveGlobalDestination({
    destinationGuildId: sampleSetting.destination_guild_id,
    destinationGuildName: sampleSetting.destination_guild_name,
    destinationChannelId: sampleSetting.destination_channel_id,
    destinationChannelName: sampleSetting.destination_channel_name,
    adminUserId: sampleSetting.admin_user_id,
    updatedByUserId: sampleSetting.updated_by_user_id,
  });
  await logger.clearGlobalDestination();
  const servers = await logger.listMonitoredServers();
  const upsertedServers = await logger.upsertMonitoredServers([
    { guildId: sampleServer.guild_id, guildName: sampleServer.guild_name },
  ]);
  await logger.deleteMonitoredServers([sampleServer.guild_id]);

  assert.equal(setting.destinationChannelId, sampleSetting.destination_channel_id);
  assert.equal(savedSetting.destinationGuildId, sampleSetting.destination_guild_id);
  assert.equal(servers.length, 1);
  assert.equal(servers[0].guildId, sampleServer.guild_id);
  assert.equal(upsertedServers.length, 1);

  assert.match(requests[0].url, /^\/rest\/v1\/discord_member_events/);
  assert.match(requests[1].url, /^\/rest\/v1\/discord_bot_settings/);
  assert.match(requests[2].url, /^\/rest\/v1\/discord_monitored_servers/);

  for (const request of requests) {
    assert.equal(request.apiKey, "server-only-test-key");
    assert.equal(request.authorization, "Bearer server-only-test-key");
  }
});
