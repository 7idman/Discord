import { randomUUID } from "node:crypto";
import { notifyAdmin } from "./discordNotification.js";
import {
  accountAgeInDays,
  formatUserHandle,
  inspectMemberAdminStatus,
} from "./memberEvent.js";

const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const CHANNEL_MENTION_PATTERN = /^<#(\d{17,20})>$/;
const USER_MENTION_PATTERN = /^<@!?(\d{17,20})>$/;

export const SELF_COMMANDS = [
  "set-destination",
  "clear-destination",
  "notify-status",
  "notify-test",
  "server-add",
  "server-remove",
  "whois",
  "self-help",
];

export function isSelfController({ userId, client, config }) {
  if (!userId) return false;
  if (client?.user?.id && userId === client.user.id) {
    return true;
  }
  if (config?.botControllerUserId && userId === config.botControllerUserId) {
    return true;
  }
  if (config?.adminUserId && userId === config.adminUserId) {
    return true;
  }
  return false;
}

function extractSnowflake(raw, mentionRegex) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (SNOWFLAKE_PATTERN.test(trimmed)) return trimmed;
  const match = mentionRegex.exec(trimmed);
  return match ? match[1] : null;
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

function formatServerListLines(servers, maxChars = 1_100) {
  if (servers.length === 0) {
    return "- None yet. Any server your account is in will appear here automatically.";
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

async function respondToSelfMessage(message, content) {
  if (
    message.author?.id === message.client?.user?.id &&
    typeof message.edit === "function"
  ) {
    await message.edit(content);
    return;
  }
  await message.reply(content);
}

async function handleSetDestination(message, args, { client, routeStore, config }) {
  let targetChannel = message.channel;
  let adminDmUserId = null;

  for (const arg of args) {
    const channelId = extractSnowflake(arg, CHANNEL_MENTION_PATTERN);
    if (channelId && targetChannel.id === message.channel.id) {
      const fetched =
        client?.channels?.cache?.get?.(channelId) ??
        (await client?.channels?.fetch?.(channelId).catch(() => null));
      if (fetched) {
        targetChannel = fetched;
        continue;
      }
    }
    const userId = extractSnowflake(arg, USER_MENTION_PATTERN);
    if (userId) {
      adminDmUserId = userId;
    }
  }

  if (
    !targetChannel ||
    !targetChannel.isTextBased?.() ||
    typeof targetChannel.send !== "function"
  ) {
    await respondToSelfMessage(
      message,
      "Choose a valid text channel or thread inside a server as the destination.",
    );
    return;
  }

  const destGuild = targetChannel.guild ?? message.guild;
  if (!destGuild) {
    await respondToSelfMessage(message, "Destination channel must belong to a server.");
    return;
  }

  const saved = await routeStore.setDestination({
    destinationGuildId: destGuild.id,
    destinationGuildName: destGuild.name,
    destinationChannelId: targetChannel.id,
    destinationChannelName: targetChannel.name ?? targetChannel.id,
    adminUserId: adminDmUserId,
    updatedByUserId: message.author.id,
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

  const prefix = config?.commandPrefix ?? "!";
  await respondToSelfMessage(
    message,
    [
      "Global destination saved:",
      `- **Destination channel:** <#${saved.destinationChannelId}> in **${saved.destinationGuildName}** (\`${saved.destinationGuildId}\`)${dmLine}`,
      `- **Monitored source servers:** ${monitoredCount}/${routeStore.maxSourceServers} (any server your account is in is monitored automatically up to ${routeStore.maxSourceServers}).`,
      "- **Alerts include:** clickable `@mention` + `@username`, user ID, and whether the joined user is an **Admin** or **Not an admin**.",
      `\nRun \`${prefix}notify-test\` here anytime to confirm messages deliver cleanly.`,
    ].join("\n"),
  );
}

async function handleClearDestination(
  message,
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

  const prefix = config?.commandPrefix ?? "!";
  const fallbackInfo = effective.channelId
    ? `Reverted to \`.env\` destination <#${effective.channelId}>.`
    : `Cleared destination. No \`.env\` \`ADMIN_LOG_CHANNEL_ID\` is set, so run \`${prefix}set-destination\` when ready.`;

  await respondToSelfMessage(message, fallbackInfo);
}

async function handleNotifyStatus(
  message,
  { routeStore, config, resolvedEnvDestinationGuildId },
) {
  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const monitored = routeStore.getMonitoredServers();
  const skipped = routeStore.getSkippedGuilds();
  const prefix = config?.commandPrefix ?? "!";

  const destinationSummary = effective.channelId
    ? `<#${effective.channelId}>${effective.destinationGuildName ? ` in **${effective.destinationGuildName}**` : ""} (source: \`${effective.source}\`)`
    : `Not set yet — run \`${prefix}set-destination\` inside your private admin channel.`;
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

  await respondToSelfMessage(message, lines.join("\n"));
}

async function handleNotifyTest(
  message,
  args,
  { client, routeStore, config, resolvedEnvDestinationGuildId },
) {
  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const prefix = config?.commandPrefix ?? "!";

  if (!effective.channelId && !effective.adminUserId) {
    await respondToSelfMessage(
      message,
      `No destination is set yet. Run \`${prefix}set-destination\` inside your private admin channel (or set \`ADMIN_LOG_CHANNEL_ID\` in \`.env\`) first.`,
    );
    return;
  }

  const requestedSourceId = args[0]?.trim();
  if (requestedSourceId && !SNOWFLAKE_PATTERN.test(requestedSourceId)) {
    await respondToSelfMessage(
      message,
      "Provide a valid 17-20 digit server ID for `source_server`.",
    );
    return;
  }

  const monitored = routeStore.getMonitoredServers();
  const targetGuildId =
    requestedSourceId ?? monitored[0]?.guildId ?? message.guild?.id;
  const sourceGuild =
    (await fetchGuildSafe(client, targetGuildId)) ?? message.guild;

  const fetchedMember = await fetchGuildMemberSafe(
    sourceGuild,
    message.author.id,
  );
  const sampleMember = fetchedMember ?? {
    displayName: message.author.globalName ?? message.author.username,
    guild: sourceGuild,
    user: message.author,
    permissions:
      sourceGuild.id === message.guild?.id
        ? message.member?.permissions
        : null,
    roles:
      sourceGuild.id === message.guild?.id ? message.member?.roles : null,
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

  await respondToSelfMessage(
    message,
    `Test notification run (simulating join in **${sourceGuild.name}** \`${sourceGuild.id}\`):\n${summary}`,
  );
}

async function handleServerAdd(
  message,
  args,
  { client, routeStore, config, resolvedEnvDestinationGuildId, memberMonitor },
) {
  const prefix = config?.commandPrefix ?? "!";
  const input = args.join(" ").trim() || message.guild?.id;
  if (!input) {
    await respondToSelfMessage(
      message,
      `Usage: \`${prefix}server-add <server_id_or_name>\``,
    );
    return;
  }

  let targetGuild = null;
  if (SNOWFLAKE_PATTERN.test(input)) {
    targetGuild = await fetchGuildSafe(client, input);
  } else if (client?.guilds?.cache?.values) {
    const lower = input.toLowerCase();
    const matches = [...client.guilds.cache.values()].filter(
      (g) => g.name?.toLowerCase() === lower,
    );
    if (matches.length === 1) {
      targetGuild = matches[0];
    } else if (matches.length > 1) {
      await respondToSelfMessage(
        message,
        `Multiple servers match **${input}**. Pass the numeric Server ID instead.`,
      );
      return;
    }
  }

  if (!targetGuild) {
    await respondToSelfMessage(
      message,
      `Server \`${input}\` was not found in your account's server list.`,
    );
    return;
  }

  const effective = routeStore.getEffectiveDestination({
    config,
    resolvedEnvDestinationGuildId,
  });
  const result = await routeStore.registerGuild(targetGuild, {
    excludedGuildId: effective.destinationGuildId,
    includeDestinationServer: config?.monitorDestinationServer ?? false,
    singleGuildId: null,
  });

  if (result.status === "added" || result.status === "already_monitored") {
    memberMonitor?.subscribeGuild?.(targetGuild);
    await respondToSelfMessage(
      message,
      `Monitoring **${targetGuild.name}** (\`${targetGuild.id}\`). Active monitored servers: ${result.count}/${result.maxSourceServers}.`,
    );
    return;
  }

  if (result.status === "capacity_full") {
    await respondToSelfMessage(
      message,
      `Cannot add **${targetGuild.name}**: all ${result.maxSourceServers} server slots are full. Run \`${prefix}server-remove <id>\` first.`,
    );
    return;
  }

  await respondToSelfMessage(
    message,
    `Skipped **${targetGuild.name}** (\`${result.status}\`).`,
  );
}

async function handleServerRemove(message, args, { client, routeStore, config }) {
  const prefix = config?.commandPrefix ?? "!";
  if (args.length === 0) {
    await respondToSelfMessage(
      message,
      `Usage: \`${prefix}server-remove <server_id_or_name> [--leave]\``,
    );
    return;
  }

  const leaveServer = args.some(
    (a) => a.toLowerCase() === "--leave" || a.toLowerCase() === "true",
  );
  const input = args
    .filter((a) => a.toLowerCase() !== "--leave" && a.toLowerCase() !== "true")
    .join(" ")
    .trim();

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
      await respondToSelfMessage(
        message,
        `Multiple monitored servers match **${input}**. Pass its numeric Server ID instead.`,
      );
      return;
    }
  }

  if (!target) {
    await respondToSelfMessage(
      message,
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
        leftMessage = " Your account also left that server.";
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        leftMessage = ` Could not leave server automatically: ${msg}.`;
      }
    }
  }

  await respondToSelfMessage(
    message,
    `Stopped monitoring **${target.guildName}** (\`${target.guildId}\`). Active monitored servers: ${result.count}/${routeStore.maxSourceServers}.${leftMessage}`,
  );
}

async function handleWhois(message, args, { client, config }) {
  const prefix = config?.commandPrefix ?? "!";
  const rawTarget = args[0]?.trim();
  const targetId = extractSnowflake(rawTarget, USER_MENTION_PATTERN) ?? message.author.id;

  if (!targetId) {
    await respondToSelfMessage(message, `Usage: \`${prefix}whois <@user_or_id>\``);
    return;
  }

  const user =
    client?.users?.cache?.get?.(targetId) ??
    (await client?.users?.fetch?.(targetId).catch(() => null));
  if (!user) {
    await respondToSelfMessage(message, `Could not resolve user \`${targetId}\`.`);
    return;
  }

  const ageDays = accountAgeInDays(user.createdAt, new Date());
  const handle = formatUserHandle(user);
  const lines = [
    `**User Lookup:** <@${user.id}> (${handle})`,
    `- **User ID:** \`${user.id}\``,
    `- **Account Created:** ${user.createdAt ? user.createdAt.toISOString().slice(0, 10) : "Unknown"}${ageDays !== null ? ` (${ageDays}d old)` : ""}`,
  ];

  if (message.guild) {
    const member = await fetchGuildMemberSafe(message.guild, user.id);
    if (member) {
      const adminStatus = inspectMemberAdminStatus(member);
      lines.push(`- **Status in ${message.guild.name}:** ${adminStatus.label}`);
      if (adminStatus.roles.length > 0) {
        lines.push(`- **Roles:** ${adminStatus.roles.slice(0, 10).join(", ")}`);
      }
    }
  }

  if (client?.guilds?.cache?.values) {
    const shared = [...client.guilds.cache.values()]
      .filter((g) => g.members?.cache?.has?.(user.id))
      .map((g) => g.name);
    if (shared.length > 0) {
      lines.push(`- **Cached Mutual Servers (${shared.length}):** ${shared.slice(0, 8).join(", ")}`);
    }
  }

  await respondToSelfMessage(message, lines.join("\n"));
}

async function handleSelfHelp(message, { config }) {
  const prefix = config?.commandPrefix ?? "!";
  await respondToSelfMessage(
    message,
    [
      "**JoinWatch Self-Bot Commands**",
      `- \`${prefix}set-destination [#channel] [@admin_dm]\` — Set destination channel (defaults to current channel)`,
      `- \`${prefix}clear-destination\` — Clear override and revert to \`.env\` destination`,
      `- \`${prefix}notify-status\` — Show destination and active monitored servers (up to 40)`,
      `- \`${prefix}notify-test [source_server_id]\` — Send a test member-join alert`,
      `- \`${prefix}server-add [server_id_or_name]\` — Monitor a server your account is in`,
      `- \`${prefix}server-remove <server_id_or_name> [--leave]\` — Stop monitoring a server`,
      `- \`${prefix}whois [@user_or_id]\` — Inspect account age, roles, and admin status`,
    ].join("\n"),
  );
}

export async function handleSelfMessageCommand(
  message,
  {
    client,
    routeStore,
    config,
    resolvedEnvDestinationGuildId = null,
    memberMonitor = null,
  },
) {
  const prefix = config?.commandPrefix ?? "!";
  const content = String(message?.content ?? "").trim();
  if (!content.startsWith(prefix)) {
    return;
  }

  if (
    !isSelfController({
      userId: message.author?.id,
      client,
      config,
    })
  ) {
    return;
  }

  const withoutPrefix = content.slice(prefix.length).trim();
  if (!withoutPrefix) return;

  const parts = withoutPrefix.split(/\s+/);
  const commandName = parts[0].toLowerCase();
  const args = parts.slice(1);

  if (!SELF_COMMANDS.includes(commandName)) {
    return;
  }

  try {
    switch (commandName) {
      case "set-destination":
        await handleSetDestination(message, args, { client, routeStore, config });
        break;
      case "clear-destination":
        await handleClearDestination(message, {
          client,
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "notify-status":
        await handleNotifyStatus(message, {
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "notify-test":
        await handleNotifyTest(message, args, {
          client,
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
        });
        break;
      case "server-add":
        await handleServerAdd(message, args, {
          client,
          routeStore,
          config,
          resolvedEnvDestinationGuildId,
          memberMonitor,
        });
        break;
      case "server-remove":
        await handleServerRemove(message, args, { client, routeStore, config });
        break;
      case "whois":
        await handleWhois(message, args, { client, config });
        break;
      case "self-help":
        await handleSelfHelp(message, { config });
        break;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Self-command ${prefix}${commandName} failed: ${message}`);
    await respondToSelfMessage(message, `Command failed: ${message}`).catch(
      () => {},
    );
  }
}
