import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { notifyAdmin } from "./discordNotification.js";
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
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  if (cookies.length > 0) {
    headers["Set-Cookie"] = cookies;
  }
  response.writeHead(302, headers);
  response.end();
}

async function readJsonBody(request, maxBytes = 65_536) {
  const chunks = [];
  let total = 0;

  for await (const chunk of request) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error("Request body too large.");
    }
    chunks.push(chunk);
  }

  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

function isMutatingMethod(method) {
  return method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
}

function passesFetchMetadata(request) {
  const site = String(request.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (!site) return true;
  return site === "same-origin" || site === "same-site" || site === "none";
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
    if (!Number.isFinite(joinedAt) || joinedAt < cutoff || joinedAt > now.getTime()) {
      continue;
    }

    joinsLast24h += 1;
    const index = Math.min(23, Math.floor((joinedAt - cutoff) / hourMs));
    buckets[index].count += 1;
  }

  return { hourlyBuckets: buckets, joinsLast24h };
}

function describeChannelType(channel) {
  const type = String(channel?.type ?? "");
  switch (type) {
    case "GUILD_NEWS":
      return "Announcement";
    case "GUILD_PUBLIC_THREAD":
      return "Public thread";
    case "GUILD_PRIVATE_THREAD":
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
    .filter(
      (channel) =>
        channel &&
        channel.isTextBased?.() &&
        !channel.isDMBased?.() &&
        typeof channel.send === "function",
    )
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map((channel) => ({
      id: channel.id,
      name: channel.name ?? channel.id,
      typeLabel: describeChannelType(channel),
    }));
}

export function startHealthServer({
  port,
  state,
  config = null,
  client = null,
  routeStore = null,
  database = null,
  webAuth = null,
  memberMonitor = null,
}) {
  const server = createServer((request, response) => {
    void handleRequest(request, response).catch((error) => {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`HTTP request error: ${msg}`);
      if (!response.headersSent) {
        sendJson(response, 500, { error: "Internal server error." });
      }
    });
  });

  async function requireAuthenticatedSession(request, response) {
    if (!webAuth || !routeStore) {
      sendJson(response, 503, { error: "Web workspace is not enabled." });
      return null;
    }

    const session = webAuth.readSession(request);
    if (!session) {
      sendJson(response, 401, { error: "Authentication required." });
      return null;
    }

    if (!routeStore.isHydrated()) {
      await routeStore.refresh().catch(() => {});
    }

    let tenant = routeStore.getTenant(session.userId);
    if (!tenant) {
      tenant = await routeStore.ensureTenant({
        tenantId: session.userId,
        username: session.username,
        globalName: session.globalName,
        avatarUrl: session.avatarUrl,
      });
    }

    return { session, tenant };
  }

  async function handleRequest(request, response) {
    const url = new URL(request.url ?? "/", "http://localhost");
    const pathname = url.pathname;
    const method = request.method ?? "GET";

    if (pathname === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(response, 405, { status: "method_not_allowed" });
        return;
      }
      sendJson(response, 200, {
        status: "ok",
        discordReady: state.discordReady,
        supabaseReady: state.supabaseReady,
        lastMemberJoinAt: state.lastMemberJoinAt,
      });
      return;
    }

    if (pathname === "/ready") {
      if (method !== "GET" && method !== "HEAD") {
        sendJson(response, 405, { status: "method_not_allowed" });
        return;
      }
      const ready = state.discordReady && state.supabaseReady;
      sendJson(response, ready ? 200 : 503, {
        status: ready ? "ready" : "not_ready",
        discordReady: state.discordReady,
        supabaseReady: state.supabaseReady,
      });
      return;
    }

    if (!webAuth || !routeStore) {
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

    // ── HTML Pages ────────────────────────────────────────────────────────────
    if (pathname === "/" && method === "GET") {
      const session = webAuth.readSession(request);
      if (session) {
        redirect(response, "/dashboard");
        return;
      }

      const nonce = randomBytes(16).toString("base64");
      let inviteUrl = null;
      try {
        inviteUrl = webAuth.buildBotInviteUrl({ request, client });
      } catch {
        inviteUrl = null;
      }

      const html = renderLandingPage({
        oauthConfigured: webAuth.isOAuthConfigured(client),
        inviteUrl,
        authError: url.searchParams.get("error") ?? "",
        nonce,
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    if (pathname === "/guide" && method === "GET") {
      const session = webAuth.readSession(request);
      const nonce = randomBytes(16).toString("base64");
      sendHtml(
        response,
        200,
        renderGuidePage({ signedIn: Boolean(session), nonce }),
        nonce,
      );
      return;
    }

    if (pathname === "/dashboard" && method === "GET") {
      const session = webAuth.readSession(request);
      if (!session) {
        redirect(response, "/");
        return;
      }

      if (!routeStore.isHydrated()) {
        await routeStore.refresh().catch(() => {});
      }

      const tenant =
        routeStore.getTenant(session.userId) ??
        (await routeStore.ensureTenant({
          tenantId: session.userId,
          username: session.username,
          globalName: session.globalName,
          avatarUrl: session.avatarUrl,
        }));

      const nonce = randomBytes(16).toString("base64");
      const html = renderDashboardPage({
        tenant,
        botOnline: state.discordReady,
        nonce,
      });
      sendHtml(response, 200, html, nonce);
      return;
    }

    // ── OAuth2 Routes ─────────────────────────────────────────────────────────
    if (pathname === "/auth/login" && method === "GET") {
      if (!webAuth.isOAuthConfigured(client)) {
        redirect(
          response,
          "/?error=Discord+OAuth2+is+not+configured+yet.+Set+DISCORD_APPLICATION_ID+and+DISCORD_CLIENT_SECRET.",
        );
        return;
      }

      const { rawState, cookieHeader } = webAuth.createStateCookie(
        "login",
        request,
      );
      const authorizeUrl = webAuth.buildAuthorizeUrl({
        request,
        client,
        stateCookieValue: rawState,
      });
      redirect(response, authorizeUrl, [cookieHeader]);
      return;
    }

    if (pathname === "/auth/bot-invite" && method === "GET") {
      const guildId = url.searchParams.get("guild_id");
      const cookies = [];
      let stateValue = null;

      if (webAuth.isOAuthConfigured(client)) {
        const stateCookie = webAuth.createStateCookie("invite", request);
        stateValue = stateCookie.rawState;
        cookies.push(stateCookie.cookieHeader);
      }

      const inviteUrl = webAuth.buildBotInviteUrl({
        request,
        client,
        guildId,
        state: stateValue,
      });
      redirect(response, inviteUrl, cookies);
      return;
    }

    if (pathname === "/auth/callback" && method === "GET") {
      const oauthError = url.searchParams.get("error");
      if (oauthError) {
        redirect(
          response,
          `/?error=${encodeURIComponent(url.searchParams.get("error_description") || oauthError)}`,
        );
        return;
      }

      const stateResult = webAuth.verifyStateCookie(
        request,
        url.searchParams.get("state"),
      );
      if (!stateResult) {
        redirect(
          response,
          "/?error=Invalid+or+expired+Discord+sign-in+session.+Please+try+again.",
        );
        return;
      }

      const code = url.searchParams.get("code");
      const baseUrl = resolveRequestBaseUrl(request, config);
      let session = webAuth.readSession(request);
      const setCookies = [stateResult.clearStateCookieHeader];

      if (code) {
        const tokenData = await webAuth.exchangeCode({
          code,
          redirectUri: `${baseUrl}/auth/callback`,
          client,
        });
        const profile = await webAuth.fetchDiscordProfile(tokenData.access_token);
        const created = webAuth.createSessionCookie(
          {
            ...profile,
            accessToken: tokenData.access_token,
          },
          request,
        );
        session = created.session;
        setCookies.push(created.cookieHeader);
      }

      if (!session) {
        redirect(response, "/?error=Sign-in+did+not+return+a+session.", setCookies);
        return;
      }

      if (!routeStore.isHydrated()) {
        await routeStore.refresh().catch(() => {});
      }

      await routeStore.ensureTenant({
        tenantId: session.userId,
        username: session.username,
        globalName: session.globalName,
        avatarUrl: session.avatarUrl,
      });

      const addedGuildId = url.searchParams.get("guild_id");
      if (addedGuildId && SNOWFLAKE_PATTERN.test(addedGuildId)) {
        let userGuilds = [];
        try {
          userGuilds = await webAuth.fetchUserGuilds(session, {
            forceRefresh: true,
          });
        } catch {
          userGuilds = [];
        }

        const matchedUserGuild = userGuilds.find((g) => g.id === addedGuildId);
        const liveGuild = client?.guilds?.cache?.get?.(addedGuildId);
        const guildName =
          liveGuild?.name ?? matchedUserGuild?.name ?? `Server ${addedGuildId}`;

        const addResult = await routeStore.addTenantServer(session.userId, {
          guildId: addedGuildId,
          guildName,
        });

        if (liveGuild) {
          memberMonitor?.subscribeGuild?.(liveGuild);
        }

        let notice = `Bot added to ${guildName}.`;
        if (addResult.status === "added") {
          notice = `Bot added and now monitoring ${guildName} (${addResult.count}/${addResult.maxSourceServers}).`;
        } else if (addResult.status === "capacity_full") {
          notice = `Bot added to ${guildName}, but your ${addResult.maxSourceServers}-server monitoring limit is full.`;
        }

        redirect(
          response,
          `/dashboard?added_guild=${encodeURIComponent(addedGuildId)}&notice=${encodeURIComponent(notice)}#servers`,
          setCookies,
        );
        return;
      }

      redirect(response, "/dashboard", setCookies);
      return;
    }

    if (pathname === "/auth/logout" && (method === "POST" || method === "GET")) {
      const clearHeaders = webAuth.clearSessionCookies(request);
      redirect(response, "/", clearHeaders, {
        "Clear-Site-Data": '"cookies", "storage", "cache"',
      });
      return;
    }

    // ── Authenticated Multi-Tenant JSON API ───────────────────────────────────
    if (pathname === "/api/me" && method === "GET") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      let events = [];
      if (database?.listMemberEventsForTenant) {
        events = await database
          .listMemberEventsForTenant(auth.tenant.tenantId, { limit: 200 })
          .catch(() => []);
      }

      const { hourlyBuckets, joinsLast24h } = buildHourlyBuckets(events);
      sendJson(response, 200, {
        tenant: auth.tenant,
        botOnline: state.discordReady,
        botTag: client?.user?.tag ?? null,
        joinsLast24h,
        hourlyBuckets,
      });
      return;
    }

    if (pathname === "/api/me/servers" && method === "GET") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const forceRefresh = url.searchParams.get("refresh") === "1";
      let userGuilds;
      try {
        userGuilds = await webAuth.fetchUserGuilds(auth.session, {
          forceRefresh,
        });
      } catch (error) {
        const status = error.statusCode === 401 ? 401 : 502;
        sendJson(response, status, {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      const monitoredIds = new Set(
        auth.tenant.monitoredServers.map((s) => s.guildId),
      );
      const userGuildMap = new Map(userGuilds.map((g) => [g.id, g]));

      const monitored = auth.tenant.monitoredServers.map((saved) => {
        const userGuild = userGuildMap.get(saved.guildId);
        const liveGuild = client?.guilds?.cache?.get?.(saved.guildId);
        return {
          id: saved.guildId,
          name: liveGuild?.name ?? userGuild?.name ?? saved.guildName,
          iconUrl: userGuild?.iconUrl ?? null,
          botPresent: Boolean(liveGuild),
        };
      });

      const availableToMonitor = [];
      const needsBotInvite = [];
      const destinationCandidates = [];

      for (const g of userGuilds) {
        const botPresent = Boolean(client?.guilds?.cache?.has?.(g.id));
        if (botPresent) {
          destinationCandidates.push({
            id: g.id,
            name: client?.guilds?.cache?.get?.(g.id)?.name ?? g.name,
            iconUrl: g.iconUrl,
          });

          const isExcludedDest =
            !auth.tenant.monitorDestinationServer &&
            auth.tenant.destinationGuildId === g.id;
          if (!monitoredIds.has(g.id) && !isExcludedDest) {
            availableToMonitor.push({
              id: g.id,
              name: client?.guilds?.cache?.get?.(g.id)?.name ?? g.name,
              iconUrl: g.iconUrl,
            });
          }
        } else {
          needsBotInvite.push(g);
        }
      }

      sendJson(response, 200, {
        monitored,
        availableToMonitor,
        needsBotInvite,
        destinationCandidates,
      });
      return;
    }

    const channelsMatch = /^\/api\/me\/guilds\/(\d{17,20})\/channels$/.exec(
      pathname,
    );
    if (channelsMatch && method === "GET") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const guildId = channelsMatch[1];
      let userGuilds;
      try {
        userGuilds = await webAuth.fetchUserGuilds(auth.session);
      } catch (error) {
        sendJson(response, error.statusCode === 401 ? 401 : 502, {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      if (!userGuilds.some((g) => g.id === guildId)) {
        sendJson(response, 403, {
          error: "You do not belong to that Discord server.",
        });
        return;
      }

      const liveGuild = client?.guilds?.cache?.get?.(guildId);
      if (!liveGuild) {
        sendJson(response, 404, {
          error: "The bot is not in that server yet.",
        });
        return;
      }

      const channels = await listGuildTextChannels(liveGuild);
      sendJson(response, 200, { channels });
      return;
    }

    if (pathname === "/api/me/destination" && method === "POST") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const body = await readJsonBody(request);
      const destinationGuildId = String(body.destinationGuildId ?? "").trim();
      const destinationChannelId = String(
        body.destinationChannelId ?? "",
      ).trim();
      const adminDmUserId = body.adminDmUserId
        ? String(body.adminDmUserId).trim()
        : null;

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

      let userGuilds;
      try {
        userGuilds = await webAuth.fetchUserGuilds(auth.session);
      } catch (error) {
        sendJson(response, error.statusCode === 401 ? 401 : 502, {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      if (!userGuilds.some((g) => g.id === destinationGuildId)) {
        sendJson(response, 403, {
          error: "You must belong to the destination server.",
        });
        return;
      }

      const liveGuild = client?.guilds?.cache?.get?.(destinationGuildId);
      if (!liveGuild) {
        sendJson(response, 404, {
          error: "Add the bot to that destination server first.",
        });
        return;
      }

      const channel = await client?.channels
        ?.fetch?.(destinationChannelId)
        .catch(() => null);
      if (
        !channel ||
        channel.guildId !== destinationGuildId ||
        !channel.isTextBased?.()
      ) {
        sendJson(response, 400, {
          error:
            "That channel was not found inside the selected destination server.",
        });
        return;
      }

      const updated = await routeStore.updateTenantSettings(
        auth.tenant.tenantId,
        {
          destinationGuildId: liveGuild.id,
          destinationGuildName: liveGuild.name,
          destinationChannelId: channel.id,
          destinationChannelName: channel.name ?? channel.id,
          adminDmUserId,
        },
      );

      sendJson(response, 200, { tenant: updated });
      return;
    }

    if (pathname === "/api/me/servers" && method === "POST") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const body = await readJsonBody(request);
      const guildId = String(body.guildId ?? "").trim();
      if (!SNOWFLAKE_PATTERN.test(guildId)) {
        sendJson(response, 400, { error: "Invalid Discord server ID." });
        return;
      }

      let userGuilds;
      try {
        userGuilds = await webAuth.fetchUserGuilds(auth.session);
      } catch (error) {
        sendJson(response, error.statusCode === 401 ? 401 : 502, {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      const userGuild = userGuilds.find((g) => g.id === guildId);
      if (!userGuild) {
        sendJson(response, 403, {
          error: "You must be a member of that server to monitor it.",
        });
        return;
      }

      const liveGuild = client?.guilds?.cache?.get?.(guildId);
      if (!liveGuild) {
        sendJson(response, 404, {
          error: "Add the bot to that server before monitoring it.",
        });
        return;
      }

      const result = await routeStore.addTenantServer(auth.tenant.tenantId, {
        guildId: liveGuild.id,
        guildName: liveGuild.name ?? userGuild.name,
      });

      if (result.status === "capacity_full") {
        sendJson(response, 409, {
          error: `You reached the maximum limit of ${result.maxSourceServers} monitored servers.`,
        });
        return;
      }

      if (result.status === "ignored_destination") {
        sendJson(response, 400, {
          error:
            "That is your destination server. Enable self-monitoring in Settings if you want to monitor it too.",
        });
        return;
      }

      memberMonitor?.subscribeGuild?.(liveGuild);

      sendJson(response, 200, result);
      return;
    }

    const removeServerMatch = /^\/api\/me\/servers\/(\d{17,20})$/.exec(pathname);
    if (removeServerMatch && method === "DELETE") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const guildId = removeServerMatch[1];
      const result = await routeStore.removeTenantServer(
        auth.tenant.tenantId,
        guildId,
      );
      sendJson(response, 200, result);
      return;
    }

    if (pathname === "/api/me/settings" && method === "POST") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const body = await readJsonBody(request);
      const adminDmUserId = Object.hasOwn(body, "adminDmUserId")
        ? body.adminDmUserId
          ? String(body.adminDmUserId).trim()
          : null
        : auth.tenant.adminDmUserId;
      if (adminDmUserId && !SNOWFLAKE_PATTERN.test(adminDmUserId)) {
        sendJson(response, 400, {
          error: "Backup Admin DM User ID must be a 17-20 digit Discord ID.",
        });
        return;
      }

      const updated = await routeStore.updateTenantSettings(
        auth.tenant.tenantId,
        {
          ignoreBots:
            typeof body.ignoreBots === "boolean"
              ? body.ignoreBots
              : auth.tenant.ignoreBots,
          monitorDestinationServer:
            typeof body.monitorDestinationServer === "boolean"
              ? body.monitorDestinationServer
              : auth.tenant.monitorDestinationServer,
          adminDmUserId,
        },
      );

      sendJson(response, 200, { tenant: updated });
      return;
    }

    if (pathname === "/api/me/events" && method === "GET") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const events = database?.listMemberEventsForTenant
        ? await database
            .listMemberEventsForTenant(auth.tenant.tenantId, { limit: 100 })
            .catch(() => [])
        : [];
      sendJson(response, 200, { events });
      return;
    }

    if (pathname === "/api/me/test" && method === "POST") {
      const auth = await requireAuthenticatedSession(request, response);
      if (!auth) return;

      const t = auth.tenant;
      if (!t.destinationChannelId && !t.adminDmUserId) {
        sendJson(response, 400, {
          error: "Choose a destination private channel or Admin DM first.",
        });
        return;
      }

      const sampleServer =
        t.monitoredServers[0] ??
        (t.destinationGuildId
          ? { guildId: t.destinationGuildId, guildName: t.destinationGuildName }
          : null);
      const liveGuild =
        (sampleServer && client?.guilds?.cache?.get?.(sampleServer.guildId)) ??
        {
          id: sampleServer?.guildId ?? t.destinationGuildId ?? "000000000000000000",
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
        eventId: randomUUID(),
        joinedAt: new Date(),
        isTest: true,
      });

      if (delivery.errors.length > 0 && !delivery.adminChannelMessageSent && !delivery.adminDmSent) {
        sendJson(response, 502, {
          error: delivery.errors.map((e) => e.message).join("; "),
          delivery,
        });
        return;
      }

      sendJson(response, 200, {
        summary: "Test alert delivered to your destination!",
        delivery,
      });
      return;
    }

    sendJson(response, 404, { status: "not_found" });
  }

  server.listen(port, "0.0.0.0", () => {
    const address = server.address();
    const boundPort =
      address && typeof address === "object" ? address.port : port;
    console.info(`Web & health server listening on port ${boundPort}.`);
  });

  return server;
}
