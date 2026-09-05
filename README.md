# Discord Join Admin Notifier

A ready-to-configure Discord bot that alerts an administrator whenever a new
member joins a server and records the event in Supabase.

Discord users join **servers** (guilds), not individual text channels. This bot
therefore listens for the correct `guildMemberAdd` event. It can send the alert
to an admin by direct message, to a private admin-log text channel, or to both.

## What it does

- Detects a new server member through Discord's Gateway.
- Sends a detailed embed with the user ID, account age, join time, and server
  member count.
- Supports both an admin DM and an admin-log channel for redundancy.
- Stores every join and each delivery result in Supabase.
- Keeps sending Discord alerts if Supabase is temporarily unavailable.
- Ignores bot accounts by default.
- Exposes `/health` and `/ready` endpoints for Railway, Render, or Docker.
- Validates all required settings at startup without printing secrets.

## 1. Create the Discord application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications).
2. Select **New Application**, give it a name, and open it.
3. Open **Bot**, create the bot if prompted, then copy/reset its token.
4. Still under **Bot**, enable **Server Members Intent**. This is required for
   new-member events.
5. In Discord itself, enable **User Settings > Advanced > Developer Mode**.
6. Right-click your profile and choose **Copy User ID** for `ADMIN_USER_ID`.
7. Optionally right-click a private admin-log channel and choose **Copy Channel
   ID** for `ADMIN_LOG_CHANNEL_ID`.
8. Optionally right-click the server name and choose **Copy Server ID** for
   `DISCORD_GUILD_ID`.

The admin-log channel is the most reliable destination because Discord users
can disable direct messages. If both IDs are configured, the bot attempts both.

## 2. Create the Supabase table

In your Supabase dashboard, open **SQL Editor**, create a new query, paste the
contents of:

`supabase/migrations/20260904000000_create_discord_member_events.sql`

Then select **Run**.

If this bot lives inside an existing Supabase CLI project, copy the migration
file into that project's `supabase/migrations` folder and run:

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
| `DISCORD_GUILD_ID` | No | Restricts alerts to one server; recommended |
| `ADMIN_USER_ID` | One destination required | Discord user ID to DM |
| `ADMIN_LOG_CHANNEL_ID` | One destination required | Private text-channel ID |
| `SUPABASE_URL` | Yes | Project Settings > API > Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server-only service-role key |
| `IGNORE_BOTS` | No | `true` by default |
| `PORT` | No | `3000` by default |

Never commit `.env`, paste the service-role key into frontend code, or prefix it
with `VITE_`, `NEXT_PUBLIC_`, or any other browser-exposed prefix.

## 4. Invite the bot

Put the Developer Portal **Application ID** in `DISCORD_APPLICATION_ID`, then
generate the least-privilege invite URL:

```bash
npm run invite
```

Open the printed URL, select your server, and authorize the bot. The generated
permissions are only **View Channels**, **Send Messages**, and **Embed Links**.
If you only use admin DMs, those server permissions are not needed, but leaving
them enabled allows the channel fallback.

For a private admin-log channel, explicitly allow the bot role to view the
channel, send messages, and embed links.

## 5. Run it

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

Test the real event with a second Discord account joining the server. Do not
use Discord's role preview; it does not emit a member-join event.

## Deploying on Railway

A Discord join bot must keep a Gateway WebSocket connection open, so Supabase
Edge Functions alone are not a suitable host for this process. Supabase is the
database backend; run the included Node worker on Railway or another always-on
host.

1. Push this folder to a private GitHub repository.
2. In Railway, create a project from that repository.
3. Add every runtime variable from `.env` except
   `DISCORD_APPLICATION_ID` (it is only used locally to create the invite URL).
4. Railway can build from the included `Dockerfile`; the start command is
   already `npm start`.
5. Set the health-check path to `/health` if Railway asks for one.

Free/sleeping services can disconnect the bot. Use an always-on worker for
reliable join alerts.

## Troubleshooting

### The bot starts but receives no join event

- Enable **Server Members Intent** in Developer Portal > Bot.
- Restart the bot after enabling the intent.
- Confirm the bot is actually present in the server.
- If `DISCORD_GUILD_ID` is set, confirm it is the correct server ID.

### Admin DM fails

- The admin and bot must share the server.
- The admin must allow direct messages from server members.
- Configure `ADMIN_LOG_CHANNEL_ID` as a reliable fallback.

### Admin-log channel fails

- Confirm the value is a text-channel ID, not a category ID.
- Give the bot role **View Channel**, **Send Messages**, and **Embed Links** in
  that channel.

### Supabase reports that the table does not exist

Run the included SQL migration in the correct Supabase project, then restart
the bot. The bot will continue attempting Discord alerts while logging is down.

### Health endpoints

- `GET /health` confirms the process is alive and reports dependency state.
- `GET /ready` returns HTTP 200 only when Discord and Supabase are both ready.
