import "dotenv/config";

import { randomUUID } from "node:crypto";
import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  extractApplicationOwnerIds,
  handleAutocomplete,
  handleCommandInteraction,
  registerSlashCommands,
} from "./commands.js";
import { loadConfig } from "./config.js";
import { notifyAdmin } from "./discordNotification.js";
import { trackDiscordReadiness } from "./discordReadiness.js";
import { startHealthServer } from "./healthServer.js";
import { buildMemberJoinRecord } from "./memberEvent.js";
import { createRouteStore } from "./routeStore.js";
import { createSupabaseLogger } from "./supabaseLogger.js";
import { createWebAuth } from "./webAuth.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const config = loadConfig();
const database = createSupabaseLogger(config);
const routeStore = createRouteStore({
  database,
  maxSourceServers: config.maxSourceServers,
});
const webAuth = createWebAuth({ config });
const state = {
  discordReady: false,
  supabaseReady: false,
  lastMemberJoinAt: null,
};

let applicationOwnerIds = new Set();
let resolvedEnvDestinationGuildId = null;
let startupSyncPromise = null;

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

trackDiscordReadiness(client, state);

const healthServer = startHealthServer({
  port: config.port,
  state,
  config,
  client,
  routeStore,
  database,
  webAuth,
});

if (webAuth.ephemeralSecret) {
  console.warn(
    "SESSION_SECRET is not set; web dashboard login sessions will reset when the bot restarts.",
  );
}

async function resolveEnvDestinationGuild(readyClient) {
  if (!config.adminLogChannelId) return null;

  try {
    const channel = await readyClient.channels.fetch(config.adminLogChannelId);
    return channel?.guildId ?? null;
  } catch (error) {
    console.warn(
      `Could not resolve server for ADMIN_LOG_CHANNEL_ID (${config.adminLogChannelId}): ${errorMessage(error)}`,
    );
    return null;
  }
}

async function hydrateControllerOwners(readyClient) {
  try {
    const application = await readyClient.application.fetch();
    applicationOwnerIds = extractApplicationOwnerIds(application);
  } catch (error) {
    console.warn(
      `Could not fetch Discord application owner: ${errorMessage(error)}`,
    );
  }
}

async function runStartupSync(readyClient) {
  await hydrateControllerOwners(readyClient);
  resolvedEnvDestinationGuildId = await resolveEnvDestinationGuild(readyClient);

  try {
    await database.verifyConnection();
    const hydrated = await routeStore.refresh();
    state.supabaseReady = true;
    console.info(
      `Supabase verified (${hydrated.tenantsCount} multi-tenant workspace(s) loaded).`,
    );
  } catch (error) {
    state.supabaseReady = false;
    console.error(errorMessage(error));
    console.error(
      "The bot will keep monitoring servers in memory and using env defaults until Supabase is fixed.",
    );
  }

  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const syncResult = await routeStore.syncGuilds(
    readyClient.guilds.cache.values(),
    {
      excludedGuildId: effective.destinationGuildId,
      includeDestinationServer: config.monitorDestinationServer,
      singleGuildId: config.guildId,
    },
  );

  if (syncResult.persistenceError) {
    state.supabaseReady = false;
    console.error(
      `Failed to sync monitored servers to Supabase: ${syncResult.persistenceError}`,
    );
  }

  console.info(
    `Global mode monitoring ${syncResult.activeServers.length}/${config.maxSourceServers} source server(s). Web OAuth2: ${webAuth.isOAuthConfigured(readyClient) ? "enabled" : "disabled (set DISCORD_APPLICATION_ID and DISCORD_CLIENT_SECRET)"}.`,
  );

  if (syncResult.capacityReached) {
    console.warn(
      `Maximum of ${config.maxSourceServers} global source servers reached. ${syncResult.skippedServers.length} extra server(s) skipped in global mode.`,
    );
  }
}

async function notifyCapacityReached(guild) {
  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const warningText = `Server **${guild.name}** (\`${guild.id}\`) was added, but the maximum limit of **${config.maxSourceServers}** monitored source servers in global mode is full. Use \`/server-remove\` or the web dashboard to manage monitored servers.`;

  if (effective.channelId) {
    try {
      const channel = await client.channels.fetch(effective.channelId);
      if (channel?.isTextBased?.() && typeof channel.send === "function") {
        await channel.send(warningText);
        return;
      }
    } catch (error) {
      console.error(
        `Could not post capacity warning to destination channel: ${errorMessage(error)}`,
      );
    }
  }

  if (effective.adminUserId) {
    try {
      const admin = await client.users.fetch(effective.adminUserId);
      await admin.send(warningText);
    } catch (error) {
      console.error(
        `Could not DM capacity warning: ${errorMessage(error)}`,
      );
    }
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.info(
    `Discord bot ready as ${readyClient.user.tag} in ${readyClient.guilds.cache.size} server(s).`,
  );

  startupSyncPromise = runStartupSync(readyClient);

  void registerSlashCommands(readyClient)
    .then(() => {
      console.info(
        "Slash commands registered (/set-destination, /clear-destination, /notify-status, /notify-test, /server-remove).",
      );
    })
    .catch((error) => {
      console.error(`Failed to register slash commands: ${errorMessage(error)}`);
    });
});

client.on(Events.GuildCreate, (guild) => {
  void (async () => {
    if (startupSyncPromise) await startupSyncPromise;

    const effective = routeStore.getEffectiveDestination({
      config,
      resolvedEnvDestinationGuildId,
    });
    const result = await routeStore.registerGuild(guild, {
      excludedGuildId: effective.destinationGuildId,
      includeDestinationServer: config.monitorDestinationServer,
      singleGuildId: config.guildId,
    });

    if (result.status === "added") {
      console.info(
        `Bot added to ${guild.name} (${guild.id}). Global monitor count: ${result.count}/${result.maxSourceServers}.`,
      );
    } else if (result.status === "capacity_full") {
      console.warn(
        `Bot added to ${guild.name} (${guild.id}), but ${result.maxSourceServers}-server global limit is full.`,
      );
      await notifyCapacityReached(guild);
    } else {
      console.info(`Bot added to ${guild.name} (${guild.id}) (${result.status}).`);
    }
  })().catch((error) => {
    console.error(`GuildCreate handler error: ${errorMessage(error)}`);
  });
});

client.on(Events.GuildDelete, (guild) => {
  if (guild.available === false) return;

  void (async () => {
    if (startupSyncPromise) await startupSyncPromise;
    await routeStore.unregisterGuild(guild.id);
    await routeStore.removeGuildFromAllTenants(guild.id);
    console.info(`Bot removed from ${guild.name ?? guild.id}; cleaned up monitored routes.`);
  })().catch((error) => {
    console.error(`GuildDelete handler error: ${errorMessage(error)}`);
  });
});

client.on(Events.InteractionCreate, (interaction) => {
  if (interaction.isAutocomplete()) {
    void handleAutocomplete(interaction, { routeStore }).catch((error) => {
      console.error(`Autocomplete error: ${errorMessage(error)}`);
    });
    return;
  }

  if (interaction.isChatInputCommand()) {
    void (async () => {
      if (startupSyncPromise) await startupSyncPromise;
      await handleCommandInteraction(interaction, {
        client,
        routeStore,
        config,
        applicationOwnerIds,
        resolvedEnvDestinationGuildId,
      });
    })().catch((error) => {
      console.error(`Command error: ${errorMessage(error)}`);
    });
  }
});

async function deliverAndLog({ tenantId, destinations, member, joinedAt }) {
  const eventId = randomUUID();
  const delivery = await notifyAdmin({
    client,
    member,
    config,
    destinations,
    eventId,
    joinedAt,
  });

  if (delivery.errors.length > 0) {
    for (const error of delivery.errors) {
      console.error(
        `Notification failed for ${error.destination} (${error.destinationId ?? "unknown"})${tenantId ? ` [tenant ${tenantId}]` : ""}: ${error.message}`,
      );
    }
  }

  const record = buildMemberJoinRecord({
    eventId,
    tenantId,
    member,
    delivery,
    joinedAt,
  });

  try {
    await database.logMemberJoin(record);
    state.supabaseReady = true;
  } catch (error) {
    state.supabaseReady = false;
    console.error(errorMessage(error));
  }
}

async function handleMemberJoin(member) {
  if (startupSyncPromise) await startupSyncPromise;

  const joinedAt = member.joinedAt ?? new Date();
  const tenantDeliveries = routeStore.resolveTenantDeliveries({
    memberGuildId: member.guild.id,
    isBot: member.user.bot,
  });

  const deliveredChannels = new Set();
  const deliveredDmUsers = new Set();

  for (const tenantDelivery of tenantDeliveries) {
    for (const ch of tenantDelivery.destinations.channels) {
      deliveredChannels.add(ch.channelId);
    }
    for (const dm of tenantDelivery.destinations.dmUsers) {
      deliveredDmUsers.add(dm.userId);
    }
  }

  const legacyDestinations =
    config.ignoreBots && member.user.bot
      ? { channels: [], dmUsers: [] }
      : routeStore.resolveDestinations({
          memberGuildId: member.guild.id,
          config,
          resolvedEnvDestinationGuildId,
        });

  const extraChannels = legacyDestinations.channels.filter(
    (ch) => !deliveredChannels.has(ch.channelId),
  );
  const extraDmUsers = legacyDestinations.dmUsers.filter(
    (dm) => !deliveredDmUsers.has(dm.userId),
  );

  const hasLegacy = extraChannels.length > 0 || extraDmUsers.length > 0;
  if (tenantDeliveries.length === 0 && !hasLegacy) {
    return;
  }

  state.lastMemberJoinAt = joinedAt.toISOString();
  console.info(
    `Member join: ${member.user.username} (${member.user.id}) in ${member.guild.name} -> ${tenantDeliveries.length} tenant(s)${hasLegacy ? " + global fallback" : ""}.`,
  );

  const jobs = tenantDeliveries.map((entry) =>
    deliverAndLog({
      tenantId: entry.tenantId,
      destinations: entry.destinations,
      member,
      joinedAt,
    }),
  );

  if (hasLegacy) {
    jobs.push(
      deliverAndLog({
        tenantId: null,
        destinations: { channels: extraChannels, dmUsers: extraDmUsers },
        member,
        joinedAt,
      }),
    );
  }

  await Promise.all(jobs);
}

client.on(Events.GuildMemberAdd, (member) => {
  void handleMemberJoin(member).catch((error) => {
    console.error(`Unhandled member-join error: ${errorMessage(error)}`);
  });
});

client.on(Events.Error, (error) => {
  console.error(`Discord client error: ${errorMessage(error)}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  state.discordReady = false;
  console.info(`Received ${signal}; shutting down.`);

  client.destroy();
  healthServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

try {
  await client.login(config.discordToken);
} catch (error) {
  healthServer.close();
  console.error(`Discord login failed: ${errorMessage(error)}`);
  process.exitCode = 1;
}
