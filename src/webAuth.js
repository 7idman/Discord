import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const GUILD_CACHE_TTL_MS = 45 * 1000;
const DISCORD_API_BASE = "https://discord.com/api/v10";

function deriveKey(secret) {
  return createHash("sha256").update(secret).digest();
}

export function sealPayload(payload, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encoded = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(encoded), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

export function unsealPayload(token, key) {
  if (!token || typeof token !== "string") return null;

  try {
    const raw = Buffer.from(token, "base64url");
    if (raw.length <= 28) return null;

    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    const parsed = JSON.parse(plain);

    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.exp === "number" && parsed.exp <= Date.now()) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return cookies;

  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }

  return cookies;
}

export function isHttpsRequest(request, publicBaseUrl) {
  if (publicBaseUrl?.startsWith("https://")) return true;
  const forwardedProto = String(request?.headers?.["x-forwarded-proto"] ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === "https") return true;
  return Boolean(request?.socket?.encrypted);
}

export function resolveRequestBaseUrl(request, config) {
  if (config?.publicBaseUrl) {
    return config.publicBaseUrl;
  }

  const proto = isHttpsRequest(request, null) ? "https" : "http";
  const hostHeader = String(request?.headers?.host ?? "")
    .split(",")[0]
    .trim();
  const safeHost = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(hostHeader)
    ? hostHeader
    : `localhost:${config?.port ?? 3000}`;

  return `${proto}://${safeHost}`;
}

export function avatarUrlForUser(user) {
  if (user?.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }

  try {
    const index = user?.id ? Number((BigInt(user.id) >> 22n) % 6n) : 0;
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

export function guildIconUrl(guild) {
  if (!guild?.icon) return null;
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`;
}

export function createWebAuth({ config, fetchImpl = fetch }) {
  const effectiveSecret =
    config?.sessionSecret || randomBytes(32).toString("hex");
  const ephemeralSecret = !config?.sessionSecret;
  const key = deriveKey(effectiveSecret);
  const guildsCache = new Map();

  function cookieNames(secure) {
    return {
      session: secure ? "__Host-dj_session" : "dj_session",
      state: secure ? "__Host-dj_oauth_state" : "dj_oauth_state",
    };
  }

  function serializeCookie(name, value, { maxAgeSeconds, secure }) {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${maxAgeSeconds}`,
    ];
    if (secure) parts.push("Secure");
    return parts.join("; ");
  }

  function clearCookie(name, { secure }) {
    return serializeCookie(name, "", { maxAgeSeconds: 0, secure });
  }

  function resolveApplicationId(client) {
    return (
      config?.discordApplicationId ||
      client?.application?.id ||
      client?.user?.id ||
      null
    );
  }

  function isOAuthConfigured(client) {
    return Boolean(resolveApplicationId(client) && config?.discordClientSecret);
  }

  function buildAuthorizeUrl({ request, client, stateCookieValue }) {
    const appId = resolveApplicationId(client);
    if (!appId || !config?.discordClientSecret) {
      throw new Error(
        "Discord OAuth2 is not configured. Set DISCORD_APPLICATION_ID and DISCORD_CLIENT_SECRET in .env.",
      );
    }

    const baseUrl = resolveRequestBaseUrl(request, config);
    const url = new URL("https://discord.com/oauth2/authorize");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", `${baseUrl}/auth/callback`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "identify guilds");
    url.searchParams.set("state", stateCookieValue);
    return url.toString();
  }

  function buildBotInviteUrl({ request, client, guildId = null, state = null }) {
    const appId = resolveApplicationId(client);
    if (!appId) {
      throw new Error(
        "DISCORD_APPLICATION_ID is missing. Set it in .env to generate bot invite links.",
      );
    }

    const url = new URL("https://discord.com/oauth2/authorize");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("permissions", "19456");

    if (config?.discordClientSecret && state) {
      const baseUrl = resolveRequestBaseUrl(request, config);
      url.searchParams.set("redirect_uri", `${baseUrl}/auth/callback`);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "bot applications.commands identify guilds");
      url.searchParams.set("state", state);
    } else {
      url.searchParams.set("scope", "bot applications.commands");
    }

    if (guildId && /^\d{17,20}$/.test(guildId)) {
      url.searchParams.set("guild_id", guildId);
    }

    return url.toString();
  }

  async function exchangeCode({ code, redirectUri, client }) {
    const appId = resolveApplicationId(client);
    const body = new URLSearchParams({
      client_id: appId,
      client_secret: config.discordClientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    });

    const response = await fetchImpl(`${DISCORD_API_BASE}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      throw new Error(
        data.error_description ||
          data.error ||
          `Discord OAuth token exchange failed (${response.status}).`,
      );
    }

    return data;
  }

  async function fetchDiscordProfile(accessToken) {
    const response = await fetchImpl(`${DISCORD_API_BASE}/users/@me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    const user = await response.json().catch(() => ({}));
    if (!response.ok || !user.id) {
      throw new Error(
        `Could not fetch Discord user profile (${response.status}).`,
      );
    }

    return {
      userId: user.id,
      username: user.username,
      globalName: user.global_name ?? null,
      avatarUrl: avatarUrlForUser(user),
    };
  }

  async function fetchUserGuilds(session, { forceRefresh = false } = {}) {
    if (!session?.userId || !session?.accessToken) {
      throw new Error("Discord session missing OAuth access token.");
    }

    const cached = guildsCache.get(session.userId);
    if (
      !forceRefresh &&
      cached &&
      Date.now() - cached.fetchedAt < GUILD_CACHE_TTL_MS
    ) {
      return cached.guilds;
    }

    const response = await fetchImpl(`${DISCORD_API_BASE}/users/@me/guilds`, {
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });

    if (response.status === 401) {
      const error = new Error("Discord session expired. Please sign in again.");
      error.statusCode = 401;
      throw error;
    }

    if (!response.ok) {
      throw new Error(
        `Could not load your Discord servers (${response.status}).`,
      );
    }

    const rawGuilds = await response.json();
    const normalized = Array.isArray(rawGuilds)
      ? rawGuilds.map((guild) => {
          let isManager = Boolean(guild.owner);
          try {
            const perms = BigInt(guild.permissions ?? "0");
            isManager =
              isManager ||
              (perms & 0x8n) === 0x8n ||
              (perms & 0x20n) === 0x20n;
          } catch {
            // Keep owner-only boolean if permissions isn't numeric.
          }

          return {
            id: guild.id,
            name: guild.name,
            iconUrl: guildIconUrl(guild),
            owner: Boolean(guild.owner),
            isManager,
          };
        })
      : [];

    guildsCache.set(session.userId, {
      guilds: normalized,
      fetchedAt: Date.now(),
    });

    return normalized;
  }

  function createStateCookie(kind, request) {
    const secure = isHttpsRequest(request, config?.publicBaseUrl);
    const nonce = randomBytes(24).toString("hex");
    const rawState = `${kind}:${nonce}`;
    const sealed = sealPayload(
      {
        state: rawState,
        exp: Date.now() + OAUTH_STATE_TTL_MS,
      },
      key,
    );
    const names = cookieNames(secure);
    return {
      rawState,
      cookieHeader: serializeCookie(names.state, sealed, {
        maxAgeSeconds: Math.floor(OAUTH_STATE_TTL_MS / 1000),
        secure,
      }),
    };
  }

  function verifyStateCookie(request, incomingState) {
    const secure = isHttpsRequest(request, config?.publicBaseUrl);
    const names = cookieNames(secure);
    const cookies = parseCookies(request?.headers?.cookie);
    const token = cookies[names.state] ?? cookies.dj_oauth_state;
    const unsealed = unsealPayload(token, key);
    if (!unsealed || !incomingState || unsealed.state !== incomingState) {
      return null;
    }

    const [kind] = String(unsealed.state).split(":");
    return {
      kind,
      clearStateCookieHeader: clearCookie(names.state, { secure }),
    };
  }

  function createSessionCookie(sessionData, request) {
    const secure = isHttpsRequest(request, config?.publicBaseUrl);
    const names = cookieNames(secure);
    const payload = {
      sid: randomBytes(12).toString("hex"),
      userId: sessionData.userId,
      username: sessionData.username,
      globalName: sessionData.globalName ?? null,
      avatarUrl: sessionData.avatarUrl ?? null,
      accessToken: sessionData.accessToken,
      exp: Date.now() + SESSION_TTL_MS,
    };
    const sealed = sealPayload(payload, key);
    return {
      session: payload,
      cookieHeader: serializeCookie(names.session, sealed, {
        maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
        secure,
      }),
    };
  }

  function readSession(request) {
    const secure = isHttpsRequest(request, config?.publicBaseUrl);
    const names = cookieNames(secure);
    const cookies = parseCookies(request?.headers?.cookie);
    const raw = cookies[names.session] ?? cookies.dj_session;
    return unsealPayload(raw, key);
  }

  function clearSessionCookies(request) {
    const secure = isHttpsRequest(request, config?.publicBaseUrl);
    const names = cookieNames(secure);
    return [
      clearCookie(names.session, { secure }),
      clearCookie(names.state, { secure }),
    ];
  }

  return Object.freeze({
    ephemeralSecret,
    isOAuthConfigured,
    resolveApplicationId,
    buildAuthorizeUrl,
    buildBotInviteUrl,
    exchangeCode,
    fetchDiscordProfile,
    fetchUserGuilds,
    createStateCookie,
    verifyStateCookie,
    createSessionCookie,
    readSession,
    clearSessionCookies,
  });
}
