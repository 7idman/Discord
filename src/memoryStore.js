/**
 * In-memory multi-tenant store for JoinWatch live mode.
 * Supports many isolated user workspaces (tenants).
 */

import { randomUUID } from "node:crypto";

const MAX_EVENTS_PER_TENANT = 500;

function nowIso() {
  return new Date().toISOString();
}

export function createMemoryStore({ maxSourceServers = 100 } = {}) {
  /** @type {Map<string, object>} tenantId -> tenant */
  const tenants = new Map();
  /** @type {Map<string, Map<string, object>>} tenantId -> (guildId -> server) */
  const tenantServers = new Map();
  /** @type {Map<string, object[]>} tenantId -> events (newest first) */
  const tenantEvents = new Map();

  // Seed several demo tenants so multi-tenancy is immediately visible.
  const seedUsers = [
    {
      tenant_id: "demo-alice",
      username: "alice",
      global_name: "Alice Chen",
      avatar_url: null,
      destination_guild_id: "1111111111111111111",
      destination_guild_name: "Alice Admin HQ",
      destination_channel_id: "2222222222222222222",
      destination_channel_name: "join-alerts",
      admin_dm_user_id: null,
      max_source_servers: maxSourceServers,
      monitor_destination_server: false,
      ignore_bots: true,
    },
    {
      tenant_id: "demo-bob",
      username: "bob",
      global_name: "Bob Rivera",
      avatar_url: null,
      destination_guild_id: "3333333333333333333",
      destination_guild_name: "Bob Ops",
      destination_channel_id: "4444444444444444444",
      destination_channel_name: "member-joins",
      admin_dm_user_id: null,
      max_source_servers: maxSourceServers,
      monitor_destination_server: false,
      ignore_bots: true,
    },
    {
      tenant_id: "demo-carol",
      username: "carol",
      global_name: "Carol Nguyen",
      avatar_url: null,
      destination_guild_id: null,
      destination_guild_name: null,
      destination_channel_id: null,
      destination_channel_name: null,
      admin_dm_user_id: null,
      max_source_servers: maxSourceServers,
      monitor_destination_server: false,
      ignore_bots: true,
    },
  ];

  for (const u of seedUsers) {
    const t = {
      ...u,
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    tenants.set(t.tenant_id, t);
    tenantServers.set(t.tenant_id, new Map());
    tenantEvents.set(t.tenant_id, []);
  }

  // Seed servers for alice & bob
  const aliceServers = [
    { guild_id: "5555555555555555551", guild_name: "Gaming Lounge" },
    { guild_id: "5555555555555555552", guild_name: "Dev Community" },
    { guild_id: "5555555555555555553", guild_name: "Crypto Signals" },
  ];
  for (const s of aliceServers) {
    tenantServers.get("demo-alice").set(s.guild_id, {
      ...s,
      added_at: nowIso(),
    });
  }

  const bobServers = [
    { guild_id: "6666666666666666661", guild_name: "Support Desk" },
    { guild_id: "6666666666666666662", guild_name: "Partner Network" },
  ];
  for (const s of bobServers) {
    tenantServers.get("demo-bob").set(s.guild_id, {
      ...s,
      added_at: nowIso(),
    });
  }

  // Seed join events
  function seedEvent(tenantId, overrides) {
    const list = tenantEvents.get(tenantId) || [];
    const ev = {
      id: randomUUID(),
      tenant_id: tenantId,
      guild_id: overrides.guild_id,
      guild_name: overrides.guild_name,
      user_id: overrides.user_id,
      username: overrides.username,
      global_name: overrides.global_name || null,
      avatar_url: null,
      is_bot: false,
      is_admin: Boolean(overrides.is_admin),
      joined_at: overrides.joined_at || nowIso(),
      delivered: true,
      ...overrides,
    };
    list.unshift(ev);
    tenantEvents.set(tenantId, list.slice(0, MAX_EVENTS_PER_TENANT));
  }

  const recent = Date.now();
  seedEvent("demo-alice", {
    guild_id: "5555555555555555551",
    guild_name: "Gaming Lounge",
    user_id: "7777777777777777771",
    username: "newplayer42",
    global_name: "New Player",
    is_admin: false,
    joined_at: new Date(recent - 5 * 60_000).toISOString(),
  });
  seedEvent("demo-alice", {
    guild_id: "5555555555555555552",
    guild_name: "Dev Community",
    user_id: "7777777777777777772",
    username: "codefox",
    global_name: "Code Fox",
    is_admin: true,
    joined_at: new Date(recent - 25 * 60_000).toISOString(),
  });
  seedEvent("demo-alice", {
    guild_id: "5555555555555555551",
    guild_name: "Gaming Lounge",
    user_id: "7777777777777777773",
    username: "streamer_x",
    global_name: "Streamer X",
    is_admin: false,
    joined_at: new Date(recent - 90 * 60_000).toISOString(),
  });
  seedEvent("demo-bob", {
    guild_id: "6666666666666666661",
    guild_name: "Support Desk",
    user_id: "8888888888888888881",
    username: "ticket_user",
    global_name: "Ticket User",
    is_admin: false,
    joined_at: new Date(recent - 12 * 60_000).toISOString(),
  });

  function ensureTenant(tenantId) {
    if (!tenants.has(tenantId)) {
      tenants.set(tenantId, {
        tenant_id: tenantId,
        username: tenantId,
        global_name: null,
        avatar_url: null,
        destination_guild_id: null,
        destination_guild_name: null,
        destination_channel_id: null,
        destination_channel_name: null,
        admin_dm_user_id: null,
        max_source_servers: maxSourceServers,
        monitor_destination_server: false,
        ignore_bots: true,
        created_at: nowIso(),
        updated_at: nowIso(),
      });
      tenantServers.set(tenantId, new Map());
      tenantEvents.set(tenantId, []);
    }
    return tenants.get(tenantId);
  }

  return {
    async verifyConnection() {
      return true;
    },

    async getTenant(tenantId) {
      return tenants.get(tenantId) || null;
    },

    async upsertTenant(partial) {
      const id = partial.tenant_id;
      if (!id) throw new Error("tenant_id required");
      const existing = ensureTenant(id);
      const next = {
        ...existing,
        ...partial,
        tenant_id: id,
        updated_at: nowIso(),
      };
      tenants.set(id, next);
      return next;
    },

    async listTenants() {
      return Array.from(tenants.values());
    },

    async getServers(tenantId) {
      ensureTenant(tenantId);
      return Array.from(tenantServers.get(tenantId).values());
    },

    async addServer(tenantId, { guild_id, guild_name }) {
      ensureTenant(tenantId);
      const map = tenantServers.get(tenantId);
      if (map.has(guild_id)) {
        const s = map.get(guild_id);
        s.guild_name = guild_name || s.guild_name;
        return s;
      }
      if (map.size >= maxSourceServers) {
        throw new Error(`Maximum of ${maxSourceServers} source servers reached.`);
      }
      const s = {
        guild_id,
        guild_name: guild_name || guild_id,
        added_at: nowIso(),
      };
      map.set(guild_id, s);
      return s;
    },

    async removeServer(tenantId, guildId) {
      ensureTenant(tenantId);
      return tenantServers.get(tenantId).delete(guildId);
    },

    async setDestination(tenantId, dest) {
      const t = ensureTenant(tenantId);
      const next = {
        ...t,
        destination_guild_id: dest.destination_guild_id ?? null,
        destination_guild_name: dest.destination_guild_name ?? null,
        destination_channel_id: dest.destination_channel_id ?? null,
        destination_channel_name: dest.destination_channel_name ?? null,
        admin_dm_user_id: dest.admin_dm_user_id ?? t.admin_dm_user_id,
        updated_at: nowIso(),
      };
      tenants.set(tenantId, next);
      return next;
    },

    async updateSettings(tenantId, settings) {
      const t = ensureTenant(tenantId);
      const next = {
        ...t,
        monitor_destination_server:
          settings.monitor_destination_server ?? t.monitor_destination_server,
        ignore_bots: settings.ignore_bots ?? t.ignore_bots,
        max_source_servers: settings.max_source_servers ?? t.max_source_servers,
        updated_at: nowIso(),
      };
      tenants.set(tenantId, next);
      return next;
    },

    async listEvents(tenantId, { limit = 50, query = "" } = {}) {
      ensureTenant(tenantId);
      let list = tenantEvents.get(tenantId) || [];
      if (query) {
        const q = query.toLowerCase();
        list = list.filter(
          (e) =>
            (e.username || "").toLowerCase().includes(q) ||
            (e.global_name || "").toLowerCase().includes(q) ||
            (e.guild_name || "").toLowerCase().includes(q) ||
            (e.user_id || "").includes(q),
        );
      }
      return list.slice(0, limit);
    },

    async appendEvent(tenantId, event) {
      ensureTenant(tenantId);
      const list = tenantEvents.get(tenantId) || [];
      const full = {
        id: randomUUID(),
        tenant_id: tenantId,
        delivered: true,
        joined_at: nowIso(),
        is_bot: false,
        is_admin: false,
        ...event,
      };
      list.unshift(full);
      tenantEvents.set(tenantId, list.slice(0, MAX_EVENTS_PER_TENANT));
      return full;
    },

    get tenantsCount() {
      return tenants.size;
    },

    async refresh() {
      return { tenantsCount: tenants.size };
    },
  };
}
