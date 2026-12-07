alter table public.discord_member_events
  add column if not exists is_admin boolean not null default false,
  add column if not exists is_guild_owner boolean not null default false,
  add column if not exists roles jsonb not null default '[]'::jsonb,
  add column if not exists route_results jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'discord_member_events_roles_must_be_array'
      and conrelid = 'public.discord_member_events'::regclass
  ) then
    alter table public.discord_member_events
      add constraint discord_member_events_roles_must_be_array
      check (jsonb_typeof(roles) = 'array');
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'discord_member_events_route_results_must_be_array'
      and conrelid = 'public.discord_member_events'::regclass
  ) then
    alter table public.discord_member_events
      add constraint discord_member_events_route_results_must_be_array
      check (jsonb_typeof(route_results) = 'array');
  end if;
end $$;

create table if not exists public.discord_notification_routes (
  route_id uuid primary key,
  source_guild_id text not null,
  source_guild_name text not null,
  destination_guild_id text not null,
  destination_guild_name text not null,
  destination_channel_id text not null,
  destination_channel_name text not null,
  admin_user_id text,
  configured_by_user_id text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint discord_notification_routes_unique_pair
    unique (source_guild_id, destination_channel_id)
);

create index if not exists discord_notification_routes_source_guild_idx
  on public.discord_notification_routes (source_guild_id)
  where enabled = true;

create index if not exists discord_notification_routes_dest_guild_idx
  on public.discord_notification_routes (destination_guild_id);

alter table public.discord_notification_routes enable row level security;

grant select, insert, update, delete
  on table public.discord_notification_routes
  to service_role;

comment on table public.discord_notification_routes is
  'Dynamic cross-server routing rules linking a source Discord server to a private admin notification channel in another server.';
