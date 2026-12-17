import { dashboardClientScript } from "./clientScript.js";
import {
  authShell,
  dashboardShell,
  documentShell,
  esc,
  icon,
} from "./layout.js";

export function renderLandingPage({
  oauthConfigured,
  inviteUrl,
  authError = "",
  nonce = "",
}) {
  const errBanner = authError
    ? `<div class="state err" role="alert"><b>Could not complete sign-in</b><span>${esc(authError)}</span></div>`
    : "";

  const loginAction = oauthConfigured
    ? `<a class="btn btn-primary" href="/auth/login">${icon("bolt")}<span class="btn-label">Continue with Discord</span></a>`
    : `<div class="well amber"><b>Discord OAuth2 not configured yet</b><p>Add <code>DISCORD_APPLICATION_ID</code> and <code>DISCORD_CLIENT_SECRET</code> in <code>.env</code> (and set the redirect URL to <code>/auth/callback</code> in Discord Developer Portal) to enable sign-in.</p></div>`;

  const inviteAction = inviteUrl
    ? `<a class="btn btn-quiet" href="/auth/bot-invite">${icon("plus")}<span class="btn-label">Add bot to a server</span></a>`
    : "";

  const formHtml = `
${errBanner}
<div class="stack">
  <div class="actions">${loginAction}${inviteAction}</div>
  <hr class="rule">
  <div class="stack">
    <h3>How it works in 3 quick steps</h3>
    <ol class="steps">
      <li><span>Sign in with your Discord account so your workspace stays completely separate from other users.</span></li>
      <li><span>Save your Discord user token in <strong>Settings</strong> to connect your own isolated monitoring client.</span></li>
      <li><span>Pick your private destination channel and up to <strong>100 source servers</strong>—every join sends a clickable <code>@mention</code> and shows Admin status.</span></li>
    </ol>
  </div>
</div>`;

  const footerHtml = `<div class="auth-links"><a href="/guide">Read the complete non-developer guide</a></div>`;

  return authShell({
    title: "JoinWatch | Multi-Tenant Discord Join Notifier",
    heading: "Sign in to your Control Centre",
    lead: "Connect your own Discord account token, choose your private admin channel, and track every member join in one isolated workspace.",
    formHtml,
    footerHtml,
    nonce,
    side: {
      brand: "JoinWatch",
      headline:
        "Forward member joins across servers into your private admin channel.",
      copy: "Each user gets an isolated workspace powered by Discord OAuth2 and Supabase. Alerts include clickable @mentions and admin status for every new member.",
      items: [
        ["Multi-tenant workspaces", "Isolated per Discord account"],
        ["Server capacity", "Up to 100 source servers each"],
        ["Joined user tags", "Clickable @mention + user ID"],
        ["Role inspection", "Admin & non-admin alerts"],
      ],
    },
  });
}

export function renderGuidePage({ signedIn = false, nonce = "" } = {}) {
  const topBack = signedIn
    ? `<a class="btn btn-primary btn-sm" href="/dashboard">Back to Control Centre</a>`
    : `<a class="btn btn-primary btn-sm" href="/">Sign in with Discord</a>`;

  const body = `
<main class="guide-wrap" id="main">
  <div class="view-head">
    <div>
      <p class="eyebrow">Beginner Guide</p>
      <h1>How JoinWatch Works</h1>
      <p>A plain-English walkthrough for setting up and running your multi-tenant Discord join alerts.</p>
    </div>
    ${topBack}
  </div>

  <section class="panel stack" id="get-token">
    <h3>1. Connect your Discord user token</h3>
    <p class="note">After signing in with Discord OAuth2, open <strong>Settings</strong> and paste your Discord user token (use a <strong>spare account</strong>, never your main account). JoinWatch stores it server-side in your own database row and opens an isolated client just for your workspace.</p>
    <div class="well amber">
      <b>Keep your token safe</b>
      <p>Your user token acts like a password for that Discord account. Never share it in screenshots or chat, and never paste unknown scripts into your browser Console.</p>
    </div>
    <h4>How to find your Discord user token (step-by-step)</h4>
    <ol class="steps">
      <li><span>Open a desktop browser (Chrome, Edge, or Brave) and sign in at <code>https://discord.com/app</code> with your <strong>spare</strong> Discord account.</span></li>
      <li><span>Open <strong>Developer Tools</strong>: press <code>Ctrl + Shift + I</code> (or <code>F12</code>) on Windows/Linux, or <code>Cmd + Option + I</code> on Mac.</span></li>
      <li><span>Click the <strong>Network</strong> tab, then click <strong>Fetch/XHR</strong> to filter requests.</span></li>
      <li><span>Click any server or channel in Discord (or reload the page) so requests appear, then click a request going to <code>discord.com/api/...</code> (such as <code>messages</code> or <code>@me</code>).</span></li>
      <li><span>Open the <strong>Headers</strong> panel, scroll to <strong>Request Headers</strong>, find the line labeled <code>authorization</code>, and copy the long token value next to it (without the word <code>authorization:</code> or spaces).</span></li>
      <li><span>Paste that token into <strong>Settings &rarr; Discord User Token</strong> in JoinWatch and click <strong>Save &amp; connect</strong>.</span></li>
      <li><span>Close Developer Tools and simply close the Discord browser tab when done—<strong>do not click Log Out</strong> in Discord, or the token will stop working.</span></li>
    </ol>
  </section>

  <section class="panel stack">
    <h3>2. Your isolated workspace (up to 100 source servers)</h3>
    <ol class="steps">
      <li><span><strong>Sign in with Discord:</strong> Your servers, destination channel, token, and join logs are private to your account. Other users on this website cannot see or touch your setup.</span></li>
      <li><span><strong>Pick your destination channel:</strong> On the Overview tab, pick your private server and private admin channel (and optionally a Discord User ID for backup DMs).</span></li>
      <li><span><strong>Monitor up to 100 servers:</strong> Open the Servers tab and click <em>Monitor server</em> for up to 100 source servers your token account belongs to. Any new member who enters those servers triggers an alert with their clickable <code>@mention</code>.</span></li>
    </ol>
  </section>

  <section class="panel stack">
    <h3>3. Private channel vs Group DM</h3>
    <p class="note">Use a <strong>private text channel</strong> inside a server (visible only to you and your admins) as your destination channel, and make sure the connected account can view and send messages in that channel.</p>
  </section>
</main>`;

  return documentShell({
    title: "Guide | JoinWatch",
    bodyClass: "surface-guide",
    body,
    nonce,
  });
}

export function renderDashboardPage({
  tenant,
  botOnline = false,
  isAdmin = false,
  nonce = "",
}) {
  const nav = [
    { id: "overview", label: "Overview", icon: "overview" },
    { id: "servers", label: "Servers (100)", icon: "servers" },
    { id: "logs", label: "Join Logs", icon: "logs" },
    { id: "settings", label: "Settings", icon: "settings" },
  ];

  const clientStatus = tenant.clientStatus || (botOnline ? "ready" : "offline");
  const initialBannerHidden =
    tenant.hasToken && clientStatus !== "error" ? " hidden" : "";
  const initialPillState = botOnline
    ? "online"
    : clientStatus === "connecting"
      ? "connecting"
      : clientStatus === "error"
        ? "error"
        : "offline";
  const initialPillLabel = botOnline
    ? "Client Online"
    : clientStatus === "connecting"
      ? "Connecting"
      : clientStatus === "error"
        ? "Error"
        : "Offline";

  const overviewHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Workspace</p>
    <h2 id="h-overview">Overview</h2>
    <p>Choose where alerts drop, monitor up to 100 source servers, and inspect recent joins.</p>
  </div>
  <div class="actions">
    <a class="btn btn-quiet btn-sm" href="#settings">${icon("settings", "i-sm")}<span>Discord token</span></a>
    <button type="button" class="btn btn-dark btn-sm" id="testAlertBtn">${icon("bell", "i-sm")}<span class="btn-label">Send test alert</span></button>
  </div>
</div>

<div class="banner${clientStatus === "error" ? " err" : ""}" id="tokenBanner" role="status"${initialBannerHidden}>
  <div>
    <b id="tokenBannerTitle">${tenant.hasToken ? "Discord client needs attention" : "Connect your Discord user token"}</b>
    <span id="tokenBannerSub">${tenant.hasToken ? "Open Settings to verify or replace your saved token." : "Save your Discord user token in Settings to load your servers and start monitoring joins."}</span>
  </div>
  <a class="btn btn-dark btn-sm" href="#settings">Open token settings</a>
</div>

<div class="band">
  <div class="band-in">
    <dl class="readouts">
      <div class="ro" id="roBotBox" data-state="${initialPillState}">
        <dt>Discord connection</dt>
        <dd><i class="dot" aria-hidden="true"></i><span id="roBot">${botOnline ? "Online" : clientStatus === "connecting" ? "Connecting" : clientStatus === "error" ? "Error" : "Offline"}</span></dd>
        <small id="roBotSub">${tenant.hasToken ? "Checking Discord connection…" : "Save your user token in Settings"}</small>
      </div>
      <div class="ro">
        <dt>Destination channel</dt>
        <dd><span id="roDest">${tenant.destinationChannelName ? `#${esc(tenant.destinationChannelName)}` : "Not set yet"}</span></dd>
        <small id="roDestSub">${tenant.destinationGuildName ? esc(tenant.destinationGuildName) : "Pick a destination channel below"}</small>
      </div>
      <div class="ro">
        <dt>Monitored servers</dt>
        <dd><span id="roServers">${tenant.monitoredServers.length} / ${tenant.maxSourceServers}</span></dd>
        <small>Maximum 100 source servers per account</small>
      </div>
      <div class="ro">
        <dt>Joins (last 24h)</dt>
        <dd><span id="roJoins">0</span></dd>
        <small>Logged to your private history</small>
      </div>
    </dl>
    <figure class="spark">
      <figcaption><b id="ovTotal">0 joins</b><span>Last 24 hours</span></figcaption>
      <div class="bars" id="ovBars" role="img" aria-label="Member joins per hour over the last 24 hours"></div>
      <div class="axis" id="ovAxis" aria-hidden="true"></div>
    </figure>
  </div>
</div>

<div class="grid cols-main">
  <section class="panel" aria-labelledby="destHeading">
    <div class="panel-head">
      <div>
        <h3 id="destHeading">Destination Private Channel</h3>
        <p class="sub">All member joins from your monitored servers will post here with a clickable <code>@mention</code> and admin status.</p>
      </div>
    </div>
    <form id="destinationForm" class="form-grid" aria-labelledby="destHeading">
      <div class="field">
        <label for="destGuildSelect">Destination server</label>
        <select id="destGuildSelect" name="destinationGuildId" class="select" required>
          <option value="">Loading servers…</option>
        </select>
      </div>
      <div class="field">
        <label for="destChannelSelect">Private admin channel</label>
        <select id="destChannelSelect" name="destinationChannelId" class="select" required>
          <option value="">Choose a destination server first</option>
        </select>
      </div>
      <div class="field wide">
        <label for="destAdminDmInput">Optional backup Admin DM User ID</label>
        <input id="destAdminDmInput" name="adminDmUserId" class="input mono" type="text" inputmode="numeric" placeholder="Optional 17-20 digit Discord User ID" autocomplete="off" spellcheck="false">
        <span class="hint">Leave blank if you only want alerts posted inside the private channel.</span>
      </div>
      <div class="wide actions">
        <button type="submit" class="btn btn-primary" id="saveDestBtn"><span class="btn-label">Save destination</span></button>
        <span class="form-msg" id="destMsg" role="status"></span>
      </div>
    </form>
  </section>

  <section class="panel" aria-labelledby="recentHeading">
    <div class="panel-head">
      <div>
        <h3 id="recentHeading">Latest Joins</h3>
        <p class="sub">Most recent members detected across your servers.</p>
      </div>
      <a class="btn btn-quiet btn-sm" href="#logs">View all</a>
    </div>
    <div class="state" id="recentJoinsEmpty">
      <b>No joins recorded yet</b>
      <span>Once a new member enters any of your monitored servers, their join card will appear here.</span>
    </div>
    <ul class="server-list" id="recentJoinsList"></ul>
  </section>
</div>`;

  const serversHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Routing</p>
    <h2 id="h-servers">Monitored Source Servers</h2>
    <p>Attach up to <strong>${tenant.maxSourceServers} source servers</strong>. Any user who joins them (admin or non-admin) sends an alert to your destination channel.</p>
  </div>
  <div class="actions">
    <button type="button" class="btn btn-quiet btn-sm" id="refreshServersBtn">${icon("refresh", "i-sm")}<span class="btn-label">Refresh list</span></button>
    <a class="btn btn-primary btn-sm" href="#settings">${icon("settings", "i-sm")}<span>Token settings</span></a>
  </div>
</div>

<section class="panel stack">
  <div class="progress-row">
    <span>Source server slots</span>
    <span id="capCountLabel" class="num">${tenant.monitoredServers.length} of ${tenant.maxSourceServers} used</span>
  </div>
  <div class="progress"><i id="capProgressBar"></i></div>
</section>

<div class="grid cols-2">
  <section class="panel" aria-labelledby="monH">
    <div class="panel-head">
      <div>
        <h3 id="monH">Currently Monitoring</h3>
        <p class="sub">Joins in these servers alert your destination channel.</p>
      </div>
    </div>
    <div class="state" id="monitoredServersEmpty" hidden>
      <b>No servers monitored yet</b>
      <span>Pick any available server on the right after connecting your Discord user token.</span>
    </div>
    <ul class="server-list" id="monitoredServersList"></ul>
  </section>

  <section class="panel" aria-labelledby="availH">
    <div class="panel-head">
      <div>
        <h3 id="availH">Available to Monitor</h3>
        <p class="sub">Servers your connected Discord token account belongs to.</p>
      </div>
    </div>
    <div class="state" id="availableServersEmpty" hidden>
      <b>No unmonitored servers ready</b>
      <span>Connect your Discord user token in Settings, or join additional servers with that account and refresh.</span>
    </div>
    <ul class="server-list" id="availableServersList"></ul>
  </section>
</div>

<section class="panel" aria-labelledby="inviteH">
  <div class="panel-head">
    <div>
      <h3 id="inviteH">Your Other Discord Servers</h3>
      <p class="sub">Servers your login account belongs to that your connected token account has not joined yet.</p>
    </div>
  </div>
  <div class="state" id="inviteServersEmpty" hidden>
    <b>Your connected token is in all of your Discord servers</b>
    <span>Everything looks connected.</span>
  </div>
  <ul class="server-list" id="inviteServersList"></ul>
</section>`;

  const logsHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Audit Trail</p>
    <h2 id="h-logs">Join Logs</h2>
    <p>Isolated history of member joins across your monitored servers.</p>
  </div>
  <button type="button" class="btn btn-quiet btn-sm" id="refreshLogsBtn">${icon("refresh", "i-sm")}<span class="btn-label">Refresh logs</span></button>
</div>

<div class="panel toolbar">
  <search>
    <div class="search">
      ${icon("search")}
      <label class="sr-only" for="logsSearch">Search join logs</label>
      <input id="logsSearch" class="input" type="search" placeholder="Search by username, display name, user ID, or server" autocomplete="off" spellcheck="false">
    </div>
  </search>
  <div class="chips" id="logFilterChips" role="group" aria-label="Filter join logs">
    <button type="button" data-filter="all" aria-pressed="true">All joins</button>
    <button type="button" data-filter="admins" aria-pressed="false">Admins only</button>
    <button type="button" data-filter="non_admins" aria-pressed="false">Non-admins</button>
    <button type="button" data-filter="errors" aria-pressed="false">Delivery errors</button>
  </div>
</div>

<section class="panel">
  <div class="state" id="logsEmpty" hidden>
    <b>No matching join events</b>
    <span>New joins appear here automatically as people enter your monitored servers.</span>
  </div>
  <div tabindex="0" role="region" aria-labelledby="logsTableCaption" class="table-wrapper">
    <table class="tbl">
      <caption id="logsTableCaption">Recent member joins for your workspace</caption>
      <thead>
        <tr>
          <th scope="col">Member</th>
          <th scope="col">Admin status</th>
          <th scope="col">Source server</th>
          <th scope="col">Joined</th>
          <th scope="col">Delivery</th>
        </tr>
      </thead>
      <tbody id="logsRows"></tbody>
    </table>
  </div>
</section>`;

  const settingsHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Preferences</p>
    <h2 id="h-settings">Workspace Settings</h2>
    <p>Connect your Discord user token and customize how your workspace filters joins and delivers alerts.</p>
  </div>
</div>

<div class="grid cols-2">
  <section class="panel" aria-labelledby="discordTokenH">
    <div class="panel-head">
      <div>
        <h3 id="discordTokenH">Discord User Token</h3>
        <p class="sub">Saved privately to your Supabase workspace to connect your isolated Discord client.</p>
      </div>
      <span class="chip" id="tokenStatusChip">${tenant.hasToken ? `Saved ••••${esc(tenant.tokenLast4 || "")}` : "Not saved"}</span>
    </div>
    <form id="tokenForm" class="stack" method="POST" action="/api/me/token" aria-labelledby="discordTokenH">
      <div class="well" id="tokenStatusWell">
        <b id="tokenStatusTitle">${tenant.hasToken ? "Discord token saved" : "No Discord user token connected"}</b>
        <p id="tokenStatusSub">${tenant.hasToken ? "Checking your client status…" : "Paste a Discord user token below to save it in Supabase and connect."}</p>
      </div>
      <div class="field">
        <label for="discordUserToken">User Token <span aria-hidden="true">*</span></label>
        <span id="discordTokenHint" class="hint">Stored server-side only (never sent back to the browser). Use a spare account token, never your main account. <a href="/guide#get-token">How to find your token</a></span>
        <div class="input-row">
          <input id="discordUserToken" name="token" class="input mono" type="password" minlength="20" required autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" placeholder="${tenant.hasToken ? "Paste a new token to replace the saved one" : "Paste Discord user token"}" aria-describedby="discordTokenHint" aria-invalid="false" data-error="discordTokenErr">
          <button type="button" class="btn btn-quiet" id="toggleTokenBtn" aria-pressed="false" aria-controls="discordUserToken">Show</button>
        </div>
        <span id="discordTokenErr" class="error-msg">Enter a valid Discord user token (at least 20 characters, no spaces).</span>
      </div>
      <div class="actions">
        <button type="submit" class="btn btn-primary" id="saveTokenBtn"><span class="btn-label">Save &amp; connect</span></button>
        <button type="button" class="btn btn-danger" id="clearTokenBtn"${tenant.hasToken ? "" : " hidden"}><span class="btn-label">Disconnect &amp; clear</span></button>
        <span class="form-msg" id="tokenMsg" role="status"></span>
      </div>
    </form>
  </section>

  <section class="panel" aria-labelledby="prefH">
    <div class="panel-head">
      <div>
        <h3 id="prefH">Alert Preferences</h3>
        <p class="sub">Saved privately to your tenant profile.</p>
      </div>
    </div>
    <form id="settingsForm" class="stack" aria-labelledby="prefH">
      <div class="toggles">
        <label class="toggle" for="setIgnoreBots">
          <span>
            <b>Ignore other bots joining</b>
            <small>Recommended. Keep on so only human accounts trigger alerts.</small>
          </span>
          <input id="setIgnoreBots" class="sw" type="checkbox">
        </label>
        <label class="toggle" for="setMonitorDest">
          <span>
            <b>Also monitor destination server</b>
            <small>Keep off so your private admin server does not send alerts about itself.</small>
          </span>
          <input id="setMonitorDest" class="sw" type="checkbox">
        </label>
      </div>
      <div class="field">
        <label for="setAdminDm">Backup Admin DM User ID</label>
        <input id="setAdminDm" class="input mono" type="text" inputmode="numeric" placeholder="Optional 17-20 digit Discord User ID" autocomplete="off" spellcheck="false">
      </div>
      <div class="actions">
        <button type="submit" class="btn btn-primary" id="saveSettingsBtn"><span class="btn-label">Save preferences</span></button>
        <span class="form-msg" id="settingsMsg" role="status"></span>
      </div>
    </form>
  </section>

  <section class="panel stack" aria-labelledby="helpH">
    <div class="panel-head">
      <div>
        <h3 id="helpH">Quick Tips</h3>
        <p class="sub">Everything stays isolated to your Discord account.</p>
      </div>
    </div>
    <div class="well">
      <b>Private channel permissions</b>
      <p>Make sure the connected Discord account has permission to <strong>View Channel</strong>, <strong>Send Messages</strong>, and <strong>Embed Links</strong> inside your private admin channel.</p>
    </div>
    <div class="well ev">
      <b>Need the beginner guide?</b>
      <p>Open the <a href="/guide">step-by-step non-developer guide</a> anytime to share setup instructions.</p>
    </div>
  </section>
</div>`;

  const adminAction = isAdmin
    ? `<a class="btn btn-quiet btn-sm" href="/admin">${icon("shield", "i-sm")}<span class="btn-label">Admin</span></a>`
    : "";

  const topActions = `
${adminAction}
<a class="btn btn-quiet btn-sm" href="/guide">${icon("guide", "i-sm")}<span class="btn-label">Guide</span></a>
<form method="POST" action="/auth/logout" style="display:inline">
  <button type="submit" class="btn btn-quiet btn-sm">${icon("logout", "i-sm")}<span class="btn-label">Sign out</span></button>
</form>`;

  return dashboardShell({
    title: "Control Centre | JoinWatch",
    nav,
    identity: {
      name: tenant.globalName || tenant.username || "User",
      sub: `@${tenant.username || "user"}`,
      avatarUrl: tenant.avatarUrl,
    },
    status: {
      state: initialPillState,
      label: initialPillLabel,
    },
    topActions,
    views: [
      { id: "overview", title: "Overview", html: overviewHtml },
      { id: "servers", title: "Servers", html: serversHtml },
      { id: "logs", title: "Join Logs", html: logsHtml },
      { id: "settings", title: "Settings", html: settingsHtml },
    ],
    script: dashboardClientScript(),
    nonce,
  });
}
