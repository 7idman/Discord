import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

function databaseError(action, error) {
  const code = error?.code ? ` [${error.code}]` : "";
  return new Error(`Supabase ${action} failed${code}: ${error?.message || error}`);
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
    maxSourceServers: Number(row.max_source_servers ?? 40),
    monitorDestinationServer: Boolean(row.monitor_destination_server),
    ignoreBots: row.ignore_bots !== false,
    hasToken: Boolean(row.discord_user_token),
    tokenLast4: row.discord_user_token
      ? String(row.discord_user_token).slice(-4)
      : null,
    clientStatus: row.client_status || "offline",
    clientStatusMessage: row.client_status_message || null,
    clientReadyAt: row.client_ready_at || null,
    tokenUpdatedAt: row.token_updated_at || null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function createTenantStore(config) {
  const client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });

  return {
    async verifyConnection() {
      const { error } = await client
        .from("discord_tenants")
        .select("tenant_id")
        .limit(1);
      if (error) throw databaseError("connection check", error);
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

    async listTenantsWithTokens() {
      const { data, error } = await client
        .from("discord_tenants")
        .select("tenant_id, discord_user_token, client_status")
        .not("discord_user_token", "is", null);
      if (error) throw databaseError("list tenants with tokens", error);
      return data ?? [];
    },

    async upsertTenantProfile({ tenantId, username, globalName, avatarUrl }) {
      const payload = {
        tenant_id: tenantId,
        username: username || "unknown",
        global_name: globalName ?? null,
        avatar_url: avatarUrl ?? null,
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await client
        .from("discord_tenants")
        .upsert(payload, { onConflict: "tenant_id" })
        .select("*")
        .single();
      if (error) throw databaseError("upsert tenant profile", error);
      return toCamelTenant(data);
    },

    async saveUserToken(tenantId, token) {
      const trimmed = String(token || "").trim();
      if (trimmed.length < 20) {
        throw new Error("Token looks too short to be a Discord user token.");
      }
      const { data, error } = await client
        .from("discord_tenants")
        .update({
          discord_user_token: trimmed,
          token_updated_at: new Date().toISOString(),
          client_status: "connecting",
          client_status_message: null,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .select("*")
        .single();
      if (error) throw databaseError("save user token", error);
      return toCamelTenant(data);
    },

    async clearUserToken(tenantId) {
      const { data, error } = await client
        .from("discord_tenants")
        .update({
          discord_user_token: null,
          token_updated_at: new Date().toISOString(),
          client_status: "offline",
          client_status_message: null,
          client_ready_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .select("*")
        .single();
      if (error) throw databaseError("clear user token", error);
      return toCamelTenant(data);
    },

    async setClientStatus(tenantId, status, message = null) {
      const patch = {
        client_status: status,
        client_status_message: message,
        updated_at: new Date().toISOString(),
      };
      if (status === "ready") {
        patch.client_ready_at = new Date().toISOString();
      }
      const { error } = await client
        .from("discord_tenants")
        .update(patch)
        .eq("tenant_id", tenantId);
      if (error) throw databaseError("set client status", error);
    },

    async setDestination(tenantId, dest) {
      const { data, error } = await client
        .from("discord_tenants")
        .update({
          destination_guild_id: dest.destinationGuildId ?? null,
          destination_guild_name: dest.destinationGuildName ?? null,
          destination_channel_id: dest.destinationChannelId ?? null,
          destination_channel_name: dest.destinationChannelName ?? null,
          admin_dm_user_id: dest.adminDmUserId ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .select("*")
        .single();
      if (error) throw databaseError("set destination", error);
      return toCamelTenant(data);
    },

    async updateSettings(tenantId, settings) {
      const patch = { updated_at: new Date().toISOString() };
      if (settings.monitorDestinationServer !== undefined) {
        patch.monitor_destination_server = Boolean(settings.monitorDestinationServer);
      }
      if (settings.ignoreBots !== undefined) {
        patch.ignore_bots = Boolean(settings.ignoreBots);
      }
      const { data, error } = await client
        .from("discord_tenants")
        .update(patch)
        .eq("tenant_id", tenantId)
        .select("*")
        .single();
      if (error) throw databaseError("update settings", error);
      return toCamelTenant(data);
    },

    async getServers(tenantId) {
      const { data, error } = await client
        .from("discord_tenant_servers")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("added_at", { ascending: true });
      if (error) throw databaseError("list servers", error);
      return (data ?? []).map((row) => ({
        guildId: row.guild_id,
        guild_id: row.guild_id,
        guildName: row.guild_name,
        guild_name: row.guild_name,
        addedAt: row.added_at,
      }));
    },

    async addServer(tenantId, { guildId, guildName }) {
      const existing = await this.getServers(tenantId);
      if (existing.length >= 40 && !existing.some((s) => s.guildId === guildId)) {
        throw new Error("Maximum of 40 source servers reached.");
      }
      const payload = {
        tenant_id: tenantId,
        guild_id: guildId,
        guild_name: guildName || guildId,
        added_at: new Date().toISOString(),
      };
      const { data, error } = await client
        .from("discord_tenant_servers")
        .upsert(payload, { onConflict: "tenant_id,guild_id" })
        .select("*")
        .single();
      if (error) throw databaseError("add server", error);
      return {
        guildId: data.guild_id,
        guildName: data.guild_name,
        addedAt: data.added_at,
      };
    },

    async removeServer(tenantId, guildId) {
      const { error } = await client
        .from("discord_tenant_servers")
        .delete()
        .eq("tenant_id", tenantId)
        .eq("guild_id", guildId);
      if (error) throw databaseError("remove server", error);
    },

    async listEvents(tenantId, { limit = 50, query = "" } = {}) {
      const { data, error } = await client
        .from("discord_member_events")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("joined_at", { ascending: false })
        .limit(limit);
      if (error) throw databaseError("list events", error);
      let rows = data ?? [];
      if (query) {
        const qq = query.toLowerCase();
        rows = rows.filter(
          (e) =>
            (e.username || "").toLowerCase().includes(qq) ||
            (e.display_name || "").toLowerCase().includes(qq) ||
            (e.guild_name || "").toLowerCase().includes(qq) ||
            (e.user_id || "").includes(qq),
        );
      }
      return rows;
    },

    async appendEvent(tenantId, event) {
      const record = {
        event_id: randomUUID(),
        tenant_id: tenantId,
        guild_id: event.guild_id,
        guild_name: event.guild_name || event.guild_id,
        user_id: event.user_id,
        username: event.username || "unknown",
        display_name:
          event.display_name || event.global_name || event.username || "unknown",
        avatar_url: event.avatar_url || null,
        is_bot: Boolean(event.is_bot),
        account_created_at:
          event.account_created_at || new Date().toISOString(),
        joined_at: event.joined_at || new Date().toISOString(),
        member_count: event.member_count ?? 0,
        admin_dm_sent: Boolean(event.admin_dm_sent),
        admin_channel_message_sent: Boolean(
          event.admin_channel_message_sent ?? true,
        ),
        delivery_errors: event.delivery_errors || [],
      };
      const { data, error } = await client
        .from("discord_member_events")
        .insert(record)
        .select("*")
        .single();
      if (error) throw databaseError("append event", error);
      return data;
    },
  };
}
