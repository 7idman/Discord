import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { resolveRequestBaseUrl } from "./webAuth.js";
import {
  renderDashboardPage,
  renderGuidePage,
  renderLandingPage,
} from "./web/pages.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;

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

function redirect(response, location, cookies = []) {
  const headers = { Location: location, "Cache-Control": "no-store" };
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
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function startHealthServer({
  port,
  state,
  config,
  store,
  webAuth,
  clientManager,
}) {
  const server = createServer((request, response) => {
    void handleRequest(request, response).catch((error) => {
      console.error("Request error:", error);
      if (!response.headersSent) {
        sendJson(response, 500, { error: "Internal server error" });
      }
    });
  });

  async function handleRequest(request, response) {
    const url = new URL(
      request.url || "/",
      `http://${request.headers.host || "localhost"}`,
    );
    const pathname = url.pathname;
    const method = (request.method || "GET").toUpperCase();
    const nonce = randomBytes(16).toString("base64");
    const session = webAuth.readSession(request);

    if (pathname === "/health") {
      sendJson(response, 200, {
        status: "ok",
        uptime: process.uptime(),
        supabaseReady: Boolean(state.supabaseReady),
        clients: clientManager.listStatuses(),
      });
      return;
    }

    if (pathname === "/ready") {
      const ready = Boolean(state.supabaseReady);
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        supabaseReady: Boolean(state.supabaseReady),
      });
      return;
    }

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
      sendHtml(response, 200, html, nonce);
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
        const { cookieHeader } = webAuth.createSessionCookie(
          {
            userId: profile.userId,
            username: profile.username,
            globalName: profile.globalName,
            avatarUrl: profile.avatarUrl,
            accessToken: tokenData.access_token,
          },
          request,
        );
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
      const cookies = webAuth.clearSessionCookies(request);
      redirect(response, "/", cookies);
      return;
    }

    if (pathname === "/dashboard" && method === "GET") {
      if (!session?.userId) {
        redirect(response, "/");
        return;
      }
      const tenantRow = await store.getTenant(session.userId);
      const servers = await store.getServers(session.userId);
      const runtime = clientManager.getStatus(session.userId);
      const tenant = {
        destinationChannelName: tenantRow?.destinationChannelName,
        destinationGuildName: tenantRow?.destinationGuildName,
        destinationGuildId: tenantRow?.destinationGuildId,
        destinationChannelId: tenantRow?.destinationChannelId,
        maxSourceServers:
          tenantRow?.maxSourceServers || config.maxSourceServers,
        monitoredServers: servers.map((s) => ({
          id: s.guildId,
          name: s.guildName,
        })),
      };
      let html = renderDashboardPage({
        tenant,
        botOnline: runtime.ready,
        nonce,
      });
      html = html
        .replaceAll("Self-Bot Online", "Client Online")
        .replaceAll("Self-Bot", "Client");
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname.startsWith("/api/")) {
      if (!session?.userId) {
        sendJson(response, 401, { error: "Unauthorized" });
        return;
      }
      const tenantId = session.userId;

      if (pathname === "/api/me" && method === "GET") {
        const tenantRow = await store.getTenant(tenantId);
        const servers = await store.getServers(tenantId);
        const events = await store.listEvents(tenantId, { limit: 200 });
        const runtime = clientManager.getStatus(tenantId);
        const now = Date.now();
        const dayAgo = now - 24 * 60 * 60 * 1000;
        const recent = events.filter(
          (e) => new Date(e.joined_at).getTime() >= dayAgo,
        );
        const hourlyBuckets = Array.from({ length: 24 }, () => 0);
        for (const e of recent) {
          const h = Math.floor(
            (now - new Date(e.joined_at).getTime()) / 3_600_000,
          );
          if (h >= 0 && h < 24) hourlyBuckets[23 - h] += 1;
        }
        sendJson(response, 200, {
          user: {
            id: session.userId,
            username: session.username,
            global_name: session.globalName,
            avatar_url: session.avatarUrl,
          },
          tenant: {
            ...tenantRow,
            monitoredServers: servers.map((s) => ({
              id: s.guildId,
              name: s.guildName,
            })),
          },
          botOnline: runtime.ready,
          botTag: runtime.tag || null,
          clientStatus: runtime.status,
          hasToken: Boolean(tenantRow?.hasToken),
          tokenLast4: tenantRow?.tokenLast4 || null,
          joinsLast24h: recent.length,
          hourlyBuckets,
          maxSourceServers: config.maxSourceServers,
        });
        return;
      }

      if (pathname === "/api/me/token" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        if (body.clear || body.token === null || body.token === "") {
          await clientManager.stopClient(tenantId);
          const tenant = await store.clearUserToken(tenantId);
          sendJson(response, 200, { ok: true, hasToken: false, tenant });
          return;
        }
        const token = String(body.token || "").trim();
        try {
          const tenant = await store.saveUserToken(tenantId, token);
          try {
            await clientManager.startClient(tenantId, token);
          } catch (startErr) {
            sendJson(response, 200, {
              ok: true,
              hasToken: true,
              tokenLast4: tenant.tokenLast4,
              clientError: errorMessage(startErr),
              clientStatus: "error",
            });
            return;
          }
          const runtime = clientManager.getStatus(tenantId);
          sendJson(response, 200, {
            ok: true,
            hasToken: true,
            tokenLast4: tenant.tokenLast4,
            clientStatus: runtime.status,
            botTag: runtime.tag,
          });
        } catch (err) {
          sendJson(response, 400, { error: errorMessage(err) });
        }
        return;
      }

      if (pathname === "/api/me/servers" && method === "GET") {
        const servers = await store.getServers(tenantId);
        sendJson(response, 200, {
          servers: servers.map((s) => ({
            id: s.guildId,
            name: s.guildName,
            added_at: s.addedAt,
          })),
        });
        return;
      }

      if (pathname === "/api/me/servers" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        const guildId = String(body.guildId || body.guild_id || "").trim();
        const guildName = String(
          body.guildName || body.guild_name || body.name || guildId,
        ).trim();
        if (!guildId) {
          sendJson(response, 400, { error: "guildId required" });
          return;
        }
        try {
          if (body.remove || body.action === "remove") {
            await store.removeServer(tenantId, guildId);
            sendJson(response, 200, { ok: true, removed: guildId });
            return;
          }
          const server = await store.addServer(tenantId, { guildId, guildName });
          sendJson(response, 200, {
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

      if (pathname.startsWith("/api/me/servers/") && method === "DELETE") {
        const guildId = decodeURIComponent(
          pathname.slice("/api/me/servers/".length),
        );
        await store.removeServer(tenantId, guildId);
        sendJson(response, 200, { ok: true, removed: guildId });
        return;
      }

      if (pathname === "/api/me/guilds" && method === "GET") {
        try {
          const guilds = await webAuth.fetchUserGuilds(session, {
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
        const body = parseJsonBody(raw) || {};
        const updated = await store.setDestination(tenantId, {
          destinationGuildId:
            body.destinationGuildId || body.destination_guild_id || null,
          destinationGuildName:
            body.destinationGuildName || body.destination_guild_name || null,
          destinationChannelId:
            body.destinationChannelId || body.destination_channel_id || null,
          destinationChannelName:
            body.destinationChannelName || body.destination_channel_name || null,
          adminDmUserId: body.adminDmUserId || body.admin_dm_user_id || null,
        });
        sendJson(response, 200, { tenant: updated });
        return;
      }

      if (pathname === "/api/me/settings" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        const updated = await store.updateSettings(tenantId, {
          monitorDestinationServer: body.monitor_destination_server,
          ignoreBots: body.ignore_bots,
        });
        sendJson(response, 200, { tenant: updated });
        return;
      }

      if (pathname === "/api/me/events" && method === "GET") {
        const limit = Math.min(Number(url.searchParams.get("limit") || 50), 200);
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
        const servers = await store.getServers(tenantId);
        const guild = servers[0] || {
          guildId: "0",
          guildName: "No monitored server",
        };
        const event = await store.appendEvent(tenantId, {
          guild_id: guild.guildId,
          guild_name: guild.guildName,
          user_id: String(Date.now()),
          username: "test_joiner",
          global_name: "Test Joiner",
          is_admin: false,
          is_bot: false,
        });
        sendJson(response, 200, {
          summary: "Test join recorded in your workspace history.",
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
