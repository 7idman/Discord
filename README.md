# JoinWatch

**Multi-tenant Discord join-monitoring Control Centre** with optional self-bot runtime.

Every user gets an isolated workspace: private destination channel, up to 40 monitored source servers, searchable join history, and test alerts.

## Architecture

- **Web Control Centre** — always multi-tenant. Sign in, manage servers/destination/settings, view logs. Demo mode works with zero secrets.
- **Self-bot runtime** (optional) — when `DISCORD_USER_TOKEN` is set, a single `discord.js-selfbot-v13` client connects. Member joins are **fanned out** to every tenant that monitors that guild, and alerts are delivered into each tenant’s own destination channel.
- One process, many tenants. Isolation is enforced at the store layer.

> Self-bots automate a user account. Discord does not support this and accounts can be actioned. Prefer migrating to a proper bot application for production.

## Branch: `feat/multi-tenant-live`

This branch adds:

- `src/memoryStore.js` — in-memory multi-tenant store with seeded demo users (Alice, Bob, Carol)
- Updated `src/index.js` — optional self-bot + join event fan-out to matching tenants
- Updated `src/config.js` — `demoMode` when token/Supabase are absent
- Updated `src/webAuth.js` — demo session support (`/auth/demo`)
- `package.json` / README aligned with the multi-tenant + optional self-bot model

**Note:** The full multi-tenant adaptations to `src/healthServer.js` (demo login routes, `/api/me` shape, guild stubs, etc.) were developed in the sandbox session. If the dashboard APIs need the complete live wiring, continue from the sandbox changes or ask for the healthServer patch on this branch.

## Quick start (demo / multi-tenant web)

```bash
npm install
npm start
```

Open the site → `/auth/demo` → pick Alice, Bob, or Carol.

## Enable the self-bot path

```env
DISCORD_USER_TOKEN=your_user_token
SESSION_SECRET=long-random-string
PORT=3000
```

Restart. On ready the log shows `Self-bot ready as … Multi-tenant routing active.`

## Demo workspaces

| User  | Servers                         | Destination      |
|-------|---------------------------------|------------------|
| Alice | Gaming Lounge, Dev Community…   | Alice Admin HQ   |
| Bob   | Support Desk, Partner Network   | Bob Ops          |
| Carol | (empty)                         | —                |
