-- Allow server-side service role to delete tenant join events when removing a tenant.
grant delete on table public.discord_member_events to service_role;
