import { MessageEmbed, Util } from "discord.js-selfbot-v13";
import {
  accountAgeInDays,
  formatUserHandle,
  inspectMemberAdminStatus,
  toDiscordTimestamp,
} from "./memberEvent.js";

const FRESH_ACCOUNT_THRESHOLD_DAYS = 7;

const DM_CHANNEL_TYPES = new Set(["DM", "1", 1, "GROUP_DM", "3", 3]);
const VOICE_CHANNEL_TYPES = new Set([
  "GUILD_VOICE",
  "2",
  2,
  "GUILD_STAGE_VOICE",
  "13",
  13,
]);
const NON_TEXT_CONTAINER_TYPES = new Set([
  "GUILD_CATEGORY",
  "4",
  4,
  "GUILD_STORE",
  "6",
  6,
  "GUILD_DIRECTORY",
  "14",
  14,
  "GUILD_FORUM",
  "15",
  15,
  "GUILD_MEDIA",
  "16",
  16,
]);
const GUILD_TEXT_CHANNEL_TYPES = new Set([
  "GUILD_TEXT",
  "0",
  0,
  "GUILD_NEWS",
  "5",
  5,
  "GUILD_NEWS_THREAD",
  "10",
  10,
  "GUILD_PUBLIC_THREAD",
  "11",
  11,
  "GUILD_PRIVATE_THREAD",
  "12",
  12,
]);

export function isDMChannel(channel) {
  if (!channel) return false;
  if (typeof channel.isDMBased === "function") {
    return Boolean(channel.isDMBased());
  }
  return DM_CHANNEL_TYPES.has(channel.type);
}

export function isVoiceChannel(channel) {
  if (!channel) return false;
  if (typeof channel.isVoice === "function") {
    return Boolean(channel.isVoice());
  }
  return VOICE_CHANNEL_TYPES.has(channel.type);
}

/**
 * Supports both discord.js-selfbot-v13 (isText / isVoice) and v14-style mocks (isTextBased).
 * Explicitly rejects VoiceChannel and StageChannel even though v13 marks them isText() === true.
 */
export function isSendableTextChannel(channel) {
  if (!channel || typeof channel.send !== "function") return false;
  if (isVoiceChannel(channel)) return false;
  if (NON_TEXT_CONTAINER_TYPES.has(channel.type)) return false;
  if (typeof channel.isTextBased === "function") {
    return Boolean(channel.isTextBased());
  }
  if (typeof channel.isText === "function") {
    return Boolean(channel.isText());
  }
  return true;
}

export function isGuildTextChannel(channel) {
  if (!isSendableTextChannel(channel) || isDMChannel(channel)) {
    return false;
  }
  return Boolean(
    channel.guildId ||
      channel.guild?.id ||
      GUILD_TEXT_CHANNEL_TYPES.has(channel.type),
  );
}

function normalizeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isRateLimitError(error) {
  if (!error) return false;
  if (error.httpStatus === 429 || error.status === 429) return true;
  if (typeof error.retryAfter === "number" && error.retryAfter > 0) return true;
  return /429|rate limit|retry[_ ]after/i.test(normalizeError(error));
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
  const createdAt = member.user?.createdAt;
  const ageDays = accountAgeInDays(createdAt, joinedAt);
  const isFreshAccount =
    ageDays !== null && ageDays < FRESH_ACCOUNT_THRESHOLD_DAYS;
  const isRaidSurge = raidSurgeCount >= 5;
  const safeGuildName = Util.escapeMarkdown(
    String(member.guild?.name || "Unknown Server"),
  );
  const safeDisplayName = Util.escapeMarkdown(
    String(member.displayName || member.user?.username || "Unknown"),
  );
  const memberCountLabel = String(member.guild?.memberCount ?? "Unknown");
  const handle = formatUserHandle(member.user);
  const safeHandle = Util.escapeMarkdown(String(handle));
  const mention = `<@${member.user.id}>`;
  const adminStatus = inspectMemberAdminStatus(member);
  const avatarUrl =
    typeof member.user?.displayAvatarURL === "function"
      ? member.user.displayAvatarURL({ size: 256 })
      : null;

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
        value: member.user?.bot ? "Bot account" : "User account",
        inline: true,
      },
      {
        name: "Source server",
        value: `${safeGuildName}\n\`${member.guild?.id ?? "unknown"}\``,
        inline: true,
      },
      {
        name: "Server members",
        value: memberCountLabel,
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

  if (typeof avatarUrl === "string" && /^https?:\/\//i.test(avatarUrl)) {
    embed.setThumbnail(avatarUrl);
  }

  const plainFallback = [
    content,
    `> **User ID:** \`${member.user.id}\` | **Account age:** ${ageLabel}`,
    `> **Roles:** ${formatRolesField(adminStatus.roles)} | **Members:** ${memberCountLabel}`,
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
    if (
      Array.isArray(message.embeds) &&
      message.embeds.length > 0 &&
      message.plainFallback &&
      !isRateLimitError(error)
    ) {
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
            const channel =
              client.channels?.cache?.get?.(channelTarget.channelId) ??
              (await client.channels.fetch(channelTarget.channelId));

            if (!isSendableTextChannel(channel)) {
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
            const admin =
              client.users?.cache?.get?.(dmTarget.userId) ??
              (await client.users.fetch(dmTarget.userId));
            await sendWithEmbedFallback(admin, message);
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
