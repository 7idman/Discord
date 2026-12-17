import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  buildAdminOverview,
  inspectTenantDiagnostics,
  isAdminUser,
  runSystemDiagnostics,
} from "./adminDiagnostics.js";
import { isGuildTextChannel, notifyAdmin } from "./discordNotification.js";
import { buildMemberJoinRecord } from "./memberEvent.js";
import { normalizeDiscordToken } from "./tenantStore.js";
import { resolveRequestBaseUrl } from "./webAuth.js";
import {
  renderAdminForbiddenPage,
  renderAdminPage,
} from "./web/adminPages.js";
import {
  renderDashboardPage,
  renderGuidePage,
  renderLandingPage,
} from "./web/pages.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const ACTIVE_SESSION_TTL_MS = 15 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sendJson(response, statusCode, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...extraHeaders,
  });
  response.end(payload);
}

function sendHtml(response, statusCode, html, nonce, extraHeaders = {}) {
  const csp = [
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'report-sample'`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  response.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    "Cache-Control": "no-store",
    "Content-Security-Policy": csp,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...extraHeaders,
  });
  response.end(html);
}

function redirect(response, location, cookies = [], extraHeaders = {}) {
  const headers = {
    Location: location,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  if (cookies.length) {
    headers["Set-Cookie"] = cookies.length === 1 ? cookies[0] : cookies;
  }
  response.writeHead(302, headers);
  response.end();
}

function readBody(request, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("Body too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function parseJsonBody(raw) {
  const text = String(raw || "").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function isMutatingMethod(method) {
  return (
    method === "POST" ||
    method === "PUT" ||
    method === "PATCH" ||
    method === "DELETE"
  );
}

function passesFetchMetadata(request) {
  const site = String(request.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (!site) return true;
  return site === "same-origin" || site === "same-site" || site === "none";
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function describeChannelType(channel) {
  const type = String(channel?.type ?? "");
  switch (type) {
    case "GUILD_NEWS":
    case "5":
      return "Announcement";
    case "GUILD_NEWS_THREAD":
    case "10":
      return "Announcement thread";
    case "GUILD_PUBLIC_THREAD":
    case "11":
      return "Public thread";
    case "GUILD_PRIVATE_THREAD":
    case "12":
      return "Private thread";
    default:
      return "Text channel";
  }
}

async function listGuildTextChannels(guild) {
  if (!guild) return [];

  let rawChannels = [];
  if (guild.channels?.cache?.size > 0) {
    rawChannels = [...guild.channels.cache.values()];
  } else if (typeof guild.channels?.fetch === "function") {
    const fetched = await guild.channels.fetch().catch(() => null);
    if (fetched && typeof fetched.values === "function") {
      rawChannels = [...fetched.values()];
    }
  }

  return rawChannels
    .filter((channel) => isGuildTextChannel(channel))
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map((channel) => ({
      id: channel.id,
      name: channel.name ?? channel.id,
      typeLabel: describeChannelType(channel),
    }));
}

function resolveEffectiveClientState(runtime, tenantRow) {
  const liveStatus = runtime?.status || "offline";
  const status =
    liveStatus !== "offline"
      ? liveStatus
      : tenantRow?.hasToken && tenantRow?.clientStatus === "error"
        ? "error"
        : "offline";
  const message =
    runtime?.message ||
    (status === "error" ? tenantRow?.clientStatusMessage || null : null);
  return {
    status,
    ready: Boolean(runtime?.ready),
    tag: runtime?.tag || null,
    userId: runtime?.userId || null,
    message,
  };
}

export function buildHourlyBuckets(events, now = new Date()) {
  const buckets = [];
  const hourMs = 3_600_000;
  const cutoff = now.getTime() - 24 * hourMs;

  for (let index = 0; index < 24; index += 1) {
    const slot = new Date(cutoff + index * hourMs);
    buckets.push({
      key: String(index),
      label: `${String(slot.getHours()).padStart(2, "0")}:${String(slot.getMinutes()).padStart(2, "0")}`,
      count: 0,
    });
  }

  let joinsLast24h = 0;

  for (const event of events ?? []) {
    const joinedAt = new Date(event.joined_at).getTime();
    if (
      !Number.isFinite(joinedAt) ||
      joinedAt < cutoff ||
      joinedAt > now.getTime()
    ) {
      continue;
    }

    joinsLast24h += 1;
    const index = Math.min(23, Math.floor((joinedAt - cutoff) / hourMs));
    buckets[index].count += 1;
  }

  return { hourlyBuckets: buckets, joinsLast24h };
}

export function startHealthServer({
  port,
  state = {},
  config = null,
  store = null,
  webAuth = null,
  clientManager = null,
  activeSessionTtlMs = ACTIVE_SESSION_TTL_MS,
}) {
  const httpMetrics = {
    startedAt: new Date().toISOString(),
    totalRequests: 0,
    apiErrors4xx: 0,
    apiErrors5xx: 0,
  };
  const recentServerErrors = [];
  const activeSessions = new Map();
  const revokedUsers = new Map();
  const revokedSids = new Map();

  function recordServerError(scope, error) {
    recentServerErrors.unshift({
      at: new Date().toISOString(),
      scope,
      message: errorMessage(error),
    });
    if (recentServerErrors.length > 25) recentServerErrors.length = 25;
  }

  function pruneActiveSessions(now = Date.now()) {
    for (const [userId, entry] of activeSessions.entries()) {
      if (now - entry.lastSeenMs > activeSessionTtlMs || entry.sids.size === 0) {
        activeSessions.delete(userId);
      }
    }
    for (const [sid, ts] of revokedSids.entries()) {
      if (now - ts > DEFAULT_SESSION_TTL_MS) revokedSids.delete(sid);
    }
    for (const [uid, ts] of revokedUsers.entries()) {
      if (now - ts > DEFAULT_SESSION_TTL_MS) revokedUsers.delete(uid);
    }
  }

  function isSessionRevoked(session) {
    if (!session?.userId) return false;
    if (session.sid && revokedSids.has(session.sid)) return true;
    const revokedAt = revokedUsers.get(session.userId);
    if (!revokedAt) return false;
    const issuedAt =
      typeof session.iat === "number"
        ? session.iat
        : typeof session.exp === "number"
          ? session.exp - DEFAULT_SESSION_TTL_MS
          : 0;
    return issuedAt <= revokedAt;
  }

  function touchActiveSession(session, pathname) {
    if (!session?.userId) return;
    const now = Date.now();
    pruneActiveSessions(now);
    const sid = session.sid || "session";
    const existing = activeSessions.get(session.userId);
    if (existing) {
      existing.username = session.username || existing.username;
      existing.globalName = session.globalName ?? existing.globalName;
      existing.avatarUrl = session.avatarUrl ?? existing.avatarUrl;
      existing.sids.add(sid);
      existing.lastSeenMs = now;
      existing.lastSeenAt = new Date(now).toISOString();
      existing.lastPath = pathname;
      return;
    }
    activeSessions.set(session.userId, {
      userId: session.userId,
      username: session.username || "unknown",
      globalName: session.globalName ?? null,
      avatarUrl: session.avatarUrl ?? null,
      sids: new Set([sid]),
      firstSeenAt: new Date(now).toISOString(),
      lastSeenMs: now,
      lastSeenAt: new Date(now).toISOString(),
      lastPath: pathname,
    });
  }

  function revokeUserSessions(userId) {
    revokedUsers.set(userId, Date.now());
    activeSessions.delete(userId);
  }

  function getActiveUsersSnapshot() {
    pruneActiveSessions();
    return [...activeSessions.values()]
      .sort((a, b) => b.lastSeenMs - a.lastSeenMs)
      .map((entry) => ({
        userId: entry.userId,
        username: entry.username,
        globalName: entry.globalName,
        avatarUrl: entry.avatarUrl,
        sessionCount: entry.sids.size,
        firstSeenAt: entry.firstSeenAt,
        lastSeenAt: entry.lastSeenAt,
        lastPath: entry.lastPath,
      }));
  }

  function readValidSession(request) {
    const rawSession = webAuth?.readSession?.(request);
    if (!rawSession?.userId) return { session: null, revoked: false };
    if (isSessionRevoked(rawSession)) return { session: null, revoked: true };
    return { session: rawSession, revoked: false };
  }

  const server = createServer((request, response) => {
    httpMetrics.totalRequests += 1;
    response.on("finish", () => {
      if (String(request.url || "").startsWith("/api/")) {
        if (response.statusCode >= 500) httpMetrics.apiErrors5xx += 1;
        else if (response.statusCode >= 400) httpMetrics.apiErrors4xx += 1;
      }
    });
    void handleRequest(request, response).catch((error) => {
      console.error("Request error:", error);
      recordServerError(request.url || "HTTP", error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: "Internal server error" });
      }
    });
  });

  async function requireAdminSession(request, response, pathname = "/api/admin") {
    const auth = await requireAuthenticatedSession(request, response, pathname);
    if (!auth) return null;
    if (!isAdminUser(auth.session, config)) {
      sendJson(response, 403, { error: "Admin access required." });
      return null;
    }
    return auth;
  }

  async function requireAuthenticatedSession(request, response, pathname = "/api") {
    if (!webAuth || !store) {
      sendJson(response, 503, { error: "Web workspace is not enabled." });
      return null;
    }
    const { session, revoked } = readValidSession(request);
    if (!session?.userId) {
      const clearHeaders = revoked ? webAuth.clearSessionCookies(request) : [];
      sendJson(
        response,
        401,
        { error: revoked ? "Session disconnected by administrator." : "Unauthorized" },
        clearHeaders.length ? { "Set-Cookie": clearHeaders } : {},
      );
      return null;
    }
    touchActiveSession(session, pathname);
    let tenant = await store.getTenant(session.userId);
    if (!tenant) {
      tenant = await store.upsertTenantProfile({
        tenantId: session.userId,
        username: session.username,
        globalName: session.globalName,
        avatarUrl: session.avatarUrl,
      });
    }
    return { session, tenant };
  }

  async function handleRequest(request, response) {
    const url = new URL(request.url || "/", "http://localhost");
    const pathname = url.pathname;
    const method = (request.method || "GET").toUpperCase();
    const nonce = randomBytes(16).toString("base64");

    if (pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(response, 405, { status: "method_not_allowed" });
        return;
      }
      const clients = clientManager?.listStatuses?.() ?? [];
      sendJson(response, 200, {
        status: "ok",
        uptime: process.uptime(),
        supabaseReady: Boolean(state?.supabaseReady),
        clientsReady: clients.filter((c) => c.ready).length,
        lastMemberJoinAt: state?.lastMemberJoinAt ?? null,
        clients,
      });
      return;
    }

    if (pathname === "/ready") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(response, 405, { status: "method_not_allowed" });
        return;
      }
      const ready = Boolean(state?.supabaseReady);
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        supabaseReady: Boolean(state?.supabaseReady),
      });
      return;
    }

    if (!webAuth || !store) {
      sendJson(response, 404, { status: "not_found" });
      return;
    }

    response.setHeader("Vary", "Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site");

    if (pathname.startsWith("/api/") && isMutatingMethod(method)) {
      if (!passesFetchMetadata(request)) {
        sendJson(response, 403, { error: "Cross-site mutation rejected." });
        return;
      }
    }

    const { session, revoked: sessionRevoked } = readValidSession(request);

    if (pathname === "/" && method === "GET") {
      if (session?.userId) {
        redirect(response, "/dashboard");
        return;
      }
      const html = renderLandingPage({
        oauthConfigured: webAuth.isOAuthConfigured(),
        inviteUrl: null,
        authError: url.searchParams.get("error") || "",
        nonce,
      });
      const clearHeaders = sessionRevoked
        ? webAuth.clearSessionCookies(request)
        : [];
      sendHtml(
        response,
        200,
        html,
        nonce,
        clearHeaders.length ? { "Set-Cookie": clearHeaders } : {},
      );
      return;
    }

    if (pathname === "/guide" && method === "GET") {
      const html = renderGuidePage({
        signedIn: Boolean(session?.userId),
        nonce,
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname === "/auth/login" && method === "GET") {
      try {
        const { rawState, cookieHeader } = webAuth.createStateCookie(
          "login",
          request,
        );
        const authorizeUrl = webAuth.buildAuthorizeUrl({
          request,
          stateCookieValue: rawState,
        });
        redirect(response, authorizeUrl, [cookieHeader]);
      } catch (err) {
        redirect(
          response,
          "/?error=" + encodeURIComponent(errorMessage(err)),
        );
      }
      return;
    }

    if (pathname === "/auth/callback" && method === "GET") {
      const oauthError = url.searchParams.get("error");
      if (oauthError) {
        redirect(
          response,
          "/?error=" +
            encodeURIComponent(
              url.searchParams.get("error_description") || oauthError,
            ),
        );
        return;
      }

      const code = url.searchParams.get("code");
      const incomingState = url.searchParams.get("state");
      const verified = webAuth.verifyStateCookie(request, incomingState);
      if (!code || !verified) {
        redirect(
          response,
          "/?error=" + encodeURIComponent("Invalid or expired sign-in state."),
        );
        return;
      }
      try {
        const baseUrl = resolveRequestBaseUrl(request, config);
        const tokenData = await webAuth.exchangeCode({
          code,
          redirectUri: `${baseUrl}/auth/callback`,
        });
        const profile = await webAuth.fetchDiscordProfile(
          tokenData.access_token,
        );
        await store.upsertTenantProfile({
          tenantId: profile.userId,
          username: profile.username,
          globalName: profile.globalName,
          avatarUrl: profile.avatarUrl,
        });
        const { session: createdSession, cookieHeader } =
          webAuth.createSessionCookie(
            {
              userId: profile.userId,
              username: profile.username,
              globalName: profile.globalName,
              avatarUrl: profile.avatarUrl,
              accessToken: tokenData.access_token,
              minIat: revokedUsers.has(profile.userId)
                ? revokedUsers.get(profile.userId) + 1
                : 0,
            },
            request,
          );
        touchActiveSession(createdSession, "/dashboard");
        redirect(response, "/dashboard", [
          cookieHeader,
          verified.clearStateCookieHeader,
        ]);
      } catch (err) {
        redirect(
          response,
          "/?error=" + encodeURIComponent(errorMessage(err)),
        );
      }
      return;
    }

    if (
      pathname === "/auth/logout" &&
      (method === "GET" || method === "POST")
    ) {
      const rawSession = webAuth.readSession(request);
      if (rawSession?.userId) {
        if (rawSession.sid) revokedSids.set(rawSession.sid, Date.now());
        const entry = activeSessions.get(rawSession.userId);
        if (entry) {
          entry.sids.delete(rawSession.sid || "session");
          if (entry.sids.size === 0) activeSessions.delete(rawSession.userId);
        }
      }
      const cookies = webAuth.clearSessionCookies(request);
      redirect(response, "/", cookies, {
        "Clear-Site-Data": '"cookies", "storage", "cache"',
      });
      return;
    }

    if (pathname === "/dashboard" && method === "GET") {
      if (!session?.userId) {
        const clearHeaders = sessionRevoked
          ? webAuth.clearSessionCookies(request)
          : [];
        redirect(
          response,
          sessionRevoked
            ? "/?error=" +
                encodeURIComponent("Your session was disconnected by an administrator.")
            : "/",
          clearHeaders,
        );
        return;
      }
      touchActiveSession(session, pathname);
      let tenantRow = await store.getTenant(session.userId);
      if (!tenantRow) {
        tenantRow = await store.upsertTenantProfile({
          tenantId: session.userId,
          username: session.username,
          globalName: session.globalName,
          avatarUrl: session.avatarUrl,
        });
      }
      const servers = await store.getServers(session.userId);
      const runtime = clientManager?.getStatus?.(session.userId);
      const effectiveClient = resolveEffectiveClientState(runtime, tenantRow);
      const tenant = {
        username: tenantRow?.username || session.username,
        globalName: tenantRow?.globalName || session.globalName,
        avatarUrl: tenantRow?.avatarUrl || session.avatarUrl,
        destinationChannelName: tenantRow?.destinationChannelName,
        destinationGuildName: tenantRow?.destinationGuildName,
        destinationGuildId: tenantRow?.destinationGuildId,
        destinationChannelId: tenantRow?.destinationChannelId,
        hasToken: Boolean(tenantRow?.hasToken),
        tokenLast4: tenantRow?.tokenLast4 || null,
        clientStatus: effectiveClient.status,
        maxSourceServers:
          config?.maxSourceServers || tenantRow?.maxSourceServers || 100,
        monitoredServers: servers.map((s) => ({
          id: s.guildId,
          name: s.guildName,
        })),
      };
      const html = renderDashboardPage({
        tenant,
        botOnline: effectiveClient.ready,
        isAdmin: isAdminUser(session, config),
        nonce,
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname === "/admin" && method === "GET") {
      if (!session?.userId) {
        const clearHeaders = sessionRevoked
          ? webAuth.clearSessionCookies(request)
          : [];
        redirect(response, "/", clearHeaders);
        return;
      }
      touchActiveSession(session, pathname);
      if (!isAdminUser(session, config)) {
        const html = renderAdminForbiddenPage({ nonce });
        sendHtml(response, 403, html, nonce);
        return;
      }
      const html = renderAdminPage({
        identity: session,
        supabaseReady: Boolean(state?.supabaseReady),
        nonce,
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname.startsWith("/api/admin/")) {
      const auth = await requireAdminSession(request, response, pathname);
      if (!auth) return;

      if (pathname === "/api/admin/overview" && method === "GET") {
        const overview = await buildAdminOverview({
          config,
          state,
          store,
          webAuth,
          clientManager,
          httpMetrics,
          recentServerErrors,
          activeSessions: getActiveUsersSnapshot(),
          currentAdminUserId: auth.session.userId,
          buildHourlyBuckets,
        });
        sendJson(response, 200, overview);
        return;
      }

      if (pathname === "/api/admin/diagnostics" && method === "POST") {
        const report = await runSystemDiagnostics({
          config,
          state,
          store,
          webAuth,
          clientManager,
          httpMetrics,
        });
        sendJson(response, 200, report);
        return;
      }

      const tenantDiagMatch =
        /^\/api\/admin\/tenants\/(\d{17,20})\/diagnostics$/.exec(pathname);
      if (tenantDiagMatch && method === "GET") {
        const result = await inspectTenantDiagnostics({
          tenantId: tenantDiagMatch[1],
          store,
          clientManager,
        });
        if (!result) {
          sendJson(response, 404, { error: "Tenant not found." });
          return;
        }
        sendJson(response, 200, result);
        return;
      }

      const tenantReconnectMatch =
        /^\/api\/admin\/tenants\/(\d{17,20})\/reconnect$/.exec(pathname);
      if (tenantReconnectMatch && method === "POST") {
        const targetTenantId = tenantReconnectMatch[1];
        const token = store.getTenantTokenForReconnect
          ? await store.getTenantTokenForReconnect(targetTenantId)
          : null;
        if (!token) {
          sendJson(response, 400, {
            error: "Tenant does not have a saved Discord user token.",
          });
          return;
        }
        try {
          if (clientManager?.startClient) {
            await clientManager.startClient(targetTenantId, token);
          }
          const runtime = clientManager?.getStatus?.(targetTenantId);
          sendJson(response, 200, {
            ok: true,
            clientStatus: runtime?.status || "connecting",
            botOnline: Boolean(runtime?.ready),
            botTag: runtime?.tag || null,
          });
        } catch (err) {
          const msg = errorMessage(err);
          recordServerError(`admin-reconnect:${targetTenantId}`, err);
          sendJson(response, 200, {
            ok: false,
            clientStatus: "error",
            clientError: msg,
          });
        }
        return;
      }

      const tenantDisconnectMatch =
        /^\/api\/admin\/tenants\/(\d{17,20})\/disconnect$/.exec(pathname);
      if (tenantDisconnectMatch && method === "POST") {
        const targetTenantId = tenantDisconnectMatch[1];
        await clientManager?.stopClient?.(targetTenantId);
        await store
          .setClientStatus?.(targetTenantId, "offline", "Disconnected by admin")
          .catch(() => {});
        sendJson(response, 200, {
          ok: true,
          clientStatus: "offline",
        });
        return;
      }

      const tenantKickMatch =
        /^\/api\/admin\/tenants\/(\d{17,20})\/kick$/.exec(pathname);
      if (tenantKickMatch && method === "POST") {
        const targetTenantId = tenantKickMatch[1];
        if (targetTenantId === auth.session.userId) {
          sendJson(response, 400, {
            error: "Cannot kick your own active admin session.",
          });
          return;
        }
        await clientManager?.stopClient?.(targetTenantId);
        await store
          .setClientStatus?.(targetTenantId, "offline", "Kicked by admin")
          .catch(() => {});
        revokeUserSessions(targetTenantId);
        sendJson(response, 200, {
          ok: true,
          kicked: targetTenantId,
          clientStatus: "offline",
        });
        return;
      }

      const tenantDeleteMatch = /^\/api\/admin\/tenants\/(\d{17,20})$/.exec(
        pathname,
      );
      if (tenantDeleteMatch && method === "DELETE") {
        const targetTenantId = tenantDeleteMatch[1];
        if (targetTenantId === auth.session.userId) {
          sendJson(response, 400, {
            error: "Cannot remove your own currently signed-in admin account.",
          });
          return;
        }
        await clientManager?.stopClient?.(targetTenantId);
        revokeUserSessions(targetTenantId);
        if (typeof store.deleteTenant === "function") {
          await store.deleteTenant(targetTenantId);
        }
        sendJson(response, 200, {
          ok: true,
          removed: targetTenantId,
        });
        return;
      }

      sendJson(response, 404, { status: "not_found" });
      return;
    }

    if (pathname.startsWith("/api/")) {
      const auth = await requireAuthenticatedSession(request, response, pathname);
      if (!auth) return;
      const tenantId = auth.session.userId;

      if (pathname === "/api/me" && method === "GET") {
        const tenantRow = auth.tenant;
        const servers = await store.getServers(tenantId);
        const events = await store.listEvents(tenantId, { limit: 200 });
        const runtime = clientManager?.getStatus?.(tenantId);
        const effectiveClient = resolveEffectiveClientState(runtime, tenantRow);
        const { hourlyBuckets, joinsLast24h } = buildHourlyBuckets(events);

        sendJson(response, 200, {
          user: {
            id: auth.session.userId,
            username: auth.session.username,
            global_name: auth.session.globalName,
            avatar_url: auth.session.avatarUrl,
          },
          isAdmin: isAdminUser(auth.session, config),
          tenant: {
            ...tenantRow,
            clientStatus: effectiveClient.status,
            clientStatusMessage: effectiveClient.message,
            monitoredServers: servers.map((s) => ({
              id: s.guildId,
              name: s.guildName,
            })),
          },
          botOnline: effectiveClient.ready,
          botTag: effectiveClient.tag,
          clientUserId: effectiveClient.userId,
          clientStatus: effectiveClient.status,
          clientStatusMessage: effectiveClient.message,
          hasToken: Boolean(tenantRow?.hasToken),
          tokenLast4: tenantRow?.tokenLast4 || null,
          tokenUpdatedAt: tenantRow?.tokenUpdatedAt || null,
          clientReadyAt: tenantRow?.clientReadyAt || null,
          joinsLast24h,
          hourlyBuckets,
          maxSourceServers:
            config?.maxSourceServers || tenantRow?.maxSourceServers || 100,
        });
        return;
      }

      if (pathname === "/api/me/token" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw);
        if (!body) {
          sendJson(response, 400, { error: "Invalid JSON request body." });
          return;
        }

        if (body.clear === true || body.token === null || body.token === "") {
          await clientManager?.stopClient?.(tenantId);
          const tenant = await store.clearUserToken(tenantId);
          sendJson(response, 200, {
            ok: true,
            hasToken: false,
            tokenLast4: null,
            clientStatus: "offline",
            clientStatusMessage: null,
            botOnline: false,
            botTag: null,
            tenant,
          });
          return;
        }

        let normalizedToken;
        try {
          normalizedToken = normalizeDiscordToken(body.token);
        } catch (err) {
          sendJson(response, 400, { error: errorMessage(err) });
          return;
        }

        try {
          const savedTenant = await store.saveUserToken(tenantId, normalizedToken);
          try {
            if (clientManager?.startClient) {
              await clientManager.startClient(tenantId, normalizedToken);
            }
          } catch (startErr) {
            const msg = errorMessage(startErr);
            const refreshedTenant = (await store.getTenant(tenantId)) ?? savedTenant;
            sendJson(response, 200, {
              ok: false,
              saved: true,
              hasToken: true,
              tokenLast4: refreshedTenant.tokenLast4,
              clientError: msg,
              clientStatus: "error",
              clientStatusMessage: msg,
              botOnline: false,
              botTag: null,
              tenant: refreshedTenant,
            });
            return;
          }

          const updatedTenant = (await store.getTenant(tenantId)) ?? savedTenant;
          const runtime = clientManager?.getStatus?.(tenantId);
          const effectiveClient = resolveEffectiveClientState(
            runtime,
            updatedTenant,
          );
          sendJson(response, 200, {
            ok: true,
            hasToken: true,
            tokenLast4: updatedTenant.tokenLast4,
            clientStatus: effectiveClient.status,
            clientStatusMessage: effectiveClient.message,
            botOnline: effectiveClient.ready,
            botTag: effectiveClient.tag,
            clientUserId: effectiveClient.userId,
            tenant: updatedTenant,
          });
        } catch (err) {
          sendJson(response, 400, { error: errorMessage(err) });
        }
        return;
      }

      if (pathname === "/api/me/servers" && method === "GET") {
        const forceRefresh = url.searchParams.get("refresh") === "1";
        const client = clientManager?.getClient?.(tenantId);
        const liveGuildMap = new Map();
        if (client?.guilds?.cache) {
          for (const g of client.guilds.cache.values()) {
            if (g?.id) liveGuildMap.set(g.id, g);
          }
        }

        let userGuilds = [];
        try {
          userGuilds = await webAuth.fetchUserGuilds(auth.session, {
            forceRefresh,
          });
        } catch (err) {
          if (liveGuildMap.size === 0) {
            sendJson(response, err.statusCode === 401 ? 401 : 502, {
              error: errorMessage(err),
            });
            return;
          }
        }

        const monitoredRows = await store.getServers(tenantId);
        const monitoredIds = new Set(monitoredRows.map((s) => s.guildId));
        const userGuildMap = new Map(userGuilds.map((g) => [g.id, g]));

        const monitored = monitoredRows.map((saved) => {
          const userGuild = userGuildMap.get(saved.guildId);
          const liveGuild = liveGuildMap.get(saved.guildId);
          return {
            id: saved.guildId,
            name: liveGuild?.name ?? userGuild?.name ?? saved.guildName,
            iconUrl: userGuild?.iconUrl ?? null,
            added_at: saved.addedAt,
            botPresent: Boolean(liveGuild),
          };
        });

        const destinationCandidates = [];
        const availableToMonitor = [];
        const needsBotInvite = [];
        const seenLive = new Set();

        for (const g of userGuilds) {
          const liveGuild = liveGuildMap.get(g.id);
          if (liveGuild) {
            seenLive.add(g.id);
            const item = {
              id: g.id,
              name: liveGuild.name ?? g.name,
              iconUrl: g.iconUrl ?? null,
            };
            destinationCandidates.push(item);
            const isExcludedDest =
              !auth.tenant.monitorDestinationServer &&
              auth.tenant.destinationGuildId === g.id;
            if (!monitoredIds.has(g.id) && !isExcludedDest) {
              availableToMonitor.push(item);
            }
          } else if (!monitoredIds.has(g.id)) {
            needsBotInvite.push(g);
          }
        }

        // Also surface servers the saved token account belongs to even if the
        // website OAuth account is a different Discord user (e.g. spare account).
        for (const [guildId, liveGuild] of liveGuildMap) {
          if (seenLive.has(guildId)) continue;
          const item = {
            id: guildId,
            name: liveGuild.name ?? guildId,
            iconUrl: null,
          };
          destinationCandidates.push(item);
          const isExcludedDest =
            !auth.tenant.monitorDestinationServer &&
            auth.tenant.destinationGuildId === guildId;
          if (!monitoredIds.has(guildId) && !isExcludedDest) {
            availableToMonitor.push(item);
          }
        }

        sendJson(response, 200, {
          monitored,
          availableToMonitor,
          needsBotInvite,
          destinationCandidates,
          servers: monitored,
        });
        return;
      }

      if (pathname === "/api/me/servers" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw);
        if (!body) {
          sendJson(response, 400, { error: "Invalid JSON request body." });
          return;
        }

        const guildId = String(body.guildId || body.guild_id || "").trim();
        if (!SNOWFLAKE_PATTERN.test(guildId)) {
          sendJson(response, 400, {
            error: "Provide a valid 17-20 digit Discord Server ID.",
          });
          return;
        }

        if (body.remove || body.action === "remove") {
          await store.removeServer(tenantId, guildId);
          clientManager?.invalidateTenantCache?.(tenantId);
          sendJson(response, 200, { status: "removed", ok: true, removed: guildId });
          return;
        }

        const client = clientManager?.getClient?.(tenantId);
        let resolvedName = String(
          body.guildName || body.guild_name || body.name || "",
        ).trim();
        if (!resolvedName) {
          resolvedName = client?.guilds?.cache?.get?.(guildId)?.name || "";
        }
        if (!resolvedName) {
          const userGuilds = await webAuth
            .fetchUserGuilds(auth.session)
            .catch(() => []);
          resolvedName =
            userGuilds.find((g) => g.id === guildId)?.name || guildId;
        }

        try {
          const server = await store.addServer(tenantId, {
            guildId,
            guildName: resolvedName,
          });
          clientManager?.invalidateTenantCache?.(tenantId);
          clientManager?.subscribeGuild?.(tenantId, guildId);
          sendJson(response, 200, {
            status: "added",
            server: {
              id: server.guildId,
              name: server.guildName,
              added_at: server.addedAt,
            },
          });
        } catch (err) {
          sendJson(response, 400, { error: errorMessage(err) });
        }
        return;
      }

      const deleteServerMatch = /^\/api\/me\/servers\/(\d{17,20})$/.exec(
        pathname,
      );
      if (deleteServerMatch && method === "DELETE") {
        const guildId = deleteServerMatch[1];
        await store.removeServer(tenantId, guildId);
        clientManager?.invalidateTenantCache?.(tenantId);
        sendJson(response, 200, { status: "removed", ok: true, removed: guildId });
        return;
      }

      const channelsMatch = /^\/api\/me\/guilds\/(\d{17,20})\/channels$/.exec(
        pathname,
      );
      if (channelsMatch && method === "GET") {
        const guildId = channelsMatch[1];
        const client = clientManager?.getClient?.(tenantId);
        if (!client) {
          sendJson(response, 400, {
            error:
              "Connect your Discord user token in Settings first to load channels.",
          });
          return;
        }

        const liveGuild =
          client.guilds?.cache?.get?.(guildId) ??
          (await client.guilds?.fetch?.(guildId).catch(() => null));
        if (!liveGuild) {
          sendJson(response, 404, {
            error: "Your connected Discord account is not in that server.",
          });
          return;
        }

        const channels = await listGuildTextChannels(liveGuild);
        sendJson(response, 200, { channels });
        return;
      }

      if (pathname === "/api/me/guilds" && method === "GET") {
        try {
          const guilds = await webAuth.fetchUserGuilds(auth.session, {
            forceRefresh: url.searchParams.get("refresh") === "1",
          });
          const monitored = await store.getServers(tenantId);
          const monIds = new Set(monitored.map((s) => s.guildId));
          sendJson(response, 200, {
            guilds,
            available: guilds.filter((g) => !monIds.has(g.id)),
            monitored: monitored.map((s) => ({
              id: s.guildId,
              name: s.guildName,
            })),
          });
        } catch (err) {
          sendJson(response, err.statusCode || 400, {
            error: errorMessage(err),
          });
        }
        return;
      }

      if (pathname === "/api/me/destination" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw);
        if (!body) {
          sendJson(response, 400, { error: "Invalid JSON request body." });
          return;
        }

        const destinationGuildId = String(
          body.destinationGuildId ?? body.destination_guild_id ?? "",
        ).trim();
        const destinationChannelId = String(
          body.destinationChannelId ?? body.destination_channel_id ?? "",
        ).trim();
        const hasDmField =
          Object.hasOwn(body, "adminDmUserId") ||
          Object.hasOwn(body, "admin_dm_user_id");
        const rawDm = hasDmField
          ? (body.adminDmUserId ?? body.admin_dm_user_id)
          : undefined;
        const adminDmUserId = hasDmField
          ? rawDm
            ? String(rawDm).trim()
            : null
          : undefined;

        if (
          !SNOWFLAKE_PATTERN.test(destinationGuildId) ||
          !SNOWFLAKE_PATTERN.test(destinationChannelId)
        ) {
          sendJson(response, 400, {
            error: "Choose both a valid destination server and private channel.",
          });
          return;
        }

        if (adminDmUserId && !SNOWFLAKE_PATTERN.test(adminDmUserId)) {
          sendJson(response, 400, {
            error: "Backup Admin DM User ID must be a 17-20 digit Discord ID.",
          });
          return;
        }

        const client = clientManager?.getClient?.(tenantId);
        const runtime = clientManager?.getStatus?.(tenantId);
        const clientConnecting =
          typeof clientManager?.getStatus === "function" &&
          runtime?.status === "connecting";
        let destinationGuildName =
          body.destinationGuildName ?? body.destination_guild_name ?? null;
        let destinationChannelName =
          body.destinationChannelName ?? body.destination_channel_name ?? null;

        if (client && !clientConnecting) {
          const liveGuild =
            client.guilds?.cache?.get?.(destinationGuildId) ??
            (await client.guilds?.fetch?.(destinationGuildId).catch(() => null));
          if (!liveGuild) {
            sendJson(response, 404, {
              error:
                "Your connected Discord account is not in that destination server.",
            });
            return;
          }
          const channel = await client.channels
            ?.fetch?.(destinationChannelId)
            .catch(() => null);
          const channelGuildId = channel?.guildId ?? channel?.guild?.id ?? null;
          if (
            !isGuildTextChannel(channel) ||
            (channelGuildId && channelGuildId !== destinationGuildId)
          ) {
            sendJson(response, 400, {
              error: "Selected channel is not a text channel in that server.",
            });
            return;
          }
          destinationGuildName = liveGuild.name ?? destinationGuildName;
          destinationChannelName =
            channel.name ?? destinationChannelName ?? destinationChannelId;
        } else if (!destinationGuildName) {
          const userGuilds = await webAuth
            .fetchUserGuilds(auth.session)
            .catch(() => []);
          destinationGuildName =
            userGuilds.find((g) => g.id === destinationGuildId)?.name ?? null;
        }

        const updated = await store.setDestination(tenantId, {
          destinationGuildId,
          destinationGuildName,
          destinationChannelId,
          destinationChannelName: destinationChannelName ?? destinationChannelId,
          ...(adminDmUserId !== undefined ? { adminDmUserId } : {}),
        });
        clientManager?.invalidateTenantCache?.(tenantId);
        sendJson(response, 200, { tenant: updated });
        return;
      }

      if (pathname === "/api/me/settings" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw);
        if (!body) {
          sendJson(response, 400, { error: "Invalid JSON request body." });
          return;
        }

        const hasDmField =
          Object.hasOwn(body, "adminDmUserId") ||
          Object.hasOwn(body, "admin_dm_user_id");
        const rawDm = hasDmField
          ? (body.adminDmUserId ?? body.admin_dm_user_id)
          : undefined;
        const adminDmUserId = hasDmField
          ? rawDm
            ? String(rawDm).trim()
            : null
          : undefined;

        if (adminDmUserId && !SNOWFLAKE_PATTERN.test(adminDmUserId)) {
          sendJson(response, 400, {
            error: "Backup Admin DM User ID must be a 17-20 digit Discord ID.",
          });
          return;
        }

        const monitorDest =
          body.monitorDestinationServer ?? body.monitor_destination_server;
        const ignoreBots = body.ignoreBots ?? body.ignore_bots;

        const updated = await store.updateSettings(tenantId, {
          ...(monitorDest !== undefined
            ? { monitorDestinationServer: Boolean(monitorDest) }
            : {}),
          ...(ignoreBots !== undefined
            ? { ignoreBots: Boolean(ignoreBots) }
            : {}),
          ...(adminDmUserId !== undefined ? { adminDmUserId } : {}),
        });
        clientManager?.invalidateTenantCache?.(tenantId);
        sendJson(response, 200, { tenant: updated });
        return;
      }

      if (pathname === "/api/me/events" && method === "GET") {
        const rawLimitParam = url.searchParams.get("limit");
        const parsedLimit =
          rawLimitParam !== null && rawLimitParam !== ""
            ? Number(rawLimitParam)
            : 50;
        const limit = Number.isFinite(parsedLimit)
          ? Math.min(Math.max(1, Math.trunc(parsedLimit)), 200)
          : 50;
        const query =
          url.searchParams.get("q") || url.searchParams.get("query") || "";
        const events = await store.listEvents(tenantId, { limit, query });
        sendJson(response, 200, {
          events: events.map((e) => ({
            ...e,
            display_name: e.display_name || e.username,
            is_admin: Boolean(e.is_admin),
            is_guild_owner: Boolean(e.is_guild_owner),
            admin_channel_message_sent: Boolean(e.admin_channel_message_sent),
            admin_dm_sent: Boolean(e.admin_dm_sent),
          })),
        });
        return;
      }

      if (pathname === "/api/me/test" && method === "POST") {
        const t = auth.tenant;
        if (!t.destinationChannelId && !t.adminDmUserId) {
          sendJson(response, 400, {
            error: "Choose a destination private channel or Admin DM first.",
          });
          return;
        }

        const client = clientManager?.getClient?.(tenantId);
        const runtime = clientManager?.getStatus?.(tenantId);
        if (!client || !runtime?.ready) {
          sendJson(response, 400, {
            error:
              "Save and connect your Discord user token in Settings first so your client is Online.",
          });
          return;
        }

        const servers = await store.getServers(tenantId);
        const sampleServer =
          servers[0] ??
          (t.destinationGuildId
            ? { guildId: t.destinationGuildId, guildName: t.destinationGuildName }
            : null);
        const liveGuild =
          (sampleServer && client.guilds?.cache?.get?.(sampleServer.guildId)) ??
          {
            id:
              sampleServer?.guildId ??
              t.destinationGuildId ??
              "000000000000000000",
            name: sampleServer?.guildName ?? "Sample Server",
            ownerId: null,
            memberCount: 1,
          };

        const fetchedMember = await liveGuild.members
          ?.fetch?.(auth.session.userId)
          .catch(() => null);
        const sampleMember = fetchedMember ?? {
          displayName: auth.session.globalName || auth.session.username,
          guild: liveGuild,
          user: {
            id: auth.session.userId,
            username: auth.session.username,
            discriminator: "0",
            bot: false,
            createdAt: new Date(),
            displayAvatarURL: () => auth.session.avatarUrl,
          },
          permissions: { has: () => false },
          roles: { cache: new Map() },
        };

        const eventId = randomUUID();
        const joinedAt = new Date();
        const delivery = await notifyAdmin({
          client,
          member: sampleMember,
          config,
          destinations: {
            channels: t.destinationChannelId
              ? [
                  {
                    channelId: t.destinationChannelId,
                    destinationGuildId: t.destinationGuildId,
                    routeId: null,
                    source: "tenant",
                  },
                ]
              : [],
            dmUsers: t.adminDmUserId
              ? [
                  {
                    userId: t.adminDmUserId,
                    routeId: null,
                    source: "tenant",
                  },
                ]
              : [],
          },
          eventId,
          joinedAt,
          isTest: true,
        });

        const record = buildMemberJoinRecord({
          eventId,
          tenantId,
          member: sampleMember,
          delivery,
          joinedAt,
        });
        const event = await store.appendEvent(tenantId, record);

        if (
          delivery.errors.length > 0 &&
          !delivery.adminChannelMessageSent &&
          !delivery.adminDmSent
        ) {
          sendJson(response, 502, {
            error: delivery.errors.map((e) => e.message).join("; "),
            delivery,
            event,
          });
          return;
        }

        sendJson(response, 200, {
          summary: "Test alert delivered to your destination!",
          delivery,
          event,
        });
        return;
      }

      sendJson(response, 404, { status: "not_found" });
      return;
    }

    sendJson(response, 404, { status: "not_found" });
  }

  server.listen(port, "0.0.0.0", () => {
    const address = server.address();
    const boundPort =
      address && typeof address === "object" ? address.port : port;
    console.info(`JoinWatch listening on port ${boundPort}.`);
  });

  return server;
}
