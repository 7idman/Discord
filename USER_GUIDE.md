# JoinWatch — user guide (non-developer)

This guide is for people using a **running** JoinWatch site, not for writing code.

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

How to save it depends on how the site is set up:

- If there is a **Settings** or **Token** box on the dashboard, paste it there and save.
- Operators can also save it with a logged-in request to `POST /api/me/token`.

You should only ever see confirmation that a token is saved (and maybe the last few characters)—not the full token again.

---

## Set your destination channel

This is the private place alerts should go (for example a private channel only you and your admins can see).

1. Open **Overview** (or Destination) in the Control Centre.
2. Choose the server and channel.
3. Save.

Discord does not allow bots/self-bots into normal Group DMs the same way; a private server channel is the usual approach.

---

## Choose servers to monitor

1. Open **Servers**.
2. Add servers you want to watch (up to 40).
3. The Discord account behind your user token must already be a member of those servers.

Only joins on servers you added are stored for **your** workspace.

---

## Join history

Open **Join Logs** to see recent joins for your workspace and search by name or server.

A **Test** action (if shown) only adds a fake entry to **your** history so you can check the UI.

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
