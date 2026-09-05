import { createClient } from "@supabase/supabase-js";

function databaseError(action, error) {
  const code = error.code ? ` [${error.code}]` : "";
  return new Error(`Supabase ${action} failed${code}: ${error.message}`);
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
      const { error } = await client
        .from("discord_member_events")
        .select("event_id")
        .limit(1);

      if (error) throw databaseError("connection check", error);
    },

    async logMemberJoin(record) {
      const { error } = await client
        .from("discord_member_events")
        .insert(record);

      if (error) throw databaseError("insert", error);
    },
  });
}
