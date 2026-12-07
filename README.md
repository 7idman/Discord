# Discord Join Admin Notifier

A Discord bot that watches member joins in one or more servers and forwards
notifications — with the joined user's `@` mention and admin/non-admin status —
to a private admin channel in another server (and/or admin DMs), while logging
events and dynamic routes in Supabase.

> **Discord platform note:** Discord bots cannot join Discord Group DMs. When
> using a private admin group channel, create a private text channel inside your
> second (admin) server and grant the bot **View Channel**, **Send Messages**,
> and **Embed Links** in that channel.

## What it does

- **Cross-server routing via slash commands (`/notify-link`):** Add the bot to
  a source server and your admin server, then run `/notify-link` inside your
  private admin channel to forward joins across servers.
- **Clickable `@` mention attached:** Includes `<@userId>` in both the alert
  message and embed along with `@username`, display name, and user ID, using
  safe `allowedMentions` so `@everyone` / `@here` / role mentions can never fire.
- **Notifies for every joined user (admin or non-admin):** Never filters out
  non-admins or admins; inspects and clearly labels each joined member as
  `Server Owner (Admin)`, `Admin`, or `Not an admin (Regular member)` plus any
  roles present on join.
- **Dynamic Supabase routes + optional `.env` fallback:** Routes persist in
  Supabase with an in-memory cache so alerts keep flowing if Supabase is
  temporarily unavailable.
- **Ignores bot accounts by default** (`IGNORE_BOTS=true`).
- **Exposes `/health` and `/ready`** for Railway, Render, or Docker.

## 1. Create the Discord application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications).
2. Select **New Application**, give it a name, and open it.
3. Open **Bot**, create the bot if prompted, then copy/reset its token.
4. Still under **Bot**, enable **Server Members Intent**. This is required for
   new-member events (`guildMemberAdd`) and cross-server permission checks.

## 2. Create the Supabase tables

In your Supabase dashboard, open **SQL Editor**, create a new query, and run the
migrations in order:

1. `supabase/migrations/20260904000000_create_discord_member_events.sql`
2. `supabase/migrations/20261207000000_add_routes_and_admin_status.sql`

If this bot lives inside an existing Supabase CLI project, copy the migration
files into that project's `supabase/migrations` folder and run:

```bash
supabase db push
```

## 3. Add your values

Install Node.js 20 or newer, then run:

```bash
npm install
```

Create your private environment file:

```powershell
Copy-Item .env.example .env
```

On macOS/Linux, use `cp .env.example .env` instead. Fill in `.env`:

| Variable | Required | Value |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Yes | Bot token from Developer Portal > Bot |
| `SUPABASE_URL` | Yes | Project Settings > API > Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-only service-role key |
| `DISCORD_GUILD_ID` | No | Optional static server filter for `.env` fallback |
| `ADMIN_USER_ID` | No | Optional static fallback Discord user ID to DM |
| `ADMIN_LOG_CHANNEL_ID` | No | Optional static fallback private text-channel ID |
| `IGNORE_BOTS` | No | `true` by default |
| `PORT` | No | `3000` by default |

Never commit `.env`, paste the service-role key into frontend code, or prefix it
with `VITE_`, `NEXT_PUBLIC_`, or any other browser-exposed prefix.

## 4. Invite the bot to both servers

Put the Developer Portal **Application ID** in `DISCORD_APPLICATION_ID`, then
generate the least-privilege invite URL (with `bot` and `applications.commands`
scopes):

```bash
npm run invite
```

Open the printed URL and authorize the bot in **both**:

1. **Your source server** (where members join).
2. **Your admin server** (where the private admin channel lives).

The generated permissions are **View Channels**, **Send Messages**, and
**Embed Links**. In your private admin channel, explicitly grant the bot role
those three permissions so it can post alerts there.

> If you previously invited the bot before slash commands were added, re-open the
> updated `npm run invite` URL once per server so `applications.commands` is
> authorized.

## 5. Link your servers in Discord

Once the bot is running and present in both servers, go to your **private admin
channel** in the admin server and run:

- `/notify-link source_server:<pick source server>` — links member joins from
  `source_server` to the current private channel (or pass `destination_channel`
  and optional `admin_dm_user`). Requires **Manage Server** or
  **Administrator** in both servers.
- `/notify-test` — sends a sample `[TEST]` notification with your `@mention`
  and admin status to verify delivery and permissions immediately.
- `/notify-status` — lists all incoming/outgoing cross-server routes for the
  current server and checks bot permissions.
- `/notify-unlink source_server:<pick source server>` — stops forwarding joins
  from that source server.

## 6. Run it

Development mode with automatic restart:

```bash
npm run dev
```

Normal/production mode:

```bash
npm start
```

Run all local checks:

```bash
npm run check
```

Test the real join event with a second Discord account joining the source
server. Do not use Discord's role preview; it does not emit a member-join event.

## Deploying on Railway

A Discord join bot must keep a Gateway WebSocket connection open, so Supabase
Edge Functions alone are not a suitable host for this process. Supabase is the
database backend; run the included Node worker on Railway or another always-on
host.

1. Push this repository to GitHub.
2. In Railway, create a project from that repository.
3. Add the runtime variables from `.env` except `DISCORD_APPLICATION_ID`.
4. Railway can build from the included `Dockerfile`; the start command is
   already `npm start`.
5. Set the health-check path to `/health` if Railway asks for one.

Free/sleeping services can disconnect the bot. Use an always-on worker for
reliable join alerts.

## Troubleshooting

### Slash commands do not appear in Discord

- Re-invite the bot using the URL from `npm run invite` (which includes
  `scope=bot applications.commands`).
- Global slash commands can take a short moment to appear after the bot logs in;
  restarting your Discord client refreshes the cache immediately.

### The bot starts but receives no join event

- Enable **Server Members Intent** in Developer Portal > Bot.
- Restart the bot after enabling the intent.
- Confirm the bot is present in the source server and `/notify-status` lists the
  active route (or `ADMIN_LOG_CHANNEL_ID` / `ADMIN_USER_ID` is configured).

### Private admin channel delivery fails

- Confirm the bot role has **View Channel**, **Send Messages**, and
  **Embed Links** in that private channel.
- Run `/notify-status` or `/notify-test` inside the channel to see exact
  missing permissions.

### Health endpoints

- `GET /health` confirms the process is alive and reports dependency state.
- `GET /ready` returns HTTP 200 only when Discord and Supabase are both ready.
