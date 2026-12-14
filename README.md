# JoinWatch

Multi-tenant Discord **join monitoring** Control Centre.

Each person:

1. Signs in with **Discord** (normal website login).
2. Pastes **their own Discord user token** in the app (saved only for them in Supabase).
3. Gets **their own** self-bot connection, servers list, destination channel, and join history.

Users never share tokens or data with each other.

> **Warning:** Automating a Discord *user* account (self-bot) breaks Discord’s rules. Accounts can be locked or banned. Prefer an official bot for anything serious. Never use your main account token.

---

## How it works (plain English)

| Step | What happens |
|------|----------------|
| Sign in | You click “Continue with Discord”. That only identifies *you* on the website. |
| Save token | After login, you paste your Discord **user token**. The server stores it in **your** Supabase row only. |
| Client starts | The server opens a private Discord connection **for you alone**. Other users’ connections are separate. |
| Joins | When someone joins a server *your* account can see, and that server is on *your* watch list, JoinWatch logs it for you and can post to *your* private channel. |

There is **no** shared global token in `.env`. Each logged-in user brings their own.

### “Settings form” note

Saving the token is done with the API:

`POST /api/me/token` with body `{ "token": "your_token_here" }`

Clearing it: `{ "clear": true }`.

The backend is ready. You can call that from the browser (e.g. Settings page) or any HTTP client while logged in. The API never returns the full token again—only whether one is saved (`hasToken`) and the last 4 characters (`tokenLast4`).

---

## Setup

### 1. Supabase

In the Supabase SQL editor, run every file under `supabase/migrations/` **in name order**, including:

`20261214000000_per_user_discord_token.sql`

You need the **service role** key on the server only (never in the browser).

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

### 4. Run

```bash
npm install
npm start
```

Open the site → sign in with Discord → save your user token via `POST /api/me/token` → add servers and destination in the Control Centre.

---

## API (after Discord OAuth cookie session)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/me` | Profile, tenant, `hasToken`, `tokenLast4`, client status |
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
