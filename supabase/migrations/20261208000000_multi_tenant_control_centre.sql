create table if not exists public.discord_tenants (
  tenant_id text primary key,
  username text not null,
  global_name text,
  avatar_url text,
  destination_guild_id text,
  destination_guild_name text,
  destination_channel_id text,
  destination_channel_name text,
  admin_dm_user_id text,
  max_source_servers integer not null default 40 check (max_source_servers between 1 and 40),
  monitor_destination_server boolean not null default false,
  ignore_bots boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.discord_tenants enable row level security;

grant select, insert, update, delete
  on table public.discord_tenants
  to service_role;

comment on table public.discord_tenants is
  'Isolated per-user multi-tenant workspaces with their own destination channel and preferences.';

create table if not exists public.discord_tenant_servers (
  tenant_id text not null references public.discord_tenants(tenant_id) on delete cascade,
  guild_id text not null,
  guild_name text not null,
  added_at timestamptz not null default now(),
  primary key (tenant_id, guild_id)
);

create index if not exists discord_tenant_servers_guild_idx
  on public.discord_tenant_servers (guild_id);

create index if not exists discord_tenant_servers_tenant_added_idx
  on public.discord_tenant_servers (tenant_id, added_at asc);

alter table public.discord_tenant_servers enable row level security;

grant select, insert, update, delete
  on table public.discord_tenant_servers
  to service_role;

comment on table public.discord_tenant_servers is
  'Source Discord servers monitored by each tenant (up to 40 per tenant).';

alter table public.discord_member_events
  add column if not exists tenant_id text;

create index if not exists discord_member_events_tenant_joined_idx
  on public.discord_member_events (tenant_id, joined_at desc);
