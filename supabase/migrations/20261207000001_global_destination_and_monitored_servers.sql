create table if not exists public.discord_bot_settings (
  setting_key text primary key,
  destination_guild_id text,
  destination_guild_name text,
  destination_channel_id text,
  destination_channel_name text,
  admin_user_id text,
  updated_by_user_id text,
  updated_at timestamptz not null default now()
);

alter table public.discord_bot_settings enable row level security;

grant select, insert, update, delete
  on table public.discord_bot_settings
  to service_role;

comment on table public.discord_bot_settings is
  'Global bot-controller destination settings for forwarding member joins across servers.';

create table if not exists public.discord_monitored_servers (
  guild_id text primary key,
  guild_name text not null,
  added_at timestamptz not null default now()
);

create index if not exists discord_monitored_servers_added_at_idx
  on public.discord_monitored_servers (added_at asc);

alter table public.discord_monitored_servers enable row level security;

grant select, insert, update, delete
  on table public.discord_monitored_servers
  to service_role;

comment on table public.discord_monitored_servers is
  'Automatically monitored source servers (capped at MAX_SOURCE_SERVERS, default 40).';
