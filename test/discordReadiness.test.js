import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Events } from "discord.js";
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
  client.emit(Events.ShardReady, 0);
  assert.equal(state.discordReady, false);
  client.emit(Events.ClientReady, client);
  assert.equal(state.discordReady, true);
});

test("reports not ready during reconnect and recovers on session resume", () => {
  const { client, state } = setup();
  client.emit(Events.ClientReady, client);
  client.emit(Events.ShardReconnecting, 0);
  assert.equal(state.discordReady, false);
  client.emit(Events.ShardResume, 0, 3);
  assert.equal(state.discordReady, true);
});

test("waits for every unavailable shard to recover", () => {
  const { client, state } = setup();
  client.emit(Events.ClientReady, client);
  client.emit(Events.ShardDisconnect, { code: 1006 }, 0);
  client.emit(Events.ShardReconnecting, 1);
  client.emit(Events.ShardResume, 1, 0);
  assert.equal(state.discordReady, false);
  client.emit(Events.ShardReady, 0);
  assert.equal(state.discordReady, true);
});
