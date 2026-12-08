/**
 * In-VC Components V2 control panel builder, interaction router, and rename
 * rate-limit guard for temporary voice channels.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  OverwriteType,
  Routes,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder
} = require('discord.js');
const { getTempVc, saveTempVc, removeTempVc } = require('../../data/tempVoice');
const { MAX_CHANNEL_NAME_LENGTH, sanitizeChannelName } = require('./naming');
const { PRESET_ORDER, TEMP_VC_PRESETS, getPreset } = require('./hubs');
const {
  applyGhostState,
  applyLockState,
  applyOwnerTransferOverwrites,
  canClaimTempVc,
  canManageTempVc,
  canRejectTarget,
  canTransferTarget
} = require('./permissions');
const { logTempVcEvent } = require('./logger');
const E = require('../../emoji');

const RENAME_LIMIT = 2;
const RENAME_WINDOW_MS = 10 * 60 * 1000;
const MAX_VOICE_STATUS_LENGTH = 500;
const INVITE_MAX_AGE_SECONDS = 3600;
const PANEL_FOOTER =
  'Only the room owner or server admins can manage this room. Use Claim if the owner leaves.';

const ACCENT_COLORS = {
  open: 0x5865f2,
  locked: 0xf1c40f,
  ghosted: 0x99aab5
};

const BUTTON_ACTIONS = new Set([
  'rename',
  'limit',
  'status',
  'lock',
  'ghost',
  'permit',
  'reject',
  'invite',
  'transfer',
  'claim'
]);
const MODAL_ACTIONS = new Set(['rename', 'limit', 'status']);
const USER_SELECT_ACTIONS = new Set(['permit', 'reject', 'invite', 'transfer']);
const STRING_SELECT_ACTIONS = new Set(['preset']);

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

function sanitizeVoiceStatus(rawStatus) {
  if (typeof rawStatus !== 'string') return '';
  return rawStatus.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_VOICE_STATUS_LENGTH).trim();
}

function clipText(text, max = 120) {
  const str = String(text);
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

function resolveAccentColor(record) {
  if (record?.hidden) return ACCENT_COLORS.ghosted;
  if (record?.locked) return ACCENT_COLORS.locked;
  return ACCENT_COLORS.open;
}

/**
 * Builds the in-VC Discord Components V2 Container control panel payload.
 */
function buildPanelPayload(channel, record) {
  const channelName = channel?.name || 'Temp VC';
  const userLimit = channel?.userLimit ? String(channel.userLimit) : 'Unlimited';
  const accessText = record.locked ? `${E.offline} Locked` : `${E.online} Unlocked`;
  const visibilityText = record.hidden ? `${E.offline} Ghosted` : `${E.online} Visible`;
  const statusText = record.voiceStatus ? clipText(record.voiceStatus, 120) : 'None';

  const roomRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tempvc:rename:${record.channelId}`)
      .setLabel('Rename')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:limit:${record.channelId}`)
      .setLabel('Limit')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:status:${record.channelId}`)
      .setLabel('Status')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:lock:${record.channelId}`)
      .setLabel(record.locked ? 'Unlock' : 'Lock')
      .setStyle(record.locked ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:ghost:${record.channelId}`)
      .setLabel(record.hidden ? 'Unhide' : 'Ghost')
      .setStyle(record.hidden ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );

  const accessRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`tempvc:permit:${record.channelId}`)
      .setLabel('Permit')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`tempvc:reject:${record.channelId}`)
      .setLabel('Reject')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`tempvc:invite:${record.channelId}`)
      .setLabel('Invite')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`tempvc:transfer:${record.channelId}`)
      .setLabel('Transfer')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`tempvc:claim:${record.channelId}`)
      .setLabel('Claim')
      .setStyle(ButtonStyle.Secondary)
  );

  const presetMenu = new StringSelectMenuBuilder()
    .setCustomId(`tempvc:select:preset:${record.channelId}`)
    .setPlaceholder('Quick limit template (Duo / Trio / Squad / Unlimited)')
    .addOptions(
      PRESET_ORDER.map((presetId) => {
        const preset = TEMP_VC_PRESETS[presetId];
        const label = preset.userLimit ? `${preset.label} (${preset.userLimit})` : preset.label;
        return new StringSelectMenuOptionBuilder()
          .setLabel(label)
          .setDescription(preset.description)
          .setValue(preset.id);
      })
    );

  const presetRow = new ActionRowBuilder().addComponents(presetMenu);

  const container = new ContainerBuilder()
    .setAccentColor(resolveAccentColor(record))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `### ${E.channel} Temp VC Controls — **${channelName}**`
      ),
      new TextDisplayBuilder().setContent(
        [
          `${E.crown} **Owner:** <@${record.ownerId}>  •  **Access:** ${accessText}  •  **Visibility:** ${visibilityText}`,
          `${E.settings} **User Limit:** ${userLimit}  •  ${E.info} **Status:** ${statusText}`
        ].join('\n')
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(roomRow, accessRow, presetRow)
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small)
    )
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${PANEL_FOOTER}`));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2
  };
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
    if (
      parts.length === 4 &&
      parts[1] === 'select' &&
      USER_SELECT_ACTIONS.has(parts[2]) &&
      parts[3]
    ) {
      return { kind: 'select', action: parts[2], channelId: parts[3] };
    }
    return null;
  }

  if (interaction.isStringSelectMenu?.()) {
    if (
      parts.length === 4 &&
      parts[1] === 'select' &&
      STRING_SELECT_ACTIONS.has(parts[2]) &&
      parts[3]
    ) {
      return { kind: 'stringSelect', action: parts[2], channelId: parts[3] };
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

function buildTextInputModal({
  customId,
  title,
  inputId,
  label,
  value,
  maxLength,
  required = true,
  placeholder = null
}) {
  const input = new TextInputBuilder()
    .setCustomId(inputId)
    .setLabel(label)
    .setStyle(TextInputStyle.Short)
    .setMaxLength(maxLength)
    .setRequired(required);

  if (required) {
    input.setMinLength(1);
  }
  if (placeholder) {
    input.setPlaceholder(placeholder);
  }
  if (typeof value === 'string' && value.length > 0) {
    input.setValue(value.slice(0, maxLength));
  }

  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

async function replyUserSelect({ interaction, customId, placeholder, prompt, maxValues = 5 }) {
  const select = new UserSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(placeholder)
    .setMinValues(1)
    .setMaxValues(maxValues);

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

async function applyChannelVoiceStatus(channel, interaction, status) {
  if (typeof channel?.setStatus === 'function') {
    await channel.setStatus(status);
    return;
  }
  const rest = channel?.client?.rest || interaction?.client?.rest;
  if (!rest || typeof rest.put !== 'function') {
    throw new Error('Discord REST client is unavailable for voice status updates.');
  }
  await rest.put(Routes.channelVoiceStatus(channel.id), { body: { status } });
}

async function resolveGuildMember(guild, userId) {
  if (!guild?.members) return null;
  return (
    guild.members.cache?.get(userId) ||
    (await guild.members.fetch?.(userId).catch(() => null)) ||
    null
  );
}

async function handleClaimButton(interaction, channel, record) {
  const check = canClaimTempVc(interaction, channel, record);
  if (!check.ok) {
    await interaction.reply({ content: check.reason, ephemeral: true });
    return true;
  }

  await interaction.deferUpdate();
  const previousOwnerId = record.ownerId;
  const newOwnerId = interaction.user.id;
  const botUserId = interaction.client?.user?.id || null;

  try {
    await applyOwnerTransferOverwrites(channel, newOwnerId, botUserId);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      record.channelId,
      (content) => interaction.followUp({ content, ephemeral: true }),
      'I am missing permissions to transfer ownership of this voice channel (check **Manage Permissions**).'
    );
    if (handled) return true;
    throw error;
  }

  const updated = await saveTempVc({ ...record, ownerId: newOwnerId });
  await interaction.editReply(buildPanelPayload(channel, updated));
  await interaction.followUp({
    content: `${E.crown} You claimed ownership of **${channel.name || 'this voice channel'}**.`,
    ephemeral: true
  });
  void logTempVcEvent(interaction.guild, {
    type: 'claim',
    channelId: record.channelId,
    channelName: channel.name,
    previousOwnerId,
    newOwnerId
  });
  return true;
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

  if (action === 'status') {
    await interaction.showModal(
      buildTextInputModal({
        customId: `tempvc:modal:status:${channelId}`,
        title: 'Set Voice Channel Status',
        inputId: 'status',
        label: 'Voice Status (leave blank to clear)',
        value: record.voiceStatus || '',
        maxLength: MAX_VOICE_STATUS_LENGTH,
        required: false,
        placeholder: 'e.g. Chill gaming, Studying, Ranked Duo...'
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

  if (action === 'ghost') {
    await interaction.deferUpdate();
    const nextHidden = !record.hidden;
    try {
      await applyGhostState(channel, record, nextHidden, interaction.client?.user?.id || null);
    } catch (error) {
      const handled = await handleDiscordActionError(
        error,
        channelId,
        (content) => interaction.followUp({ content, ephemeral: true }),
        'I am missing permissions to hide or unhide this voice channel (check **Manage Channels** and **Manage Permissions**).'
      );
      if (handled) return true;
      throw error;
    }
    const updated = await saveTempVc({ ...record, hidden: nextHidden });
    await interaction.editReply(buildPanelPayload(channel, updated));
    void logTempVcEvent(interaction.guild, {
      type: 'ghost',
      channelId,
      channelName: channel.name,
      actorId: interaction.user.id,
      hidden: nextHidden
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

  if (action === 'invite') {
    await replyUserSelect({
      interaction,
      customId: `tempvc:select:invite:${channelId}`,
      placeholder: 'Select up to 5 users to invite',
      prompt: 'Select the user(s) to permit and DM an invite link to this voice channel:'
    });
    return true;
  }

  if (action === 'transfer') {
    await replyUserSelect({
      interaction,
      customId: `tempvc:select:transfer:${channelId}`,
      placeholder: 'Select a new room owner',
      prompt: 'Select the member to transfer ownership of this voice channel to:',
      maxValues: 1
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

async function handleStatusModal(interaction, channel, record) {
  const { channelId } = record;
  const cleanStatus = sanitizeVoiceStatus(interaction.fields.getTextInputValue('status'));

  await interaction.deferReply({ ephemeral: true });

  try {
    await applyChannelVoiceStatus(channel, interaction, cleanStatus);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      channelId,
      (content) => interaction.editReply({ content }),
      'I am missing the **Set Voice Channel Status** permission for this voice channel.'
    );
    if (handled) return true;
    throw error;
  }

  const updated = await saveTempVc({ ...record, voiceStatus: cleanStatus || null });
  await refreshPanelMessage(channel, updated);

  await interaction.editReply({
    content: cleanStatus
      ? `Voice status updated to **${cleanStatus}**.`
      : 'Voice status cleared.'
  });
  void logTempVcEvent(interaction.guild, {
    type: 'status',
    channelId,
    channelName: channel.name,
    actorId: interaction.user.id,
    status: cleanStatus || null
  });
  return true;
}

async function handleModal(interaction, action, channel, record) {
  if (action === 'rename') return handleRenameModal(interaction, channel, record);
  if (action === 'limit') return handleLimitModal(interaction, channel, record);
  if (action === 'status') return handleStatusModal(interaction, channel, record);
  return false;
}

async function handlePresetSelect(interaction, channel, record) {
  const preset = getPreset(interaction.values?.[0]);
  if (!preset) {
    await interaction.reply({ content: 'Unknown room template.', ephemeral: true });
    return true;
  }

  await interaction.deferUpdate();

  let updatedChannel;
  try {
    updatedChannel = await channel.setUserLimit(preset.userLimit);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      record.channelId,
      (content) => interaction.followUp({ content, ephemeral: true }),
      'I am missing permissions to update the user limit (check **Manage Channels**).'
    );
    if (handled) return true;
    throw error;
  }

  const viewChannel = withChannelMetadata(channel, updatedChannel, { userLimit: preset.userLimit });
  await interaction.editReply(buildPanelPayload(viewChannel, record));
  await interaction.followUp({
    content: preset.userLimit
      ? `Applied **${preset.label}** template (user limit set to **${preset.userLimit}**).`
      : 'Applied **Unlimited** template (user limit removed).',
    ephemeral: true
  });
  void logTempVcEvent(interaction.guild, {
    type: 'limit',
    channelId: record.channelId,
    channelName: channel.name,
    actorId: interaction.user.id,
    limit: preset.userLimit,
    preset: preset.label
  });
  return true;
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
        { ViewChannel: true, Connect: true },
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
    const member = await resolveGuildMember(interaction.guild, userId);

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

    if (
      member.voice?.channelId === record.channelId &&
      typeof member.voice.disconnect === 'function'
    ) {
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

async function handleInviteSelect(interaction, channel, record) {
  await interaction.deferReply({ ephemeral: true });

  const selectedIds = interaction.values || [];
  if (!selectedIds.length) {
    await interaction.editReply({ content: 'No users were selected.' });
    return true;
  }

  let invite;
  try {
    invite = await channel.createInvite({
      maxAge: INVITE_MAX_AGE_SECONDS,
      maxUses: Math.max(selectedIds.length + 2, 5),
      unique: true,
      reason: `Temp VC invite by ${interaction.user.id}`
    });
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      record.channelId,
      (content) => interaction.editReply({ content }),
      'I am missing the **Create Invite** permission for this voice channel.'
    );
    if (handled) return true;
    throw error;
  }

  const inviteUrl = invite?.url || (invite?.code ? `https://discord.gg/${invite.code}` : null);
  const invited = [];
  const dmClosed = [];
  const skipped = [];
  let missingOverwritePermissions = false;

  for (const userId of selectedIds) {
    const member = await resolveGuildMember(interaction.guild, userId);
    if (!member) {
      skipped.push(`<@${userId}> (member not found in this server)`);
      continue;
    }
    if (member.user?.bot) {
      skipped.push(`<@${userId}> (cannot invite bots)`);
      continue;
    }

    try {
      await channel.permissionOverwrites.edit(
        userId,
        { ViewChannel: true, Connect: true },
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

    const dmSender =
      typeof member.send === 'function'
        ? (payload) => member.send(payload)
        : typeof member.user?.send === 'function'
          ? (payload) => member.user.send(payload)
          : null;

    if (dmSender && inviteUrl) {
      try {
        await dmSender({
          content: `${E.channel} <@${interaction.user.id}> invited you to join **${channel.name || 'a voice channel'}** in **${interaction.guild?.name || 'this server'}**:\n${inviteUrl}`
        });
        invited.push(`<@${userId}>`);
      } catch {
        dmClosed.push(`<@${userId}>`);
      }
    } else {
      dmClosed.push(`<@${userId}>`);
    }
  }

  if (missingOverwritePermissions && !invited.length && !dmClosed.length) {
    await interaction.editReply({
      content:
        'I am missing permissions to permit invited users in this voice channel (check **Manage Permissions**).'
    });
    return true;
  }

  const lines = [];
  if (invited.length) {
    lines.push(`Permitted and sent a DM invite to ${invited.join(', ')}.`);
  }
  if (dmClosed.length) {
    lines.push(
      `Permitted ${dmClosed.join(', ')}, but could not DM them (DMs closed). Share this invite link directly:\n${inviteUrl || 'Invite link unavailable'}`
    );
  }
  if (skipped.length) {
    lines.push(`Skipped: ${skipped.join('; ')}`);
  }

  await interaction.editReply({
    content: lines.length ? lines.join('\n') : 'No users were invited.'
  });

  if (invited.length || dmClosed.length) {
    void logTempVcEvent(interaction.guild, {
      type: 'invite',
      channelId: record.channelId,
      channelName: channel.name,
      actorId: interaction.user.id,
      targets: invited.length ? invited : dmClosed,
      dmClosed: invited.length ? dmClosed : []
    });
  }
  return true;
}

async function handleTransferSelect(interaction, channel, record) {
  await interaction.deferReply({ ephemeral: true });

  const targetId = interaction.values?.[0];
  if (!targetId) {
    await interaction.editReply({ content: 'No member was selected.' });
    return true;
  }

  const botUserId = interaction.client?.user?.id || null;
  const targetMember = await resolveGuildMember(interaction.guild, targetId);
  const check = canTransferTarget(interaction.user.id, targetMember, record, botUserId);
  if (!check.ok) {
    await interaction.editReply({ content: check.reason });
    return true;
  }

  try {
    await applyOwnerTransferOverwrites(channel, targetId, botUserId);
  } catch (error) {
    const handled = await handleDiscordActionError(
      error,
      record.channelId,
      (content) => interaction.editReply({ content }),
      'I am missing permissions to transfer ownership of this voice channel (check **Manage Permissions**).'
    );
    if (handled) return true;
    throw error;
  }

  const previousOwnerId = record.ownerId;
  const updated = await saveTempVc({ ...record, ownerId: targetId });
  await refreshPanelMessage(channel, updated);

  await interaction.editReply({
    content: `${E.crown} Transferred ownership of **${channel.name || 'this voice channel'}** to <@${targetId}>.`
  });
  void logTempVcEvent(interaction.guild, {
    type: 'transfer',
    channelId: record.channelId,
    channelName: channel.name,
    actorId: interaction.user.id,
    previousOwnerId,
    newOwnerId: targetId
  });
  return true;
}

/**
 * Routes `tempvc:*` button, user-select, string-select, and modal interactions.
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

  if (kind === 'button' && action === 'claim') {
    return handleClaimButton(interaction, channel, record);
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
  if (kind === 'stringSelect') {
    if (action === 'preset') return handlePresetSelect(interaction, channel, record);
  }
  if (kind === 'select') {
    if (action === 'permit') return handlePermitSelect(interaction, channel, record);
    if (action === 'reject') return handleRejectSelect(interaction, channel, record);
    if (action === 'invite') return handleInviteSelect(interaction, channel, record);
    if (action === 'transfer') return handleTransferSelect(interaction, channel, record);
  }

  return false;
}

module.exports = {
  MAX_VOICE_STATUS_LENGTH,
  buildPanelPayload,
  handleTempVcInteraction,
  checkRenameAllowance,
  recordRename,
  clearRenameHistory,
  sanitizeVoiceStatus
};
