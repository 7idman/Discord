import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";

const validEnv = {
  DISCORD_BOT_TOKEN: "test-token",
  DISCORD_GUILD_ID: "123456789012345678",
  ADMIN_USER_ID: "223456789012345678",
  ADMIN_LOG_CHANNEL_ID: "323456789012345678",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  IGNORE_BOTS: "true",
  PORT: "3000",
};

test("loads and normalizes a valid configuration", () => {
  const config = loadConfig(validEnv);

  assert.equal(config.guildId, validEnv.DISCORD_GUILD_ID);
  assert.equal(config.adminUserId, validEnv.ADMIN_USER_ID);
  assert.equal(config.ignoreBots, true);
  assert.equal(config.port, 3000);
  assert.equal(Object.isFrozen(config), true);
});

test("allows either admin destination by itself", () => {
  const config = loadConfig({
    ...validEnv,
    ADMIN_USER_ID: "",
  });

  assert.equal(config.adminUserId, null);
  assert.equal(config.adminLogChannelId, validEnv.ADMIN_LOG_CHANNEL_ID);
});

test("allows omitting static admin destinations when using dynamic routes", () => {
  const config = loadConfig({
    ...validEnv,
    DISCORD_GUILD_ID: "",
    ADMIN_USER_ID: "",
    ADMIN_LOG_CHANNEL_ID: "",
  });

  assert.equal(config.guildId, null);
  assert.equal(config.adminUserId, null);
  assert.equal(config.adminLogChannelId, null);
});

test("rejects malformed Discord IDs, booleans, URLs, and ports together", () => {
  assert.throws(
    () =>
      loadConfig({
        ...validEnv,
        DISCORD_GUILD_ID: "not-an-id",
        ADMIN_LOG_CHANNEL_ID: "bad-channel",
        IGNORE_BOTS: "sometimes",
        SUPABASE_URL: "not-a-url",
        PORT: "70000",
      }),
    (error) => {
      assert.match(error.message, /DISCORD_GUILD_ID/);
      assert.match(error.message, /ADMIN_LOG_CHANNEL_ID/);
      assert.match(error.message, /IGNORE_BOTS/);
      assert.match(error.message, /SUPABASE_URL/);
      assert.match(error.message, /PORT/);
      return true;
    },
  );
});
