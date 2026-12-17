# JoinWatch — user guide (non-developer)

This guide is for people using a **running** JoinWatch site, not for writing code. You can also read a quick version right inside the website at `/guide`.

---

## What JoinWatch does

It watches Discord servers for **new members joining** and keeps a private log for **you**.

If you set a private admin channel, it can also post a short alert there when someone joins a server you are monitoring.

Everyone who uses the same website has **their own** setup. Your servers, history, and token are not shared with other users.

---

## Sign in

1. Open the JoinWatch website.
2. Click **Continue with Discord**.
3. Approve the Discord login screen.

That login only proves who you are on the website. It is **not** the same as the “user token” used for monitoring (see below).

---

## Your Discord user token (required for live monitoring)

To actually watch joins, JoinWatch needs a **Discord user token** for an account that is already in the servers you care about.

**Important**

- This is a full-access password-like secret for that Discord account.
- Discord does not allow automating user accounts. The account can be restricted or banned.
- Do **not** use your main personal account. Use a spare account if you accept the risk.
- Never share the token in chat, screenshots, or email.

After you are signed in on the website, the token is saved with **your** account only (in the project database). Other users cannot see it.

### How to get your Discord user token (step-by-step)

1. Open a **desktop web browser** (Chrome, Edge, or Brave) and sign in at `https://discord.com/app` using the **spare** Discord account you want JoinWatch to use.
2. Open your browser's **Developer Tools**:
   - **Windows / Linux:** press `Ctrl + Shift + I` (or `F12`).
   - **Mac:** press `Cmd + Option + I`.
3. Click the **Network** tab at the top of Developer Tools, then click **Fetch/XHR** to filter the list.
4. Click any server, channel, or DM inside Discord (or refresh with `F5` / `Ctrl + R`) so requests show up in the list.
5. Click a request to `discord.com/api/...` (such as `messages`, `@me`, or `science`), then select the **Headers** tab.
6. Scroll to **Request Headers** and find the line labeled **`authorization`**.
7. Copy the long value next to `authorization` (letters, numbers, and dots—do **not** copy the word `authorization:` itself or extra spaces).
8. Paste it into **Settings → Discord User Token** on JoinWatch and click **Save & connect**.
9. Close Developer Tools when finished. **Do not click Log Out** in that Discord browser tab afterwards (logging out invalidates the token); simply close the tab.
10. **Safety rule:** Never paste unknown scripts into the Developer Tools Console, and never share your token in chat or screenshots.

How to save it in JoinWatch:

- Open **Settings** on the dashboard, paste your token into **Discord User Token**, and click **Save & connect**.
- Operators can also save it with a logged-in request to `POST /api/me/token`.

You should only ever see confirmation that a token is saved (and the last 4 characters)—not the full token again.

---

## Set your destination channel

This is the private place alerts should go (for example a private channel only you and your admins can see).

1. Open **Overview** (or Destination) in the Control Centre.
2. Choose the server and a text channel, announcement channel, or thread (voice/stage channels are filtered out automatically).
3. Save (and optionally add a backup Admin DM User ID).

Discord does not allow bots/self-bots into normal Group DMs the same way; a private server channel is the usual approach. If a channel blocks embeds, JoinWatch automatically falls back to a clean plain-text alert so you do not miss joins.

---

## Choose servers to monitor

1. Open **Servers**.
2. Add servers you want to watch (up to 100).
3. The Discord account behind your user token must already be a member of those servers.

Only joins on servers you added are stored for **your** workspace.

---

## Join history

Open **Join Logs** to see recent joins for your workspace and search by name or server.

Clicking **Send test alert** sends a `[TEST]` join alert to your connected destination channel (or backup Admin DM) and records it in **your** history so you can verify everything works.

---

## Sign out

Use **Log out** on the site when you are done on a shared computer.

---

## Problems?

| Symptom | Things to check |
|---------|------------------|
| Cannot sign in | Site URL is listed as an OAuth redirect in the Discord Developer Portal. |
| Signed in but no live joins | User token saved? Token account in those servers? Servers added under **Servers**? |
| Token error | Token revoked or wrong; paste a fresh token from the same account. |
| Alerts not posting | Destination channel set? Token account can see and send in that channel? |

For server operators: see `README.md` for environment variables, Supabase migrations, and API details.
