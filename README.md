# Discord Join Admin Notifier — Complete Beginner Guide

This guide explains **everything** about how this bot works, what every feature does, and how to set it up from scratch—even if you have never built or run a Discord bot before.

---

## 1. What Does This Bot Do?

Imagine you have (or manage) up to **40 different Discord servers** ("source servers"), and you have **1 private Discord server** ("destination server") with a private channel where you and your team/admins want to see everyone who joins those servers.

Whenever **anyone** joins any of those monitored servers (whether they are an admin or a regular non-admin member), the bot automatically sends an alert card into your chosen private channel in the destination server (and optionally sends a Discord DM too).

Each alert card shows:
- **A clickable `@` tag of the person who joined** (`<@userId>`) plus their `@username`, display name, and numeric Discord ID
- **Whether they are an Admin or Not an admin** (`Server Owner (Admin)`, `Admin`, or `Not an admin (Regular member)`) plus any roles they received on join
- **Which server they joined** (server name, server ID, and current member count)
- **Account age & timestamps** (when their Discord account was created, how many days old it is, and the exact time they joined)
- **Database logging:** Every join and whether the alert delivered successfully is saved in **Supabase** (a cloud database). If Supabase has a temporary hiccup, the bot still keeps sending Discord alerts.

---

## 2. Important Things to Know About Discord (No Coding Needed)

1. **Discord "Group Chats" (Group DMs) vs. Private Server Channels:**
   Discord strictly blocks all bots from joining private Group DMs (multi-person chats outside of a server). To get a private "admin GC" experience, create a **private text channel** inside your destination server that only you/your admins can see, and point the bot there.

2. **How "Automatic Monitoring" Works When the Bot Joins a Server:**
   - The moment the bot is added to a server, it **automatically** starts watching for any new people joining anywhere in that server and forwards alerts to your destination channel—you do **not** need to run a setup command for every single server.
   - Because of how Discord works, **someone who manages a server** (with Discord's *Manage Server* or *Administrator* permission) must click the bot's invite link to add the bot to that server in the first place. Once the bot is inside that server, our bot does **not** require you to be an admin of that server or run per-server permissions checks.

3. **Maximum of 40 Source Servers:**
   - The bot automatically tracks and monitors up to **40 source servers** at a time (configurable from `1` to `40` via `MAX_SOURCE_SERVERS`).
   - Your destination server (where alerts are dropped) does **not** use up one of the 40 slots unless you turn on `MONITOR_DESTINATION_SERVER=true`.
   - If the bot is added to a **41st server**, it will not monitor that extra server and will post a warning in your destination channel letting you know the 40-server limit is full. You can free a slot anytime using `/server-remove` or by removing the bot from an old server.

4. **Who Controls Where Alerts Go?**
   - Only the **Bot Controller** can change the destination channel or remove servers from the 40-server list.
   - The bot recognizes you as the Bot Controller if your Discord User ID matches `BOT_CONTROLLER_USER_ID` in `.env`, `ADMIN_USER_ID` in `.env`, or the Discord account that owns the bot in the Discord Developer Portal.
   - You do **not** need admin permissions in the source servers or destination server to run the bot controller commands, and the bot does **not** block you from saving a destination channel if permissions haven't been tweaked yet.

---

## 3. Step-by-Step Setup

### Step A: Create Your Bot in Discord
1. Go to the [Discord Developer Portal](https://discord.com/developers/applications).
2. Click **New Application**, give it a name (e.g. `Join Notifier`), and create it.
3. Copy the **Application ID** on the **General Information** page (you will need it for `DISCORD_APPLICATION_ID`).
4. Click **Bot** in the left menu:
   - Click **Reset Token** (or **Copy**) to get your **Bot Token** (`DISCORD_BOT_TOKEN`). **Never share this token with anyone.**
   - Scroll down to **Privileged Gateway Intents** and turn **ON** **Server Members Intent**, then click **Save Changes**. *(Without this switch turned on, Discord will not tell the bot when new members join.)*

### Step B: Find Your Discord IDs (Optional if using Slash Commands)
1. In Discord, open **User Settings > Advanced** and turn **ON** **Developer Mode**.
2. Right-click your own profile > **Copy User ID** (for `BOT_CONTROLLER_USER_ID` and/or `ADMIN_USER_ID`).
3. Right-click your private admin text channel in your destination server > **Copy Channel ID** (for `ADMIN_LOG_CHANNEL_ID`, or you can skip this and use `/set-destination` inside Discord later).

### Step C: Set Up Your Supabase Database
1. Create a free project at [Supabase](https://supabase.com/).
2. Open **SQL Editor** in the left sidebar, click **New query**, and run each of these files **in order** (copy/paste the file contents and click **Run**):
   1. `supabase/migrations/20260904000000_create_discord_member_events.sql`
   2. `supabase/migrations/20261207000000_add_routes_and_admin_status.sql`
   3. `supabase/migrations/20261207000001_global_destination_and_monitored_servers.sql`
3. Open **Project Settings > API** and copy:
   - **Project URL** -> `SUPABASE_URL`
   - **service_role** key -> `SUPABASE_SERVICE_ROLE_KEY` *(Keep this private on the server; never put it in a website frontend.)*

### Step D: Install & Configure on Your Computer (or Hosting)
Install [Node.js 20 or newer](https://nodejs.org/), open a terminal inside this project folder, and run:

```bash
npm install
```

Create your private `.env` file from `.env.example`:

- **Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env
  ```
- **Mac / Linux:**
  ```bash
  cp .env.example .env
  ```

Open `.env` and fill in your values.

---

## 4. Every `.env` Setting Explained in Plain English

| Setting | Required? | What it means |
| --- | --- | --- |
| `DISCORD_APPLICATION_ID` | Only for invite link script | Your app's ID from Developer Portal > General Information. Used when you run `npm run invite`. |
| `DISCORD_BOT_TOKEN` | **Yes** | The secret password that lets the bot log into Discord. |
| `BOT_CONTROLLER_USER_ID` | Optional | The Discord User ID of the person allowed to control the bot (`/set-destination`, etc.). If left blank, the Developer Portal bot owner (and `ADMIN_USER_ID`) are automatically trusted. |
| `ADMIN_LOG_CHANNEL_ID` | Optional | The private text channel ID where join alerts should go. You can also set or change this inside Discord anytime with `/set-destination`. |
| `ADMIN_USER_ID` | Optional | A Discord User ID to also receive DM alerts whenever someone joins (optional backup alongside the private channel). |
| `MAX_SOURCE_SERVERS` | Optional (default `40`) | Maximum number of source servers the bot can monitor at once (must be between `1` and `40`). |
| `MONITOR_DESTINATION_SERVER` | Optional (default `false`) | Keep `false` so the destination server itself isn't counted as one of the 40 source servers and doesn't send alerts about joins inside itself. Set to `true` only if you want self-alerts too. |
| `DISCORD_GUILD_ID` | Optional (leave blank) | Leave blank so the bot automatically watches every server it joins (up to 40). Only put a Server ID here if you want to lock the bot to 1 single server. |
| `IGNORE_BOTS` | Optional (default `true`) | `true` ignores other bots that join a server. Set to `false` if you want alerts when bots join too. |
| `SUPABASE_URL` | **Yes** | Your Supabase Project URL. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** | Your private Supabase server key. |
| `PORT` | Optional (default `3000`) | Web port used by hosting platforms like Railway to check that the bot is alive. |

---

## 5. Invite the Bot & Start It

1. Generate your bot's invite link:
   ```bash
   npm run invite
   ```
2. Open that printed link in your browser:
   - Add the bot to your **destination server** (where your private admin channel is).
   - Add the bot to **any source server(s)** you want to monitor (up to 40).
3. In your **destination server**, open your private admin channel and make sure the bot's role has:
   - **View Channel**
   - **Send Messages**
   - **Embed Links**
4. Start the bot:
   ```bash
   npm start
   ```
   *(For local development with auto-restart on edits, use `npm run dev`. To run automated code checks, use `npm run check`.)*

---

## 6. How to Use the Bot Inside Discord (Slash Commands)

Once the bot is online, the Bot Controller can use these commands inside Discord:

- **`/set-destination`** *(optional: `channel`, `admin_dm_user`)*
  Run this inside your private admin channel (or pick a channel) to make that channel the place where **all** monitored servers (up to 40) send their member-join alerts.
- **`/notify-test`** *(optional: `source_server`)*
  Sends a `[TEST]` alert card right away with your `@` tag and admin status so you can see exactly how real alerts look and confirm the bot can post in the channel.
- **`/notify-status`**
  Shows the active destination channel, optional DM user, how many of the 40 server slots are in use (`X/40`), and the list of monitored servers (plus any skipped servers if you went past 40).
- **`/server-remove`** *(`server`, optional `leave_server`)*
  Removes a server from the 40-server monitoring list to free up a slot (and can optionally tell the bot to leave that server too).
- **`/clear-destination`**
  Clears the `/set-destination` channel override and falls back to `ADMIN_LOG_CHANNEL_ID` in `.env` (if set).

---

## 7. Keeping the Bot Running 24/7 (Railway Deployment)

A Discord bot needs to stay turned on 24/7 so it never misses someone joining while your computer is asleep.

1. Push this project to a private GitHub repository.
2. Create a free/starter project on [Railway](https://railway.app/) from that GitHub repo.
3. In Railway's **Variables** tab, add all your variables from `.env` (except `DISCORD_APPLICATION_ID`, which is only needed locally for `npm run invite`).
4. Railway will automatically build using the included `Dockerfile` and start the bot with `npm start`.
5. If Railway asks for a health check path, enter `/health` (and `/ready` returns OK only when both Discord and Supabase are connected).

---

## 8. Troubleshooting

- **Slash commands don't show up in Discord:**
  Make sure you invited the bot using the link from `npm run invite` (it includes both `bot` and `applications.commands`). Restart your Discord app (`Ctrl+R` on desktop) to refresh Discord's command cache.
- **The bot says "Only the bot controller can run this command":**
  Make sure you are using the Discord account that created the bot in Developer Portal, or paste your Discord User ID into `BOT_CONTROLLER_USER_ID` (or `ADMIN_USER_ID`) in `.env` and restart the bot.
- **No alerts arrive when someone joins a server:**
  1. Check Developer Portal > Bot and verify **Server Members Intent** is turned **ON**.
  2. Run `/notify-status` to confirm the destination channel is set and the source server is inside the `40/40` active list.
  3. Run `/notify-test` inside your destination channel—if the bot lacks permission to post in a private channel, `/notify-test` will tell you the exact error (usually missing **View Channel**, **Send Messages**, or **Embed Links** in that private channel).
  4. Test with a second Discord account actually joining the server (Discord's "View Server as Role" preview does **not** trigger a real join event).
- **The bot stopped adding new servers at 40:**
  The bot enforces a 40-source-server maximum. Run `/notify-status` to see the 40 monitored servers and use `/server-remove` to free a slot if needed.
