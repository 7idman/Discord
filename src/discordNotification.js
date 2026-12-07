import { EmbedBuilder, escapeMarkdown, userMention } from "discord.js";
import {
  accountAgeInDays,
  formatUserHandle,
  inspectMemberAdminStatus,
  toDiscordTimestamp,
} from "./memberEvent.js";

function normalizeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function formatRolesField(roles) {
  if (!roles || roles.length === 0) {
    return "None";
  }

  const escaped = roles.map((role) => escapeMarkdown(role));
  const selected = [];
  let length = 0;

  for (const role of escaped) {
    const addition = (selected.length > 0 ? 2 : 0) + role.length;
    if (length + addition > 950) {
      const remaining = escaped.length - selected.length;
      selected.push(`+${remaining} more`);
      break;
    }
    selected.push(role);
    length += addition;
  }

  return selected.join(", ");
}

export function buildJoinNotificationMessage({
  member,
  eventId,
  joinedAt,
  isTest = false,
}) {
  const createdAt = member.user.createdAt;
  const ageDays = accountAgeInDays(createdAt, joinedAt);
  const safeGuildName = escapeMarkdown(member.guild.name);
  const safeDisplayName = escapeMarkdown(member.displayName);
  const handle = formatUserHandle(member.user);
  const safeHandle = escapeMarkdown(handle);
  const mention = userMention(member.user.id);
  const adminStatus = inspectMemberAdminStatus(member);

  const prefix = isTest ? "[TEST] " : "";
  const title = isTest ? "Test member join alert" : "New member joined";
  const content = `${prefix}New member joined **${safeGuildName}**: ${mention} (${safeHandle}) — **${adminStatus.label}**`;

  const embed = new EmbedBuilder()
    .setColor(isTest ? 0x5865f2 : adminStatus.isAdmin ? 0xfee75c : 0x57f287)
    .setTitle(title)
    .setDescription(
      `${mention} (**${safeDisplayName}**) joined **${safeGuildName}**.`,
    )
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: "Joined user",
        value: `${mention}\n${safeHandle}\n\`${member.user.id}\``,
        inline: true,
      },
      {
        name: "Admin status",
        value: adminStatus.label,
        inline: true,
      },
      {
        name: "Account",
        value: member.user.bot ? "Bot account" : "User account",
        inline: true,
      },
      {
        name: "Source server",
        value: `${safeGuildName}\n\`${member.guild.id}\``,
        inline: true,
      },
      {
        name: "Server members",
        value: String(member.guild.memberCount),
        inline: true,
      },
      {
        name: "Roles on join",
        value: formatRolesField(adminStatus.roles),
        inline: true,
      },
      {
        name: "Account created",
        value: `${toDiscordTimestamp(createdAt, "F")}\n${toDiscordTimestamp(createdAt, "R")}`,
        inline: false,
      },
      {
        name: "Joined server",
        value: toDiscordTimestamp(joinedAt, "F"),
        inline: false,
      },
      {
        name: "Account age at join",
        value:
          ageDays === null
            ? "Unknown"
            : `${ageDays} day${ageDays === 1 ? "" : "s"}`,
        inline: false,
      },
    )
    .setFooter({ text: `Event ${eventId}` })
    .setTimestamp(joinedAt);

  return {
    content,
    embeds: [embed],
    allowedMentions: {
      parse: [],
      users: [member.user.id],
    },
  };
}

function resolveFallbackDestinations(config) {
  return {
    channels: config?.adminLogChannelId
      ? [
          {
            channelId: config.adminLogChannelId,
            destinationGuildId: null,
            routeId: null,
            source: "env",
          },
        ]
      : [],
    dmUsers: config?.adminUserId
      ? [
          {
            userId: config.adminUserId,
            routeId: null,
            source: "env",
          },
        ]
      : [],
  };
}

async function attempt({
  destination,
  destinationType,
  destinationGuildId,
  destinationId,
  routeId,
  operation,
}) {
  try {
    await operation();
    return {
      destination,
      destinationType,
      destinationGuildId: destinationGuildId ?? null,
      destinationId,
      routeId: routeId ?? null,
      sent: true,
      error: null,
    };
  } catch (error) {
    return {
      destination,
      destinationType,
      destinationGuildId: destinationGuildId ?? null,
      destinationId,
      routeId: routeId ?? null,
      sent: false,
      error: normalizeError(error),
    };
  }
}

export async function notifyAdmin({
  client,
  member,
  config,
  destinations,
  eventId,
  joinedAt,
  isTest = false,
}) {
  const message = buildJoinNotificationMessage({
    member,
    eventId,
    joinedAt,
    isTest,
  });
  const resolved = destinations ?? resolveFallbackDestinations(config);
  const attempts = [];

  for (const dmTarget of resolved.dmUsers ?? []) {
    attempts.push(
      attempt({
        destination: "admin_dm",
        destinationType: "dm",
        destinationGuildId: null,
        destinationId: dmTarget.userId,
        routeId: dmTarget.routeId,
        operation: async () => {
          const admin = await client.users.fetch(dmTarget.userId);
          await admin.send(message);
        },
      }),
    );
  }

  for (const channelTarget of resolved.channels ?? []) {
    attempts.push(
      attempt({
        destination: "admin_log_channel",
        destinationType: "channel",
        destinationGuildId: channelTarget.destinationGuildId ?? null,
        destinationId: channelTarget.channelId,
        routeId: channelTarget.routeId,
        operation: async () => {
          const channel = await client.channels.fetch(channelTarget.channelId);

          if (
            !channel ||
            !channel.isTextBased() ||
            typeof channel.send !== "function"
          ) {
            throw new Error(
              `Channel ${channelTarget.channelId} does not point to a sendable text channel.`,
            );
          }

          await channel.send(message);
        },
      }),
    );
  }

  const results = await Promise.all(attempts);
  const dmResults = results.filter(
    (result) => result.destination === "admin_dm",
  );
  const channelResults = results.filter(
    (result) => result.destination === "admin_log_channel",
  );

  return {
    adminDmSent: dmResults.some((result) => result.sent),
    adminChannelMessageSent: channelResults.some((result) => result.sent),
    routeResults: results.map((result) => ({
      route_id: result.routeId,
      destination_type: result.destinationType,
      destination_guild_id: result.destinationGuildId,
      destination_id: result.destinationId,
      sent: result.sent,
      error: result.error,
    })),
    errors: results
      .filter((result) => !result.sent)
      .map((result) => ({
        destination: result.destination,
        destinationId: result.destinationId,
        routeId: result.routeId,
        message: result.error,
      })),
  };
}
