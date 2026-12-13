import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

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

export function createWebAuth({ config, store }) {
  const secret =
    config.sessionSecret ||
    "joinwatch-demo-session-secret-change-me-in-production-" + randomUUID();
  const key = deriveKey(secret);
  const ephemeralSecret = !config.sessionSecret;
  const oauthConfigured = Boolean(
    config.discordApplicationId && config.discordClientSecret && !config.demoMode,
  );

  // In demo mode we never call Discord.
  const DEMO_USERS = [
    { id: "demo-alice", username: "alice", global_name: "Alice Chen" },
    { id: "demo-bob", username: "bob", global_name: "Bob Rivera" },
    { id: "demo-carol", username: "carol", global_name: "Carol Nguyen" },
  ];

  function createSessionCookie(user, request) {
    const payload = {
      sub: user.id || user.tenant_id,
      username: user.username,
      global_name: user.global_name || null,
      avatar: user.avatar_url || null,
      exp: Date.now() + SESSION_TTL_MS,
    };
    const token = sealPayload(payload, key);
    const secure = isHttpsRequest(request, config.publicBaseUrl);
    const parts = [
      `jw_session=${encodeURIComponent(token)}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ];
    if (secure) parts.push("Secure");
    return parts.join("; ");
  }

  function clearSessionCookie(request) {
    const secure = isHttpsRequest(request, config.publicBaseUrl);
    const parts = [
      "jw_session=",
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      "Max-Age=0",
    ];
    if (secure) parts.push("Secure");
    return parts.join("; ");
  }

  function readSession(request) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies.jw_session;
    if (!token) return null;
    const payload = unsealPayload(token, key);
    if (!payload?.sub) return null;
    return {
      id: payload.sub,
      tenant_id: payload.sub,
      username: payload.username,
      global_name: payload.global_name,
      avatar_url: payload.avatar,
    };
  }

  return {
    ephemeralSecret,
    oauthConfigured,
    demoMode: Boolean(config.demoMode),
    demoUsers: DEMO_USERS,

    createSessionCookie,
    clearSessionCookie,
    readSession,

    async exchangeCode() {
      throw new Error("Discord OAuth is disabled in live demo multi-tenant mode.");
    },

    async fetchUserGuilds() {
      return [];
    },

    buildAuthorizeUrl() {
      return "/auth/demo";
    },

    buildBotInviteUrl() {
      return null;
    },
  };
}
