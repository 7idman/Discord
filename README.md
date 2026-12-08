# JoinWatch — Multi-Tenant Discord Join Notifier & Control Centre

A multi-tenant Discord bot and Control Centre website (built in the clean paper-and-night visual style of Lights-MD) where anyone can sign in with Discord, pick their own private admin channel, and monitor up to **40 Discord servers**—with every user's workspace, servers, and join history kept completely isolated.

---

## 1. What Does It Do?

- **Multi-Tenant Web Dashboard (Isolated Per Account):**
  Multiple people or teams can sign in with **Continue with Discord** on your website. Each user sees **only** their own servers, their own private destination channel, and their own join log history.
- **Up to 40 Source Servers Per User:**
  Each tenant can monitor up to **40 source servers** at once. When you click **Add bot** inside the website, Discord brings you straight back to your dashboard and automatically adds that server to your monitored list.
- **Clickable `@` Mentions & Admin/Regular Status:**
  Whenever **anyone** joins a monitored server (whether they are an Admin or a regular non-admin user), the bot posts an alert into that tenant's chosen private channel with:
  - A clickable **`@mention`** (`<@userId>`) + **`@username`** + display name + numeric User ID
  - **Admin status** (`Server Owner (Admin)`, `Admin`, or `Not an admin (Regular member)`) plus any roles present on join
  - **Source server name & ID**, server member count, account age, and join timestamp
- **24-Hour Activity Chart & Searchable Join Logs:**
  Your dashboard shows live bot status, an hourly join activity chart, search/filter chips (`All joins`, `Admins only`, `Non-admins`, `Delivery errors`), and a 1-click **Send test alert** button.

> **Discord rule about "Group Chats" (GCs):** Discord blocks bots from joining private Group DMs. Create a **private text channel** inside your destination server that only you/your admins can see, and pick that channel in the dashboard.

---

## 2. Step-by-Step Setup (Non-Developer Friendly)

### Step A: Set up your Discord App
1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create (or open) your application.
2. On **General Information**, copy the **Application ID** (`DISCORD_APPLICATION_ID`).
3. Open **OAuth2**:
   - Copy (or reset) the **Client Secret** (`DISCORD_CLIENT_SECRET`).
   - Under **Redirects**, add your website callback URL:
     - Local testing: `http://localhost:3000/auth/callback`
     - Railway / live site: `https://your-site.up.railway.app/auth/callback`
   - Click **Save Changes**.
4. Open **Bot**:
   - Copy (or reset) your **Bot Token** (`DISCORD_BOT_TOKEN`).
   - Under **Privileged Gateway Intents**, turn **ON** **Server Members Intent** and save.

### Step B: Set up your Supabase Database
1. Open your project in [Supabase](https://supabase.com/).
2. Go to **SQL Editor > New query** and run these 4 migration files **in order**:
   1. `supabase/migrations/20260904000000_create_discord_member_events.sql`
   2. `supabase/migrations/20261207000000_add_routes_and_admin_status.sql`
   3. `supabase/migrations/20261207000001_global_destination_and_monitored_servers.sql`
   4. `supabase/migrations/20261208000000_multi_tenant_control_centre.sql`
3. Go to **Project Settings > API** and copy **Project URL** (`SUPABASE_URL`) and the **`service_role`** key (`SUPABASE_SERVICE_ROLE_KEY`).

### Step C: Configure `.env` & Start Locally
1. Install [Node.js 20 or newer](https://nodejs.org/) and install packages:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env`:
   - Windows PowerShell: `Copy-Item .env.example .env`
   - Mac/Linux: `cp .env.example .env`
3. Fill in at minimum:
   - `DISCORD_APPLICATION_ID`
   - `DISCORD_CLIENT_SECRET`
   - `DISCORD_BOT_TOKEN`
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SESSION_SECRET` (any long random text, 32+ characters, so logins survive restarts)
   - `PUBLIC_BASE_URL` (e.g. `http://localhost:3000` locally or `https://your-app.up.railway.app` in production)
4. Start the bot + website together:
   ```bash
   npm start
   ```
5. Open `http://localhost:3000` in your browser and click **Continue with Discord**.

---

## 3. Using the Web Control Centre

1. **Overview tab:**
   - Choose your **Destination Server** and **Private Admin Channel** (plus an optional backup **Admin DM User ID**) and click **Save destination**.
   - Make sure the bot's role has **View Channel**, **Send Messages**, and **Embed Links** inside that private channel.
   - Click **Send test alert** to verify delivery right away.
2. **Servers tab (up to 40 per user):**
   - Click **Monitor server** on any server you are in where the bot is already installed, OR click **Add bot** next to any of your other Discord servers.
   - Adding the bot from the website automatically redirects you back and adds that server to your active list (up to 40).
3. **Join Logs tab:**
   - Search by username, display name, Discord ID, or server name, and filter by `All joins`, `Admins only`, `Non-admins`, or `Delivery errors`.
4. **Settings tab:**
   - Toggle **Ignore other bots joining** or **Also monitor destination server**, and manage your backup Admin DM User ID.

---

## 4. Deploying Both Bot & Website Together on Railway

Because the web dashboard and Discord Gateway bot run inside the same Node.js server, you only need **one** Railway deployment:

1. Push this repository to GitHub.
2. Create a Railway service from your GitHub repo (`Dockerfile` starts `npm start` automatically).
3. Add your `.env` variables in Railway **Variables** (and generate a public domain under **Settings > Networking**; Railway's `RAILWAY_PUBLIC_DOMAIN` is detected automatically if `PUBLIC_BASE_URL` is omitted).
4. Add `https://<your-railway-domain>/auth/callback` to **Discord Developer Portal > OAuth2 > Redirects**.
5. Set Railway's health check path to `/health`.

---

## 5. Checks & Commands

- `npm run check` — runs syntax checks across all JavaScript files and executes the full unit test suite.
- `npm run invite` — prints a standalone bot invite URL (with `bot` and `applications.commands` scopes).
- `npm run dev` — starts the bot + web server in watch mode for local development.
