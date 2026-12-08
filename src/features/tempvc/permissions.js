/**
 * Permission checks and Discord overwrite helpers for temporary voice channels.
 */
const { PermissionFlagsBits, PermissionsBitField, OverwriteType } = require('discord.js');
const { isOwner } = require('../../utils/permissions');

const BOT_OVERWRITE_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.CreateInstantInvite,
  PermissionFlagsBits.SetVoiceChannelStatus
];

const OWNER_OVERWRITE_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect
];

const BOT_LOCK_OVERWRITE = {
  ViewChannel: true,
  Connect: true,
  ManageChannels: true,
  MoveMembers: true,
  SendMessages: true
};

const OWNER_LOCK_OVERWRITE = {
  ViewChannel: true,
  Connect: true
};

function isServerAdmin(permissions, userId) {
  if (isOwner(userId)) return true;
  if (!permissions) return false;
  return Boolean(
    permissions.has(PermissionFlagsBits.Administrator) ||
      permissions.has(PermissionFlagsBits.ManageChannels) ||
      permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

/**
 * Returns true if the interaction user may manage the given temp VC.
 */
function canManageTempVc(interaction, record) {
  const userId = interaction?.user?.id;
  if (!userId) return false;
  if (record && userId === record.ownerId) return true;
  return isServerAdmin(interaction.memberPermissions, userId);
}

/**
 * Validates whether actorId may reject targetMember from the temp VC.
 */
function canRejectTarget(actorId, targetMember, record, botUserId) {
  const targetId = targetMember?.id || targetMember?.user?.id;
  if (!targetId) {
    return { ok: false, reason: 'Member not found in this server.' };
  }
  if (targetId === actorId) {
    return { ok: false, reason: 'You cannot reject yourself.' };
  }
  if (record && targetId === record.ownerId) {
    return { ok: false, reason: 'You cannot reject the room owner.' };
  }
  if (botUserId && targetId === botUserId) {
    return { ok: false, reason: 'You cannot reject the bot.' };
  }
  if (isServerAdmin(targetMember.permissions, targetId)) {
    return { ok: false, reason: 'You cannot reject a server administrator.' };
  }
  return { ok: true };
}

function toBitfield(value) {
  if (value === undefined || value === null) return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value.bitfield === 'bigint') return value.bitfield;
  return new PermissionsBitField(value).bitfield;
}

function resolveBotBitfield(botPerms, me, category) {
  const source =
    botPerms ??
    (category && me && typeof category.permissionsFor === 'function'
      ? category.permissionsFor(me) ?? me.permissions
      : me?.permissions) ??
    null;
  if (source === null || source === undefined) return null;
  return toBitfield(source);
}

/**
 * Builds the initial permission overwrites for a new temp VC, preserving
 * category overwrites while guaranteeing bot and room owner access.
 * For non-Administrator bots, inherited overwrites are intersected with the
 * bot's held bits (excluding ManageRoles) and BOT_OVERWRITE_PERMISSIONS is
 * filtered to bits the bot holds so channel creation does not fail with 50013.
 */
function buildInitialOverwrites({ category, botUserId, ownerId, botPerms = null, me = null }) {
  const overwrites = [];
  const cached = category?.permissionOverwrites?.cache;
  const entries = typeof cached?.values === 'function' ? cached.values() : cached || [];

  const botBitfield = resolveBotBitfield(botPerms, me, category);
  const isAdmin =
    botBitfield !== null &&
    (botBitfield & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator;
  const clonedMask =
    botBitfield !== null && !isAdmin ? botBitfield & ~PermissionFlagsBits.ManageRoles : null;

  for (const entry of entries) {
    if (!entry?.id) continue;
    if (entry.id === botUserId || entry.id === ownerId) continue;
    const preserved = { id: entry.id };
    if (entry.type !== undefined) preserved.type = entry.type;
    if (entry.allow !== undefined) {
      preserved.allow = clonedMask !== null ? toBitfield(entry.allow) & clonedMask : entry.allow;
    }
    if (entry.deny !== undefined) {
      preserved.deny = clonedMask !== null ? toBitfield(entry.deny) & clonedMask : entry.deny;
    }
    overwrites.push(preserved);
  }

  if (botUserId) {
    const botAllow =
      botBitfield !== null && !isAdmin
        ? BOT_OVERWRITE_PERMISSIONS.filter((bit) => (botBitfield & bit) === bit)
        : [...BOT_OVERWRITE_PERMISSIONS];
    overwrites.push({
      id: botUserId,
      type: OverwriteType.Member,
      allow: botAllow
    });
  }

  if (ownerId && ownerId !== botUserId) {
    overwrites.push({
      id: ownerId,
      type: OverwriteType.Member,
      allow: [...OWNER_OVERWRITE_PERMISSIONS]
    });
  }

  return overwrites;
}

/**
 * Checks whether `userId` is currently connected to `channel`, reading
 * `guild.voiceStates.cache` first so uncached guild members are handled accurately.
 */
function isUserInVoiceChannel(guild, channel, userId) {
  if (!channel?.id || !userId) return false;

  const voiceStates = guild?.voiceStates?.cache;
  if (voiceStates && typeof voiceStates.values === 'function') {
    const direct = voiceStates.get?.(userId);
    if (direct) return direct.channelId === channel.id;
    for (const entry of voiceStates.values()) {
      if ((entry?.id ?? entry?.member?.id) === userId) {
        return entry.channelId === channel.id;
      }
    }
    return false;
  }

  const members = channel.members;
  if (members && typeof members.has === 'function') {
    return members.has(userId);
  }
  if (members && typeof members.values === 'function') {
    for (const member of members.values()) {
      if (member?.id === userId) return true;
    }
  }
  return false;
}

/**
 * Validates whether actorId may transfer ownership to targetMember.
 */
function canTransferTarget(actorId, targetMember, record, botUserId) {
  const targetId = targetMember?.id || targetMember?.user?.id;
  if (!targetId) {
    return { ok: false, reason: 'Member not found in this server.' };
  }
  if (targetMember.user?.bot || (botUserId && targetId === botUserId)) {
    return { ok: false, reason: 'You cannot transfer ownership to a bot.' };
  }
  if (record && targetId === record.ownerId) {
    return { ok: false, reason: 'That member is already the room owner.' };
  }
  return { ok: true };
}

/**
 * Validates whether the interaction user may claim an abandoned temp VC.
 */
function canClaimTempVc(interaction, channel, record) {
  const userId = interaction?.user?.id;
  if (!userId) {
    return { ok: false, reason: 'Could not identify your user.' };
  }
  if (record && userId === record.ownerId) {
    return { ok: false, reason: 'You already own this voice channel.' };
  }
  if (!isUserInVoiceChannel(interaction.guild, channel, userId)) {
    return { ok: false, reason: 'You must be connected to this voice channel to claim it.' };
  }
  if (record?.ownerId && isUserInVoiceChannel(interaction.guild, channel, record.ownerId)) {
    return {
      ok: false,
      reason: `The current owner (<@${record.ownerId}>) is still in this voice channel.`
    };
  }
  return { ok: true };
}

/**
 * Applies or clears the @everyone Connect lock while keeping bot and owner access intact.
 */
async function applyLockState(channel, record, locked, botUserId) {
  if (locked) {
    if (botUserId) {
      await channel.permissionOverwrites.edit(botUserId, BOT_LOCK_OVERWRITE, {
        type: OverwriteType.Member
      });
    }
    if (record?.ownerId && record.ownerId !== botUserId) {
      await channel.permissionOverwrites.edit(record.ownerId, OWNER_LOCK_OVERWRITE, {
        type: OverwriteType.Member
      });
    }
    await channel.permissionOverwrites.edit(
      channel.guild.id,
      { Connect: false },
      { type: OverwriteType.Role }
    );
    return;
  }

  await channel.permissionOverwrites.edit(
    channel.guild.id,
    { Connect: null },
    { type: OverwriteType.Role }
  );
}

/**
 * Applies or clears the @everyone ViewChannel hide (Ghost) overwrite while
 * keeping bot and owner visibility intact.
 */
async function applyGhostState(channel, record, hidden, botUserId) {
  if (hidden) {
    if (botUserId) {
      await channel.permissionOverwrites.edit(botUserId, BOT_LOCK_OVERWRITE, {
        type: OverwriteType.Member
      });
    }
    if (record?.ownerId && record.ownerId !== botUserId) {
      await channel.permissionOverwrites.edit(record.ownerId, OWNER_LOCK_OVERWRITE, {
        type: OverwriteType.Member
      });
    }
    await channel.permissionOverwrites.edit(
      channel.guild.id,
      { ViewChannel: false },
      { type: OverwriteType.Role }
    );
    return;
  }

  await channel.permissionOverwrites.edit(
    channel.guild.id,
    { ViewChannel: null },
    { type: OverwriteType.Role }
  );
}

/**
 * Ensures the new room owner has explicit ViewChannel and Connect overwrites
 * so they keep access even if the room is locked or ghosted.
 */
async function applyOwnerTransferOverwrites(channel, newOwnerId, botUserId) {
  if (newOwnerId && newOwnerId !== botUserId) {
    await channel.permissionOverwrites.edit(newOwnerId, OWNER_LOCK_OVERWRITE, {
      type: OverwriteType.Member
    });
  }
}

module.exports = {
  isUserInVoiceChannel,
  canManageTempVc,
  canRejectTarget,
  canTransferTarget,
  canClaimTempVc,
  buildInitialOverwrites,
  applyLockState,
  applyGhostState,
  applyOwnerTransferOverwrites
};
