/**
 * Permission checks and Discord overwrite helpers for temporary voice channels.
 */
const { PermissionFlagsBits, OverwriteType } = require('discord.js');
const { isOwner } = require('../../utils/permissions');

const BOT_OVERWRITE_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.MoveMembers,
  PermissionFlagsBits.SendMessages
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

/**
 * Builds the initial permission overwrites for a new temp VC, preserving
 * category overwrites while guaranteeing bot and room owner access.
 */
function buildInitialOverwrites({ category, botUserId, ownerId }) {
  const overwrites = [];
  const cached = category?.permissionOverwrites?.cache;
  const entries = typeof cached?.values === 'function' ? cached.values() : cached || [];

  for (const entry of entries) {
    if (!entry?.id) continue;
    if (entry.id === botUserId || entry.id === ownerId) continue;
    const preserved = { id: entry.id };
    if (entry.type !== undefined) preserved.type = entry.type;
    if (entry.allow !== undefined) preserved.allow = entry.allow;
    if (entry.deny !== undefined) preserved.deny = entry.deny;
    overwrites.push(preserved);
  }

  if (botUserId) {
    overwrites.push({
      id: botUserId,
      type: OverwriteType.Member,
      allow: [...BOT_OVERWRITE_PERMISSIONS]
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

module.exports = {
  canManageTempVc,
  canRejectTarget,
  buildInitialOverwrites,
  applyLockState
};
