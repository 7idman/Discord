# JoinWatch

Multi-tenant Discord **join monitoring** Control Centre.

Each person:

1. Signs in with **Discord** (normal website login).
2. Pastes **their own Discord user token** in **Settings → Discord User Token** (saved only for their workspace in Supabase).
3. Gets **their own** isolated `discord.js-selfbot-v13` connection, monitored servers list (up to 100), destination channel / backup DM, join history, and `/guide` onboarding.

Users never share tokens or data with each other. Site operators listed in `ADMIN_USER_IDS` can also access the `/admin` Operator Console for fleet metrics, active web/Discord session visibility, kick/remove moderation, and live diagnostic probes.

> **Warning:** Automating a Discord *user* account (self-bot) breaks Discord’s rules. Accounts can be locked or banned. Prefer an official bot for anything serious. Never use your main account token.

---

## How it works (plain English)

| Step | What happens |
|------|----------------|
| Sign in | You click “Continue with Discord”. That only identifies *you* on the website. |
| Save token | After login, open **Settings → Discord User Token** (or call `POST /api/me/token`), paste your Discord **user token**, and save. The server stores it in **your** Supabase row only. |
| Client starts | The server opens an isolated `discord.js-selfbot-v13` connection **for you alone**, serialized per tenant to prevent duplicate gateway clients or out-of-order status writes, and automatically recovers status on gateway `shardResume`/`shardReady`. |
| Joins | When someone joins a server *your* account can see, and that server is on *your* watch list (plus raid-surge & fresh-account detection), JoinWatch logs it to Supabase and posts a rich embed alert (with automatic plain-text fallback if embeds are rejected) to *your* private channel or backup Admin DM. |

There is **no** shared global token in `.env`. Each logged-in user brings their own.

### Token API & Settings UI

Users can save or clear their token in **Settings → Discord User Token** on `/dashboard`, or via `POST /api/me/token`:

- Save & connect: `{ "token": "your_token_here" }`
- Disconnect & clear: `{ "clear": true }`

The API never returns the raw token back to any browser—only whether one is saved (`hasToken`), the last 4 characters (`tokenLast4`), and runtime connection status (`clientStatus`).

For non-developers, a full step-by-step setup and Discord token walkthrough is available in [`USER_GUIDE.md`](USER_GUIDE.md) and built into the web app at `/guide`.

---

## Setup

### 1. Supabase

In the Supabase SQL editor, run every file under `supabase/migrations/` **in filename order**:

1. `20260904000000_create_discord_member_events.sql`
2. `20261207000000_add_routes_and_admin_status.sql`
3. `20261207000001_global_destination_and_monitored_servers.sql`
4. `20261208000000_multi_tenant_control_centre.sql`
5. `20261214000000_per_user_discord_token.sql`
6. `20261214000001_admin_delete_member_events.sql`
7. `20261217000000_increase_max_source_servers_100.sql`

You need the **service role** key on the server only (never in the browser). `20261214000001_admin_delete_member_events.sql` grants `delete` on `discord_member_events` to `service_role` so the Operator Console can wipe removed users cleanly.

### 2. Discord application (website login)

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Under **OAuth2 → Redirects**, add:

   - Local: `http://localhost:3000/auth/callback`
   - Production: `https://YOUR-DOMAIN/auth/callback`

3. Copy **Application ID** and **Client Secret** into `.env`.

### 3. Environment

Copy `.env.example` → `.env` and fill:

```env
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
DISCORD_APPLICATION_ID=...
DISCORD_CLIENT_SECRET=...
SESSION_SECRET=long-random-string-at-least-16-chars
PUBLIC_BASE_URL=http://localhost:3000
PORT=3000
ADMIN_USER_IDS=123456789012345678
```

Do **not** put a global `DISCORD_USER_TOKEN` in `.env` for multi-tenant use. Set `ADMIN_USER_IDS` (comma-separated Discord User IDs) to grant operator access to `/admin`.

### 4. Run & verify

```bash
npm install
npm run check   # syntax check + unit/integration test suite
npm start
```

Open the site → sign in with Discord → save your user token in **Settings → Discord User Token** (see `/guide` for walkthrough steps) → pick your destination text/announcement channel or thread → add monitored servers in the Control Centre. Operators in `ADMIN_USER_IDS` also get the **Admin Console** link (`/admin`).

---

## API (after Discord OAuth cookie session)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/` | Landing page (redirects signed-in users to `/dashboard`) |
| GET | `/guide` | Step-by-step non-developer user guide & token instructions |
| GET | `/dashboard` | Multi-tenant Control Centre web UI |
| GET | `/api/me` | Profile, tenant, `hasToken`, `tokenLast4`, client status, 24h join buckets |
| POST | `/api/me/token` | `{ "token": "..." }` or `{ "clear": true }` |
| GET/POST | `/api/me/servers` | List / add monitored servers |
| DELETE | `/api/me/servers/:id` | Remove a server |
| GET | `/api/me/guilds/:id/channels` | Sendable text channels from tenant's client |
| GET | `/api/me/guilds` | Guilds from OAuth `guilds` scope |
| POST | `/api/me/destination` | Private alert channel |
| POST | `/api/me/settings` | Preferences |
| GET | `/api/me/events` | Join history |
| POST | `/api/me/test` | Send a live test alert & log it |
| GET | `/admin` | Operator metrics & diagnostics console (`ADMIN_USER_IDS` only) |
| GET | `/api/admin/overview` | Active connections, fleet metrics, process health, tenants, recent events |
| POST | `/api/admin/diagnostics` | Live Supabase, config, and routing diagnostic probes |
| GET | `/api/admin/tenants/:id/diagnostics` | Single-tenant destination & server reachability check |
| POST | `/api/admin/tenants/:id/reconnect` | Reconnect a tenant's client using its saved DB token |
| POST | `/api/admin/tenants/:id/disconnect` | Stop a tenant's runtime client |
| POST | `/api/admin/tenants/:id/kick` | Disconnect a user's active web session and Discord client |
| DELETE | `/api/admin/tenants/:id` | Permanently remove a tenant, token, servers, and events |
| GET | `/health` / `/ready` | Ops checks |

---

## Security

- User tokens are stored **raw** in Supabase (as requested). Only the **service role** should read that column.
- The browser only sees `hasToken` / `tokenLast4`.
- Guard `SUPABASE_SERVICE_ROLE_KEY` and `SESSION_SECRET` like production secrets.

## Stack

- Node 20+
- `discord.js-selfbot-v13` (one Client per user who saved a token)
- `@supabase/supabase-js`
- Pure Node HTTP server (no Express)
