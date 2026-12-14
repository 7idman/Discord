import { adminClientScript } from "./adminClientScript.js";
import { dashboardShell, documentShell, esc, icon } from "./layout.js";

export function renderAdminForbiddenPage({ userId, nonce = "" } = {}) {
  const body = `
<main class="guide-wrap" id="main">
  <div class="view-head">
    <div>
      <p class="eyebrow">Access Control</p>
      <h1>Admin Console Restricted</h1>
      <p>Your Discord account (${esc(userId || "unknown")}) is not listed in <code>ADMIN_USER_IDS</code> (or <code>ADMIN_USER_ID</code>).</p>
    </div>
    <a class="btn btn-primary btn-sm" href="/dashboard">Back to Control Centre</a>
  </div>
  <section class="panel stack">
    <div class="well amber">
      <b>How operators enable the Admin Console</b>
      <p>Add your Discord User ID to <code>ADMIN_USER_IDS</code> in the server environment (<code>.env</code>), restart the server, and refresh this page.</p>
    </div>
  </section>
</main>`;

  return documentShell({
    title: "Forbidden | JoinWatch Admin",
    bodyClass: "surface-guide",
    body,
    nonce,
  });
}

export function renderAdminPage({ identity, supabaseReady = false, nonce = "" }) {
  const nav = [
    { id: "overview", label: "Metrics", icon: "overview" },
    { id: "tenants", label: "Tenants & Clients", icon: "servers" },
    { id: "diagnostics", label: "Diagnostics", icon: "shield" },
    { id: "events", label: "Global Logs", icon: "logs" },
  ];

  const overviewHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Operator Telemetry</p>
    <h2 id="h-overview">System Metrics</h2>
    <p>Real-time health across Supabase, isolated per-tenant Discord clients, alert delivery, and Node.js memory.</p>
  </div>
  <div class="actions">
    <button type="button" class="btn btn-quiet btn-sm" id="admRefreshBtn">${icon("refresh", "i-sm")}<span class="btn-label">Refresh metrics</span></button>
    <button type="button" class="btn btn-dark btn-sm" id="admRunDiagTopBtn">${icon("shield", "i-sm")}<span class="btn-label">Run diagnostics</span></button>
  </div>
</div>

<div class="band">
  <div class="band-in">
    <dl class="readouts">
      <div class="ro" id="admOnlineBox" data-state="online">
        <dt>People connected</dt>
        <dd><i class="dot" aria-hidden="true"></i><span id="admOnlineVal">0 online</span></dd>
        <small id="admOnlineSub">0 web sessions • 0 Discord clients</small>
      </div>
      <div class="ro">
        <dt>Active Discord clients</dt>
        <dd><span id="admClientsVal">0 / 0</span></dd>
        <small id="admClientsSub">Ready of saved tokens</small>
      </div>
      <div class="ro" id="admDbBox" data-state="${supabaseReady ? "online" : "error"}">
        <dt>Supabase &amp; Joins (24h)</dt>
        <dd><i class="dot" aria-hidden="true"></i><span id="admDbVal">${supabaseReady ? "Connected" : "Checking"}</span></dd>
        <small id="admDbSub">Loading tenant counts…</small>
      </div>
      <div class="ro">
        <dt>Process &amp; Runtime</dt>
        <dd><span id="admMemVal">0 MB</span></dd>
        <small id="admMemSub">Checking runtime…</small>
      </div>
    </dl>
    <figure class="spark">
      <figcaption><b id="admTotal">0 joins</b><span>Global joins (last 24 hours)</span></figcaption>
      <div class="bars" id="admBars" role="img" aria-label="Global member joins per hour over the last 24 hours"></div>
      <div class="axis" id="admAxis" aria-hidden="true"></div>
    </figure>
  </div>
</div>

<section class="panel" aria-labelledby="admActiveH">
  <div class="panel-head">
    <div>
      <h3 id="admActiveH">Actively Connected People</h3>
      <p class="sub">Users active in the dashboard within the last 15 minutes or running an active Discord client.</p>
    </div>
    <span class="chip ev" id="admActiveCount">0 active</span>
  </div>
  <div class="state" id="admActiveEmpty">
    <b>No other active connections right now</b>
    <span>Active dashboard sessions and connected Discord clients will appear here automatically.</span>
  </div>
  <ul class="server-list" id="admActiveList"></ul>
</section>

<div class="grid cols-2">
  <section class="panel" aria-labelledby="admEnvH">
    <div class="panel-head">
      <div>
        <h3 id="admEnvH">Environment &amp; Runtime</h3>
        <p class="sub">Sanitized server configuration and HTTP counters.</p>
      </div>
    </div>
    <ul class="server-list" id="admEnvList"></ul>
  </section>

  <section class="panel" aria-labelledby="admErrH">
    <div class="panel-head">
      <div>
        <h3 id="admErrH">Recent Errors &amp; Delivery Failures</h3>
        <p class="sub">Runtime API exceptions and failed Discord alert deliveries.</p>
      </div>
    </div>
    <div class="state" id="admErrorEmpty">
      <b>No errors recorded</b>
      <span>All recent deliveries and HTTP endpoints succeeded cleanly.</span>
    </div>
    <ul class="server-list" id="admErrorFeed"></ul>
  </section>
</div>`;

  const tenantsHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Multi-Tenant Fleet</p>
    <h2 id="h-tenants">Tenants &amp; Clients</h2>
    <p>Inspect tenant client health, check server reachability, or reconnect/stop an isolated Discord client.</p>
  </div>
</div>

<div class="panel toolbar">
  <search>
    <div class="search">
      ${icon("search")}
      <label class="sr-only" for="adminTenantSearch">Search tenants</label>
      <input id="adminTenantSearch" class="input" type="search" placeholder="Search by username, tenant ID, bot tag, or destination" autocomplete="off" spellcheck="false">
    </div>
  </search>
  <div class="chips" id="adminTenantChips" role="group" aria-label="Filter tenants">
    <button type="button" data-filter="all" aria-pressed="true">All tenants</button>
    <button type="button" data-filter="online" aria-pressed="false">Active now</button>
    <button type="button" data-filter="ready" aria-pressed="false">Discord ready</button>
    <button type="button" data-filter="connecting" aria-pressed="false">Connecting</button>
    <button type="button" data-filter="error" aria-pressed="false">Errors / Failures</button>
    <button type="button" data-filter="with_token" aria-pressed="false">Has saved token</button>
  </div>
</div>

<section class="panel">
  <div id="adminSortStatus" class="visually-hidden" role="status"></div>
  <div class="state" id="adminTenantsEmpty" hidden>
    <b>No matching tenants</b>
    <span>Adjust your search or filter selection.</span>
  </div>
  <div tabindex="0" role="region" aria-labelledby="adminTenantsCaption" class="table-wrapper">
    <table class="tbl" id="adminTenantsTable">
      <caption id="adminTenantsCaption">Multi-tenant workspaces and isolated client status</caption>
      <thead>
        <tr>
          <th scope="col" data-type="string"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Tenant<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col" data-type="string"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Status<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col" data-type="number"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Token<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col" data-type="number"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Servers<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col" data-type="string"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Destination<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col" data-type="number"><button type="button" commandfor="adminTenantsTable" command="--sort" aria-description="Sortable">Events<span class="sort-ind" aria-hidden="true"></span></button></th>
          <th scope="col">Actions</th>
        </tr>
      </thead>
      <tbody id="adminTenantsRows"></tbody>
    </table>
  </div>
</section>

<section class="panel stack" id="tenantInspector" aria-labelledby="inspectorH">
  <div class="panel-head">
    <div>
      <h3 id="inspectorH">Tenant Diagnostic Inspector</h3>
      <p class="sub">Live channel reachability, monitored server presence, and recent delivery errors for a selected tenant.</p>
    </div>
  </div>
  <div class="state" id="inspectorEmpty">
    <b>No tenant selected</b>
    <span>Click <em>Inspect</em> on any tenant row above to run live server and destination checks.</span>
  </div>
  <div id="inspectorBody" class="stack" hidden></div>
</section>`;

  const diagnosticsHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Health Probes</p>
    <h2 id="h-diagnostics">Diagnostic Tools</h2>
    <p>Verify Supabase schema migrations, measure database latency, validate credentials, and audit every client's destination and servers.</p>
  </div>
  <button type="button" class="btn btn-primary btn-sm" id="runDiagBtn">${icon("shield", "i-sm")}<span class="btn-label">Run diagnostics</span></button>
</div>

<section class="panel stack">
  <p class="note" id="diagSummary">Click "Run diagnostics" to execute live system probes.</p>
  <div class="grid cols-2" id="diagChecks"></div>
</section>

<section class="panel stack" aria-labelledby="diagIssuesH">
  <div class="panel-head">
    <div>
      <h3 id="diagIssuesH">Detected Tenant &amp; Routing Issues</h3>
      <p class="sub">Actionable warnings across saved tokens, destinations, and monitored servers.</p>
    </div>
  </div>
  <div class="state" id="diagIssuesEmpty">
    <b>No issues flagged</b>
    <span>Run diagnostics to inspect all tenants and routes.</span>
  </div>
  <ul class="server-list" id="diagIssues"></ul>
</section>`;

  const eventsHtml = `
<div class="view-head">
  <div>
    <p class="eyebrow">Cross-Tenant Audit</p>
    <h2 id="h-events">Global Join Logs</h2>
    <p>Latest 100 member join events recorded across all tenants.</p>
  </div>
</div>

<div class="panel toolbar">
  <search>
    <div class="search">
      ${icon("search")}
      <label class="sr-only" for="adminEventSearch">Search global join logs</label>
      <input id="adminEventSearch" class="input" type="search" placeholder="Search by tenant, member username, user ID, or server" autocomplete="off" spellcheck="false">
    </div>
  </search>
  <div class="chips" id="adminEventChips" role="group" aria-label="Filter global join logs">
    <button type="button" data-filter="all" aria-pressed="true">All joins</button>
    <button type="button" data-filter="admins" aria-pressed="false">Admins only</button>
    <button type="button" data-filter="errors" aria-pressed="false">Delivery failures</button>
  </div>
</div>

<section class="panel">
  <div class="state" id="adminEventsEmpty" hidden>
    <b>No matching events</b>
    <span>Try another search term or filter.</span>
  </div>
  <div tabindex="0" role="region" aria-labelledby="adminEventsCaption" class="table-wrapper">
    <table class="tbl">
      <caption id="adminEventsCaption">Recent member joins across all JoinWatch tenants</caption>
      <thead>
        <tr>
          <th scope="col">Tenant</th>
          <th scope="col">Member</th>
          <th scope="col">Role</th>
          <th scope="col">Source server</th>
          <th scope="col">Joined</th>
          <th scope="col">Delivery</th>
        </tr>
      </thead>
      <tbody id="adminEventsRows"></tbody>
    </table>
  </div>
</section>`;

  const topActions = `
<a class="btn btn-quiet btn-sm" href="/dashboard">${icon("overview", "i-sm")}<span class="btn-label">Workspace</span></a>
<form method="POST" action="/auth/logout" style="display:inline">
  <button type="submit" class="btn btn-quiet btn-sm">${icon("logout", "i-sm")}<span class="btn-label">Sign out</span></button>
</form>`;

  return dashboardShell({
    title: "Admin Console | JoinWatch",
    nav,
    identity: {
      name: identity.globalName || identity.username || "Operator",
      sub: `@${identity.username || "admin"} • Admin`,
      avatarUrl: identity.avatarUrl,
    },
    status: {
      state: supabaseReady ? "online" : "error",
      label: supabaseReady ? "System Ready" : "DB Issue",
    },
    topActions,
    views: [
      { id: "overview", title: "Admin Metrics", html: overviewHtml },
      { id: "tenants", title: "Tenants & Clients", html: tenantsHtml },
      { id: "diagnostics", title: "Diagnostics", html: diagnosticsHtml },
      { id: "events", title: "Global Join Logs", html: eventsHtml },
    ],
    script: adminClientScript(),
    nonce,
  });
}
