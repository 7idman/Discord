import "dotenv/config";

import { randomUUID } from "node:crypto";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { notifyAdmin } from "./discordNotification.js";
import { startHealthServer } from "./healthServer.js";
import { buildMemberJoinRecord } from "./memberEvent.js";
import { createSupabaseLogger } from "./supabaseLogger.js";

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const config = loadConfig();
const database = createSupabaseLogger(config);
const state = {
  discordReady: false,
  supabaseReady: false,
  lastMemberJoinAt: null,
};

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
});

const healthServer = startHealthServer({ port: config.port, state });

client.once(Events.ClientReady, (readyClient) => {
  state.discordReady = true;
  console.info(
    `Discord bot ready as ${readyClient.user.tag} in ${readyClient.guilds.cache.size} server(s).`,
  );

  void database
    .verifyConnection()
    .then(() => {
      state.supabaseReady = true;
      console.info("Supabase connection and table verified.");
    })
    .catch((error) => {
      state.supabaseReady = false;
      console.error(errorMessage(error));
      console.error(
        "The bot will keep sending Discord alerts, but database logging is unavailable until this is fixed.",
      );
    });
});

async function handleMemberJoin(member) {
  if (config.guildId && member.guild.id !== config.guildId) return;
  if (config.ignoreBots && member.user.bot) return;

  const eventId = randomUUID();
  const joinedAt = member.joinedAt ?? new Date();
  state.lastMemberJoinAt = joinedAt.toISOString();

  console.info(
    `Member join: ${member.user.username} (${member.user.id}) in ${member.guild.name}.`,
  );

  const delivery = await notifyAdmin({
    client,
    member,
    config,
    eventId,
    joinedAt,
  });

  if (delivery.errors.length > 0) {
    for (const error of delivery.errors) {
      console.error(`Notification failed for ${error.destination}: ${error.message}`);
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

client.on(Events.ShardReady, () => {
  state.discordReady = true;
});

client.on(Events.ShardDisconnect, () => {
  state.discordReady = false;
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
