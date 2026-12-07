import "dotenv/config";

import { randomUUID } from "node:crypto";
import { Client, Events, GatewayIntentBits } from "discord.js";
import {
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

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const config = loadConfig();
const database = createSupabaseLogger(config);
const routeStore = createRouteStore({ database });
const state = {
  discordReady: false,
  supabaseReady: false,
  lastMemberJoinAt: null,
};

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

trackDiscordReadiness(client, state);

const healthServer = startHealthServer({ port: config.port, state });

async function syncSupabaseStartup() {
  try {
    await database.verifyConnection();
    await routeStore.refresh();
    state.supabaseReady = true;
    console.info(
      `Supabase verified (${routeStore.getAllRoutes().length} active cross-server route(s) loaded).`,
    );
  } catch (error) {
    state.supabaseReady = false;
    console.error(errorMessage(error));
    console.error(
      "The bot will keep running with cached routes and env defaults until Supabase is fixed.",
    );
  }
}

client.once(Events.ClientReady, (readyClient) => {
  console.info(
    `Discord bot ready as ${readyClient.user.tag} in ${readyClient.guilds.cache.size} server(s).`,
  );

  if (!config.adminUserId && !config.adminLogChannelId) {
    console.info(
      "No static ADMIN_USER_ID or ADMIN_LOG_CHANNEL_ID in env; using dynamic /notify-link routes.",
    );
  }

  void syncSupabaseStartup();

  void registerSlashCommands(readyClient)
    .then(() => {
      console.info(
        "Slash commands registered (/notify-link, /notify-unlink, /notify-status, /notify-test).",
      );
    })
    .catch((error) => {
      console.error(`Failed to register slash commands: ${errorMessage(error)}`);
    });
});

client.on(Events.GuildCreate, (guild) => {
  console.info(
    `Bot added to server: ${guild.name} (${guild.id}). Run /notify-link in a private admin channel to forward joins.`,
  );
});

client.on(Events.InteractionCreate, (interaction) => {
  if (interaction.isAutocomplete()) {
    void handleAutocomplete(interaction, { client, routeStore }).catch(
      (error) => {
        console.error(`Autocomplete error: ${errorMessage(error)}`);
      },
    );
    return;
  }

  if (interaction.isChatInputCommand()) {
    void handleCommandInteraction(interaction, {
      client,
      routeStore,
      config,
    }).catch((error) => {
      console.error(`Command error: ${errorMessage(error)}`);
    });
  }
});

async function handleMemberJoin(member) {
  if (config.ignoreBots && member.user.bot) return;

  if (!routeStore.isHydrated()) {
    try {
      await routeStore.refresh();
      state.supabaseReady = true;
    } catch (error) {
      state.supabaseReady = false;
      console.error(`Route cache refresh failed: ${errorMessage(error)}`);
    }
  }

  const destinations = routeStore.resolveDestinations({
    memberGuildId: member.guild.id,
    config,
  });

  if (destinations.channels.length === 0 && destinations.dmUsers.length === 0) {
    return;
  }

  const eventId = randomUUID();
  const joinedAt = member.joinedAt ?? new Date();
  state.lastMemberJoinAt = joinedAt.toISOString();

  console.info(
    `Member join: ${member.user.username} (${member.user.id}) in ${member.guild.name} -> ${destinations.channels.length} channel(s), ${destinations.dmUsers.length} DM(s).`,
  );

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
        `Notification failed for ${error.destination} (${error.destinationId ?? "unknown"}): ${error.message}`,
      );
    }
  }

  const record = buildMemberJoinRecord({
    eventId,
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
