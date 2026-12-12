# JoinWatch Multi-Tenant Architecture Plan

## Executive recommendation

Move JoinWatch to Discord's supported **application bot** model, then run it as a multi-tenant SaaS. Do not build tenant isolation around customer personal-account tokens or self-bot sessions.

The recommended first release uses one official Discord bot application installed into many customer servers. Every customer (tenant) gets an isolated workspace, settings, destinations, event history, usage limits, and team membership. The bot identity is shared, but tenant data and authorization are not.

If a customer absolutely needs a distinct bot identity, treat that as a later enterprise option using a separately created Discord application/bot credential—not a personal user token.

## What "multi-tenant" means here

A real multi-tenant system must isolate more than dashboard logins:

1. **Identity:** every signed-in person belongs to one or more tenants.
2. **Installation:** each tenant has one or more Discord server installations associated with its workspace.
3. **Data:** join events, destinations, settings, logs, and usage records are always scoped to a tenant.
4. **Authorization:** a member of Tenant A must never read or change Tenant B's data, even by changing an ID in an API request.
5. **Operations:** queues, retries, rate limits, storage, and billing are attributed to the correct tenant.
6. **Lifecycle:** removing an installation or tenant revokes access and follows a defined retention/deletion policy.

A separate row in a dashboard table is not enough if every customer still shares one account credential and one unscoped data path.

## Recommended architecture

### 1. Discord connection model

- Register one official Discord application and bot for JoinWatch.
- Customers install that bot into the servers they want to monitor using Discord's OAuth2 bot-install flow.
- Use the bot's Gateway connection to receive supported guild/member events.
- Request only the gateway intents and permissions genuinely needed; enable the relevant privileged intent in the Developer Portal where required.
- Store the bot token only as a server-side platform secret. Never ask customers for personal Discord tokens.
- Associate each installed guild with the tenant that completed/owns the installation.

This gives customers separate workspaces while the platform operates one supported bot identity across many installed servers.

### 2. Tenant-aware data model

Introduce explicit tenant ownership in the database. Suggested core tables:

| Table | Purpose |
| --- | --- |
| `tenants` | Customer workspace, plan, status, created_at |
| `tenant_members` | User-to-tenant membership and role |
| `discord_installations` | Tenant, guild_id, installation status, installed_by, timestamps |
| `tenant_settings` | Per-tenant preferences and notification rules |
| `notification_destinations` | Tenant-owned destination guild/channel configuration |
| `join_events` | Join records with mandatory tenant_id and guild_id |
| `delivery_jobs` | Tenant-scoped queued notifications, attempts, status |
| `usage_counters` | Per-tenant usage for billing and plan enforcement |
| `audit_logs` | Security-sensitive actions and actor/tenant IDs |

Add foreign keys and indexes for `tenant_id`. Avoid trusting a tenant ID supplied by the browser: derive the active tenant from the authenticated session and verify membership on every server request.

### 3. Authorization and database isolation

- Define roles such as Owner, Admin, and Viewer.
- Enable Supabase Row Level Security on every tenant-owned table.
- Write policies that verify the authenticated user is a member of the row's tenant.
- Keep the Supabase service-role key on the backend only; service-role access bypasses RLS, so backend queries must still enforce tenant ownership explicitly.
- Add tests proving cross-tenant reads, updates, deletes, and guessed IDs are rejected.
- Record tenant and actor IDs in audit logs for installation, settings, member, and billing changes.

### 4. Event and notification pipeline

1. The shared official bot receives a guild member-join event.
2. The backend resolves the installation by guild_id and obtains its tenant_id.
3. The event is persisted with tenant_id before any notification is queued.
4. A queue worker processes a job carrying tenant_id, guild_id, destination, and idempotency key.
5. Before delivery, the worker revalidates that the tenant and installation are active and the destination belongs to that tenant.
6. Retries, dead-letter records, and delivery metrics retain the same tenant_id.

Use idempotency keys to avoid duplicate alerts after reconnects or retries. Apply per-tenant queue concurrency and rate limits so one noisy customer cannot starve others.

### 5. Plans and limits

Enforce limits server-side, not only in the UI. Possible plan dimensions:

- Number of installed Discord servers
- Number of tenant members
- Monthly join events / notification deliveries
- Event-history retention period
- Number of notification destinations
- Support and audit-log retention

Keep plan definitions in database/configuration records so limits can change without code edits. Return clear limit errors to the dashboard.

### 6. Operations and security

- Keep bot credentials, OAuth secrets, and signing keys in the deployment secret manager.
- Encrypt any customer-specific integration secrets at rest if a future bring-your-own-bot option is introduced.
- Never log access tokens or authorization headers.
- Add per-tenant health, delivery success, queue lag, and usage metrics.
- Add global platform health separately from tenant health.
- Support installation removal, tenant suspension, and data export/deletion.
- Use structured logs with tenant_id and correlation_id, while avoiding unnecessary member personal data.

## Migration stages

### Stage 0 — Make the current prototype honest
- Clearly label the existing self-bot implementation as legacy/unsupported.
- Do not onboard customers or collect their personal account tokens.
- Keep the current dashboard available only as a prototype until the supported integration is ready.

### Stage 1 — Supported Discord bot foundation
- Replace the self-bot client with the official `discord.js` bot client.
- Implement OAuth2 bot installation and the required gateway intents.
- Remove `DISCORD_USER_TOKEN` from the supported configuration.
- Verify join events and notification delivery in a test server using a bot application.

### Stage 2 — Tenant model and isolation
- Add tenants, memberships, installations, and tenant_id relationships.
- Backfill existing workspace data into an explicit tenant.
- Add RLS and backend authorization checks.
- Add cross-tenant isolation tests before exposing tenant switching.

### Stage 3 — Tenant-scoped event processing
- Route events through tenant-aware persistence and delivery queues.
- Add idempotency, retries, per-tenant limits, and tenant-specific diagnostics.
- Ensure dashboard queries and exports cannot cross tenant boundaries.

### Stage 4 — SaaS administration
- Add invitations and team roles.
- Add plans, usage metering, billing state, suspension, and audit history.
- Add onboarding that guides a customer through installing the official bot.

### Stage 5 — Optional enterprise isolation
- Consider dedicated bot applications or dedicated workers only when a paying customer has a real isolation/compliance requirement.
- Do not implement this by requesting a customer's personal Discord account token.

## Acceptance criteria before calling it multi-tenant

- Two unrelated test tenants can install the bot into separate test servers.
- Each tenant sees only its own guilds, events, destinations, members, logs, and usage.
- API tests prove Tenant A cannot access Tenant B by changing IDs or request parameters.
- Database RLS tests prove the same isolation at the data layer.
- Queue retries and worker logs preserve tenant ownership.
- Disabling or uninstalling one tenant does not affect another tenant.
- No customer personal-account token is collected or required.
