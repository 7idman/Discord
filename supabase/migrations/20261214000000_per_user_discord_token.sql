-- Per-user self-bot token storage (raw token, server-side only via service role)
alter table public.discord_tenants
  add column if not exists discord_user_token text;

alter table public.discord_tenants
  add column if not exists token_updated_at timestamptz;

alter table public.discord_tenants
  add column if not exists client_status text not null default 'offline';

alter table public.discord_tenants
  add column if not exists client_status_message text;

alter table public.discord_tenants
  add column if not exists client_ready_at timestamptz;

comment on column public.discord_tenants.discord_user_token is
  'Raw Discord user-account token for this tenant self-bot. Server-side only; never expose to browsers.';

comment on column public.discord_tenants.client_status is
  'Runtime status of this tenant self-bot client: offline | connecting | ready | error';
