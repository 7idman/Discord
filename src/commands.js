import { randomUUID } from "node:crypto";
import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { notifyAdmin } from "./discordNotification.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const AUTOCOMPLETE_FETCH_TIMEOUT_MS = 1_200;
const DESTINATION_CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
];

export const COMMAND_DEFINITIONS = [
  new SlashCommandBuilder()
    .setName("notify-link")
    .setDescription(
      "Forward member joins from another server into a private admin channel here.",
    )
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName("source_server")
        .setDescription("Server ID or name where new members join")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addChannelOption((option) =>
      option
        .setName("destination_channel")
        .setDescription(
          "Private admin channel in this server (defaults to the current channel)",
        )
        .addChannelTypes(...DESTINATION_CHANNEL_TYPES)
        .setRequired(false),
    )
    .addUserOption((option) =>
      option
        .setName("admin_dm_user")
        .setDescription("Optional admin user to also notify by DM")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("notify-unlink")
    .setDescription(
      "Stop forwarding join notifications from a source server.",
    )
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName("source_server")
        .setDescription("Linked source server ID or name to unlink")
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addChannelOption((option) =>
      option
        .setName("destination_channel")
        .setDescription(
          "Specific destination channel to unlink (optional when unambiguous)",
        )
        .addChannelTypes(...DESTINATION_CHANNEL_TYPES)
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("notify-status")
    .setDescription(
      "Show cross-server join alert routes and permission checks for this server.",
    )
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName("notify-test")
    .setDescription(
      "Send a test join notification (with @mention and admin status) to verify delivery.",
    )
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) =>
      option
        .setName("source_server")
        .setDescription("Linked source server to simulate a join from")
        .setRequired(false)
        .setAutocomplete(true),
    ),
];

export function hasServerManageAccess(guild, member, userId) {
  if (guild?.ownerId && userId && guild.ownerId === userId) {
    return true;
  }

  if (typeof member?.permissions?.has !== "function") {
    return false;
  }

  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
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

export function getMissingChannelPermissions(channel, botMember) {
  if (!channel || typeof channel.permissionsFor !== "function" || !botMember) {
    return [];
  }

  const permissions = channel.permissionsFor(botMember);
  if (!permissions || typeof permissions.has !== "function") {
    return [];
  }

  const isThread =
    typeof channel.isThread === "function" ? channel.isThread() : false;
  const required = [
    [PermissionFlagsBits.ViewChannel, "View Channel"],
    [
      isThread
        ? PermissionFlagsBits.SendMessagesInThreads
        : PermissionFlagsBits.SendMessages,
      isThread ? "Send Messages in Threads" : "Send Messages",
    ],
    [PermissionFlagsBits.EmbedLinks, "Embed Links"],
  ];

  const missing = [];
  for (const [bit, label] of required) {
    if (!permissions.has(bit)) {
      missing.push(label);
    }
  }

  return missing;
}

function formatAutocompleteChoice(guild) {
  const suffix = ` (${guild.id})`;
  const maxNameLength = 100 - suffix.length;
  const rawName = guild.name ?? "Unknown Server";
  const truncatedName =
    rawName.length > maxNameLength
      ? `${rawName.slice(0, Math.max(0, maxNameLength - 1))}…`
      : rawName;

  return {
    name: `${truncatedName}${suffix}`,
    value: guild.id,
  };
}

async function ensureRoutesHydrated(routeStore) {
  if (!routeStore || routeStore.isHydrated()) return;

  try {
    await routeStore.refresh();
  } catch {
    // Keep any cached routes if Supabase is temporarily unavailable.
  }
}

async function findAccessibleGuildsForAutocomplete(client, userId, currentGuildId) {
  const allGuilds = [...(client?.guilds?.cache?.values?.() ?? [])];
  const prioritized = allGuilds.sort((a, b) => {
    const aIsCurrent = a.id === currentGuildId ? 1 : 0;
    const bIsCurrent = b.id === currentGuildId ? 1 : 0;
    if (aIsCurrent !== bIsCurrent) return aIsCurrent - bIsCurrent;
    return (a.name ?? "").localeCompare(b.name ?? "");
  });

  const checks = prioritized.slice(0, 25).map(async (guild) => {
    if (guild.ownerId === userId) return guild;

    const cachedMember = guild.members?.cache?.get?.(userId);
    if (cachedMember) {
      return hasServerManageAccess(guild, cachedMember, userId) ? guild : null;
    }

    const fetched = await fetchGuildMemberSafe(guild, userId);
    return fetched && hasServerManageAccess(guild, fetched, userId)
      ? guild
      : null;
  });

  const timeout = new Promise((resolve) => {
    setTimeout(() => resolve("timeout"), AUTOCOMPLETE_FETCH_TIMEOUT_MS).unref?.();
  });

  const settled = await Promise.race([Promise.allSettled(checks), timeout]);

  if (settled === "timeout") {
    return prioritized.filter((guild) => {
      if (guild.ownerId === userId) return true;
      const cachedMember = guild.members?.cache?.get?.(userId);
      return cachedMember
        ? hasServerManageAccess(guild, cachedMember, userId)
        : false;
    });
  }

  return settled
    .filter((entry) => entry.status === "fulfilled" && entry.value)
    .map((entry) => entry.value);
}

export async function registerSlashCommands(client) {
  if (!client?.application?.commands?.set) {
    throw new Error("Discord application commands API is unavailable.");
  }

  await client.application.commands.set(
    COMMAND_DEFINITIONS.map((command) => command.toJSON()),
  );
}

export async function handleAutocomplete(interaction, { client, routeStore }) {
  const focused = String(interaction.options.getFocused() ?? "")
    .trim()
    .toLowerCase();

  let candidates = [];

  if (interaction.commandName === "notify-link") {
    const accessibleGuilds = await findAccessibleGuildsForAutocomplete(
      client,
      interaction.user.id,
      interaction.guildId,
    );
    candidates = accessibleGuilds.map(formatAutocompleteChoice);
  } else if (
    interaction.commandName === "notify-unlink" ||
    interaction.commandName === "notify-test"
  ) {
    await ensureRoutesHydrated(routeStore);
    const { incoming, outgoing } = routeStore.getRoutesForGuild(
      interaction.guildId,
    );
    const seen = new Map();

    for (const route of [...incoming, ...outgoing]) {
      if (!seen.has(route.sourceGuildId)) {
        seen.set(
          route.sourceGuildId,
          formatAutocompleteChoice({
            id: route.sourceGuildId,
            name: route.sourceGuildName,
          }),
        );
      }
    }

    candidates = [...seen.values()];
  }

  const filtered = candidates
    .filter(
      (choice) =>
        !focused ||
        choice.name.toLowerCase().includes(focused) ||
        choice.value.includes(focused),
    )
    .slice(0, 25);

  await interaction.respond(filtered);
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

async function resolveSourceGuildFromInput(client, input, userId) {
  const trimmed = input.trim();
  if (SNOWFLAKE_PATTERN.test(trimmed)) {
    return {
      guild: await fetchGuildSafe(client, trimmed),
      searchedId: trimmed,
      ambiguous: false,
    };
  }

  const lower = trimmed.toLowerCase();
  const matches = [];

  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    if ((guild.name ?? "").toLowerCase() !== lower) continue;

    const member = await fetchGuildMemberSafe(guild, userId);
    if (hasServerManageAccess(guild, member, userId)) {
      matches.push(guild);
    }
  }

  if (matches.length === 1) {
    return { guild: matches[0], searchedId: matches[0].id, ambiguous: false };
  }

  return {
    guild: null,
    searchedId: trimmed,
    ambiguous: matches.length > 1,
  };
}

async function handleNotifyLink(interaction, { client, routeStore }) {
  const sourceInput = interaction.options
    .getString("source_server", true)
    .trim();
  const targetChannel = await resolveTargetChannel(
    client,
    interaction,
    "destination_channel",
  );
  const adminDmUser = interaction.options.getUser("admin_dm_user");

  const { guild: sourceGuild, searchedId, ambiguous } =
    await resolveSourceGuildFromInput(client, sourceInput, interaction.user.id);

  if (ambiguous) {
    await interaction.editReply(
      `Multiple servers match **${sourceInput}**. Pick the exact server from the autocomplete list or paste its 17-20 digit Server ID.`,
    );
    return;
  }

  if (!sourceGuild) {
    const isId = SNOWFLAKE_PATTERN.test(searchedId);
    await interaction.editReply(
      isId
        ? `I am not in server \`${searchedId}\`. Add the bot to that server first, then run \`/notify-link\` again.`
        : `Could not find a server named \`${sourceInput}\` where I am added and you have Manage Server permission. Pick a server from the autocomplete list or paste its 17-20 digit Server ID.`,
    );
    return;
  }

  const sourceMember = await fetchGuildMemberSafe(
    sourceGuild,
    interaction.user.id,
  );
  if (!hasServerManageAccess(sourceGuild, sourceMember, interaction.user.id)) {
    await interaction.editReply(
      `You need **Manage Server** or **Administrator** permission in **${sourceGuild.name}** (\`${sourceGuild.id}\`) to link its member-join notifications.`,
    );
    return;
  }

  if (
    !targetChannel ||
    targetChannel.guildId !== interaction.guildId ||
    !targetChannel.isTextBased?.() ||
    typeof targetChannel.send !== "function"
  ) {
    await interaction.editReply(
      "Choose a sendable text channel or thread inside this server as the destination.",
    );
    return;
  }

  const botMember =
    interaction.guild.members?.me ??
    (await fetchGuildMemberSafe(interaction.guild, client.user.id));
  const missingPermissions = getMissingChannelPermissions(
    targetChannel,
    botMember,
  );

  if (missingPermissions.length > 0) {
    await interaction.editReply(
      `I need these permissions in <#${targetChannel.id}> before saving this route: **${missingPermissions.join(", ")}**.`,
    );
    return;
  }

  const savedRoute = await routeStore.upsertRoute({
    sourceGuildId: sourceGuild.id,
    sourceGuildName: sourceGuild.name,
    destinationGuildId: interaction.guild.id,
    destinationGuildName: interaction.guild.name,
    destinationChannelId: targetChannel.id,
    destinationChannelName: targetChannel.name ?? targetChannel.id,
    adminUserId: adminDmUser?.id ?? null,
    configuredByUserId: interaction.user.id,
  });

  const dmLine = savedRoute.adminUserId
    ? `\n- **Admin DM:** <@${savedRoute.adminUserId}>`
    : "";
  const sameServerNote =
    sourceGuild.id === interaction.guild.id
      ? "\n- *Note: source and destination are in the same server.*"
      : "";

  await interaction.editReply(
    [
      "Cross-server join notifications linked:",
      `- **Source server:** ${savedRoute.sourceGuildName} (\`${savedRoute.sourceGuildId}\`)`,
      `- **Destination channel:** <#${savedRoute.destinationChannelId}> in **${savedRoute.destinationGuildName}** (\`${savedRoute.destinationGuildId}\`)${dmLine}`,
      "- **Alerts include:** clickable `@mention` + `@username`, user ID, and whether the joined user is an **Admin** or **Not an admin**.",
      sameServerNote,
      "\nRun `/notify-test` here anytime to verify delivery.",
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

async function handleNotifyUnlink(interaction, { routeStore }) {
  const sourceGuildId = interaction.options
    .getString("source_server", true)
    .trim();
  const requestedChannel = interaction.options.getChannel("destination_channel");

  if (!SNOWFLAKE_PATTERN.test(sourceGuildId)) {
    await interaction.editReply(
      "Provide a valid 17-20 digit source server ID.",
    );
    return;
  }

  await ensureRoutesHydrated(routeStore);

  const matchingGuildRoutes = routeStore
    .getRoutesForSourceGuild(sourceGuildId)
    .filter(
      (route) =>
        route.destinationGuildId === interaction.guildId ||
        route.sourceGuildId === interaction.guildId,
    );

  let destinationChannelId = requestedChannel?.id ?? null;

  if (requestedChannel && requestedChannel.guildId !== interaction.guildId) {
    await interaction.editReply(
      "Choose a destination channel inside this server.",
    );
    return;
  }

  if (!destinationChannelId) {
    if (matchingGuildRoutes.length === 0) {
      await interaction.editReply(
        `No active join-notification route links source server \`${sourceGuildId}\` with this server.`,
      );
      return;
    }

    if (matchingGuildRoutes.length === 1) {
      destinationChannelId = matchingGuildRoutes[0].destinationChannelId;
    } else {
      const currentChannelMatch = matchingGuildRoutes.find(
        (route) => route.destinationChannelId === interaction.channelId,
      );
      if (!currentChannelMatch) {
        await interaction.editReply(
          "Multiple routes exist for that source server in this server. Specify `destination_channel` to choose which one to unlink.",
        );
        return;
      }
      destinationChannelId = currentChannelMatch.destinationChannelId;
    }
  }

  const removed = await routeStore.removeRoute({
    sourceGuildId,
    destinationChannelId,
  });

  if (removed.length === 0) {
    await interaction.editReply(
      `No matching route was found for server \`${sourceGuildId}\` and <#${destinationChannelId}>.`,
    );
    return;
  }

  await interaction.editReply(
    `Unlinked join notifications from **${removed[0].sourceGuildName}** (\`${sourceGuildId}\`) to <#${destinationChannelId}>.`,
  );
}

async function handleNotifyStatus(interaction, { client, routeStore, config }) {
  await ensureRoutesHydrated(routeStore);
  const { incoming, outgoing } = routeStore.getRoutesForGuild(
    interaction.guildId,
  );
  const botMember =
    interaction.guild.members?.me ??
    (await fetchGuildMemberSafe(interaction.guild, client.user.id));

  const incomingLines = [];
  for (const route of incoming) {
    const channel =
      interaction.guild.channels?.cache?.get?.(route.destinationChannelId) ??
      (await client.channels
        ?.fetch?.(route.destinationChannelId)
        .catch(() => null));
    const missing = channel
      ? getMissingChannelPermissions(channel, botMember)
      : ["Channel not found / inaccessible"];
    const health =
      missing.length === 0
        ? "Ready"
        : `Missing permissions: ${missing.join(", ")}`;
    const dmPart = route.adminUserId ? ` + DM <@${route.adminUserId}>` : "";
    incomingLines.push(
      `- **${route.sourceGuildName}** (\`${route.sourceGuildId}\`) -> <#${route.destinationChannelId}>${dmPart} [${health}]`,
    );
  }

  const outgoingLines = outgoing.map((route) => {
    const dmPart = route.adminUserId ? ` + DM <@${route.adminUserId}>` : "";
    return `- This server -> **${route.destinationGuildName}** / #${route.destinationChannelName} (\`${route.destinationChannelId}\`)${dmPart}`;
  });

  const envScope = config?.guildId
    ? `Only server \`${config.guildId}\``
    : "Any server (unless filtered by DISCORD_GUILD_ID)";
  const envDestinations = [
    config?.adminLogChannelId ? `<#${config.adminLogChannelId}>` : null,
    config?.adminUserId ? `DM <@${config.adminUserId}>` : null,
  ].filter(Boolean);

  const envLine =
    envDestinations.length > 0
      ? `${envScope} -> ${envDestinations.join(" + ")}`
      : "None set (using dynamic `/notify-link` routes only)";

  await interaction.editReply(
    [
      `**Notification routes for ${interaction.guild.name}**`,
      "",
      "**Incoming (other servers -> this server):**",
      incomingLines.length > 0 ? incomingLines.join("\n") : "- None",
      "",
      "**Outgoing (this server -> other servers):**",
      outgoingLines.length > 0 ? outgoingLines.join("\n") : "- None",
      "",
      `**Environment default fallback:** ${envLine}`,
    ].join("\n"),
  );
}

async function handleNotifyTest(interaction, { client, routeStore, config }) {
  await ensureRoutesHydrated(routeStore);
  const requestedSourceId = interaction.options
    .getString("source_server")
    ?.trim();

  if (requestedSourceId && !SNOWFLAKE_PATTERN.test(requestedSourceId)) {
    await interaction.editReply(
      "Provide a valid 17-20 digit source server ID.",
    );
    return;
  }

  const { incoming, outgoing } = routeStore.getRoutesForGuild(
    interaction.guildId,
  );

  let sourceGuildId = requestedSourceId ?? null;
  let matchingRoutes = [];

  if (sourceGuildId) {
    matchingRoutes = [...incoming, ...outgoing].filter(
      (route) => route.sourceGuildId === sourceGuildId,
    );
  } else {
    const channelRoutes = incoming.filter(
      (route) => route.destinationChannelId === interaction.channelId,
    );
    matchingRoutes =
      channelRoutes.length > 0
        ? channelRoutes
        : incoming.length > 0
          ? incoming
          : outgoing;
    sourceGuildId = matchingRoutes[0]?.sourceGuildId ?? interaction.guildId;
  }

  let destinations;
  if (matchingRoutes.length > 0) {
    const channelsById = new Map();
    const dmUsersById = new Map();

    for (const route of matchingRoutes) {
      if (route.sourceGuildId !== sourceGuildId) continue;

      channelsById.set(route.destinationChannelId, {
        channelId: route.destinationChannelId,
        destinationGuildId: route.destinationGuildId,
        routeId: route.routeId,
        source: "route",
      });
      if (route.adminUserId) {
        dmUsersById.set(route.adminUserId, {
          userId: route.adminUserId,
          routeId: route.routeId,
          source: "route",
        });
      }
    }

    destinations = {
      channels: [...channelsById.values()],
      dmUsers: [...dmUsersById.values()],
    };
  } else {
    destinations = routeStore.resolveDestinations({
      memberGuildId: sourceGuildId,
      config,
    });
  }

  if (
    destinations.channels.length === 0 &&
    destinations.dmUsers.length === 0
  ) {
    await interaction.editReply(
      "No notification route is configured for this server yet. Run `/notify-link` first.",
    );
    return;
  }

  const sourceGuild = await fetchGuildSafe(client, sourceGuildId);
  if (!sourceGuild) {
    await interaction.editReply(
      `Source server \`${sourceGuildId}\` is not reachable by the bot right now.`,
    );
    return;
  }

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

  const delivery = await notifyAdmin({
    client,
    member: sampleMember,
    config,
    destinations,
    eventId: randomUUID(),
    joinedAt: new Date(),
    isTest: true,
  });

  const channelSummary = delivery.routeResults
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
    `Test notification run for **${sourceGuild.name}** (\`${sourceGuild.id}\`):\n${channelSummary}`,
  );
}

export async function handleCommandInteraction(
  interaction,
  { client, routeStore, config },
) {
  if (!interaction.inGuild()) {
    await interaction.reply({
      content: "Run this command inside a Discord server channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (
    !hasServerManageAccess(
      interaction.guild,
      interaction.member,
      interaction.user.id,
    )
  ) {
    await interaction.reply({
      content:
        "You need **Manage Server** or **Administrator** permission in this server to configure join notifications.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    switch (interaction.commandName) {
      case "notify-link":
        await handleNotifyLink(interaction, { client, routeStore });
        break;
      case "notify-unlink":
        await handleNotifyUnlink(interaction, { routeStore });
        break;
      case "notify-status":
        await handleNotifyStatus(interaction, { client, routeStore, config });
        break;
      case "notify-test":
        await handleNotifyTest(interaction, { client, routeStore, config });
        break;
      default:
        await interaction.editReply("Unknown command.");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `Command /${interaction.commandName} failed: ${message}`,
    );
    await interaction.editReply(
      `Command failed: ${message}`,
    );
  }
}
