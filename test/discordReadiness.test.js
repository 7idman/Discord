import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { trackDiscordReadiness } from "../src/discordReadiness.js";

function setup() {
  const client = new EventEmitter();
  const state = {};
  trackDiscordReadiness(client, state);
  return { client, state };
}

test("waits for the client to finish starting before reporting ready", () => {
  const { client, state } = setup();
  assert.equal(state.discordReady, false);
  client.emit("shardReady", 0);
  assert.equal(state.discordReady, false);
  client.emit("ready", client);
  assert.equal(state.discordReady, true);
});

test("reports not ready during reconnect and recovers on session resume", () => {
  const { client, state } = setup();
  client.emit("ready", client);
  client.emit("shardReconnecting", 0);
  assert.equal(state.discordReady, false);
  client.emit("shardResume", 0, 3);
  assert.equal(state.discordReady, true);
});

test("waits for every unavailable shard to recover", () => {
  const { client, state } = setup();
  client.emit("ready", client);
  client.emit("shardDisconnect", { code: 1006 }, 0);
  client.emit("shardReconnecting", 1);
  client.emit("shardResume", 1, 0);
  assert.equal(state.discordReady, false);
  client.emit("shardReady", 0);
  assert.equal(state.discordReady, true);
});
