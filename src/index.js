import { loadConfig } from "./config.js";
import { createMemoryStore } from "./memoryStore.js";
import { startHealthServer } from "./healthServer.js";
import { createWebAuth } from "./webAuth.js";

// Optional dotenv — do not crash if the package is mid-install
try {
  const dotenv = await import("dotenv");
  dotenv.config();
} catch {
  /* use process.env only */
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const config = loadConfig();
const store = createMemoryStore({
  maxSourceServers: config.maxSourceServers,
});
const webAuth = createWebAuth({ config, store });

const state = {
  discordReady: false,
  supabaseReady: true,
  lastMemberJoinAt: null,
  botTag: null,
};

if (webAuth.ephemeralSecret) {
  console.warn(
    "SESSION_SECRET is not set; dashboard login sessions will reset on process restart.",
  );
}

let client = null;

async function startDiscordClient() {
  if (!config.discordToken) {
    console.info(
      "No DISCORD_USER_TOKEN — multi-tenant web Control Centre only (demo mode).",
    );
    return null;
  }

  let Client;
  try {
    ({ Client } = await import("discord.js-selfbot-v13"));
  } catch (err) {
    console.error(
      "discord.js-selfbot-v13 is not installed or failed to load:",
      errorMessage(err),
    );
    console.info("Continuing with multi-tenant web only.");
    return null;
  }

  const c = new Client({ checkUpdate: false });

  c.on("ready", () => {
    state.discordReady = true;
    state.botTag = c.user?.tag || c.user?.username || "self-bot";
    console.info(
      `Self-bot ready as ${state.botTag}. Multi-tenant routing active.`,
    );
  });

  c.on("guildMemberAdd", async (member) => {
    try {
      if (!member?.guild || !member?.user) return;
      if (config.ignoreBots && member.user.bot) return;

      const guildId = member.guild.id;
      const guildName = member.guild.name || guildId;
      const userId = member.user.id;
      const username = member.user.username || "unknown";
      const globalName =
        member.user.globalName || member.user.displayName || null;
      const isBot = Boolean(member.user.bot);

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

      // Multi-tenant fan-out: every tenant monitoring this guild receives the event
      const allTenants = await store.listTenants();
      const targets = [];
      for (const t of allTenants) {
        const servers = await store.getServers(t.tenant_id);
        if (servers.some((s) => s.guild_id === guildId)) {
          targets.push(t);
        }
        if (
          t.monitor_destination_server &&
          t.destination_guild_id === guildId
        ) {
          if (!targets.includes(t)) targets.push(t);
        }
      }

      if (targets.length === 0) return;

      state.lastMemberJoinAt = new Date().toISOString();

      for (const t of targets) {
        await store.appendEvent(t.tenant_id, {
          guild_id: guildId,
          guild_name: guildName,
          user_id: userId,
          username,
          global_name: globalName,
          is_bot: isBot,
          is_admin: isAdmin,
        });

        // Deliver into that tenant's private destination channel via the self-bot
        if (t.destination_channel_id && c.user) {
          try {
            const channel = await c.channels.fetch(t.destination_channel_id);
            if (channel && typeof channel.send === "function") {
              const mention = `<@${userId}>`;
              const roleLabel = isAdmin ? "Admin" : "Regular member";
              await channel.send({
                content: `**Join** ${mention} (\`${username}\`) joined **${guildName}** — ${roleLabel}`,
              });
            }
          } catch (sendErr) {
            console.warn(
              `Notify failed for tenant ${t.tenant_id}: ${errorMessage(sendErr)}`,
            );
          }
        }
      }

      console.info(
        `Join ${username} in ${guildName} → ${targets.length} tenant(s)`,
      );
    } catch (err) {
      console.error("guildMemberAdd handler:", errorMessage(err));
    }
  });

  c.on("error", (err) => {
    console.error("Discord client error:", errorMessage(err));
  });

  try {
    await c.login(config.discordToken);
    return c;
  } catch (err) {
    console.error("Self-bot login failed:", errorMessage(err));
    console.info("Continuing with multi-tenant web Control Centre only.");
    state.discordReady = false;
    return null;
  }
}

console.info(
  config.demoMode
    ? "JoinWatch starting in multi-tenant mode (web + optional self-bot)."
    : "JoinWatch starting (credentials present).",
);

const healthServer = startHealthServer({
  port: config.port,
  state,
  config,
  store,
  webAuth,
});

startDiscordClient().then((c) => {
  client = c;
});

process.on("SIGINT", () => {
  console.info("Shutting down…");
  if (client) client.destroy();
  healthServer.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  if (client) client.destroy();
  healthServer.close(() => process.exit(0));
});
