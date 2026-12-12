# JoinWatch

JoinWatch is a Discord server-join monitoring service with a web Control Centre, per-user workspaces, configurable alert destinations, and searchable join history.

> **Important architecture note:** the current runtime uses `discord.js-selfbot-v13` and authenticates with a Discord user-account token. It is not currently an ordinary Discord bot installation. The self-bot library is archived, and Discord warns that automating a user account is prohibited and can result in account action. Do not use a primary/personal account or expose its token. This project should be migrated to Discord's supported bot model before being offered as a general public service.

## Discord credential: user token vs bot token

Yes: `DISCORD_USER_TOKEN` is a **personal Discord user-account token**. In the current code, that credential is supplied to the self-bot client so the process connects as that user account. It is not a Discord application bot token, and it is not the same thing as the OAuth2 credentials used when a person signs in to the web dashboard.

This distinction matters:

- A **user token** authenticates a human Discord account. Automating that account as a self-bot is not supported by Discord and can put the account at risk. Do not use a primary account, collect customer user tokens, or offer this as a production integration.
- A **bot token** belongs to a Discord application and authenticates an official bot user installed into servers with the appropriate permissions. This is the supported integration model this project should migrate to.
- **OAuth2 dashboard sign-in** identifies the person using JoinWatch; it does not itself connect a Discord bot or grant permission to monitor server joins.

The current configuration is a legacy self-bot implementation. This README documents what the existing variable means; it is not an endorsement or a setup guide for self-bot use. Never share a user token in chat, screenshots, support tickets, or source control.

## Multi-tenant status

The dashboard/database may expose user workspaces, but the Discord runtime currently loads one process-wide credential. That means it is **not yet independently multi-tenant at the Discord-connection layer**: customers do not each have an isolated, supported Discord integration simply because they have separate dashboard accounts.

See [MULTI_TENANT_PLAN.md](./MULTI_TENANT_PLAN.md) for the recommended supported architecture and migration stages.

## What it does

- Provides a web dashboard with Discord OAuth sign-in.
- Stores isolated monitoring workspaces and destination settings in Supabase.
- Tracks member-join events for monitored servers.
- Sends join notifications to configured channels or backup recipients.
- Shows recent join activity and searchable event history.
- Provides health and readiness endpoints for deployment monitoring.

## Current package status

The repository currently pins `discord.js-selfbot-v13@3.7.1`. The upstream project is archived and the npm package is deprecated. The newer `@lng2004/discord.js-selfbot-v13@3.7.2` is not a verified maintained continuation; its own package notice says the project is archived and warns that differently named distributions are not associated with the original library.

For that reason, this repository does **not** automatically replace 3.7.1 with 3.7.2. A version-number increase alone is not a trustworthy dependency upgrade. Review package provenance and migrate to the supported Discord bot API before production use.

## Requirements

- Node.js 20 or newer.
- A Supabase project and the required SQL migrations.
- A Discord application configured for OAuth2 sign-in.
- A deployment environment that can keep the service running.
- Environment variables configured by the instance operator.

## Configuration

Copy `.env.example` to `.env` for local development and fill the required values:

- `DISCORD_USER_TOKEN` — currently used by the self-bot runtime. Treat it as a full-account credential. Never paste it into the web dashboard, commit it, or share it.
- `DISCORD_APPLICATION_ID` and `DISCORD_CLIENT_SECRET` — Discord OAuth2 application credentials for dashboard sign-in.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — server-side Supabase credentials. Keep the service-role key private.
- `SESSION_SECRET` — a long random secret for persistent signed sessions.
- `PUBLIC_BASE_URL` — the public URL of the deployed service.
- `PORT` — web server port; defaults to `3000`.

The runtime currently also accepts `DISCORD_BOT_TOKEN` as a fallback environment variable, but that does not make the self-bot client a supported bot client. Do not assume a bot token can replace the user token.

## Database setup

Run the SQL migration files in `supabase/migrations/` in chronological order in the Supabase SQL Editor. Keep the Supabase service-role key on the server only.

## Run locally

```bash
npm install
npm run check
npm start
```

Open `http://localhost:3000` after the service starts.

## Deploy on Railway

1. Create a Railway project and deploy this GitHub repository.
2. Configure the required environment variables in Railway's Variables panel.
3. Generate a public domain under the service's Networking settings.
4. Set `PUBLIC_BASE_URL` to that HTTPS domain.
5. Add `https://YOUR-DOMAIN/auth/callback` to the Discord application's OAuth2 Redirects.
6. Set the Railway health-check path to `/health`.

The Dockerfile installs dependencies from `package.json`. A committed lockfile should be added before relying on fully reproducible production builds.

## Using the web Control Centre

See [USER_GUIDE.md](./USER_GUIDE.md) for the non-developer dashboard walkthrough. That guide covers using an already deployed instance; it does not ask dashboard users to handle server secrets.

## Developer commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start the web server and Discord client |
| `npm run dev` | Start with Node watch mode |
| `npm test` | Run the test suite |
| `npm run check` | Run JavaScript syntax checks and tests |
| `npm run invite` | Generate the configured Discord application invite URL |

## Known limitations

- The self-bot dependency is archived/deprecated and is not a safe long-term foundation.
- The current OAuth/bot-invite wording and self-bot runtime need a coherent supported-bot migration.
- The repository currently has no `package-lock.json`, so dependency installation is not fully reproducible.
- A successful syntax check does not prove Discord Gateway, OAuth, Supabase, or deployment behaviour.
