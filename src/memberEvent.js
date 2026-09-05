export function toDiscordTimestamp(value, style = "F") {
  const date = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
}

export function accountAgeInDays(createdAt, joinedAt) {
  const created = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const joined = joinedAt instanceof Date ? joinedAt : new Date(joinedAt);

  if (Number.isNaN(created.getTime()) || Number.isNaN(joined.getTime())) {
    return null;
  }

  return Math.max(
    0,
    Math.floor((joined.getTime() - created.getTime()) / 86_400_000),
  );
}

export function buildMemberJoinRecord({ eventId, member, delivery, joinedAt }) {
  return {
    event_id: eventId,
    guild_id: member.guild.id,
    guild_name: member.guild.name,
    user_id: member.user.id,
    username: member.user.username,
    display_name: member.displayName,
    avatar_url: member.user.displayAvatarURL({ size: 256 }),
    is_bot: member.user.bot,
    account_created_at: member.user.createdAt.toISOString(),
    joined_at: joinedAt.toISOString(),
    member_count: member.guild.memberCount,
    admin_dm_sent: delivery.adminDmSent,
    admin_channel_message_sent: delivery.adminChannelMessageSent,
    delivery_errors: delivery.errors,
  };
}
