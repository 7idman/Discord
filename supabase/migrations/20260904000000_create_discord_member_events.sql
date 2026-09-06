create table if not exists public.discord_member_events (
  event_id uuid primary key,
  guild_id text not null,
  guild_name text not null,
  user_id text not null,
  username text not null,
  display_name text not null,
  avatar_url text,
  is_bot boolean not null default false,
  account_created_at timestamptz not null,
  joined_at timestamptz not null,
  member_count integer not null check (member_count >= 0),
  admin_dm_sent boolean not null default false,
  admin_channel_message_sent boolean not null default false,
  delivery_errors jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint delivery_errors_must_be_array
    check (jsonb_typeof(delivery_errors) = 'array')
);

create index if not exists discord_member_events_joined_at_idx
  on public.discord_member_events (joined_at desc);

create index if not exists discord_member_events_user_id_idx
  on public.discord_member_events (user_id);

alter table public.discord_member_events enable row level security;

-- Explicit grants support projects without automatic Data API table access.
grant select, insert on table public.discord_member_events to service_role;

comment on table public.discord_member_events is
  'Server-side audit log of Discord member joins and admin alert delivery results.';

comment on column public.discord_member_events.delivery_errors is
  'An array of sanitized destination/message objects. No credentials are stored.';

-- No anon/authenticated policies are intentionally created. The bot uses the
-- server-only Supabase service-role key, which bypasses RLS. Never expose that
-- key in browser code.
