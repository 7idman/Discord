import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";

const validEnv = {
  DISCORD_APPLICATION_ID: "123456789012345671",
  DISCORD_CLIENT_SECRET: "client-secret",
  PUBLIC_BASE_URL: "https://joinwatch.example.com/",
  SESSION_SECRET: "super-long-session-secret-value-123456",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  MAX_SOURCE_SERVERS: "100",
  MONITOR_DESTINATION_SERVER: "false",
  IGNORE_BOTS: "true",
  PORT: "3000",
  ADMIN_USER_IDS: "444444444444444444, 555555555555555555",
  ADMIN_USER_ID: "555555555555555555",
};

test("loads and normalizes a valid configuration", () => {
  const config = loadConfig(validEnv);

  assert.equal(config.discordApplicationId, validEnv.DISCORD_APPLICATION_ID);
  assert.equal(config.discordClientSecret, "client-secret");
  assert.equal(config.publicBaseUrl, "https://joinwatch.example.com");
  assert.equal(config.sessionSecret, validEnv.SESSION_SECRET);
  assert.equal(config.supabaseUrl, validEnv.SUPABASE_URL);
  assert.equal(config.supabaseServiceRoleKey, validEnv.SUPABASE_SERVICE_ROLE_KEY);
  assert.equal(config.maxSourceServers, 100);
  assert.equal(config.monitorDestinationServer, false);
  assert.equal(config.ignoreBots, true);
  assert.equal(config.port, 3000);
  assert.deepEqual(config.adminUserIds, [
    "444444444444444444",
    "555555555555555555",
  ]);
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.adminUserIds), true);
});

test("derives publicBaseUrl from RAILWAY_PUBLIC_DOMAIN and defaults optional fields", () => {
  const config = loadConfig({
    DISCORD_APPLICATION_ID: "123456789012345671",
    DISCORD_CLIENT_SECRET: "client-secret",
    SESSION_SECRET: "super-long-session-secret-value-123456",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    RAILWAY_PUBLIC_DOMAIN: "my-bot.up.railway.app",
  });

  assert.equal(config.publicBaseUrl, "https://my-bot.up.railway.app");
  assert.equal(config.maxSourceServers, 100);
  assert.equal(config.monitorDestinationServer, false);
  assert.equal(config.ignoreBots, true);
  assert.equal(config.port, 3000);
});

test("rejects missing OAuth/session secrets and malformed Discord IDs, booleans, URLs, limits, and ports", () => {
  assert.throws(
    () =>
      loadConfig({
        ...validEnv,
        DISCORD_APPLICATION_ID: "bad-app",
        DISCORD_CLIENT_SECRET: "",
        SESSION_SECRET: "short",
        PUBLIC_BASE_URL: "ftp://invalid.example.com",
        MAX_SOURCE_SERVERS: "101",
        MONITOR_DESTINATION_SERVER: "maybe",
        IGNORE_BOTS: "sometimes",
        SUPABASE_URL: "not-a-url",
        PORT: "70000",
      }),
    (error) => {
      assert.match(error.message, /DISCORD_APPLICATION_ID/);
      assert.match(error.message, /DISCORD_CLIENT_SECRET/);
      assert.match(error.message, /SESSION_SECRET/);
      assert.match(error.message, /PUBLIC_BASE_URL/);
      assert.match(error.message, /MAX_SOURCE_SERVERS/);
      assert.match(error.message, /MONITOR_DESTINATION_SERVER/);
      assert.match(error.message, /IGNORE_BOTS/);
      assert.match(error.message, /SUPABASE_URL/);
      assert.match(error.message, /PORT/);
      return true;
    },
  );
});
