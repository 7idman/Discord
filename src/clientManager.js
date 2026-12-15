/**
 * One isolated discord.js-selfbot-v13 Client per tenant.
 * Clients never share state; each only monitors & writes events for its own tenant_id.
 */

import { randomUUID } from "node:crypto";
import { createDeliveryQueue } from "./deliveryQueue.js";
import { notifyAdmin } from "./discordNotification.js";
import { buildMemberJoinRecord } from "./memberEvent.js";
import { createMemberMonitor } from "./memberMonitor.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

async function defaultClientFactory() {
  const { Client } = await import("discord.js-selfbot-v13");
  return new Client({ checkUpdate: false });
}

export function createClientManager({
  store,
  onStatusChange,
  onJoinRecorded,
  clientFactory = defaultClientFactory,
  readyGraceMs = 1_200,
} = {}) {
  /** @type {Map<string, { client: any, token: string, status: string, message: string | null, tag: string | null, userId: string | null, monitor: any, deliveryQueue: any, destroyed: boolean }>} */
  const clients = new Map();
  /** @type {Map<string, Promise<any>>} */
  const tenantLocks = new Map();
  /** @type {Map<string, Promise<void>>} */
  const statusChains = new Map();
  /** @type {Map<string, { tenant: any, servers: any[], expiresAt: number }>} */
  const tenantConfigCache = new Map();
  const TENANT_CACHE_TTL_MS = 5_000;

  function invalidateTenantCache(tenantId) {
    if (tenantId) tenantConfigCache.delete(tenantId);
    else tenantConfigCache.clear();
  }

  async function loadTenantAndServers(tenantId) {
    const cached = tenantConfigCache.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) {
      return { tenant: cached.tenant, servers: cached.servers };
    }
    const [tenant, servers] = await Promise.all([
      store.getTenant(tenantId),
      store.getServers(tenantId),
    ]);
    if (tenant) {
      tenantConfigCache.set(tenantId, {
        tenant,
        servers,
        expiresAt: Date.now() + TENANT_CACHE_TTL_MS,
      });
    }
    return { tenant, servers };
  }

  function withTenantLock(tenantId, task) {
    const prev = tenantLocks.get(tenantId) ?? Promise.resolve();
    const next = prev.then(task, task);
    const marker = next.catch(() => {});
    tenantLocks.set(tenantId, marker);
    marker.finally(() => {
      if (tenantLocks.get(tenantId) === marker) {
        tenantLocks.delete(tenantId);
      }
    });
    return next;
  }

  function emitStatus(tenantId, status, message = null) {
    const entry = clients.get(tenantId);
    if (entry) {
      entry.status = status;
      entry.message = message;
    }
    if (typeof onStatusChange === "function") {
      const prev = statusChains.get(tenantId) ?? Promise.resolve();
      const next = prev
        .then(() => onStatusChange(tenantId, status, message))
        .catch((err) => {
          console.warn(
            `[client:${tenantId}] status callback error:`,
            errorMessage(err),
          );
        });
      statusChains.set(tenantId, next);
      next.finally(() => {
        if (statusChains.get(tenantId) === next) {
          statusChains.delete(tenantId);
        }
      });
    }
  }

  async function handleMemberJoin(tenantId, entry, member) {
    if (entry.destroyed || !member?.guild || !member?.user) return;

    const guildId = member.guild.id;
    const userId = member.user.id;
    if (!entry.monitor.shouldProcessJoin(guildId, userId)) return;

    const { tenant, servers } = await loadTenantAndServers(tenantId);
    if (!tenant || entry.destroyed || clients.get(tenantId) !== entry) return;

    if (tenant.ignoreBots !== false && member.user.bot) return;

    const monitored = servers.some(
      (s) => s.guildId === guildId || s.guild_id === guildId,
    );
    const isDestination = Boolean(
      tenant.monitorDestinationServer && tenant.destinationGuildId === guildId,
    );

    if (!monitored && !isDestination) return;

    const raidSurgeCount = entry.monitor.recordGuildJoinVelocity(guildId);
    const eventId = randomUUID();
    const joinedAt =
      member.joinedAt instanceof Date && !Number.isNaN(member.joinedAt.getTime())
        ? member.joinedAt
        : new Date();

    const destinations = {
      channels: tenant.destinationChannelId
        ? [
            {
              channelId: tenant.destinationChannelId,
              destinationGuildId: tenant.destinationGuildId,
              routeId: null,
              source: "tenant",
            },
          ]
        : [],
      dmUsers: tenant.adminDmUserId
        ? [
            {
              userId: tenant.adminDmUserId,
              routeId: null,
              source: "tenant",
            },
          ]
        : [],
    };

    const hasDestination =
      destinations.channels.length > 0 || destinations.dmUsers.length > 0;
    const delivery = hasDestination
      ? await notifyAdmin({
          client: entry.client,
          member,
          destinations,
          eventId,
          joinedAt,
          raidSurgeCount,
          deliveryQueue: entry.deliveryQueue,
        })
      : {
          adminDmSent: false,
          adminChannelMessageSent: false,
          routeResults: [],
          errors: [],
        };

    const record = buildMemberJoinRecord({
      eventId,
      tenantId,
      member,
      delivery,
      joinedAt,
    });
    if (entry.destroyed || clients.get(tenantId) !== entry) return;
    await store.appendEvent(tenantId, record);
    entry.eventsProcessed += 1;
    entry.lastEventAt = record.joined_at;
    if (delivery.errors?.length > 0 && !delivery.adminChannelMessageSent && !delivery.adminDmSent) {
      entry.deliveryFailures += 1;
    }

    if (typeof onJoinRecorded === "function") {
      onJoinRecorded(tenantId, record);
    }

    console.info(
      `[client:${tenantId}] join ${member.user.username || userId} in ${member.guild.name || guildId}`,
    );
  }

  async function stopEntry(tenantId, { silent = false } = {}) {
    invalidateTenantCache(tenantId);
    const entry = clients.get(tenantId);
    if (!entry) return;
    entry.destroyed = true;
    clients.delete(tenantId);
    try {
      entry.client.destroy?.();
    } catch {
      /* ignore */
    }
    if (!silent) {
      emitStatus(tenantId, "offline", null);
    }
  }

  async function stopClient(tenantId) {
    await withTenantLock(tenantId, () => stopEntry(tenantId, { silent: false }));
    const pendingStatus = statusChains.get(tenantId);
    if (pendingStatus) {
      await pendingStatus;
    }
  }

  async function waitForInitialReady(entry, client) {
    if (
      entry.destroyed ||
      entry.status !== "connecting" ||
      readyGraceMs <= 0 ||
      typeof client?.once !== "function"
    ) {
      return;
    }

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        client.off?.("ready", finish);
        client.off?.("error", finish);
        client.off?.("invalidated", finish);
        client.off?.("shardDisconnect", finish);
        resolve();
      };
      const timer = setTimeout(finish, readyGraceMs);
      client.once("ready", finish);
      client.once("error", finish);
      client.once("invalidated", finish);
      client.once("shardDisconnect", finish);
    });
  }

  async function startClient(tenantId, token) {
    const trimmed = String(token || "").trim();
    if (!trimmed || trimmed.length < 20) {
      throw new Error("Invalid Discord user token.");
    }

    return withTenantLock(tenantId, async () => {
      await stopEntry(tenantId, { silent: true });

      let client;
      try {
        client = await clientFactory();
      } catch (err) {
        throw new Error(
          `discord.js-selfbot-v13 failed to load: ${errorMessage(err)}`,
        );
      }

      const entry = {
        client,
        token: trimmed,
        status: "connecting",
        message: null,
        tag: null,
        userId: null,
        connectedAt: null,
        lastEventAt: null,
        eventsProcessed: 0,
        deliveryFailures: 0,
        monitor: createMemberMonitor({ client }),
        deliveryQueue: createDeliveryQueue(),
        destroyed: false,
      };

      clients.set(tenantId, entry);
      emitStatus(tenantId, "connecting", null);

      const isCurrentEntry = () =>
        !entry.destroyed && clients.get(tenantId) === entry;

      const markReady = (initial) => {
        if (!isCurrentEntry()) return;
        entry.tag = client.user?.tag || client.user?.username || "user";
        entry.userId = client.user?.id || null;
        if (!entry.connectedAt) {
          entry.connectedAt = new Date().toISOString();
        }
        emitStatus(tenantId, "ready", `Connected as ${entry.tag}`);
        if (initial) {
          console.info(`[client:${tenantId}] ready as ${entry.tag}`);
        } else {
          console.info(`[client:${tenantId}] resumed as ${entry.tag}`);
        }

        void store
          .getServers(tenantId)
          .then((rows) => {
            if (!isCurrentEntry()) return;
            return entry.monitor.subscribeMany(
              rows.map((s) => s.guildId || s.guild_id).filter(Boolean),
            );
          })
          .catch((err) => {
            console.warn(
              `[client:${tenantId}] guild subscription warning:`,
              errorMessage(err),
            );
          });
      };

      client.on("ready", () => {
        markReady(true);
      });

      client.on("shardResume", () => {
        markReady(false);
      });

      client.on("shardReady", () => {
        if (entry.status !== "ready") {
          markReady(false);
        }
      });

      client.on("shardReconnecting", () => {
        if (!isCurrentEntry()) return;
        if (entry.status !== "connecting") {
          emitStatus(tenantId, "connecting", "Reconnecting to Discord gateway…");
        }
      });

      client.on("shardDisconnect", (event) => {
        if (!isCurrentEntry()) return;
        const code = event?.code;
        if (code === 4004) {
          emitStatus(
            tenantId,
            "error",
            "Discord rejected this user token (4004 Authentication failed).",
          );
          return;
        }
        if (entry.status === "ready") {
          emitStatus(
            tenantId,
            "connecting",
            `Gateway disconnected${code ? ` (${code})` : ""}; waiting to reconnect…`,
          );
        }
      });

      client.on("error", (err) => {
        if (!isCurrentEntry()) return;
        console.error(`[client:${tenantId}] error:`, errorMessage(err));
        emitStatus(tenantId, "error", errorMessage(err));
      });

      client.on("invalidated", () => {
        if (!isCurrentEntry()) return;
        emitStatus(
          tenantId,
          "error",
          "Discord session invalidated. Save a fresh token.",
        );
      });

      client.on("guildMemberAdd", async (member) => {
        if (!isCurrentEntry()) return;
        try {
          await handleMemberJoin(tenantId, entry, member);
        } catch (err) {
          console.error(
            `[client:${tenantId}] guildMemberAdd:`,
            errorMessage(err),
          );
        }
      });

      client.on("messageCreate", async (message) => {
        if (!isCurrentEntry() || message?.type !== "GUILD_MEMBER_JOIN") return;
        try {
          const member = await entry.monitor.resolveMemberFromJoinMessage(message);
          if (member && isCurrentEntry()) {
            await handleMemberJoin(tenantId, entry, member);
          }
        } catch (err) {
          console.error(
            `[client:${tenantId}] messageCreate join fallback:`,
            errorMessage(err),
          );
        }
      });

      try {
        await client.login(trimmed);
        await waitForInitialReady(entry, client);
      } catch (err) {
        entry.destroyed = true;
        if (clients.get(tenantId) === entry) {
          clients.delete(tenantId);
        }
        try {
          client.destroy?.();
        } catch {
          /* ignore */
        }
        emitStatus(tenantId, "error", errorMessage(err));
        throw err;
      }

      return client;
    });
  }

  async function startAllFromStore() {
    const rows = await store.listTenantsWithTokens();
    let started = 0;
    for (const row of rows) {
      if (!row.discord_user_token) continue;
      try {
        await startClient(row.tenant_id, row.discord_user_token);
        started += 1;
      } catch (err) {
        console.error(
          `[clientManager] failed to start ${row.tenant_id}:`,
          errorMessage(err),
        );
      }
    }
    console.info(
      `[clientManager] started ${started} tenant client(s) of ${rows.length} with tokens`,
    );
    return started;
  }

  function getClient(tenantId) {
    return clients.get(tenantId)?.client ?? null;
  }

  function subscribeGuild(tenantId, guildId) {
    const entry = clients.get(tenantId);
    const guild = entry?.client?.guilds?.cache?.get?.(guildId);
    if (!entry || !guild) return false;
    return entry.monitor.subscribeGuild(guild);
  }

  function getStatus(tenantId) {
    const entry = clients.get(tenantId);
    if (!entry) {
      return {
        status: "offline",
        ready: false,
        tag: null,
        userId: null,
        message: null,
      };
    }
    return {
      status: entry.status,
      ready: entry.status === "ready",
      tag: entry.tag || entry.client?.user?.tag || null,
      userId: entry.userId || entry.client?.user?.id || null,
      message: entry.message || null,
    };
  }

  function readWsPing(client) {
    const ping = client?.ws?.ping;
    return typeof ping === "number" && Number.isFinite(ping) && ping >= 0
      ? Math.round(ping)
      : null;
  }

  function getDiagnostics(tenantId) {
    const entry = clients.get(tenantId);
    if (!entry) {
      return {
        status: "offline",
        ready: false,
        tag: null,
        userId: null,
        message: null,
        wsPingMs: null,
        guildCount: 0,
        cachedGuildIds: [],
        connectedAt: null,
        lastEventAt: null,
        eventsProcessed: 0,
        deliveryFailures: 0,
      };
    }
    const cache = entry.client?.guilds?.cache;
    const cachedGuildIds =
      cache && typeof cache.keys === "function" ? [...cache.keys()] : [];
    return {
      status: entry.status,
      ready: entry.status === "ready",
      tag: entry.tag || entry.client?.user?.tag || null,
      userId: entry.userId || entry.client?.user?.id || null,
      message: entry.message || null,
      wsPingMs: readWsPing(entry.client),
      guildCount: cachedGuildIds.length,
      cachedGuildIds,
      connectedAt: entry.connectedAt,
      lastEventAt: entry.lastEventAt,
      eventsProcessed: entry.eventsProcessed,
      deliveryFailures: entry.deliveryFailures,
    };
  }

  function listStatuses() {
    const out = [];
    for (const [tenantId, entry] of clients) {
      const guildCount = entry.client?.guilds?.cache?.size ?? 0;
      out.push({
        tenantId,
        status: entry.status,
        ready: entry.status === "ready",
        tag: entry.tag || entry.client?.user?.tag || null,
        userId: entry.userId || entry.client?.user?.id || null,
        wsPingMs: readWsPing(entry.client),
        guildCount,
        connectedAt: entry.connectedAt,
        lastEventAt: entry.lastEventAt,
        eventsProcessed: entry.eventsProcessed,
        deliveryFailures: entry.deliveryFailures,
      });
    }
    return out;
  }

  async function destroyAll() {
    const ids = new Set([...clients.keys(), ...tenantLocks.keys()]);
    await Promise.all([...ids].map((id) => stopClient(id)));
  }

  return {
    startClient,
    stopClient,
    startAllFromStore,
    invalidateTenantCache,
    getClient,
    subscribeGuild,
    getStatus,
    getDiagnostics,
    listStatuses,
    destroyAll,
  };
}
