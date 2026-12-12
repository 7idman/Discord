const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

export const MAX_SOURCE_SERVERS_LIMIT = 40;

function optionalSnowflake(env, key, errors) {
  const value = env[key]?.trim() ?? "";

  if (value && !SNOWFLAKE_PATTERN.test(value)) {
    errors.push(`${key} must be a 17-20 digit Discord ID.`);
  }

  return value || null;
}

function parseBoolean(value, fallback, key, errors) {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;

  errors.push(`${key} must be either true or false.`);
  return fallback;
}

function parsePort(value, errors) {
  const raw = value?.trim() || "3000";
  const port = Number(raw);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    errors.push("PORT must be a whole number between 1 and 65535.");
    return 3000;
  }

  return port;
}

function parseMaxSourceServers(value, errors) {
  const raw = value?.trim() || String(MAX_SOURCE_SERVERS_LIMIT);
  const parsed = Number(raw);

  if (
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_SOURCE_SERVERS_LIMIT
  ) {
    errors.push(
      `MAX_SOURCE_SERVERS must be a whole number between 1 and ${MAX_SOURCE_SERVERS_LIMIT}.`,
    );
    return MAX_SOURCE_SERVERS_LIMIT;
  }

  return parsed;
}

function validateHttpUrl(value, key, errors) {
  if (!value) return;

  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      errors.push(`${key} must use http:// or https://.`);
    }
  } catch {
    errors.push(`${key} must be a valid URL.`);
  }
}

function resolvePublicBaseUrl(env, errors) {
  const explicit = env.PUBLIC_BASE_URL?.trim();
  if (explicit) {
    validateHttpUrl(explicit, "PUBLIC_BASE_URL", errors);
    return explicit.replace(/\/+$/, "");
  }

  const railwayDomain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain) {
    const candidate = railwayDomain.startsWith("http")
      ? railwayDomain
      : `https://${railwayDomain}`;
    validateHttpUrl(candidate, "RAILWAY_PUBLIC_DOMAIN", errors);
    return candidate.replace(/\/+$/, "");
  }

  return null;
}

export function loadConfig(env = process.env) {
  const errors = [];
  const discordToken =
    env.DISCORD_USER_TOKEN?.trim() ||
    env.DISCORD_BOT_TOKEN?.trim() ||
    "";
  if (!discordToken) {
    errors.push("DISCORD_USER_TOKEN (or DISCORD_BOT_TOKEN) is required.");
  }

  const supabaseUrl = env.SUPABASE_URL?.trim() || "";
  if (!supabaseUrl) {
    errors.push("SUPABASE_URL is required.");
  }

  const supabaseServiceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  if (!supabaseServiceRoleKey) {
    errors.push("SUPABASE_SERVICE_ROLE_KEY is required.");
  }

  const commandPrefix = env.COMMAND_PREFIX?.trim() || "!";
  if (commandPrefix.length > 5) {
    errors.push("COMMAND_PREFIX must be 1 to 5 characters.");
  }

  const discordApplicationId = optionalSnowflake(
    env,
    "DISCORD_APPLICATION_ID",
    errors,
  );
  const discordClientSecret = env.DISCORD_CLIENT_SECRET?.trim() || null;
  const publicBaseUrl = resolvePublicBaseUrl(env, errors);
  const sessionSecret = env.SESSION_SECRET?.trim() || null;

  const botControllerUserId = optionalSnowflake(
    env,
    "BOT_CONTROLLER_USER_ID",
    errors,
  );
  const guildId = optionalSnowflake(env, "DISCORD_GUILD_ID", errors);
  const adminUserId = optionalSnowflake(env, "ADMIN_USER_ID", errors);
  const adminLogChannelId = optionalSnowflake(
    env,
    "ADMIN_LOG_CHANNEL_ID",
    errors,
  );

  validateHttpUrl(supabaseUrl, "SUPABASE_URL", errors);

  const config = {
    discordToken,
    commandPrefix,
    discordApplicationId,
    discordClientSecret,
    publicBaseUrl,
    sessionSecret,
    botControllerUserId,
    guildId,
    adminUserId,
    adminLogChannelId,
    supabaseUrl,
    supabaseServiceRoleKey,
    maxSourceServers: parseMaxSourceServers(env.MAX_SOURCE_SERVERS, errors),
    monitorDestinationServer: parseBoolean(
      env.MONITOR_DESTINATION_SERVER,
      false,
      "MONITOR_DESTINATION_SERVER",
      errors,
    ),
    ignoreBots: parseBoolean(env.IGNORE_BOTS, true, "IGNORE_BOTS", errors),
    port: parsePort(env.PORT, errors),
  };

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n- ${errors.join("\n- ")}`);
  }

  return Object.freeze(config);
}
