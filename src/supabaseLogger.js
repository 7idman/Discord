import { createClient } from "@supabase/supabase-js";

function databaseError(action, error) {
  const code = error.code ? ` [${error.code}]` : "";
  return new Error(`Supabase ${action} failed${code}: ${error.message}`);
}

function toCamelRoute(row) {
  return {
    routeId: row.route_id,
    sourceGuildId: row.source_guild_id,
    sourceGuildName: row.source_guild_name,
    destinationGuildId: row.destination_guild_id,
    destinationGuildName: row.destination_guild_name,
    destinationChannelId: row.destination_channel_id,
    destinationChannelName: row.destination_channel_name,
    adminUserId: row.admin_user_id ?? null,
    configuredByUserId: row.configured_by_user_id,
    enabled: Boolean(row.enabled),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

function toDatabaseRoute(route) {
  return {
    route_id: route.routeId,
    source_guild_id: route.sourceGuildId,
    source_guild_name: route.sourceGuildName,
    destination_guild_id: route.destinationGuildId,
    destination_guild_name: route.destinationGuildName,
    destination_channel_id: route.destinationChannelId,
    destination_channel_name: route.destinationChannelName,
    admin_user_id: route.adminUserId ?? null,
    configured_by_user_id: route.configuredByUserId,
    enabled: route.enabled ?? true,
    updated_at: route.updatedAt ?? new Date().toISOString(),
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

      const routesResult = await client
        .from("discord_notification_routes")
        .select("route_id")
        .limit(1);

      if (routesResult.error) {
        throw databaseError("routes table check", routesResult.error);
      }
    },

    async logMemberJoin(record) {
      const { error } = await client
        .from("discord_member_events")
        .insert(record);

      if (error) throw databaseError("insert", error);
    },

    async listRoutes() {
      const { data, error } = await client
        .from("discord_notification_routes")
        .select("*")
        .eq("enabled", true)
        .order("created_at", { ascending: true });

      if (error) throw databaseError("list routes", error);
      return (data ?? []).map(toCamelRoute);
    },

    async upsertRoute(route) {
      const payload = toDatabaseRoute(route);
      const { data, error } = await client
        .from("discord_notification_routes")
        .upsert(payload, {
          onConflict: "source_guild_id,destination_channel_id",
        })
        .select("*")
        .single();

      if (error) throw databaseError("upsert route", error);
      return data ? toCamelRoute(data) : toCamelRoute(payload);
    },

    async deleteRoute({ sourceGuildId, destinationChannelId }) {
      let query = client
        .from("discord_notification_routes")
        .delete()
        .eq("source_guild_id", sourceGuildId);

      if (destinationChannelId) {
        query = query.eq("destination_channel_id", destinationChannelId);
      }

      const { data, error } = await query.select("*");

      if (error) throw databaseError("delete route", error);
      return (data ?? []).map(toCamelRoute);
    },
  });
}
