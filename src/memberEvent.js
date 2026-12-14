const ADMINISTRATOR_PERMISSION = 1n << 3n;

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

export function formatUserHandle(user) {
  const username = user?.username ?? "unknown";
  if (user?.discriminator && user.discriminator !== "0") {
    return `@${username}#${user.discriminator}`;
  }

  return `@${username}`;
}

export function inspectMemberAdminStatus(member) {
  const isOwner = Boolean(
    member?.guild?.ownerId && member?.user?.id === member.guild.ownerId,
  );
  const hasAdministrator =
    typeof member?.permissions?.has === "function"
      ? Boolean(member.permissions.has(ADMINISTRATOR_PERMISSION))
      : false;
  const isAdmin = isOwner || hasAdministrator;

  const rawRoles = member?.roles?.cache;
  const roles = [];

  if (rawRoles && typeof rawRoles.values === "function") {
    const sortedRoles = [...rawRoles.values()]
      .filter(
        (role) =>
          role &&
          role.id !== member.guild?.id &&
          role.name &&
          role.name !== "@everyone",
      )
      .sort((a, b) => (b.position ?? 0) - (a.position ?? 0));

    for (const role of sortedRoles) {
      roles.push(role.name);
    }
  }

  let label = "Not an admin (Regular member)";
  if (isOwner) {
    label = "Server Owner (Admin)";
  } else if (hasAdministrator) {
    label = "Admin";
  }

  return {
    isAdmin,
    isOwner,
    hasAdministrator,
    roles,
    label,
  };
}

export function buildMemberJoinRecord({
  eventId,
  tenantId = null,
  member,
  delivery,
  joinedAt,
}) {
  const adminStatus = inspectMemberAdminStatus(member);
  const avatarUrl =
    typeof member.user?.displayAvatarURL === "function"
      ? member.user.displayAvatarURL({ size: 256 })
      : null;
  const createdAtDate =
    member.user?.createdAt instanceof Date
      ? member.user.createdAt
      : member.user?.createdAt
        ? new Date(member.user.createdAt)
        : joinedAt;
  const safeCreatedAt = Number.isNaN(createdAtDate.getTime())
    ? joinedAt
    : createdAtDate;

  return {
    event_id: eventId,
    tenant_id: tenantId,
    guild_id: member.guild.id,
    guild_name: member.guild.name,
    user_id: member.user.id,
    username: member.user.username,
    display_name: member.displayName ?? member.user.username ?? "unknown",
    avatar_url: avatarUrl,
    is_bot: Boolean(member.user.bot),
    is_admin: adminStatus.isAdmin,
    is_guild_owner: adminStatus.isOwner,
    roles: adminStatus.roles,
    account_created_at: safeCreatedAt.toISOString(),
    joined_at: joinedAt.toISOString(),
    member_count: Number.isFinite(Number(member.guild?.memberCount))
      ? Math.max(0, Number(member.guild.memberCount))
      : 0,
    admin_dm_sent: Boolean(delivery.adminDmSent),
    admin_channel_message_sent: Boolean(delivery.adminChannelMessageSent),
    route_results: delivery.routeResults ?? [],
    delivery_errors: delivery.errors ?? [],
  };
}
