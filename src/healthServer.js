import { randomBytes, randomUUID } from "node:crypto";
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

function redirect(response, location, cookies = [], extraHeaders = {}) {
  const headers = {
    Location: location,
    "Cache-Control": "no-store",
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
    request.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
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

export function startHealthServer({
  port,
  state,
  config,
  store,
  webAuth,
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

    // ---------- Health / readiness ----------
    if (pathname === "/health") {
      sendJson(response, 200, {
        status: "ok",
        demoMode: Boolean(config.demoMode),
        uptime: process.uptime(),
        tenants: store.tenantsCount,
        discordReady: Boolean(state.discordReady),
      });
      return;
    }

    if (pathname === "/ready") {
      const ready = state.supabaseReady !== false;
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        demoMode: Boolean(config.demoMode),
        discordReady: Boolean(state.discordReady),
        supabaseReady: state.supabaseReady,
      });
      return;
    }

    const session = webAuth.readSession(request);

    // ---------- Landing ----------
    if (pathname === "/" && method === "GET") {
      if (session) {
        redirect(response, "/dashboard");
        return;
      }
      let html = renderLandingPage({
        oauthConfigured: webAuth.oauthConfigured || webAuth.demoMode,
        inviteUrl: null,
        authError: url.searchParams.get("error") || "",
        nonce,
      });
      if (webAuth.demoMode) {
        html = html.replace('href="/auth/login"', 'href="/auth/demo"');
      }
      sendHtml(response, 200, html, nonce);
      return;
    }

    // ---------- Guide ----------
    if (pathname === "/guide" && method === "GET") {
      const html = renderGuidePage({ signedIn: Boolean(session), nonce });
      sendHtml(response, 200, html, nonce);
      return;
    }

    // ---------- Demo multi-tenant sign-in ----------
    if (pathname === "/auth/demo" && method === "GET") {
      if (!webAuth.demoMode) {
        redirect(response, "/");
        return;
      }
      const users = webAuth.demoUsers || [];
      const cards = users
        .map(
          (u) => `
        <form method="POST" action="/auth/demo" class="stack" style="margin:0">
          <input type="hidden" name="user" value="${u.id}" />
          <button type="submit" class="btn btn-primary" style="width:100%;justify-content:flex-start">
            <span class="btn-label">${u.global_name || u.username}</span>
            <span style="opacity:.7;font-size:.85em;margin-left:auto">@${u.username}</span>
          </button>
        </form>`,
        )
        .join("");
      const formHtml = `
        <div class="stack">
          <p class="muted">Live multi-tenant demo. Pick a workspace — each user has completely isolated servers, destination, and join history.</p>
          <div class="stack" style="gap:.6rem">${cards}</div>
          <hr class="rule">
          <p class="muted" style="font-size:.85em">Seeded tenants: Alice, Bob, Carol. Data never crosses workspaces.</p>
        </div>`;
      const { authShell } = await import("./web/layout.js");
      const html = authShell({
        title: "JoinWatch | Choose workspace",
        heading: "Multi-tenant sign-in",
        lead: "Select a demo user to enter their isolated Control Centre.",
        formHtml,
        footerHtml: `<div class="auth-links"><a href="/">Back</a> · <a href="/guide">Guide</a></div>`,
        nonce,
        side: {
          brand: "JoinWatch",
          headline: "True multi-tenant workspaces",
          copy: "Each tenant owns their destination channel, up to 40 source servers, and private join event history.",
          items: [
            ["Isolated data", "No cross-tenant leakage"],
            ["Seeded history", "Recent joins ready to explore"],
            ["Live APIs", "Add servers, set destination, search events"],
            ["Optional self-bot", "Fan-out joins when a token is set"],
          ],
        },
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname === "/auth/demo" && method === "POST") {
      if (!webAuth.demoMode) {
        sendJson(response, 400, { error: "Demo mode disabled" });
        return;
      }
      const raw = await readBody(request);
      const params = new URLSearchParams(raw);
      const userId = params.get("user") || "demo-alice";
      const demoUser =
        (webAuth.demoUsers || []).find((u) => u.id === userId) || {
          id: userId,
          username: userId.replace(/^demo-/, ""),
          global_name: userId,
        };
      await store.upsertTenant({
        tenant_id: demoUser.id,
        username: demoUser.username,
        global_name: demoUser.global_name,
      });
      const cookie = webAuth.createSessionCookie(
        {
          id: demoUser.id,
          tenant_id: demoUser.id,
          username: demoUser.username,
          global_name: demoUser.global_name,
        },
        request,
      );
      redirect(response, "/dashboard", [cookie]);
      return;
    }

    // Legacy login / invite / callback
    if (pathname === "/auth/login" && method === "GET") {
      redirect(response, webAuth.demoMode ? "/auth/demo" : "/");
      return;
    }
    if (pathname === "/auth/bot-invite" && method === "GET") {
      redirect(response, "/");
      return;
    }
    if (pathname === "/auth/callback" && method === "GET") {
      redirect(
        response,
        "/?error=" +
          encodeURIComponent("OAuth disabled in multi-tenant live demo"),
      );
      return;
    }
    if (
      pathname === "/auth/logout" &&
      (method === "POST" || method === "GET")
    ) {
      const cookie = webAuth.clearSessionCookie(request);
      redirect(response, "/", [cookie]);
      return;
    }

    // ---------- Dashboard page ----------
    if (pathname === "/dashboard" && method === "GET") {
      if (!session) {
        redirect(response, "/");
        return;
      }
      const tenantRow = await store.getTenant(session.tenant_id);
      const servers = await store.getServers(session.tenant_id);
      const tenant = {
        destinationChannelName: tenantRow?.destination_channel_name,
        destinationGuildName: tenantRow?.destination_guild_name,
        destinationGuildId: tenantRow?.destination_guild_id,
        destinationChannelId: tenantRow?.destination_channel_id,
        maxSourceServers:
          tenantRow?.max_source_servers || config.maxSourceServers,
        monitoredServers: servers.map((s) => ({
          id: s.guild_id,
          name: s.guild_name,
        })),
      };
      let html = renderDashboardPage({
        tenant,
        botOnline: Boolean(state.discordReady),
        nonce,
      });
      html = html
        .replaceAll("Self-Bot Online", "Multi-tenant Live")
        .replaceAll("Self-Bot", "JoinWatch");
      sendHtml(response, 200, html, nonce);
      return;
    }

    // ---------- Authenticated API ----------
    if (pathname.startsWith("/api/")) {
      if (!session) {
        sendJson(response, 401, { error: "Unauthorized" });
        return;
      }
      const tenantId = session.tenant_id;

      // GET /api/me
      if (pathname === "/api/me" && method === "GET") {
        const tenantRow = await store.getTenant(tenantId);
        const servers = await store.getServers(tenantId);
        const events = await store.listEvents(tenantId, { limit: 200 });
        const monitoredServers = servers.map((s) => ({
          id: s.guild_id,
          name: s.guild_name,
          added_at: s.added_at,
        }));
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
        const tenant = {
          tenantId: tenantRow.tenant_id,
          username: tenantRow.username,
          globalName: tenantRow.global_name,
          destinationGuildId: tenantRow.destination_guild_id,
          destinationGuildName: tenantRow.destination_guild_name,
          destinationChannelId: tenantRow.destination_channel_id,
          destinationChannelName: tenantRow.destination_channel_name,
          adminDmUserId: tenantRow.admin_dm_user_id,
          maxSourceServers:
            tenantRow.max_source_servers || config.maxSourceServers,
          monitorDestinationServer: tenantRow.monitor_destination_server,
          ignoreBots: tenantRow.ignore_bots,
          monitoredServers,
        };
        sendJson(response, 200, {
          user: {
            id: session.id,
            username: session.username,
            global_name: session.global_name,
            avatar_url: session.avatar_url,
          },
          tenant,
          botOnline: Boolean(state.discordReady),
          botTag: state.botTag || "JoinWatch (demo)",
          joinsLast24h: recent.length,
          hourlyBuckets,
          demoMode: Boolean(config.demoMode),
          maxSourceServers: config.maxSourceServers,
        });
        return;
      }

      // GET /api/me/servers
      if (pathname === "/api/me/servers" && method === "GET") {
        const servers = await store.getServers(tenantId);
        sendJson(response, 200, {
          servers: servers.map((s) => ({
            id: s.guild_id,
            name: s.guild_name,
            added_at: s.added_at,
          })),
        });
        return;
      }

      // POST /api/me/servers  (add or remove)
      if (pathname === "/api/me/servers" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        const guild_id = String(
          body.guildId || body.guild_id || "",
        ).trim();
        const guild_name = String(
          body.guildName || body.guild_name || body.name || guild_id,
        ).trim();
        if (!guild_id) {
          sendJson(response, 400, { error: "guildId required" });
          return;
        }
        try {
          if (body.remove || body.action === "remove") {
            await store.removeServer(tenantId, guild_id);
            sendJson(response, 200, { ok: true, removed: guild_id });
            return;
          }
          const server = await store.addServer(tenantId, {
            guild_id,
            guild_name,
          });
          sendJson(response, 200, {
            server: {
              id: server.guild_id,
              name: server.guild_name,
              added_at: server.added_at,
            },
          });
        } catch (err) {
          sendJson(response, 400, {
            error: err.message || String(err),
          });
        }
        return;
      }

      // DELETE /api/me/servers/:id
      if (
        pathname.startsWith("/api/me/servers/") &&
        method === "DELETE"
      ) {
        const guildId = decodeURIComponent(
          pathname.slice("/api/me/servers/".length),
        );
        if (!guildId) {
          sendJson(response, 400, { error: "guild id required" });
          return;
        }
        await store.removeServer(tenantId, guildId);
        sendJson(response, 200, { ok: true, removed: guildId });
        return;
      }

      // GET /api/me/guilds  (demo catalog)
      if (pathname === "/api/me/guilds" && method === "GET") {
        const monitored = await store.getServers(tenantId);
        const monIds = new Set(monitored.map((s) => s.guild_id));
        const catalog = [
          { id: "5555555555555555551", name: "Gaming Lounge" },
          { id: "5555555555555555552", name: "Dev Community" },
          { id: "5555555555555555553", name: "Crypto Signals" },
          { id: "6666666666666666661", name: "Support Desk" },
          { id: "6666666666666666662", name: "Partner Network" },
          { id: "7777777777777777771", name: "Design Hub" },
          { id: "7777777777777777772", name: "Moderation HQ" },
          { id: "8888888888888888881", name: "Alpha Testers" },
        ];
        const available = catalog.filter((g) => !monIds.has(g.id));
        sendJson(response, 200, {
          guilds: catalog,
          available,
          monitored: monitored.map((s) => ({
            id: s.guild_id,
            name: s.guild_name,
          })),
        });
        return;
      }

      // GET /api/me/guilds/:id/channels
      if (
        pathname.startsWith("/api/me/guilds/") &&
        pathname.endsWith("/channels") &&
        method === "GET"
      ) {
        const guildId = decodeURIComponent(
          pathname.slice(
            "/api/me/guilds/".length,
            -"/channels".length,
          ),
        );
        const channels = [
          { id: guildId.slice(0, -1) + "1", name: "join-alerts", type: 0 },
          { id: guildId.slice(0, -1) + "2", name: "admin-only", type: 0 },
          { id: guildId.slice(0, -1) + "3", name: "mod-log", type: 0 },
        ];
        sendJson(response, 200, { channels, guildId });
        return;
      }

      // POST /api/me/destination
      if (pathname === "/api/me/destination" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        const updated = await store.setDestination(tenantId, {
          destination_guild_id:
            body.destinationGuildId ||
            body.destination_guild_id ||
            null,
          destination_guild_name:
            body.destinationGuildName ||
            body.destination_guild_name ||
            null,
          destination_channel_id:
            body.destinationChannelId ||
            body.destination_channel_id ||
            null,
          destination_channel_name:
            body.destinationChannelName ||
            body.destination_channel_name ||
            null,
          admin_dm_user_id:
            body.adminDmUserId || body.admin_dm_user_id || null,
        });
        const servers = await store.getServers(tenantId);
        sendJson(response, 200, {
          tenant: {
            tenantId: updated.tenant_id,
            destinationGuildId: updated.destination_guild_id,
            destinationGuildName: updated.destination_guild_name,
            destinationChannelId: updated.destination_channel_id,
            destinationChannelName: updated.destination_channel_name,
            adminDmUserId: updated.admin_dm_user_id,
            maxSourceServers: updated.max_source_servers,
            monitoredServers: servers.map((s) => ({
              id: s.guild_id,
              name: s.guild_name,
            })),
          },
        });
        return;
      }

      // POST /api/me/settings
      if (pathname === "/api/me/settings" && method === "POST") {
        const raw = await readBody(request);
        const body = parseJsonBody(raw) || {};
        const updated = await store.updateSettings(tenantId, {
          monitor_destination_server: body.monitor_destination_server,
          ignore_bots: body.ignore_bots,
        });
        sendJson(response, 200, {
          tenant: {
            tenantId: updated.tenant_id,
            monitorDestinationServer: updated.monitor_destination_server,
            ignoreBots: updated.ignore_bots,
            maxSourceServers: updated.max_source_servers,
          },
        });
        return;
      }

      // GET /api/me/events
      if (pathname === "/api/me/events" && method === "GET") {
        const limit = Math.min(
          Number(url.searchParams.get("limit") || 50),
          200,
        );
        const query =
          url.searchParams.get("q") ||
          url.searchParams.get("query") ||
          "";
        const rawEvents = await store.listEvents(tenantId, {
          limit,
          query,
        });
        const events = rawEvents.map((e) => ({
          ...e,
          display_name: e.global_name || e.username,
          is_guild_owner: false,
          admin_channel_message_sent: e.delivered !== false,
          admin_dm_sent: false,
        }));
        sendJson(response, 200, { events });
        return;
      }

      // POST /api/me/test  — inject synthetic join
      if (pathname === "/api/me/test" && method === "POST") {
        const servers = await store.getServers(tenantId);
        const guild = servers[0] || {
          guild_id: "9999999999999999999",
          guild_name: "Demo Source Server",
        };
        const event = await store.appendEvent(tenantId, {
          guild_id: guild.guild_id,
          guild_name: guild.guild_name,
          user_id: String(Math.floor(Math.random() * 1e18)),
          username: "test_joiner_" + Math.floor(Math.random() * 1000),
          global_name: "Test Joiner",
          is_admin: Math.random() > 0.7,
          is_bot: false,
        });
        sendJson(response, 200, {
          summary:
            "Test join event recorded in your workspace history (demo delivery).",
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
    console.info(
      `JoinWatch multi-tenant Control Centre listening on port ${boundPort}.`,
    );
    if (config.demoMode) {
      console.info(
        "Running in LIVE multi-tenant demo mode (in-memory store; self-bot optional).",
      );
    }
  });

  return server;
}
