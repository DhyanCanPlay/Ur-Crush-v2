/**
 * In-VC control panel builder, interaction router, and rename rate-limit guard
 * for temporary voice channels.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  OverwriteType,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} = require('discord.js');
const { getTempVc, saveTempVc, removeTempVc } = require('../../data/tempVoice');
const { MAX_CHANNEL_NAME_LENGTH, sanitizeChannelName } = require('./naming');
const { applyLockState, canManageTempVc, canRejectTarget } = require('./permissions');
const { logTempVcEvent } = require('./logger');
const E = require('../../emoji');

const RENAME_LIMIT = 2;
const RENAME_WINDOW_MS = 10 * 60 * 1000;
const PANEL_FOOTER = 'Only the room owner or server admins can use these controls.';

const BUTTON_ACTIONS = new Set(['rename', 'limit', 'lock', 'permit', 'reject']);
const MODAL_ACTIONS = new Set(['rename', 'limit']);
const SELECT_ACTIONS = new Set(['permit', 'reject']);

/** channelId -> sorted number[] of rename timestamps within RENAME_WINDOW_MS */
const renameTimestamps = new Map();

function pruneRenameTimestamps(channelId, now = Date.now()) {
  const existing = renameTimestamps.get(channelId);
  if (!existing?.length) return [];

  const active = existing
    .filter((ts) => now - ts < RENAME_WINDOW_MS)
    .sort((a, b) => a - b);

  if (active.length) {
    renameTimestamps.set(channelId, active);
  } else {
    renameTimestamps.delete(channelId);
  }
  return active;
}

/**
 * Checks whether a temp VC may be renamed right now without hitting Discord's
 * 2-renames-per-10-minutes channel rate-limit bucket.
 */
function checkRenameAllowance(channelId, now = Date.now()) {
  const active = pruneRenameTimestamps(channelId, now);
  if (active.length < RENAME_LIMIT) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const expiringAt = active[active.length - RENAME_LIMIT] + RENAME_WINDOW_MS;
  const retryAfterSeconds = Math.max(1, Math.ceil((expiringAt - now) / 1000));
  return { allowed: false, retryAfterSeconds };
}

/**
 * Records a successful channel rename for rate-limit tracking.
 */
function recordRename(channelId, now = Date.now()) {
  const active = pruneRenameTimestamps(channelId, now);
  active.push(now);
  active.sort((a, b) => a - b);
  renameTimestamps.set(channelId, active);
}

/**
 * Clears rename rate-limit history for a deleted or reset channel.
 */
function clearRenameHistory(channelId) {
  renameTimestamps.delete(channelId);
}

function formatWait(seconds) {
  const total = Math.max(1, Math.ceil(seconds));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return remainder > 0 ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

function renameCooldownMessage(retryAfterSeconds) {
  return `Discord limits channel renames to 2 every 10 minutes. Try again in ${formatWait(retryAfterSeconds)}.`;
}

async function replyIfRenameRateLimited(interaction, channelId) {
  const allowance = checkRenameAllowance(channelId);
  if (allowance.allowed) return false;
  await interaction.reply({
    content: renameCooldownMessage(allowance.retryAfterSeconds),
    ephemeral: true
  });
  return true;
}

/**
 * Builds the in-VC control panel embed and 5-button action row.
 */
function buildPanelPayload(channel, record) {
  const channelName = channel?.name || 'Temp VC';
  const userLimit = channel?.userLimit ? String(channel.userLimit) : 'Unlimited';

  const embed = new EmbedBuilder()
    .setColor(record.locked ? 0xf1c40f : 0x5865f2)
    .setTitle(`${E.channel} Temp VC Controls`)
    .setDescription(`Room: **${channelName}**`)
    .addFields(
      { name: `${E.user} Owner`, value: `<@${record.ownerId}>`, inline: true },
      {
        name: `${record.locked ? E.offline : E.online} Status`,
        value: record.locked ? 'Locked' : 'Unlocked',
        inline: true
      },
      { name: `${E.settings} User Limit`, value: userLimit, inline: true }
    )
    .setFooter({ text: PANEL_FOOTER });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tempvc:rename:${record.channelId}`)
      .setLabel('Rename')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:limit:${record.channelId}`)
      .setLabel('Limit')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:lock:${record.channelId}`)
      .setLabel(record.locked ? 'Unlock' : 'Lock')
      .setStyle(record.locked ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:permit:${record.channelId}`)
      .setLabel('Permit')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`tempvc:reject:${record.channelId}`)
      .setLabel('Reject')
      .setStyle(ButtonStyle.Danger)
  );

  return { embeds: [embed], components: [row] };
}

function parseCustomId(interaction) {
  const customId = interaction?.customId;
  if (typeof customId !== 'string' || !customId.startsWith('tempvc:')) return null;

  const parts = customId.split(':');
  if (interaction.isModalSubmit?.()) {
    if (parts.length === 4 && parts[1] === 'modal' && MODAL_ACTIONS.has(parts[2]) && parts[3]) {
      return { kind: 'modal', action: parts[2], channelId: parts[3] };
    }
    return null;
  }

  if (interaction.isUserSelectMenu?.()) {
    if (parts.length === 4 && parts[1] === 'select' && SELECT_ACTIONS.has(parts[2]) && parts[3]) {
      return { kind: 'select', action: parts[2], channelId: parts[3] };
    }
    return null;
  }

  if (interaction.isButton?.()) {
    if (parts.length === 3 && BUTTON_ACTIONS.has(parts[1]) && parts[2]) {
      return { kind: 'button', action: parts[1], channelId: parts[2] };
    }
    return null;
  }

  return null;
}

function buildTextInputModal({ customId, title, inputId, label, value, maxLength }) {
  const input = new TextInputBuilder()
    .setCustomId(inputId)
    .setLabel(label)
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(maxLength)
    .setRequired(true);

  if (typeof value === 'string' && value.length > 0) {
    input.setValue(value.slice(0, maxLength));
  }

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

async function replyUserSelect({ interaction, customId, placeholder, prompt }) {
  const select = new UserSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(placeholder)
    .setMinValues(1)
    .setMaxValues(5);

  await interaction.reply({
    content: prompt,
    components: [new ActionRowBuilder().addComponents(select)],
    ephemeral: true
  });
}

async function refreshPanelMessage(channel, record) {
  if (!record?.panelMessageId || !channel?.messages) return;

  const payload = buildPanelPayload(channel, record);
  try {
    const cached = channel.messages.cache?.get?.(record.panelMessageId);
    if (cached?.edit) {
      await cached.edit(payload);
      return;
    }
    if (typeof channel.messages.edit === 'function') {
      await channel.messages.edit(record.panelMessageId, payload);
      return;
    }
    if (typeof channel.messages.fetch === 'function') {
      const message = await channel.messages.fetch(record.panelMessageId);
      if (message?.edit) {
        await message.edit(payload);
      }
    }
  } catch (error) {
    if (error?.code !== 10008) {
      console.warn('[TempVC] Failed to refresh panel message:', error?.message || error);
    }
  }
}

function withChannelMetadata(channel, updatedChannel, patch) {
  const candidate = updatedChannel || channel;
  const matches = Object.entries(patch).every(([key, val]) => candidate?.[key] === val);
  if (matches) return candidate;
  return {
    ...channel,
    name: channel?.name,
    userLimit: channel?.userLimit,
    ...patch
  };
}

async function evictStaleTempVc(channelId) {
  await removeTempVc(channelId).catch(() => {});
  clearRenameHistory(channelId);
}

async function handleDiscordActionError(error, channelId, respond, missingPermissionMessage) {
  if (error?.code === 10003) {
    await evictStaleTempVc(channelId);
    await respond('This temporary voice channel no longer exists.');
    return true;
  }
  if (error?.code === 50013) {
    await respond(missingPermissionMessage);
    return true;
  }
  return false;
}

async function handleButton(interaction, action, channel, record) {
  const { channelId } = record;

  if (action === 'rename') {
    if (await replyIfRenameRateLimited(interaction, channelId)) return true;

    await interaction.showModal(
      buildTextInputModal({
        customId: `tempvc:modal:rename:${channelId}`,
        title: 'Rename Voice Channel',
        inputId: 'name',
        label: 'Channel Name',
        value: String(channel.name || ''),
        maxLength: MAX_CHANNEL_NAME_LENGTH
      })
    );
    return true;
  }

  if (action === 'limit') {
    await interaction.showModal(
      buildTextInputModal({
        customId: `tempvc:modal:limit:${channelId}`,
        title: 'Set User Limit',
        inputId: 'limit',
        label: 'User Limit (0 = unlimited, 1-99)',
        value: String(channel.userLimit || 0),
        maxLength: 2
      })
    );
    return true;
  }

  if (action === 'lock') {
    await interaction.deferUpdate();
    const nextLocked = !record.locked;
    try {
      await applyLockState(channel, record, nextLocked, interaction.client?.user?.id || null);
    } catch (error) {
      const handled = await handleDiscordActionError(
        error,
        channelId,
        (content) => interaction.followUp({ content, ephemeral: true }),
        'I am missing permissions to lock or unlock this voice channel (check **Manage Channels** and **Manage Permissions**).'
      );
      if (handled) return true;
      throw error;
    }
    const updated = await saveTempVc({ ...record, locked: nextLocked });
    await interaction.editReply(buildPanelPayload(channel, updated));
    void logTempVcEvent(interaction.guild, {
      type: 'lock',
      channelId,
      channelName: channel.name,
      actorId: interaction.user.id,
      locked: nextLocked
    });
    return true;
  }

  if (action === 'permit') {
    await replyUserSelect({
      interaction,
      customId: `tempvc:select:permit:${channelId}`,
      placeholder: 'Select up to 5 users to permit',
      prompt: 'Select the user(s) to grant access to this voice channel:'
    });
    return true;
  }

  if (action === 'reject') {
    await replyUserSelect({
      interaction,
      customId: `tempvc:select:reject:${channelId}`,
      placeholder: 'Select up to 5 users to reject',
      prompt: 'Select the user(s) to remove and block from this voice channel:'
    });
    return true;
  }

  return false;
}

async function handleRenameModal(interaction, channel, record) {
  const { channelId } = record;
  const clean = sanitizeChannelName(interaction.fields.getTextInputValue('name'));
  if (!clean) {
    await interaction.reply({
      content: 'Please enter a valid channel name (1–100 characters).',
      ephemeral: true
    });
    return true;
  }

  if (await replyIfRenameRateLimited(interaction, channelId)) return true;

  await interaction.deferReply({ ephemeral: true });

  const oldName = channel.name;
  let updatedChannel;
  try {
    updatedChannel = await channel.setName(clean);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      channelId,
      (content) => interaction.editReply({ content }),
      'I am missing permissions to rename this voice channel (check **Manage Channels**).'
    );
    if (handled) return true;
    throw error;
  }

  recordRename(channelId);

  const viewChannel = withChannelMetadata(channel, updatedChannel, { name: clean });
  await refreshPanelMessage(viewChannel, record);

  await interaction.editReply({
    content: `Renamed voice channel to **${clean}**.`
  });
  void logTempVcEvent(interaction.guild, {
    type: 'renamed',
    channelId,
    channelName: clean,
    oldName,
    newName: clean,
    actorId: interaction.user.id
  });
  return true;
}

async function handleLimitModal(interaction, channel, record) {
  const { channelId } = record;
  const raw = interaction.fields.getTextInputValue('limit').trim();
  const limit = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
    await interaction.reply({
      content: 'Please enter a whole number between `0` (unlimited) and `99`.',
      ephemeral: true
    });
    return true;
  }

  await interaction.deferReply({ ephemeral: true });

  let updatedChannel;
  try {
    updatedChannel = await channel.setUserLimit(limit);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      channelId,
      (content) => interaction.editReply({ content }),
      'I am missing permissions to update the user limit (check **Manage Channels**).'
    );
    if (handled) return true;
    throw error;
  }

  const viewChannel = withChannelMetadata(channel, updatedChannel, { userLimit: limit });
  await refreshPanelMessage(viewChannel, record);

  await interaction.editReply({
    content: limit === 0 ? 'User limit removed (Unlimited).' : `User limit set to **${limit}**.`
  });
  void logTempVcEvent(interaction.guild, {
    type: 'limit',
    channelId,
    channelName: channel.name,
    actorId: interaction.user.id,
    limit
  });
  return true;
}

async function handleModal(interaction, action, channel, record) {
  if (action === 'rename') return handleRenameModal(interaction, channel, record);
  if (action === 'limit') return handleLimitModal(interaction, channel, record);
  return false;
}

async function handlePermitSelect(interaction, channel, record) {
  await interaction.deferReply({ ephemeral: true });

  const channelId = record?.channelId || channel.id;
  const permitted = [];
  const failed = [];
  let missingOverwritePermissions = false;

  for (const userId of interaction.values || []) {
    try {
      await channel.permissionOverwrites.edit(
        userId,
        { Connect: true },
        { type: OverwriteType.Member }
      );
      permitted.push(`<@${userId}>`);
    } catch (error) {
      if (error?.code === 10003) {
        await evictStaleTempVc(channelId);
        await interaction.editReply({
          content: 'This temporary voice channel no longer exists.'
        });
        return true;
      }
      if (error?.code === 50013) {
        missingOverwritePermissions = true;
        failed.push(`<@${userId}> (missing Manage Permissions)`);
      } else {
        failed.push(`<@${userId}> (${error?.message || 'Permission error'})`);
      }
    }
  }

  if (missingOverwritePermissions && !permitted.length) {
    await interaction.editReply({
      content:
        'I am missing permissions to permit users in this voice channel (check **Manage Permissions**).'
    });
    return true;
  }

  const parts = [];
  if (permitted.length) parts.push(`Permitted ${permitted.join(', ')} to join this voice channel.`);
  if (failed.length) parts.push(`Failed: ${failed.join('; ')}`);

  await interaction.editReply({
    content: parts.length ? parts.join('\n') : 'No users were selected.'
  });
  if (permitted.length) {
    void logTempVcEvent(interaction.guild, {
      type: 'permit',
      channelId,
      channelName: channel.name,
      actorId: interaction.user.id,
      targets: permitted
    });
  }
  return true;
}

async function handleRejectSelect(interaction, channel, record) {
  await interaction.deferReply({ ephemeral: true });

  const botUserId = interaction.client?.user?.id || null;
  const rejected = [];
  const disconnectFailed = [];
  const skipped = [];
  let missingOverwritePermissions = false;

  for (const userId of interaction.values || []) {
    const member =
      interaction.guild?.members?.cache?.get(userId) ||
      (await interaction.guild?.members?.fetch?.(userId).catch(() => null)) ||
      null;

    const check = canRejectTarget(interaction.user.id, member, record, botUserId);
    if (!check.ok) {
      skipped.push(`<@${userId}> (${check.reason})`);
      continue;
    }

    try {
      await channel.permissionOverwrites.edit(
        userId,
        { Connect: false },
        { type: OverwriteType.Member }
      );
    } catch (error) {
      if (error?.code === 10003) {
        await evictStaleTempVc(record.channelId);
        await interaction.editReply({
          content: 'This temporary voice channel no longer exists.'
        });
        return true;
      }
      if (error?.code === 50013) {
        missingOverwritePermissions = true;
        skipped.push(`<@${userId}> (missing Manage Permissions)`);
      } else {
        skipped.push(`<@${userId}> (${error?.message || 'Permission error'})`);
      }
      continue;
    }

    if (member.voice?.channelId === record.channelId && typeof member.voice.disconnect === 'function') {
      try {
        await member.voice.disconnect('Rejected from temporary voice channel');
      } catch (error) {
        if (error?.code !== 40032 && error?.code !== 10003) {
          console.warn(
            `[TempVC] Failed to disconnect rejected user ${userId} from ${record.channelId}:`,
            error?.message || error
          );
          disconnectFailed.push(`<@${userId}>`);
          continue;
        }
      }
    }

    rejected.push(`<@${userId}>`);
  }

  if (
    missingOverwritePermissions &&
    !rejected.length &&
    !disconnectFailed.length &&
    skipped.every((entry) => entry.includes('missing Manage Permissions'))
  ) {
    await interaction.editReply({
      content:
        'I am missing permissions to reject users from this voice channel (check **Manage Permissions**).'
    });
    return true;
  }

  const lines = [];
  if (rejected.length) lines.push(`Rejected ${rejected.join(', ')} from this voice channel.`);
  if (disconnectFailed.length) {
    lines.push(
      `Denied access for ${disconnectFailed.join(', ')}, but could not disconnect them (missing Move Members permission).`
    );
  }
  if (skipped.length) lines.push(`Skipped: ${skipped.join('; ')}`);

  await interaction.editReply({
    content: lines.length ? lines.join('\n') : 'No users were selected.'
  });
  if (rejected.length || disconnectFailed.length) {
    void logTempVcEvent(interaction.guild, {
      type: 'reject',
      channelId: record.channelId,
      channelName: channel.name,
      actorId: interaction.user.id,
      targets: rejected,
      disconnectFailed
    });
  }
  return true;
}

/**
 * Routes `tempvc:*` button, user-select, and modal interactions.
 * Returns `true` when the interaction belongs to Temp VC, `false` otherwise.
 */
async function handleTempVcInteraction(interaction) {
  const parsed = parseCustomId(interaction);
  if (!parsed) return false;

  const { kind, action, channelId } = parsed;
  const record = await getTempVc(channelId);
  let channel = null;
  let channelMissing = false;

  if (record) {
    channel = interaction.guild?.channels?.cache?.get(channelId) || null;
    if (!channel && typeof interaction.guild?.channels?.fetch === 'function') {
      try {
        channel = (await interaction.guild.channels.fetch(channelId)) || null;
        if (!channel) channelMissing = true;
      } catch (error) {
        if (error?.code === 10003) channelMissing = true;
      }
    } else if (!channel && interaction.guild?.channels) {
      channelMissing = true;
    }
  }

  if (record && !channel && channelMissing) {
    await evictStaleTempVc(channelId);
  }

  if (!record || !channel) {
    await interaction.reply({
      content: 'This temporary voice channel is no longer active.',
      ephemeral: true
    });
    return true;
  }

  if (!canManageTempVc(interaction, record)) {
    await interaction.reply({
      content: 'Only the room owner or a server admin can manage this voice channel.',
      ephemeral: true
    });
    return true;
  }

  if (kind === 'button') return handleButton(interaction, action, channel, record);
  if (kind === 'modal') return handleModal(interaction, action, channel, record);
  if (kind === 'select') {
    if (action === 'permit') return handlePermitSelect(interaction, channel, record);
    if (action === 'reject') return handleRejectSelect(interaction, channel, record);
  }

  return false;
}

module.exports = {
  buildPanelPayload,
  handleTempVcInteraction,
  checkRenameAllowance,
  recordRename,
  clearRenameHistory
};
