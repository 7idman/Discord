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

test("checks and inserts through Supabase REST with the server key", async (context) => {
  const requests = [];
  const server = createServer(async (request, response) => {
    requests.push({
      method: request.method,
      url: request.url,
      apiKey: request.headers.apikey,
      authorization: request.headers.authorization,
      body: await readBody(request),
    });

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

  assert.equal(requests.length, 2);
  assert.equal(requests[0].method, "GET");
  assert.match(requests[0].url, /^\/rest\/v1\/discord_member_events/);
  assert.equal(requests[1].method, "POST");
  assert.deepEqual(JSON.parse(requests[1].body), row);

  for (const request of requests) {
    assert.equal(request.apiKey, "server-only-test-key");
    assert.equal(request.authorization, "Bearer server-only-test-key");
  }
});
