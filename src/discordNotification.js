import { MessageEmbed, Util } from "discord.js-selfbot-v13";
import {
  accountAgeInDays,
  formatUserHandle,
  inspectMemberAdminStatus,
  toDiscordTimestamp,
} from "./memberEvent.js";

const FRESH_ACCOUNT_THRESHOLD_DAYS = 7;

function normalizeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function formatRolesField(roles) {
  if (!roles || roles.length === 0) {
    return "None";
  }

  const escaped = roles.map((role) => Util.escapeMarkdown(role));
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
  raidSurgeCount = 0,
}) {
  const createdAt = member.user.createdAt;
  const ageDays = accountAgeInDays(createdAt, joinedAt);
  const isFreshAccount =
    ageDays !== null && ageDays < FRESH_ACCOUNT_THRESHOLD_DAYS;
  const isRaidSurge = raidSurgeCount >= 5;
  const safeGuildName = Util.escapeMarkdown(member.guild.name);
  const safeDisplayName = Util.escapeMarkdown(member.displayName);
  const handle = formatUserHandle(member.user);
  const safeHandle = Util.escapeMarkdown(handle);
  const mention = `<@${member.user.id}>`;
  const adminStatus = inspectMemberAdminStatus(member);

  const prefix = isTest ? "[TEST] " : "";
  const alertTags = [];
  if (isRaidSurge) alertTags.push(`RAID SURGE: ${raidSurgeCount} joins/60s`);
  if (isFreshAccount) alertTags.push(`NEW ACCOUNT: ${ageDays}d old`);
  const tagSuffix = alertTags.length > 0 ? ` [${alertTags.join(" | ")}]` : "";

  const title = isTest ? "Test member join alert" : "New member joined";
  const content = `${prefix}New member joined **${safeGuildName}**: ${mention} (${safeHandle}) — **${adminStatus.label}**${tagSuffix}`;

  const embedColor = isTest
    ? 0x5865f2
    : isRaidSurge
      ? 0xed4245
      : adminStatus.isAdmin || isFreshAccount
        ? 0xfee75c
        : 0x57f287;

  const ageLabel =
    ageDays === null
      ? "Unknown"
      : `${ageDays} day${ageDays === 1 ? "" : "s"}${isFreshAccount ? " (Fresh account)" : ""}`;

  const embed = new MessageEmbed()
    .setColor(embedColor)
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
        value: ageLabel,
        inline: false,
      },
    )
    .setFooter({ text: `Event ${eventId}` })
    .setTimestamp(joinedAt);

  const plainFallback = [
    content,
    `> **User ID:** \`${member.user.id}\` | **Account age:** ${ageLabel}`,
    `> **Roles:** ${formatRolesField(adminStatus.roles)} | **Members:** ${member.guild.memberCount}`,
  ].join("\n");

  return {
    content,
    embeds: [embed],
    plainFallback,
    allowedMentions: {
      parse: [],
      users: [member.user.id],
    },
  };
}

async function sendWithEmbedFallback(target, message) {
  const payload = {
    content: message.content,
    embeds: message.embeds,
    allowedMentions: message.allowedMentions,
  };
  try {
    await target.send(payload);
  } catch (error) {
    const msg = normalizeError(error);
    if (/embed|missing permissions|50013/i.test(msg) && message.plainFallback) {
      await target.send({
        content: message.plainFallback,
        allowedMentions: message.allowedMentions,
      });
      return;
    }
    throw error;
  }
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
  raidSurgeCount = 0,
  deliveryQueue = null,
}) {
  const message = buildJoinNotificationMessage({
    member,
    eventId,
    joinedAt,
    isTest,
    raidSurgeCount,
  });
  const resolved = destinations ?? resolveFallbackDestinations(config);
  const attempts = [];
  const dispatch = deliveryQueue
    ? (fn) => deliveryQueue.enqueue(fn)
    : (fn) => fn();

  for (const dmTarget of resolved.dmUsers ?? []) {
    attempts.push(
      attempt({
        destination: "admin_dm",
        destinationType: "dm",
        destinationGuildId: null,
        destinationId: dmTarget.userId,
        routeId: dmTarget.routeId,
        operation: async () => {
          await dispatch(async () => {
            const admin = await client.users.fetch(dmTarget.userId);
            await sendWithEmbedFallback(admin, message);
          });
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
          await dispatch(async () => {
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

            await sendWithEmbedFallback(channel, message);
          });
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
