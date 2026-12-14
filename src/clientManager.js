/**
 * One isolated discord.js-selfbot-v13 Client per tenant.
 * Clients never share state; each only writes events for its own tenant_id.
 */

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function createClientManager({ store, onStatusChange } = {}) {
  /** @type {Map<string, { client: any, token: string, status: string }>} */
  const clients = new Map();

  function emitStatus(tenantId, status, message = null) {
    const entry = clients.get(tenantId);
    if (entry) entry.status = status;
    if (typeof onStatusChange === "function") {
      void onStatusChange(tenantId, status, message);
    }
  }

  async function stopClient(tenantId) {
    const entry = clients.get(tenantId);
    if (!entry) return;
    try {
      entry.client.destroy();
    } catch {
      /* ignore */
    }
    clients.delete(tenantId);
    emitStatus(tenantId, "offline", null);
  }

  async function startClient(tenantId, token) {
    if (!token || typeof token !== "string" || token.length < 20) {
      throw new Error("Invalid Discord user token.");
    }

    await stopClient(tenantId);

    let Client;
    try {
      ({ Client } = await import("discord.js-selfbot-v13"));
    } catch (err) {
      throw new Error(
        `discord.js-selfbot-v13 failed to load: ${errorMessage(err)}`,
      );
    }

    const client = new Client({ checkUpdate: false });
    clients.set(tenantId, { client, token, status: "connecting" });
    emitStatus(tenantId, "connecting", null);

    client.on("ready", () => {
      const tag = client.user?.tag || client.user?.username || "user";
      emitStatus(tenantId, "ready", `Connected as ${tag}`);
      console.info(`[client:${tenantId}] ready as ${tag}`);
    });

    client.on("error", (err) => {
      console.error(`[client:${tenantId}] error:`, errorMessage(err));
      emitStatus(tenantId, "error", errorMessage(err));
    });

    client.on("guildMemberAdd", async (member) => {
      try {
        if (!member?.guild || !member?.user) return;

        const tenant = await store.getTenant(tenantId);
        if (!tenant) return;

        if (tenant.ignoreBots !== false && member.user.bot) return;

        const guildId = member.guild.id;
        const servers = await store.getServers(tenantId);
        const monitored = servers.some(
          (s) => s.guildId === guildId || s.guild_id === guildId,
        );
        const isDestination =
          tenant.monitorDestinationServer &&
          tenant.destinationGuildId === guildId;

        if (!monitored && !isDestination) return;

        let isAdmin = false;
        try {
          const perms = member.permissions;
          if (perms && typeof perms.has === "function") {
            isAdmin =
              perms.has("ADMINISTRATOR") ||
              perms.has("MANAGE_GUILD") ||
              perms.has("MANAGE_ROLES");
          }
        } catch {
          /* ignore */
        }

        const guildName = member.guild.name || guildId;
        const username = member.user.username || "unknown";
        const globalName =
          member.user.globalName || member.user.displayName || null;
        const userId = member.user.id;

        await store.appendEvent(tenantId, {
          guild_id: guildId,
          guild_name: guildName,
          user_id: userId,
          username,
          global_name: globalName,
          display_name: globalName || username,
          is_bot: Boolean(member.user.bot),
          is_admin: isAdmin,
        });

        if (tenant.destinationChannelId) {
          try {
            const channel = await client.channels.fetch(
              tenant.destinationChannelId,
            );
            if (channel && typeof channel.send === "function") {
              const roleLabel = isAdmin ? "Admin" : "Regular member";
              await channel.send({
                content: `**Join** <@${userId}> (\`${username}\`) joined **${guildName}** — ${roleLabel}`,
              });
            }
          } catch (sendErr) {
            console.warn(
              `[client:${tenantId}] notify failed: ${errorMessage(sendErr)}`,
            );
          }
        }

        console.info(
          `[client:${tenantId}] join ${username} in ${guildName}`,
        );
      } catch (err) {
        console.error(
          `[client:${tenantId}] guildMemberAdd:`,
          errorMessage(err),
        );
      }
    });

    try {
      await client.login(token);
    } catch (err) {
      clients.delete(tenantId);
      emitStatus(tenantId, "error", errorMessage(err));
      throw err;
    }

    return client;
  }

  async function startAllFromStore() {
    const rows = await store.listTenantsWithTokens();
    let started = 0;
    for (const row of rows) {
      if (!row.discord_user_token) continue;
      try {
        await startClient(row.tenant_id, row.discord_user_token);
        started += 1;
      } catch (err) {
        console.error(
          `[clientManager] failed to start ${row.tenant_id}:`,
          errorMessage(err),
        );
      }
    }
    console.info(
      `[clientManager] started ${started} tenant client(s) of ${rows.length} with tokens`,
    );
    return started;
  }

  function getStatus(tenantId) {
    const entry = clients.get(tenantId);
    if (!entry) return { status: "offline", ready: false };
    return {
      status: entry.status,
      ready: entry.status === "ready",
      tag: entry.client?.user?.tag || null,
    };
  }

  function listStatuses() {
    const out = [];
    for (const [tenantId, entry] of clients) {
      out.push({
        tenantId,
        status: entry.status,
        tag: entry.client?.user?.tag || null,
      });
    }
    return out;
  }

  async function destroyAll() {
    const ids = [...clients.keys()];
    for (const id of ids) {
      await stopClient(id);
    }
  }

  return {
    startClient,
    stopClient,
    startAllFromStore,
    getStatus,
    listStatuses,
    destroyAll,
  };
}
