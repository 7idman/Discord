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
      const eventsResult = await client
        .from("discord_member_events")
        .select("event_id,is_admin,is_guild_owner,roles,route_results")
        .limit(1);

      if (eventsResult.error) {
        throw databaseError("connection check", eventsResult.error);
      }

      const settingsResult = await client
        .from("discord_bot_settings")
        .select("setting_key")
        .limit(1);

      if (settingsResult.error) {
        throw databaseError("settings table check", settingsResult.error);
      }

      const serversResult = await client
        .from("discord_monitored_servers")
        .select("guild_id")
        .limit(1);

      if (serversResult.error) {
        throw databaseError("monitored servers table check", serversResult.error);
      }
    },

    async logMemberJoin(record) {
      const { error } = await client
        .from("discord_member_events")
        .insert(record);

      if (error) throw databaseError("insert", error);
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
  });
}
