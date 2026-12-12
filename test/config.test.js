import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";

const validEnv = {
  DISCORD_USER_TOKEN: "test-token",
  COMMAND_PREFIX: "!",
  DISCORD_APPLICATION_ID: "123456789012345671",
  DISCORD_CLIENT_SECRET: "client-secret",
  PUBLIC_BASE_URL: "https://joinwatch.example.com/",
  SESSION_SECRET: "super-long-session-secret-value-123456",
  BOT_CONTROLLER_USER_ID: "123456789012345670",
  DISCORD_GUILD_ID: "123456789012345678",
  ADMIN_USER_ID: "223456789012345678",
  ADMIN_LOG_CHANNEL_ID: "323456789012345678",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  MAX_SOURCE_SERVERS: "40",
  MONITOR_DESTINATION_SERVER: "false",
  IGNORE_BOTS: "true",
  PORT: "3000",
};

test("loads and normalizes a valid configuration", () => {
  const config = loadConfig(validEnv);

  assert.equal(config.commandPrefix, "!");
  assert.equal(config.discordApplicationId, validEnv.DISCORD_APPLICATION_ID);
  assert.equal(config.discordClientSecret, "client-secret");
  assert.equal(config.publicBaseUrl, "https://joinwatch.example.com");
  assert.equal(config.sessionSecret, validEnv.SESSION_SECRET);
  assert.equal(config.botControllerUserId, validEnv.BOT_CONTROLLER_USER_ID);
  assert.equal(config.guildId, validEnv.DISCORD_GUILD_ID);
  assert.equal(config.adminUserId, validEnv.ADMIN_USER_ID);
  assert.equal(config.maxSourceServers, 40);
  assert.equal(config.monitorDestinationServer, false);
  assert.equal(config.ignoreBots, true);
  assert.equal(config.port, 3000);
  assert.equal(Object.isFrozen(config), true);
});

test("derives publicBaseUrl from RAILWAY_PUBLIC_DOMAIN and defaults optional fields", () => {
  const config = loadConfig({
    DISCORD_BOT_TOKEN: "test-token",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    RAILWAY_PUBLIC_DOMAIN: "my-bot.up.railway.app",
  });

  assert.equal(config.publicBaseUrl, "https://my-bot.up.railway.app");
  assert.equal(config.discordApplicationId, null);
  assert.equal(config.discordClientSecret, null);
  assert.equal(config.sessionSecret, null);
  assert.equal(config.maxSourceServers, 40);
});

test("rejects malformed Discord IDs, booleans, URLs, server limits, and ports", () => {
  assert.throws(
    () =>
      loadConfig({
        ...validEnv,
        DISCORD_APPLICATION_ID: "bad-app",
        PUBLIC_BASE_URL: "ftp://invalid.example.com",
        BOT_CONTROLLER_USER_ID: "bad-controller",
        DISCORD_GUILD_ID: "not-an-id",
        ADMIN_LOG_CHANNEL_ID: "bad-channel",
        MAX_SOURCE_SERVERS: "41",
        MONITOR_DESTINATION_SERVER: "maybe",
        IGNORE_BOTS: "sometimes",
        SUPABASE_URL: "not-a-url",
        PORT: "70000",
      }),
    (error) => {
      assert.match(error.message, /DISCORD_APPLICATION_ID/);
      assert.match(error.message, /PUBLIC_BASE_URL/);
      assert.match(error.message, /BOT_CONTROLLER_USER_ID/);
      assert.match(error.message, /DISCORD_GUILD_ID/);
      assert.match(error.message, /ADMIN_LOG_CHANNEL_ID/);
      assert.match(error.message, /MAX_SOURCE_SERVERS/);
      assert.match(error.message, /MONITOR_DESTINATION_SERVER/);
      assert.match(error.message, /IGNORE_BOTS/);
      assert.match(error.message, /SUPABASE_URL/);
      assert.match(error.message, /PORT/);
      return true;
    },
  );
});
