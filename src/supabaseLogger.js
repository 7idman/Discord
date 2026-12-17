import { createClient } from "@supabase/supabase-js";

const GLOBAL_DESTINATION_KEY = "global_destination";

function databaseError(action, error) {
  const code = error.code ? ` [${error.code}]` : "";
  return new Error(`Supabase ${action} failed${code}: ${error.message}`);
}

function toCamelDestination(row) {
  if (!row) return null;

  return {
    destinationGuildId: row.destination_guild_id ?? null,
    destinationGuildName: row.destination_guild_name ?? null,
    destinationChannelId: row.destination_channel_id ?? null,
    destinationChannelName: row.destination_channel_name ?? null,
    adminUserId: row.admin_user_id ?? null,
    updatedByUserId: row.updated_by_user_id ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function toCamelMonitoredServer(row) {
  return {
    guildId: row.guild_id,
    guildName: row.guild_name,
    addedAt: row.added_at ?? null,
  };
}

function toCamelTenant(row) {
  if (!row) return null;

  return {
    tenantId: row.tenant_id,
    username: row.username ?? "unknown",
    globalName: row.global_name ?? null,
    avatarUrl: row.avatar_url ?? null,
    destinationGuildId: row.destination_guild_id ?? null,
    destinationGuildName: row.destination_guild_name ?? null,
    destinationChannelId: row.destination_channel_id ?? null,
    destinationChannelName: row.destination_channel_name ?? null,
    adminDmUserId: row.admin_dm_user_id ?? null,
    maxSourceServers: Number(row.max_source_servers ?? 100),
    monitorDestinationServer: Boolean(row.monitor_destination_server),
    ignoreBots: row.ignore_bots !== false,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function toCamelTenantServer(row) {
  return {
    tenantId: row.tenant_id,
    guildId: row.guild_id,
    guildName: row.guild_name,
    addedAt: row.added_at ?? null,
  };
}

export function createSupabaseLogger(config) {
  const client = createClient(
    config.supabaseUrl,
    config.supabaseServiceRoleKey,
    {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    },
  );

  return Object.freeze({
    async verifyConnection() {
      const checks = [
        [
          "connection check",
          client
            .from("discord_member_events")
            .select(
              "event_id,is_admin,is_guild_owner,roles,route_results,tenant_id",
            )
            .limit(1),
        ],
        [
          "settings table check",
          client
            .from("discord_bot_settings")
            .select("setting_key")
            .limit(1),
        ],
        [
          "monitored servers table check",
          client
            .from("discord_monitored_servers")
            .select("guild_id")
            .limit(1),
        ],
        [
          "tenants table check",
          client.from("discord_tenants").select("tenant_id").limit(1),
        ],
        [
          "tenant servers table check",
          client
            .from("discord_tenant_servers")
            .select("tenant_id,guild_id")
            .limit(1),
        ],
      ];

      for (const [label, query] of checks) {
        const result = await query;
        if (result.error) {
          throw databaseError(label, result.error);
        }
      }
    },

    async logMemberJoin(record) {
      const { error } = await client
        .from("discord_member_events")
        .insert(record);

      if (error) throw databaseError("insert", error);
    },

    async listMemberEventsForTenant(tenantId, { limit = 100 } = {}) {
      const { data, error } = await client
        .from("discord_member_events")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("joined_at", { ascending: false })
        .limit(limit);

      if (error) throw databaseError("list tenant events", error);
      return data ?? [];
    },

    async getGlobalDestination() {
      const { data, error } = await client
        .from("discord_bot_settings")
        .select("*")
        .eq("setting_key", GLOBAL_DESTINATION_KEY)
        .maybeSingle();

      if (error) throw databaseError("get global destination", error);
      return toCamelDestination(data);
    },

    async saveGlobalDestination(destination) {
      const payload = {
        setting_key: GLOBAL_DESTINATION_KEY,
        destination_guild_id: destination.destinationGuildId ?? null,
        destination_guild_name: destination.destinationGuildName ?? null,
        destination_channel_id: destination.destinationChannelId ?? null,
        destination_channel_name: destination.destinationChannelName ?? null,
        admin_user_id: destination.adminUserId ?? null,
        updated_by_user_id: destination.updatedByUserId ?? null,
        updated_at: destination.updatedAt ?? new Date().toISOString(),
      };

      const { data, error } = await client
        .from("discord_bot_settings")
        .upsert(payload, { onConflict: "setting_key" })
        .select("*")
        .single();

      if (error) throw databaseError("save global destination", error);
      return toCamelDestination(data ?? payload);
    },

    async clearGlobalDestination() {
      const { error } = await client
        .from("discord_bot_settings")
        .delete()
        .eq("setting_key", GLOBAL_DESTINATION_KEY);

      if (error) throw databaseError("clear global destination", error);
    },

    async listMonitoredServers() {
      const { data, error } = await client
        .from("discord_monitored_servers")
        .select("*")
        .order("added_at", { ascending: true });

      if (error) throw databaseError("list monitored servers", error);
      return (data ?? []).map(toCamelMonitoredServer);
    },

    async upsertMonitoredServers(servers) {
      if (!servers || servers.length === 0) return [];

      const payload = servers.map((server) => ({
        guild_id: server.guildId,
        guild_name: server.guildName,
        added_at: server.addedAt ?? new Date().toISOString(),
      }));

      const { data, error } = await client
        .from("discord_monitored_servers")
        .upsert(payload, { onConflict: "guild_id" })
        .select("*");

      if (error) throw databaseError("upsert monitored servers", error);
      return (data ?? payload).map(toCamelMonitoredServer);
    },

    async deleteMonitoredServers(guildIds) {
      if (!guildIds || guildIds.length === 0) return;

      const { error } = await client
        .from("discord_monitored_servers")
        .delete()
        .in("guild_id", guildIds);

      if (error) throw databaseError("delete monitored servers", error);
    },

    async listTenants() {
      const { data, error } = await client
        .from("discord_tenants")
        .select("*")
        .order("created_at", { ascending: true });

      if (error) throw databaseError("list tenants", error);
      return (data ?? []).map(toCamelTenant);
    },

    async getTenant(tenantId) {
      const { data, error } = await client
        .from("discord_tenants")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle();

      if (error) throw databaseError("get tenant", error);
      return toCamelTenant(data);
    },

    async upsertTenant(tenant) {
      const payload = {
        tenant_id: tenant.tenantId,
        username: tenant.username ?? "unknown",
        global_name: tenant.globalName ?? null,
        avatar_url: tenant.avatarUrl ?? null,
        destination_guild_id: tenant.destinationGuildId ?? null,
        destination_guild_name: tenant.destinationGuildName ?? null,
        destination_channel_id: tenant.destinationChannelId ?? null,
        destination_channel_name: tenant.destinationChannelName ?? null,
        admin_dm_user_id: tenant.adminDmUserId ?? null,
        max_source_servers: tenant.maxSourceServers ?? 40,
        monitor_destination_server: Boolean(tenant.monitorDestinationServer),
        ignore_bots: tenant.ignoreBots !== false,
        updated_at: tenant.updatedAt ?? new Date().toISOString(),
      };

      const { data, error } = await client
        .from("discord_tenants")
        .upsert(payload, { onConflict: "tenant_id" })
        .select("*")
        .single();

      if (error) throw databaseError("upsert tenant", error);
      return toCamelTenant(data ?? payload);
    },

    async listAllTenantServers() {
      const { data, error } = await client
        .from("discord_tenant_servers")
        .select("*")
        .order("added_at", { ascending: true });

      if (error) throw databaseError("list tenant servers", error);
      return (data ?? []).map(toCamelTenantServer);
    },

    async upsertTenantServer({ tenantId, guildId, guildName, addedAt }) {
      const payload = {
        tenant_id: tenantId,
        guild_id: guildId,
        guild_name: guildName,
        added_at: addedAt ?? new Date().toISOString(),
      };

      const { data, error } = await client
        .from("discord_tenant_servers")
        .upsert(payload, { onConflict: "tenant_id,guild_id" })
        .select("*")
        .single();

      if (error) throw databaseError("upsert tenant server", error);
      return toCamelTenantServer(data ?? payload);
    },

    async deleteTenantServer({ tenantId, guildId }) {
      const { error } = await client
        .from("discord_tenant_servers")
        .delete()
        .eq("tenant_id", tenantId)
        .eq("guild_id", guildId);

      if (error) throw databaseError("delete tenant server", error);
    },
  });
}
