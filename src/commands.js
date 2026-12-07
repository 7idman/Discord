import { randomUUID } from "node:crypto";
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { notifyAdmin } from "./discordNotification.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const DESTINATION_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
];

export const COMMAND_DEFINITIONS = [
  new SlashCommandBuilder()
    .setName("set-destination")
    .setDescription(
      "Set the channel where join alerts from all monitored servers (up to 40) are sent.",
    )
    .setContexts(InteractionContextType.Guild)
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription(
          "Destination text channel or thread (defaults to the current channel)",
        )
        .addChannelTypes(...DESTINATION_CHANNEL_TYPES)
        .setRequired(false),
    )
    .addUserOption((option) =>
      option
        .setName("admin_dm_user")
        .setDescription("Optional user to also receive join alerts by DM")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("clear-destination")
    .setDescription(
      "Clear the slash-command destination and revert to .env defaults (if set).",
    )
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName("notify-status")
    .setDescription(
      "Show the active destination channel and monitored source servers (up to 40).",
    )
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName("notify-test")
    .setDescription(
      "Send a test join notification (with @mention and admin status) to the destination.",
    )
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option
        .setName("source_server")
        .setDescription("Optional monitored server to simulate a join from")
        .setRequired(false)
        .setAutocomplete(true),
    ),

  new SlashCommandBuilder()
    .setName("server-remove")
    .setDescription(
      "Stop monitoring a source server to free up one of the 40 server slots.",
    )
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option
        .setName("server")
        .setDescription("Monitored source server ID or name to remove")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addBooleanOption((option) =>
      option
        .setName("leave_server")
        .setDescription("Also make the bot leave that server (default: false)")
        .setRequired(false),
    ),
];

export function extractApplicationOwnerIds(application) {
  const ids = new Set();
  const owner = application?.owner;
  if (!owner) return ids;

  if (owner.members && typeof owner.members.keys === "function") {
    for (const memberId of owner.members.keys()) {
      ids.add(memberId);
    }
    return ids;
  }

  if (owner.id) {
    ids.add(owner.id);
  }

  return ids;
}

export function isBotController({ userId, config, applicationOwnerIds }) {
  if (!userId) return false;
  if (config?.botControllerUserId && userId === config.botControllerUserId) {
    return true;
  }
  if (config?.adminUserId && userId === config.adminUserId) {
    return true;
  }
  if (applicationOwnerIds && applicationOwnerIds.has(userId)) {
    return true;
  }
  return false;
}

async function resolveOwnerIds(client, applicationOwnerIds) {
  if (applicationOwnerIds && applicationOwnerIds.size > 0) {
    return applicationOwnerIds;
  }

  if (client?.application?.owner) {
    return extractApplicationOwnerIds(client.application);
  }

  if (typeof client?.application?.fetch === "function") {
    try {
      const app = await client.application.fetch();
      return extractApplicationOwnerIds(app);
    } catch {
      return new Set();
    }
  }

  return new Set();
}

async function fetchGuildSafe(client, guildId) {
  const cached = client?.guilds?.cache?.get?.(guildId);
  if (cached) return cached;

  if (typeof client?.guilds?.fetch !== "function") {
    return null;
  }

  try {
    return await client.guilds.fetch(guildId);
  } catch {
    return null;
  }
}

async function fetchGuildMemberSafe(guild, userId) {
  const cached = guild?.members?.cache?.get?.(userId);
  if (cached) return cached;

  if (typeof guild?.members?.fetch !== "function") {
    return null;
  }

  try {
    return await guild.members.fetch(userId);
  } catch {
    return null;
  }
}

async function resolveTargetChannel(client, interaction, optionName) {
  const optionChannel = interaction.options.getChannel(optionName);
  if (optionChannel) {
    if (typeof optionChannel.send === "function") {
      return optionChannel;
    }
    if (typeof client?.channels?.fetch === "function") {
      return client.channels.fetch(optionChannel.id).catch(() => null);
    }
    return optionChannel;
  }

  if (interaction.channel) {
    return interaction.channel;
  }

  if (interaction.channelId && typeof client?.channels?.fetch === "function") {
    return client.channels.fetch(interaction.channelId).catch(() => null);
  }

  return null;
}

function formatAutocompleteChoice(server) {
  const suffix = ` (${server.guildId})`;
  const maxNameLength = 100 - suffix.length;
  const rawName = server.guildName ?? "Unknown Server";
  const truncatedName =
    rawName.length > maxNameLength
      ? `${rawName.slice(0, Math.max(0, maxNameLength - 1))}…`
      : rawName;

  return {
    name: `${truncatedName}${suffix}`,
    value: server.guildId,
  };
}

function formatServerListLines(servers, maxChars = 1_100) {
  if (servers.length === 0) {
    return "- None yet. Add the bot to any server and it will appear here automatically.";
  }

  const lines = [];
  let totalLength = 0;

  for (let index = 0; index < servers.length; index += 1) {
    const server = servers[index];
    const line = `- ${index + 1}. **${server.guildName}** (\`${server.guildId}\`)`;
    const addition = (lines.length > 0 ? 1 : 0) + line.length;

    if (totalLength + addition > maxChars) {
      const remaining = servers.length - index;
      lines.push(`- ...and ${remaining} more monitored server(s)`);
      break;
    }

    lines.push(line);
    totalLength += addition;
  }

  return lines.join("\n");
}

export async function registerSlashCommands(client) {
  if (!client?.application?.commands?.set) {
    throw new Error("Discord application commands API is unavailable.");
  }

  await client.application.commands.set(
    COMMAND_DEFINITIONS.map((command) => command.toJSON()),
  );
}

export async function handleAutocomplete(interaction, { routeStore }) {
  const focused = String(interaction.options.getFocused() ?? "")
    .trim()
    .toLowerCase();

  const choices = routeStore
    .getMonitoredServers()
    .map(formatAutocompleteChoice)
    .filter(
      (choice) =>
        !focused ||
        choice.name.toLowerCase().includes(focused) ||
        choice.value.includes(focused),
    )
    .slice(0, 25);

  await interaction.respond(choices);
}

async function handleSetDestination(interaction, { client, routeStore, config }) {
  const targetChannel = await resolveTargetChannel(
    client,
    interaction,
    "channel",
  );
  const adminDmUser = interaction.options.getUser("admin_dm_user");

  if (
    !targetChannel ||
    !targetChannel.isTextBased?.() ||
    typeof targetChannel.send !== "function"
  ) {
    await interaction.editReply(
      "Choose a text channel or thread inside this server as the destination.",
    );
    return;
  }

  const saved = await routeStore.setDestination({
    destinationGuildId: interaction.guild.id,
    destinationGuildName: interaction.guild.name,
    destinationChannelId: targetChannel.id,
    destinationChannelName: targetChannel.name ?? targetChannel.id,
    adminUserId: adminDmUser?.id ?? null,
    updatedByUserId: interaction.user.id,
    includeDestinationServer: config?.monitorDestinationServer ?? false,
  });

  if (typeof client?.guilds?.cache?.values === "function") {
    await routeStore.syncGuilds(client.guilds.cache.values(), {
      excludedGuildId: saved.destinationGuildId,
      includeDestinationServer: config?.monitorDestinationServer ?? false,
      singleGuildId: config?.guildId ?? null,
    });
  }

  const monitoredCount = routeStore.getMonitoredServers().length;
  const dmLine = saved.adminUserId
    ? `\n- **Admin DM:** <@${saved.adminUserId}>`
    : "";

  await interaction.editReply(
    [
      "Global destination saved:",
      `- **Destination channel:** <#${saved.destinationChannelId}> in **${saved.destinationGuildName}** (\`${saved.destinationGuildId}\`)${dmLine}`,
      `- **Monitored source servers:** ${monitoredCount}/${routeStore.maxSourceServers} (any new server the bot is added to is monitored automatically up to ${routeStore.maxSourceServers}).`,
      "- **Alerts include:** clickable `@mention` + `@username`, user ID, and whether the joined user is an **Admin** or **Not an admin**.",
      "\nRun `/notify-test` here anytime to confirm messages deliver cleanly.",
    ].join("\n"),
  );
}

async function handleClearDestination(
  interaction,
  { client, routeStore, config, resolvedEnvDestinationGuildId },
) {
  await routeStore.clearDestination();

  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });

  if (typeof client?.guilds?.cache?.values === "function") {
    await routeStore.syncGuilds(client.guilds.cache.values(), {
      excludedGuildId: effective.destinationGuildId,
      includeDestinationServer: config?.monitorDestinationServer ?? false,
      singleGuildId: config?.guildId ?? null,
    });
  }

  const fallbackInfo = effective.channelId
    ? `Reverted to \`.env\` destination <#${effective.channelId}>.`
    : "Cleared destination. No `.env` `ADMIN_LOG_CHANNEL_ID` is set, so run `/set-destination` when ready.";

  await interaction.editReply(fallbackInfo);
}

async function handleNotifyStatus(
  interaction,
  { routeStore, config, resolvedEnvDestinationGuildId },
) {
  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const monitored = routeStore.getMonitoredServers();
  const skipped = routeStore.getSkippedGuilds();

  const destinationSummary = effective.channelId
    ? `<#${effective.channelId}>${effective.destinationGuildName ? ` in **${effective.destinationGuildName}**` : ""} (source: \`${effective.source}\`)`
    : "Not set yet — run `/set-destination` inside your private admin channel.";
  const dmSummary = effective.adminUserId
    ? `<@${effective.adminUserId}>`
    : "None";

  const lines = [
    "**Bot Notification Status**",
    `- **Destination channel:** ${destinationSummary}`,
    `- **Admin DM:** ${dmSummary}`,
    `- **Monitored source servers:** ${monitored.length}/${routeStore.maxSourceServers}`,
    `- **Single-server .env filter:** ${config?.guildId ? `\`${config.guildId}\` only` : "Off (monitoring all added servers up to limit)"}`,
    `- **Self-monitor destination server:** ${config?.monitorDestinationServer ? "On" : "Off"}`,
    "",
    "**Active monitored servers:**",
    formatServerListLines(monitored),
  ];

  if (skipped.length > 0) {
    lines.push(
      "",
      `**Over limit (not monitored because ${routeStore.maxSourceServers}-server cap is full):**`,
      skipped
        .slice(0, 10)
        .map((server) => `- **${server.guildName}** (\`${server.guildId}\`)`)
        .join("\n"),
    );
  }

  await interaction.editReply(lines.join("\n"));
}

async function handleNotifyTest(
  interaction,
  { client, routeStore, config, resolvedEnvDestinationGuildId },
) {
  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });

  if (!effective.channelId && !effective.adminUserId) {
    await interaction.editReply(
      "No destination is set yet. Run `/set-destination` inside your private admin channel (or set `ADMIN_LOG_CHANNEL_ID` in `.env`) first.",
    );
    return;
  }

  const requestedSourceId = interaction.options
    .getString("source_server")
    ?.trim();
  if (requestedSourceId && !SNOWFLAKE_PATTERN.test(requestedSourceId)) {
    await interaction.editReply(
      "Provide a valid 17-20 digit server ID for `source_server`.",
    );
    return;
  }

  const monitored = routeStore.getMonitoredServers();
  const targetGuildId =
    requestedSourceId ?? monitored[0]?.guildId ?? interaction.guild.id;
  const sourceGuild =
    (await fetchGuildSafe(client, targetGuildId)) ?? interaction.guild;

  const fetchedMember = await fetchGuildMemberSafe(
    sourceGuild,
    interaction.user.id,
  );
  const sampleMember = fetchedMember ?? {
    displayName: interaction.user.globalName ?? interaction.user.username,
    guild: sourceGuild,
    user: interaction.user,
    permissions:
      sourceGuild.id === interaction.guildId
        ? interaction.member?.permissions
        : null,
    roles:
      sourceGuild.id === interaction.guildId ? interaction.member?.roles : null,
  };

  const destinations = {
    channels: effective.channelId
      ? [
          {
            channelId: effective.channelId,
            destinationGuildId: effective.destinationGuildId,
            routeId: null,
            source: effective.source,
          },
        ]
      : [],
    dmUsers: effective.adminUserId
      ? [
          {
            userId: effective.adminUserId,
            routeId: null,
            source: effective.source,
          },
        ]
      : [],
  };

  const delivery = await notifyAdmin({
    client,
    member: sampleMember,
    config,
    destinations,
    eventId: randomUUID(),
    joinedAt: new Date(),
    isTest: true,
  });

  const summary = delivery.routeResults
    .map((result) => {
      const target =
        result.destination_type === "channel"
          ? `<#${result.destination_id}>`
          : `DM <@${result.destination_id}>`;
      return result.sent
        ? `- Sent to ${target}`
        : `- Failed ${target}: ${result.error}`;
    })
    .join("\n");

  await interaction.editReply(
    `Test notification run (simulating join in **${sourceGuild.name}** \`${sourceGuild.id}\`):\n${summary}`,
  );
}

async function handleServerRemove(interaction, { client, routeStore }) {
  const input = interaction.options.getString("server", true).trim();
  const leaveServer = interaction.options.getBoolean("leave_server") ?? false;

  const monitored = routeStore.getMonitoredServers();
  let target = monitored.find((server) => server.guildId === input);

  if (!target) {
    const lower = input.toLowerCase();
    const byName = monitored.filter(
      (server) => server.guildName.toLowerCase() === lower,
    );
    if (byName.length === 1) {
      target = byName[0];
    } else if (byName.length > 1) {
      await interaction.editReply(
        `Multiple monitored servers match **${input}**. Pick one from autocomplete or pass its Server ID.`,
      );
      return;
    }
  }

  if (!target) {
    await interaction.editReply(
      `Server \`${input}\` is not in the active monitored list.`,
    );
    return;
  }

  const result = await routeStore.unregisterGuild(target.guildId);
  let leftMessage = "";

  if (leaveServer) {
    const guild = await fetchGuildSafe(client, target.guildId);
    if (guild && typeof guild.leave === "function") {
      try {
        await guild.leave();
        leftMessage = " The bot also left that server.";
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        leftMessage = ` Could not leave server automatically: ${msg}.`;
      }
    }
  }

  await interaction.editReply(
    `Stopped monitoring **${target.guildName}** (\`${target.guildId}\`). Active monitored servers: ${result.count}/${routeStore.maxSourceServers}.${leftMessage}`,
  );
}

export async function handleCommandInteraction(
  interaction,
  {
    client,
    routeStore,
    config,
    applicationOwnerIds,
    resolvedEnvDestinationGuildId = null,
  },
) {
  if (!interaction.inGuild()) {
    await interaction.reply({
      content: "Run this command inside a Discord server channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const ownerIds = await resolveOwnerIds(client, applicationOwnerIds);
  if (
    !isBotController({
      userId: interaction.user.id,
      config,
      applicationOwnerIds: ownerIds,
    })
  ) {
    await interaction.reply({
      content:
        "Only the bot controller (the bot application owner or `BOT_CONTROLLER_USER_ID` / `ADMIN_USER_ID`) can run this command.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    switch (interaction.commandName) {
      case "set-destination":
        await handleSetDestination(interaction, { client, routeStore, config });
        break;
      case "clear-destination":
        await handleClearDestination(interaction, {
          client,
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "notify-status":
        await handleNotifyStatus(interaction, {
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "notify-test":
        await handleNotifyTest(interaction, {
          client,
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "server-remove":
        await handleServerRemove(interaction, { client, routeStore });
        break;
      default:
        await interaction.editReply("Unknown command.");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Command /${interaction.commandName} failed: ${message}`);
    await interaction.editReply(`Command failed: ${message}`);
  }
}
