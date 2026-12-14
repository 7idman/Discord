# JoinWatch (multi-tenant)

Each user signs in with **Discord OAuth**, pastes **their own Discord user token** in the Control Centre, and gets an **isolated self-bot client** plus private destination, servers, and join history.

## Architecture

| Piece | Role |
|--------|------|
| Discord OAuth | Website login only (`identify` + `guilds`) |
| Supabase | Per-user workspace, monitored servers, events, **raw user token** |
| Client manager | One `discord.js-selfbot-v13` Client **per user** who saved a token |
| Isolation | Client A never writes to tenant B |

> Self-bots automate a user account and violate Discord ToS. Accounts can be actioned. Prefer official bots for production.

## Required setup

### 1. Supabase
Run all SQL files in `supabase/migrations/` **in order**, including:

`20261214000000_per_user_discord_token.sql`

(adds `discord_user_token`, `client_status`, etc. on `discord_tenants`)

### 2. Discord application
In the Discord Developer Portal create an application and add OAuth2 redirect:

`https://YOUR-DOMAIN/auth/callback`

(or `http://localhost:3000/auth/callback` for local)

### 3. Environment

```env
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=eyJ...
DISCORD_APPLICATION_ID=123456789012345678
DISCORD_CLIENT_SECRET=...
SESSION_SECRET=long-random-string-at-least-16-chars
PUBLIC_BASE_URL=https://YOUR-DOMAIN
PORT=3000
```

There is **no** global `DISCORD_USER_TOKEN`. Each user pastes their own token after login.

### 4. Run

```bash
npm install
npm start
```

## User flow

1. Open the site → **Continue with Discord** → OAuth sign-in.
2. Save your Discord **user token** via `POST /api/me/token` (add a field in Settings UI or call the API).
3. Token is stored in Supabase on your tenant row; the server starts **your** client only.
4. Add monitored servers and a destination channel.
5. Joins seen by **your** account are logged only to **your** workspace and can notify **your** channel.

## API (session cookie after OAuth)

- `GET /api/me` — profile, tenant, `hasToken`, `tokenLast4`, client status (never full token)
- `POST /api/me/token` — `{ "token": "..." }` or `{ "clear": true }`
- `GET/POST /api/me/servers`, `DELETE /api/me/servers/:id`
- `GET /api/me/guilds` — servers from OAuth guilds scope
- `POST /api/me/destination`, `POST /api/me/settings`
- `GET /api/me/events`, `POST /api/me/test`
- `GET /health`, `GET /ready`

## Security notes

- Tokens are stored **raw** in Supabase as requested; only the **service role** key should read them.
- The browser only ever sees `hasToken` / `tokenLast4`.
- Protect `SUPABASE_SERVICE_ROLE_KEY` and `SESSION_SECRET` like production secrets.
