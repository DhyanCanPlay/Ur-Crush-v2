/**
 * Lifecycle orchestrator for temporary voice channels: hub join creation,
 * empty-room cleanup, manual deletion cleanup, and startup reconciliation.
 */
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const {
  hydrateTempVcs,
  getTempVc,
  findOwnerTempVc,
  saveTempVc,
  updateTempVcPanelMessage,
  removeTempVc
} = require('../../data/tempVoice');
const { formatTempVcName } = require('./naming');
const { findHubByChannelId, removeHub } = require('./hubs');
const { buildInitialOverwrites } = require('./permissions');
const { buildPanelPayload, clearRenameHistory } = require('./panel');
const { logTempVcEvent } = require('./logger');

const CREATION_COOLDOWN_MS = 5_000;

/** `${guildId}:${userId}` while a hub-join creation flow is in flight */
const pendingCreations = new Set();
/** channelId while a temp VC deletion is in flight */
const pendingDeletions = new Set();
/** `${guildId}:${userId}` -> timestamp of last successful temp VC creation */
const creationCooldowns = new Map();

function isCategoryChannel(channel) {
  return Boolean(
    channel && (channel.type === undefined || channel.type === ChannelType.GuildCategory)
  );
}

async function resolveChannel(guild, channelId) {
  if (!guild?.channels || !channelId) return null;
  return (
    guild.channels.cache?.get(channelId) ||
    (await guild.channels.fetch?.(channelId).catch(() => null)) ||
    null
  );
}

async function safeDeleteChannel(channel, reason) {
  if (!channel || typeof channel.delete !== 'function') return true;
  try {
    await channel.delete(reason);
    return true;
  } catch (error) {
    if (error?.code === 10003) return true;
    console.warn('[TempVC] Failed to delete temp VC:', error?.message || error);
    return false;
  }
}

async function deleteTrackedTempVc(channelId, channel, reason) {
  if (!channelId || pendingDeletions.has(channelId)) return false;
  pendingDeletions.add(channelId);
  try {
    const deleted = await safeDeleteChannel(channel, reason);
    if (!deleted) return false;
    await removeTempVc(channelId);
    clearRenameHistory(channelId);
    return true;
  } finally {
    pendingDeletions.delete(channelId);
  }
}

/**
 * Counts active non-bot members in a voice channel, reading `guild.voiceStates.cache`
 * first so uncached guild members still count as occupying the channel.
 */
function countActiveNonBotMembers(guild, channel) {
  if (!channel) return 0;

  const voiceStates = guild?.voiceStates?.cache;
  if (voiceStates && typeof voiceStates.values === 'function') {
    let count = 0;
    for (const state of voiceStates.values()) {
      if (state?.channelId !== channel.id) continue;
      const member = state.member ?? guild?.members?.cache?.get?.(state.id) ?? null;
      if (!member?.user?.bot) {
        count += 1;
      }
    }
    return count;
  }

  const members = channel.members;
  if (members && typeof members.values === 'function') {
    let count = 0;
    for (const member of members.values()) {
      if (!member?.user?.bot) {
        count += 1;
      }
    }
    return count;
  }

  return 0;
}

function isMemberInChannel(member, guild, channelId) {
  if (!member || !channelId) return false;
  if (member.voice?.channelId !== channelId) return false;
  const vsCache = guild?.voiceStates?.cache;
  if (vsCache?.has?.(member.id)) {
    return vsCache.get(member.id)?.channelId === channelId;
  }
  return true;
}

async function resolveSpawnTarget(guild, settings, hubChannel, hub = null) {
  const configuredCategoryId = hub ? hub.categoryId : settings.tempVcCategoryId;
  if (configuredCategoryId) {
    const configured = await resolveChannel(guild, configuredCategoryId);
    if (isCategoryChannel(configured)) {
      return { parentId: configured.id, category: configured };
    }
  }

  const parentId = hubChannel?.parentId ?? hubChannel?.parent?.id ?? null;
  if (!parentId) return { parentId: null, category: null };

  const parentObj = isCategoryChannel(hubChannel?.parent)
    ? hubChannel.parent
    : await resolveChannel(guild, parentId);
  const category = isCategoryChannel(parentObj) ? parentObj : null;
  return { parentId, category };
}

function hasRequiredBotPermissions(guild, category) {
  const botUserId = guild.client?.user?.id || guild.members?.me?.id || null;
  const me = guild.members?.me || (botUserId ? guild.members?.cache?.get?.(botUserId) : null);
  if (!me) return true;

  const perms =
    category && typeof category.permissionsFor === 'function'
      ? category.permissionsFor(me) ?? me.permissions
      : me.permissions;
  if (!perms) return true;

  return (
    perms.has(PermissionFlagsBits.ManageChannels) &&
    perms.has(PermissionFlagsBits.MoveMembers) &&
    perms.has(PermissionFlagsBits.ManageRoles)
  );
}

async function postControlPanel(createdChannel, savedRecord) {
  if (typeof createdChannel?.send !== 'function') return;

  try {
    const panelMessage = await createdChannel.send(buildPanelPayload(createdChannel, savedRecord));
    if (
      panelMessage?.id &&
      !pendingDeletions.has(createdChannel.id) &&
      (await getTempVc(createdChannel.id))
    ) {
      await updateTempVcPanelMessage(createdChannel.id, panelMessage.id);
    }
  } catch (error) {
    if (error?.code === 10003) {
      await removeTempVc(createdChannel.id).catch(() => {});
      clearRenameHistory(createdChannel.id);
    } else {
      console.warn('[TempVC] Failed to post control panel:', error?.message || error);
    }
  }
}

async function redirectToExistingTempVc(member, guild, hubChannelId, existing) {
  const existingChannel = await resolveChannel(guild, existing.channelId);
  if (!existingChannel) {
    await removeTempVc(existing.channelId);
    clearRenameHistory(existing.channelId);
    return false;
  }

  if (!isMemberInChannel(member, guild, hubChannelId)) {
    return true;
  }

  try {
    await member.voice?.setChannel?.(existingChannel);
  } catch (error) {
    if (error?.code === 10003) {
      await removeTempVc(existing.channelId).catch(() => {});
      clearRenameHistory(existing.channelId);
      return false;
    }
    if (error?.code !== 40032) {
      console.warn('[TempVC] Failed to move member to existing temp VC:', error?.message || error);
    }
  }
  return true;
}

async function cleanupTempVcIfEmpty(oldState) {
  const channelId = oldState?.channelId;
  const guild = oldState?.guild;
  if (!channelId || !guild) return;
  if (pendingDeletions.has(channelId)) return;

  const record = await getTempVc(channelId);
  if (!record) return;

  const channel = guild.channels
    ? await resolveChannel(guild, channelId)
    : oldState.channel || null;

  if (!channel) {
    await deleteTrackedTempVc(channelId, null, 'Temporary voice channel already missing');
    return;
  }

  if (countActiveNonBotMembers(guild, channel) > 0) return;

  const deleted = await deleteTrackedTempVc(channelId, channel, 'Temporary voice channel empty');
  if (deleted) {
    void logTempVcEvent(guild, {
      type: 'deleted',
      channelId,
      channelName: channel.name || channelId,
      ownerId: record.ownerId,
      createdAt: record.createdAt,
      reason: 'Empty'
    });
  }
}

async function createTempVcForMember(newState) {
  const channelId = newState?.channelId;
  const guild = newState?.guild;
  const member = newState?.member;
  if (!channelId || !guild || !member || member.user?.bot) return;

  const userKey = `${guild.id}:${member.id}`;
  if (pendingCreations.has(userKey)) return;

  const settings = await getGuildSettings(guild.id);
  const hub = findHubByChannelId(settings, channelId);
  if (!settings?.tempVcEnabled || !hub) return;
  if (pendingCreations.has(userKey)) return;

  pendingCreations.add(userKey);
  try {
    const existing = await findOwnerTempVc(guild.id, member.id);
    if (existing) {
      const handled = await redirectToExistingTempVc(
        member,
        guild,
        hub.channelId,
        existing
      );
      if (handled) return;
    }

    const lastCreatedAt = creationCooldowns.get(userKey);
    if (lastCreatedAt !== undefined && Date.now() - lastCreatedAt < CREATION_COOLDOWN_MS) {
      return;
    }

    if (!isMemberInChannel(member, guild, hub.channelId)) return;

    const hubChannel =
      newState.channel || (await resolveChannel(guild, hub.channelId));
    const { parentId, category } = await resolveSpawnTarget(guild, settings, hubChannel, hub);

    if (!hasRequiredBotPermissions(guild, category)) {
      console.warn(
        `[TempVC] Missing ManageChannels/MoveMembers/ManageRoles in ${guild.name || guild.id}`
      );
      return;
    }

    const botUserId = guild.client?.user?.id || guild.members?.me?.id || null;
    const me = guild.members?.me || (botUserId ? guild.members?.cache?.get?.(botUserId) : null);
    const botPerms =
      category && me && typeof category.permissionsFor === 'function'
        ? category.permissionsFor(me) ?? me.permissions
        : me?.permissions ?? null;
    const name = formatTempVcName(hub.nameTemplate || settings.tempVcNameTemplate, member);
    const userLimit = Number.isInteger(hub.userLimit)
      ? hub.userLimit
      : Number.isInteger(settings.tempVcDefaultUserLimit)
        ? settings.tempVcDefaultUserLimit
        : 0;
    const permissionOverwrites = buildInitialOverwrites({
      category,
      botUserId,
      ownerId: member.id,
      botPerms,
      me
    });

    let createdChannel;
    try {
      createdChannel = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: parentId,
        userLimit,
        permissionOverwrites
      });
    } catch (error) {
      if (error?.code === 50013) {
        console.warn(
          `[TempVC] Missing permissions (50013) creating temp VC in ${guild.name || guild.id}:`,
          error?.message || error
        );
      } else {
        console.warn('[TempVC] Failed to create temp VC:', error?.message || error);
      }
      return;
    }

    const initialRecord = {
      channelId: createdChannel.id,
      guildId: guild.id,
      ownerId: member.id,
      panelMessageId: null,
      locked: false,
      hidden: false,
      voiceStatus: null,
      createdAt: new Date()
    };

    let savedRecord;
    try {
      savedRecord = (await saveTempVc(initialRecord)) || initialRecord;
    } catch (error) {
      await safeDeleteChannel(createdChannel, 'Rollback temp VC after database error');
      throw error;
    }

    if (!isMemberInChannel(member, guild, hub.channelId)) {
      await deleteTrackedTempVc(
        createdChannel.id,
        createdChannel,
        'Member left hub before temp VC move'
      );
      return;
    }

    try {
      await member.voice.setChannel(createdChannel);
    } catch (error) {
      if (error?.code !== 40032 && error?.code !== 10003) {
        console.warn('[TempVC] Failed to move member into temp VC:', error?.message || error);
      }
      await deleteTrackedTempVc(
        createdChannel.id,
        createdChannel,
        'Failed to move member into temp VC'
      );
      return;
    }

    creationCooldowns.set(userKey, Date.now());
    await postControlPanel(createdChannel, savedRecord);
    void logTempVcEvent(guild, {
      type: 'created',
      channelId: createdChannel.id,
      channelName: createdChannel.name || name,
      ownerId: member.id
    });
  } finally {
    pendingCreations.delete(userKey);
  }
}

/**
 * Handles Discord voice state transitions for Temp VC creation and cleanup.
 */
async function handleVoiceStateUpdate(oldState, newState) {
  const oldChannelId = oldState?.channelId || null;
  const newChannelId = newState?.channelId || null;
  if (oldChannelId === newChannelId) return;

  if (oldChannelId) {
    await cleanupTempVcIfEmpty(oldState);
  }

  if (newChannelId) {
    await createTempVcForMember(newState);
  }
}

/**
 * Cleans up DB/cache state when a tracked temp VC is manually deleted, and
 * disables Temp VC if the guild's configured hub channel is deleted.
 */
async function handleChannelDelete(channel) {
  if (!channel?.id) return;

  const record = await getTempVc(channel.id);
  if (record && !pendingDeletions.has(channel.id)) {
    await removeTempVc(channel.id);
    clearRenameHistory(channel.id);
    if (channel.guild) {
      void logTempVcEvent(channel.guild, {
        type: 'deleted',
        channelId: channel.id,
        channelName: channel.name || channel.id,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
        reason: 'Manually deleted'
      });
    }
  }

  const guildId = channel.guildId || channel.guild?.id;
  if (!guildId) return;

  const settings = await getGuildSettings(guildId);
  if (findHubByChannelId(settings, channel.id)) {
    const { hubs, primaryHubChannelId } = removeHub(settings, channel.id);
    if (Array.isArray(settings.tempVcHubs) && settings.tempVcHubs.length > 0) {
      await updateGuildSetting(guildId, 'tempVcHubs', hubs);
    }
    await updateGuildSetting(guildId, 'tempVcHubChannelId', primaryHubChannelId);
    if (hubs.length === 0) {
      await updateGuildSetting(guildId, 'tempVcEnabled', false);
      console.log(`[TempVC] Hub channel ${channel.id} deleted in guild ${guildId}; disabled Temp VC.`);
    } else {
      console.log(
        `[TempVC] Hub channel ${channel.id} deleted in guild ${guildId}; ${hubs.length} hub(s) remain active.`
      );
    }
  }
  if (settings?.tempVcLogChannelId === channel.id) {
    await updateGuildSetting(guildId, 'tempVcLogChannelId', null);
    console.log(`[TempVC] Log channel ${channel.id} deleted in guild ${guildId}; cleared Temp VC log channel.`);
  }
}

/**
 * Hydrates tracked temp VCs on startup, dropping missing entries and deleting
 * leftover empty channels while preserving occupied ones.
 */
async function reconcileTempVcs(client) {
  const records = await hydrateTempVcs();
  if (!records?.length) return;

  for (const record of records) {
    try {
      const guild = client?.guilds?.cache?.get(record.guildId) || null;
      if (!guild) {
        await removeTempVc(record.channelId);
        clearRenameHistory(record.channelId);
        continue;
      }

      if (guild.unavailable) continue;

      const channel = await resolveChannel(guild, record.channelId);
      if (!channel) {
        await removeTempVc(record.channelId);
        clearRenameHistory(record.channelId);
        continue;
      }

      if (countActiveNonBotMembers(guild, channel) === 0) {
        const deleted = await deleteTrackedTempVc(
          record.channelId,
          channel,
          'Empty temporary voice channel on startup'
        );
        if (deleted) {
          void logTempVcEvent(guild, {
            type: 'deleted',
            channelId: record.channelId,
            channelName: channel.name || record.channelId,
            ownerId: record.ownerId,
            createdAt: record.createdAt,
            reason: 'Startup cleanup (empty)'
          });
        }
      }
    } catch (error) {
      console.warn(
        `[TempVC] Failed to reconcile channel ${record.channelId}:`,
        error?.message || error
      );
    }
  }
}

/**
 * Resets in-memory locks and cooldown maps (primarily for tests).
 */
function resetTempVcRuntimeState() {
  pendingCreations.clear();
  pendingDeletions.clear();
  creationCooldowns.clear();
}

module.exports = {
  countActiveNonBotMembers,
  handleVoiceStateUpdate,
  handleChannelDelete,
  reconcileTempVcs,
  resetTempVcRuntimeState
};
