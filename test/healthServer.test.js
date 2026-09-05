import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { startHealthServer } from "../src/healthServer.js";

test("reports liveness separately from dependency readiness", async (context) => {
  const state = {
    discordReady: false,
    supabaseReady: false,
    lastMemberJoinAt: null,
  };
  const server = startHealthServer({ port: 0, state });
  context.after(
    () => new Promise((resolve) => server.close(() => resolve())),
  );

  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const healthResponse = await fetch(`${baseUrl}/health`);
  assert.equal(healthResponse.status, 200);
  assert.deepEqual(await healthResponse.json(), {
    status: "ok",
    discordReady: false,
    supabaseReady: false,
    lastMemberJoinAt: null,
  });

  const notReadyResponse = await fetch(`${baseUrl}/ready`);
  assert.equal(notReadyResponse.status, 503);

  state.discordReady = true;
  state.supabaseReady = true;
  const readyResponse = await fetch(`${baseUrl}/ready`);
  assert.equal(readyResponse.status, 200);
  assert.equal((await readyResponse.json()).status, "ready");
});
