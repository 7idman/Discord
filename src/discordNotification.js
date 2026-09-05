import { EmbedBuilder, escapeMarkdown } from "discord.js";
import { accountAgeInDays, toDiscordTimestamp } from "./memberEvent.js";

function normalizeError(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function buildJoinEmbed(member, eventId, joinedAt) {
  const createdAt = member.user.createdAt;
  const ageDays = accountAgeInDays(createdAt, joinedAt);
  const safeGuildName = escapeMarkdown(member.guild.name);
  const safeDisplayName = escapeMarkdown(member.displayName);
  const safeUsername = escapeMarkdown(member.user.username);

  return new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle("New member joined")
    .setDescription(
      `**${safeDisplayName}** joined **${safeGuildName}**.`,
    )
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: "Discord user",
        value: `${safeUsername}\n\`${member.user.id}\``,
        inline: true,
      },
      {
        name: "Account",
        value: member.user.bot ? "Bot account" : "User account",
        inline: true,
      },
      {
        name: "Server members",
        value: String(member.guild.memberCount),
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
        value: ageDays === null ? "Unknown" : `${ageDays} day${ageDays === 1 ? "" : "s"}`,
        inline: false,
      },
    )
    .setFooter({ text: `Event ${eventId}` })
    .setTimestamp(joinedAt);
}

async function attempt(destination, operation) {
  try {
    await operation();
    return { destination, sent: true };
  } catch (error) {
    return {
      destination,
      sent: false,
      error: normalizeError(error),
    };
  }
}

export async function notifyAdmin({ client, member, config, eventId, joinedAt }) {
  const embed = buildJoinEmbed(member, eventId, joinedAt);
  const message = {
    embeds: [embed],
    allowedMentions: { parse: [] },
  };
  const attempts = [];

  if (config.adminUserId) {
    attempts.push(
      attempt("admin_dm", async () => {
        const admin = await client.users.fetch(config.adminUserId);
        await admin.send(message);
      }),
    );
  }

  if (config.adminLogChannelId) {
    attempts.push(
      attempt("admin_log_channel", async () => {
        const channel = await client.channels.fetch(config.adminLogChannelId);

        if (
          !channel ||
          !channel.isTextBased() ||
          typeof channel.send !== "function"
        ) {
          throw new Error(
            "ADMIN_LOG_CHANNEL_ID does not point to a sendable text channel.",
          );
        }

        await channel.send(message);
      }),
    );
  }

  const results = await Promise.all(attempts);

  return {
    adminDmSent:
      results.find((result) => result.destination === "admin_dm")?.sent ??
      false,
    adminChannelMessageSent:
      results.find((result) => result.destination === "admin_log_channel")
        ?.sent ?? false,
    errors: results
      .filter((result) => !result.sent)
      .map((result) => ({
        destination: result.destination,
        message: result.error,
      })),
  };
}
