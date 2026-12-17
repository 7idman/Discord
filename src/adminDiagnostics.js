import { performance } from "node:perf_hooks";
import { isGuildTextChannel } from "./discordNotification.js";

export function isAdminUser(session, config) {
  if (!session?.userId || !Array.isArray(config?.adminUserIds)) {
    return false;
  }
  return config.adminUserIds.includes(session.userId);
}

export function buildProcessMetrics(httpMetrics = {}) {
  const mem = process.memoryUsage();
  return {
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    platform: process.platform,
    rssMb: Number((mem.rss / 1_048_576).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / 1_048_576).toFixed(1)),
    heapTotalMb: Number((mem.heapTotal / 1_048_576).toFixed(1)),
    totalRequests: Number(httpMetrics.totalRequests || 0),
    apiErrors4xx: Number(httpMetrics.apiErrors4xx || 0),
    apiErrors5xx: Number(httpMetrics.apiErrors5xx || 0),
    startedAt: httpMetrics.startedAt || null,
  };
}

function resolveTenantStatus(runtime, tenantRow) {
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
    wsPingMs: runtime?.wsPingMs ?? null,
    guildCount: runtime?.guildCount ?? 0,
    connectedAt: runtime?.connectedAt ?? null,
    lastEventAt: runtime?.lastEventAt ?? null,
    eventsProcessed: runtime?.eventsProcessed ?? 0,
    deliveryFailures: runtime?.deliveryFailures ?? 0,
  };
}

export async function inspectTenantDiagnostics({
  tenantId,
  store,
  clientManager,
}) {
  const tenant = await store.getTenant(tenantId);
  if (!tenant) return null;

  const [servers, events] = await Promise.all([
    store.getServers(tenantId),
    store.listEvents(tenantId, { limit: 50 }),
  ]);

  const runtime =
    clientManager?.getDiagnostics?.(tenantId) ??
    clientManager?.getStatus?.(tenantId) ?? {
      status: "offline",
      ready: false,
    };
  const liveClient = clientManager?.getClient?.(tenantId) ?? null;
  const effective = resolveTenantStatus(runtime, tenant);

  let destinationCheck = {
    status: "unconfigured",
    detail: "No destination channel or backup Admin DM configured.",
  };
  if (tenant.destinationChannelId) {
    if (!liveClient || !effective.ready) {
      destinationCheck = {
        status: "unknown",
        detail: `Configured (#${tenant.destinationChannelName || tenant.destinationChannelId}); client is ${effective.status}.`,
      };
    } else {
      const guildOk = Boolean(
        tenant.destinationGuildId &&
          liveClient.guilds?.cache?.get?.(tenant.destinationGuildId),
      );
      const channel = await liveClient.channels
        ?.fetch?.(tenant.destinationChannelId)
        .catch(() => null);
      const chGuildId = channel?.guildId ?? channel?.guild?.id ?? null;
      const sendable = Boolean(
        isGuildTextChannel(channel) &&
          (!tenant.destinationGuildId ||
            !chGuildId ||
            chGuildId === tenant.destinationGuildId),
      );
      if (guildOk && sendable) {
        destinationCheck = {
          status: "ok",
          detail: `Reachable (#${channel.name || tenant.destinationChannelName || tenant.destinationChannelId})`,
        };
      } else {
        destinationCheck = {
          status: "error",
          detail: guildOk
            ? "Destination channel is missing or not sendable by this client."
            : "Connected client is not in the destination server.",
        };
      }
    }
  } else if (tenant.adminDmUserId) {
    destinationCheck = {
      status: "ok",
      detail: `Backup Admin DM configured (${tenant.adminDmUserId}).`,
    };
  }

  const serverChecks = servers.map((s) => {
    const guildId = s.guildId || s.guild_id;
    const guildName = s.guildName || s.guild_name || guildId;
    const reachable =
      liveClient && effective.ready
        ? Boolean(liveClient.guilds?.cache?.get?.(guildId))
        : null;
    return {
      guildId,
      guildName,
      addedAt: s.addedAt || null,
      reachable,
    };
  });

  const recentErrors = events
    .filter(
      (e) =>
        (Array.isArray(e.delivery_errors) && e.delivery_errors.length > 0) ||
        (!e.admin_channel_message_sent && !e.admin_dm_sent),
    )
    .slice(0, 10)
    .map((e) => ({
      eventId: e.event_id,
      guildName: e.guild_name,
      username: e.username,
      joinedAt: e.joined_at,
      errors: e.delivery_errors || [],
    }));

  return {
    tenant,
    runtime: effective,
    destinationCheck,
    serverChecks,
    recentEventsCount: events.length,
    recentErrors,
  };
}

export async function buildAdminOverview({
  config,
  state,
  store,
  webAuth,
  clientManager,
  httpMetrics,
  recentServerErrors = [],
  activeSessions = [],
  currentAdminUserId = null,
  buildHourlyBuckets,
}) {
  const [tenants, allServers, recentEvents] = await Promise.all([
    store.listTenantsForAdmin ? store.listTenantsForAdmin() : [],
    store.listAllServersForAdmin ? store.listAllServersForAdmin() : [],
    store.listRecentEventsForAdmin
      ? store.listRecentEventsForAdmin({ limit: 200 })
      : [],
  ]);

  const serversCountByTenant = new Map();
  for (const s of allServers) {
    serversCountByTenant.set(
      s.tenantId,
      (serversCountByTenant.get(s.tenantId) || 0) + 1,
    );
  }

  const eventsByTenant = new Map();
  const failuresByTenant = new Map();
  let deliverySuccessCount = 0;
  let deliveryFailureCount = 0;

  for (const ev of recentEvents) {
    eventsByTenant.set(
      ev.tenant_id,
      (eventsByTenant.get(ev.tenant_id) || 0) + 1,
    );
    const hasErr =
      (Array.isArray(ev.delivery_errors) && ev.delivery_errors.length > 0) ||
      (!ev.admin_channel_message_sent && !ev.admin_dm_sent);
    if (hasErr) {
      deliveryFailureCount += 1;
      failuresByTenant.set(
        ev.tenant_id,
        (failuresByTenant.get(ev.tenant_id) || 0) + 1,
      );
    } else {
      deliverySuccessCount += 1;
    }
  }

  const activeByUser = new Map();
  for (const s of activeSessions) {
    if (s?.userId) activeByUser.set(s.userId, s);
  }

  const tenantMap = new Map();
  let tenantsWithToken = 0;
  let clientsReady = 0;
  let clientsConnecting = 0;
  let clientsError = 0;

  const tenantSummaries = tenants.map((t) => {
    const runtime =
      clientManager?.getDiagnostics?.(t.tenantId) ??
      clientManager?.getStatus?.(t.tenantId) ?? {
        status: "offline",
        ready: false,
      };
    const effective = resolveTenantStatus(runtime, t);
    const webSession = activeByUser.get(t.tenantId) ?? null;

    if (t.hasToken) tenantsWithToken += 1;
    if (effective.status === "ready") clientsReady += 1;
    else if (effective.status === "connecting") clientsConnecting += 1;
    else if (effective.status === "error") clientsError += 1;

    const summary = {
      tenantId: t.tenantId,
      username: t.username,
      globalName: t.globalName,
      avatarUrl: t.avatarUrl,
      hasToken: Boolean(t.hasToken),
      tokenLast4: t.tokenLast4 || null,
      clientStatus: effective.status,
      clientStatusMessage: effective.message,
      clientReadyAt: t.clientReadyAt || null,
      tokenUpdatedAt: t.tokenUpdatedAt || null,
      botOnline: effective.ready,
      botTag: effective.tag,
      wsPingMs: effective.wsPingMs,
      liveGuildCount: effective.guildCount,
      eventsProcessed: effective.eventsProcessed,
      deliveryFailures: effective.deliveryFailures,
      monitoredCount: serversCountByTenant.get(t.tenantId) || 0,
      maxSourceServers: config?.maxSourceServers || t.maxSourceServers || 100,
      destinationGuildId: t.destinationGuildId,
      destinationGuildName: t.destinationGuildName,
      destinationChannelId: t.destinationChannelId,
      destinationChannelName: t.destinationChannelName,
      adminDmUserId: t.adminDmUserId,
      ignoreBots: t.ignoreBots !== false,
      monitorDestinationServer: Boolean(t.monitorDestinationServer),
      recentEventsCount: eventsByTenant.get(t.tenantId) || 0,
      recentFailuresCount: failuresByTenant.get(t.tenantId) || 0,
      webOnline: Boolean(webSession),
      webSessionCount: webSession?.sessionCount || 0,
      webLastSeenAt: webSession?.lastSeenAt || null,
      webLastPath: webSession?.lastPath || null,
      isSelf: Boolean(currentAdminUserId && t.tenantId === currentAdminUserId),
      updatedAt: t.updatedAt,
    };
    tenantMap.set(t.tenantId, summary);
    return summary;
  });

  const activeConnections = [];
  const seenConnected = new Set();
  for (const s of activeSessions) {
    seenConnected.add(s.userId);
    const summary = tenantMap.get(s.userId);
    activeConnections.push({
      userId: s.userId,
      username: summary?.username || s.username || "unknown",
      globalName: summary?.globalName || s.globalName || null,
      webOnline: true,
      sessionCount: s.sessionCount || 1,
      lastSeenAt: s.lastSeenAt,
      lastPath: s.lastPath || "/dashboard",
      discordConnected: Boolean(summary?.botOnline),
      clientStatus: summary?.clientStatus || "offline",
      botTag: summary?.botTag || null,
      wsPingMs: summary?.wsPingMs ?? null,
      isSelf: Boolean(currentAdminUserId && s.userId === currentAdminUserId),
    });
  }
  for (const summary of tenantSummaries) {
    if (!summary.botOnline || seenConnected.has(summary.tenantId)) continue;
    seenConnected.add(summary.tenantId);
    activeConnections.push({
      userId: summary.tenantId,
      username: summary.username || "unknown",
      globalName: summary.globalName || null,
      webOnline: false,
      sessionCount: 0,
      lastSeenAt: summary.clientReadyAt || summary.updatedAt || null,
      lastPath: null,
      discordConnected: true,
      clientStatus: summary.clientStatus,
      botTag: summary.botTag || null,
      wsPingMs: summary.wsPingMs ?? null,
      isSelf: Boolean(
        currentAdminUserId && summary.tenantId === currentAdminUserId,
      ),
    });
  }

  const { hourlyBuckets, joinsLast24h } = buildHourlyBuckets(recentEvents);
  const totalDeliveries = deliverySuccessCount + deliveryFailureCount;
  const deliverySuccessRate =
    totalDeliveries > 0
      ? Math.round((deliverySuccessCount / totalDeliveries) * 100)
      : 100;

  return {
    generatedAt: new Date().toISOString(),
    currentAdminUserId,
    metrics: {
      supabaseReady: Boolean(state?.supabaseReady),
      totalTenants: tenantSummaries.length,
      onlineUsersCount: activeSessions.length,
      activeConnectionsCount: activeConnections.length,
      tenantsWithToken,
      clientsReady,
      clientsConnecting,
      clientsError,
      totalMonitoredServers: allServers.length,
      joinsLast24h,
      recentEventsCount: recentEvents.length,
      deliverySuccessCount,
      deliveryFailureCount,
      deliverySuccessRate,
      hourlyBuckets,
      lastMemberJoinAt: state?.lastMemberJoinAt ?? null,
    },
    activeConnections,
    environment: {
      oauthConfigured: Boolean(webAuth?.isOAuthConfigured?.()),
      sessionSecretPersistent: Boolean(config?.sessionSecret),
      publicBaseUrl: config?.publicBaseUrl || null,
      adminUserCount: config?.adminUserIds?.length || 0,
      maxSourceServers: config?.maxSourceServers || 100,
    },
    process: buildProcessMetrics(httpMetrics),
    tenants: tenantSummaries,
    recentEvents: recentEvents.slice(0, 100).map((e) => {
      const owner = tenantMap.get(e.tenant_id);
      return {
        ...e,
        tenant_username: owner?.username || e.tenant_id || "unknown",
        display_name: e.display_name || e.username,
        is_admin: Boolean(e.is_admin),
        is_guild_owner: Boolean(e.is_guild_owner),
        admin_channel_message_sent: Boolean(e.admin_channel_message_sent),
        admin_dm_sent: Boolean(e.admin_dm_sent),
      };
    }),
    recentServerErrors: recentServerErrors.slice(0, 25),
  };
}

export async function runSystemDiagnostics({
  config,
  state,
  store,
  webAuth,
  clientManager,
  httpMetrics,
}) {
  const checks = [];

  // 1. Supabase database & migrations check
  const dbStart = performance.now();
  try {
    if (typeof store?.verifyConnection === "function") {
      await store.verifyConnection();
    }
    const latencyMs = Math.round(performance.now() - dbStart);
    if (state) state.supabaseReady = true;
    checks.push({
      id: "supabase",
      label: "Supabase connection & migration schema",
      status: latencyMs > 2000 ? "warn" : "pass",
      latencyMs,
      detail: `Verified discord_tenants (token columns), discord_tenant_servers, and discord_member_events in ${latencyMs} ms.`,
    });
  } catch (err) {
    const latencyMs = Math.round(performance.now() - dbStart);
    if (state) state.supabaseReady = false;
    checks.push({
      id: "supabase",
      label: "Supabase connection & migration schema",
      status: "fail",
      latencyMs,
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. OAuth & Session security checks
  const oauthOk = Boolean(webAuth?.isOAuthConfigured?.());
  checks.push({
    id: "oauth",
    label: "Discord OAuth2 credentials",
    status: oauthOk ? "pass" : "fail",
    detail: oauthOk
      ? "DISCORD_APPLICATION_ID and DISCORD_CLIENT_SECRET are configured."
      : "Discord OAuth2 credentials are missing.",
  });

  const persistentSession = Boolean(config?.sessionSecret);
  checks.push({
    id: "session",
    label: "Session cookie encryption secret",
    status: persistentSession ? "pass" : "warn",
    detail: persistentSession
      ? "SESSION_SECRET is configured (cookies survive restarts)."
      : "Using ephemeral session secret; user sessions reset on restart.",
  });

  const adminCount = config?.adminUserIds?.length || 0;
  checks.push({
    id: "admin_acl",
    label: "Admin Console access control",
    status: adminCount > 0 ? "pass" : "warn",
    detail: `${adminCount} authorized Discord operator user ID(s) configured.`,
  });

  // 3. Per-tenant client & destination diagnostics
  const tenants = store?.listTenantsForAdmin
    ? await store.listTenantsForAdmin().catch(() => [])
    : [];
  const allServers = store?.listAllServersForAdmin
    ? await store.listAllServersForAdmin().catch(() => [])
    : [];

  const serversByTenant = new Map();
  for (const s of allServers) {
    if (!serversByTenant.has(s.tenantId)) serversByTenant.set(s.tenantId, []);
    serversByTenant.get(s.tenantId).push(s);
  }

  const tenantIssues = [];
  let readyCount = 0;
  let tokenCount = 0;
  let errorCount = 0;
  let unreachableDestinations = 0;
  let unreachableServers = 0;

  for (const t of tenants) {
    const runtime =
      clientManager?.getDiagnostics?.(t.tenantId) ??
      clientManager?.getStatus?.(t.tenantId) ?? {
        status: "offline",
        ready: false,
      };
    const effective = resolveTenantStatus(runtime, t);
    const tenantServers = serversByTenant.get(t.tenantId) || [];

    if (t.hasToken) tokenCount += 1;
    if (effective.ready) readyCount += 1;
    if (effective.status === "error") {
      errorCount += 1;
      tenantIssues.push({
        tenantId: t.tenantId,
        username: t.username,
        severity: "error",
        issue:
          effective.message ||
          "Saved Discord token failed to connect.",
      });
    } else if (t.hasToken && effective.status === "offline") {
      tenantIssues.push({
        tenantId: t.tenantId,
        username: t.username,
        severity: "warn",
        issue: "Token is saved in database, but runtime client is offline.",
      });
    }

    if ((t.hasToken || tenantServers.length > 0) && !t.destinationChannelId && !t.adminDmUserId) {
      tenantIssues.push({
        tenantId: t.tenantId,
        username: t.username,
        severity: "warn",
        issue: "No destination channel or backup Admin DM configured.",
      });
    }

    const liveClient = clientManager?.getClient?.(t.tenantId) ?? null;
    if (liveClient && effective.ready) {
      if (t.destinationChannelId) {
        const ch = await liveClient.channels
          ?.fetch?.(t.destinationChannelId)
          .catch(() => null);
        if (!isGuildTextChannel(ch)) {
          unreachableDestinations += 1;
          tenantIssues.push({
            tenantId: t.tenantId,
            username: t.username,
            severity: "error",
            issue: `Destination channel ${t.destinationChannelId} is unreachable by the connected client.`,
          });
        }
      }
      for (const s of tenantServers) {
        if (!liveClient.guilds?.cache?.get?.(s.guildId)) {
          unreachableServers += 1;
          tenantIssues.push({
            tenantId: t.tenantId,
            username: t.username,
            severity: "warn",
            issue: `Monitored server "${s.guildName}" (${s.guildId}) is not in the connected account's guild cache.`,
          });
        }
      }
    }
  }

  checks.push({
    id: "clients",
    label: "Per-tenant Discord clients",
    status:
      errorCount > 0 && readyCount === 0 && tokenCount > 0
        ? "fail"
        : errorCount > 0 || (tokenCount > readyCount)
          ? "warn"
          : "pass",
    detail: `${readyCount} ready of ${tokenCount} tenant(s) with saved tokens (${errorCount} error(s)).`,
  });

  checks.push({
    id: "routing",
    label: "Destination & source server reachability",
    status:
      unreachableDestinations > 0
        ? "fail"
        : unreachableServers > 0
          ? "warn"
          : "pass",
    detail: `${unreachableDestinations} unreachable destination(s), ${unreachableServers} unreachable monitored server(s) across connected clients.`,
  });

  const proc = buildProcessMetrics(httpMetrics);
  checks.push({
    id: "runtime",
    label: "Node.js runtime & HTTP error rate",
    status: proc.apiErrors5xx > 0 ? "warn" : "pass",
    detail: `Heap ${proc.heapUsedMb} MB / ${proc.heapTotalMb} MB (RSS ${proc.rssMb} MB), uptime ${proc.uptimeSeconds}s, ${proc.totalRequests} requests (${proc.apiErrors5xx} 5xx).`,
  });

  const overallStatus = checks.some((c) => c.status === "fail")
    ? "fail"
    : checks.some((c) => c.status === "warn")
      ? "warn"
      : "pass";

  return {
    generatedAt: new Date().toISOString(),
    overallStatus,
    checks,
    tenantIssues,
    process: proc,
  };
}
