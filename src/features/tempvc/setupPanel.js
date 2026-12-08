/**
 * Interactive Discord Components V2 Container setup panel opened by `/tempvc setup`.
 *
 * Replaces multi-subcommand CLI management with a single admin control center:
 * status + active rooms overview, trigger VC (hub) binding, Auto Setup,
 * 1-click Duo/Trio/Squad trigger VC creation, category/log selects, and
 * Name Template & Default User Limit modal.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { listGuildTempVcs } = require('../../data/tempVoice');
const { parseSetting } = require('../../data/settings');
const { hasManageGuild } = require('../../utils/permissions');
const { DEFAULT_NAME_TEMPLATE } = require('./naming');
const {
  createPresetTriggerHubs,
  formatHubSummary,
  getConfiguredHubs,
  getPreset,
  removeHub,
  upsertHub
} = require('./hubs');
const E = require('../../emoji');

const REQUIRED_BOT_PERMISSIONS = [
  { flag: PermissionFlagsBits.ManageChannels, label: 'Manage Channels' },
  { flag: PermissionFlagsBits.MoveMembers, label: 'Move Members' },
  { flag: PermissionFlagsBits.ManageRoles, label: 'Manage Roles (Permissions)' }
];

const SETUP_PREFIX = 'tempvc-setup:';

function button(customId, label, style, emoji) {
  const built = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function flagsFor(ephemeral) {
  return ephemeral
    ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    : MessageFlags.IsComponentsV2;
}

function findMissingBotPermissions(guild, category = null) {
  const botUserId = guild?.client?.user?.id || guild?.members?.me?.id || null;
  const me = guild?.members?.me || (botUserId ? guild?.members?.cache?.get?.(botUserId) : null);
  const permissions =
    category && me && typeof category.permissionsFor === 'function'
      ? category.permissionsFor(me) ?? me.permissions
      : me?.permissions;
  return REQUIRED_BOT_PERMISSIONS.filter((perm) => !permissions?.has(perm.flag)).map(
    (perm) => perm.label
  );
}

function clipLines(lines, max = 900) {
  let output = '';
  for (let i = 0; i < lines.length; i += 1) {
    const suffix = i < lines.length - 1 ? `\n…and ${lines.length - i} more` : '';
    const candidate = output ? `${output}\n${lines[i]}` : lines[i];
    if (candidate.length + suffix.length > max) {
      return output ? `${output}\n…and ${lines.length - i} more` : lines[i].slice(0, max);
    }
    output = candidate;
  }
  return output;
}

function formatActiveRooms(active) {
  if (!active?.length) return 'None';
  const lines = active.map((vc) => {
    const tags = [vc.locked ? 'Locked' : 'Unlocked'];
    if (vc.hidden) tags.push('Ghosted');
    return `• <#${vc.channelId}> — <@${vc.ownerId}> (${tags.join(', ')})`;
  });
  return clipLines(lines, 700);
}

function formatConfiguredHubsBlock(settings) {
  const hubs = getConfiguredHubs(settings);
  if (!hubs.length) return 'Not set — pick a voice channel below or click **Auto Setup**.';
  return clipLines(
    hubs.map((hub) => {
      const cat = hub.categoryId ? ` → <#${hub.categoryId}>` : '';
      return `• ${formatHubSummary(hub)}${cat}`;
    }),
    700
  );
}

/**
 * Builds the main `/tempvc setup` Components V2 Container payload.
 */
function buildTempVcSetupPayload(settings, activeVcs = [], { ephemeral = false } = {}) {
  const enabled = Boolean(settings.tempVcEnabled);
  const template = settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE;
  const limitLabel = settings.tempVcDefaultUserLimit ? String(settings.tempVcDefaultUserLimit) : 'Unlimited';
  const categoryLabel = settings.tempVcCategoryId
    ? `<#${settings.tempVcCategoryId}>`
    : 'Inherit hub category';
  const logLabel = settings.tempVcLogChannelId ? `<#${settings.tempVcLogChannelId}>` : 'Not set';
  const hubs = getConfiguredHubs(settings);

  const hubSelectRow = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('tempvc-setup:hub')
      .setPlaceholder('Bind an existing voice channel as a Trigger VC')
      .addChannelTypes(ChannelType.GuildVoice)
      .setMinValues(1)
      .setMaxValues(1)
  );

  const categorySelectRow = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('tempvc-setup:category')
      .setPlaceholder('Select default spawn category for new temp VCs')
      .addChannelTypes(ChannelType.GuildCategory)
      .setMinValues(1)
      .setMaxValues(1)
  );

  const logSelectRow = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('tempvc-setup:log')
      .setPlaceholder('Select text channel for Temp VC activity logs')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1)
  );

  const primaryActionsRow = new ActionRowBuilder().addComponents(
    button(
      'tempvc-setup:toggle',
      enabled ? 'Disable' : 'Enable',
      enabled ? ButtonStyle.Danger : ButtonStyle.Success,
      enabled ? E.pause : E.play
    ),
    button('tempvc-setup:auto-setup', 'Auto Setup', ButtonStyle.Primary, E.add),
    button('tempvc-setup:presets', '+ Duo/Trio/Squad', ButtonStyle.Success, E.channel),
    button('tempvc-setup:edit', 'Name & Limit', ButtonStyle.Secondary, E.settings),
    button('tempvc-setup:hubs', 'Manage Hubs', ButtonStyle.Secondary, E.info)
  );

  const secondaryActionsRow = new ActionRowBuilder().addComponents(
    button('tempvc-setup:clear-category', 'Clear Category', ButtonStyle.Secondary, E.trash),
    button('tempvc-setup:clear-log', 'Clear Log', ButtonStyle.Secondary, E.trash),
    button('tempvc-setup:refresh', 'Refresh', ButtonStyle.Secondary, E.refresh),
    button('tempvc-setup:close', 'Close', ButtonStyle.Danger, E.close)
  );

  const container = new ContainerBuilder()
    .setAccentColor(enabled ? 0x57f287 : 0x95a5a6)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ${E.channel} Temp VC Setup`),
      new TextDisplayBuilder().setContent(
        [
          `${enabled ? E.online : E.offline} **Status:** ${enabled ? 'Enabled' : 'Disabled'}  •  ${E.settings} **Category:** ${categoryLabel}  •  ${E.info} **Logs:** ${logLabel}`,
          `**Name Template:** \`${template}\`  •  **Default Limit:** ${limitLabel}`,
          '',
          `**Trigger VCs (${hubs.length}):**\n${formatConfiguredHubsBlock(settings)}`,
          '',
          `**Active Temp VCs (${activeVcs.length}):**\n${formatActiveRooms(activeVcs)}`
        ].join('\n')
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(
      hubSelectRow,
      categorySelectRow,
      logSelectRow,
      primaryActionsRow,
      secondaryActionsRow
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small)
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '-# Only members with Manage Server can configure Temp VC.'
      )
    );

  return {
    components: [container],
    flags: flagsFor(ephemeral)
  };
}

/**
 * Builds the Trigger VCs / Hubs management sub-view inside a Components V2 Container.
 */
function buildTempVcHubsSetupPayload(settings, { ephemeral = false } = {}) {
  const hubs = getConfiguredHubs(settings);

  const rows = [];
  if (hubs.length > 0) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('tempvc-setup:hub-remove')
          .setPlaceholder('Select a trigger VC to unlink')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            hubs.slice(0, 25).map((hub) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(
                  `${hub.preset !== 'custom' ? `[${hub.preset.toUpperCase()}] ` : ''}${hub.nameTemplate}`.slice(
                    0,
                    100
                  )
                )
                .setDescription(
                  `Channel ID: ${hub.channelId} · Limit: ${hub.userLimit || 'Unlimited'}`
                )
                .setValue(hub.channelId)
            )
          )
      )
    );
  }

  rows.push(
    new ActionRowBuilder().addComponents(
      button('tempvc-setup:hub-create:duo', '+ Duo (2)', ButtonStyle.Success, E.add),
      button('tempvc-setup:hub-create:trio', '+ Trio (3)', ButtonStyle.Success, E.add),
      button('tempvc-setup:hub-create:squad', '+ Squad (4)', ButtonStyle.Success, E.add),
      button('tempvc-setup:hub-create:all', '+ All 3', ButtonStyle.Primary, E.channel),
      button('tempvc-setup:home', 'Back', ButtonStyle.Secondary, E.back)
    )
  );

  const container = new ContainerBuilder()
    .setAccentColor(0x5865f2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ${E.channel} Temp VC Trigger Channels (${hubs.length})`),
      new TextDisplayBuilder().setContent(
        [
          'Create **Join Duo**, **Join Trio**, or **Join Squad** trigger VCs, or unlink existing ones.',
          '',
          formatConfiguredHubsBlock(settings)
        ].join('\n')
      )
    )
    .addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
    )
    .addActionRowComponents(...rows);

  return {
    components: [container],
    flags: flagsFor(ephemeral)
  };
}

function buildClosedSetupPayload() {
  return {
    components: [
      new ContainerBuilder()
        .setAccentColor(0x95a5a6)
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`${E.check} Temp VC setup panel closed.`)
        )
    ],
    flags: MessageFlags.IsComponentsV2
  };
}

function buildEditModal(settings) {
  const template = String(settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE).slice(0, 100);
  const userLimit = String(settings.tempVcDefaultUserLimit ?? 0);

  return new ModalBuilder()
    .setCustomId('tempvc-setup:modal')
    .setTitle('Temp VC Name & Default Limit')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('name_template')
          .setLabel('Name template ({user}, {username})')
          .setPlaceholder(DEFAULT_NAME_TEMPLATE)
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(100)
          .setValue(template)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('user_limit')
          .setLabel('Default user limit (0 = unlimited, 1-99)')
          .setPlaceholder('0')
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(2)
          .setValue(userLimit)
          .setRequired(true)
      )
    );
}

async function sendNotice(interaction, content) {
  const payload = { content, ephemeral: true };
  if (interaction.deferred || interaction.replied) {
    await interaction.followUp(payload);
  } else {
    await interaction.reply(payload);
  }
}

async function refreshMainView(interaction) {
  const [settings, active] = await Promise.all([
    getGuildSettings(interaction.guildId),
    listGuildTempVcs(interaction.guildId)
  ]);
  const payload = buildTempVcSetupPayload(settings, active);
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload);
  } else {
    await interaction.update(payload);
  }
}

async function refreshHubsView(interaction) {
  const settings = await getGuildSettings(interaction.guildId);
  const payload = buildTempVcHubsSetupPayload(settings);
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload);
  } else {
    await interaction.update(payload);
  }
}

async function runAutoSetup(interaction, settings) {
  const configuredCategory = settings.tempVcCategoryId
    ? interaction.guild?.channels?.cache?.get?.(settings.tempVcCategoryId) || null
    : null;
  const missing = findMissingBotPermissions(interaction.guild, configuredCategory);
  if (missing.length) {
    await sendNotice(
      interaction,
      `${E.warning} I need the following permission(s) to auto-setup Temp VC: ${missing.join(', ')}.`
    );
    return;
  }

  let targetCategoryId = settings.tempVcCategoryId || null;
  let createdCategory = null;

  try {
    if (!targetCategoryId) {
      createdCategory = await interaction.guild.channels.create({
        name: 'Temp Voice',
        type: ChannelType.GuildCategory,
        reason: 'Temp VC auto setup'
      });
      targetCategoryId = createdCategory.id;
    }

    const createdHub = await interaction.guild.channels.create({
      name: 'Join to Create',
      type: ChannelType.GuildVoice,
      parent: targetCategoryId,
      reason: 'Temp VC auto setup'
    });

    const { hubs, primaryHubChannelId } = upsertHub(settings, {
      channelId: createdHub.id,
      categoryId: targetCategoryId,
      nameTemplate: settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE,
      userLimit: settings.tempVcDefaultUserLimit ?? 0,
      preset: 'custom'
    });

    await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubs);
    await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubChannelId);
    await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', targetCategoryId);
    await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

    await sendNotice(
      interaction,
      `${E.check} Created trigger VC <#${createdHub.id}> in <#${targetCategoryId}> and enabled Temp VC.`
    );
  } catch (error) {
    if (createdCategory) {
      await createdCategory.delete?.('Rollback failed Temp VC auto setup').catch(() => {});
    }
    await sendNotice(
      interaction,
      `${E.warning} Auto Setup failed (${error?.message || 'missing permissions'}).`
    );
  }
}

async function runCreatePresets(interaction, settings, presetKey = 'all') {
  const configuredCategory = settings.tempVcCategoryId
    ? interaction.guild?.channels?.cache?.get?.(settings.tempVcCategoryId) || null
    : null;
  const missing = findMissingBotPermissions(interaction.guild, configuredCategory);
  if (missing.length) {
    await sendNotice(
      interaction,
      `${E.warning} I need the following permission(s) to create trigger VCs: ${missing.join(', ')}.`
    );
    return;
  }

  if (presetKey === 'all') {
    try {
      const result = await createPresetTriggerHubs({
        guild: interaction.guild,
        settings,
        reason: 'Temp VC Duo/Trio/Squad trigger VCs'
      });

      if (result.created.length) {
        await updateGuildSetting(interaction.guildId, 'tempVcHubs', result.hubs);
        await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', result.primaryHubChannelId);
        if (!settings.tempVcCategoryId && result.categoryId) {
          await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', result.categoryId);
        }
        await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);
        await sendNotice(
          interaction,
          `${E.check} Created trigger VCs: ${result.created.map((h) => `<#${h.channelId}>`).join(', ')}.`
        );
      } else {
        await sendNotice(
          interaction,
          `${E.info} Duo, Trio, and Squad trigger VCs are already configured.`
        );
      }
    } catch (error) {
      await sendNotice(
        interaction,
        `${E.warning} Failed to create Duo/Trio/Squad trigger VCs (${error?.message || 'missing permissions'}).`
      );
    }
    return;
  }

  const preset = getPreset(presetKey);
  if (!preset) {
    await sendNotice(interaction, `${E.warning} Unknown trigger VC preset.`);
    return;
  }

  let parentId = settings.tempVcCategoryId || null;
  let createdCategory = null;
  try {
    if (!parentId) {
      createdCategory = await interaction.guild.channels.create({
        name: 'Temp Voice',
        type: ChannelType.GuildCategory,
        reason: `Temp VC ${preset.label} trigger setup`
      });
      parentId = createdCategory.id;
    }

    const createdHub = await interaction.guild.channels.create({
      name: preset.defaultHubName,
      type: ChannelType.GuildVoice,
      parent: parentId,
      reason: `Temp VC ${preset.label} trigger setup`
    });

    const { hubs, primaryHubChannelId } = upsertHub(settings, {
      channelId: createdHub.id,
      categoryId: parentId,
      nameTemplate: preset.defaultNameTemplate,
      userLimit: preset.userLimit,
      preset: preset.id
    });

    await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubs);
    await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubChannelId);
    if (!settings.tempVcCategoryId && parentId) {
      await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', parentId);
    }
    await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);

    await sendNotice(
      interaction,
      `${E.check} Created **${preset.label}** trigger VC <#${createdHub.id}> (limit: **${preset.userLimit}**).`
    );
  } catch (error) {
    if (createdCategory) {
      await createdCategory.delete?.('Rollback failed preset trigger creation').catch(() => {});
    }
    await sendNotice(
      interaction,
      `${E.warning} Failed to create **${preset.label}** trigger VC (${error?.message || 'missing permissions'}).`
    );
  }
}

async function handleSetupModal(interaction) {
  let nameTemplate;
  let userLimit;
  try {
    nameTemplate = parseSetting('tempVcNameTemplate', interaction.fields.getTextInputValue('name_template'));
    userLimit = parseSetting('tempVcDefaultUserLimit', interaction.fields.getTextInputValue('user_limit'));
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return true;
  }

  await updateGuildSetting(interaction.guildId, 'tempVcNameTemplate', nameTemplate);
  await updateGuildSetting(interaction.guildId, 'tempVcDefaultUserLimit', userLimit);

  if (interaction.isFromMessage?.()) {
    await refreshMainView(interaction);
  } else {
    await interaction.reply({ content: `${E.check} Saved Temp VC defaults.`, ephemeral: true });
  }
  return true;
}

/**
 * Routes all `tempvc-setup:*` button, select-menu, and modal interactions.
 * Returns `true` if handled, `false` otherwise.
 */
async function handleTempVcSetupInteraction(interaction) {
  const customId = interaction?.customId;
  if (typeof customId !== 'string' || !customId.startsWith(SETUP_PREFIX)) return false;

  const isSupported =
    interaction.isButton?.() ||
    interaction.isChannelSelectMenu?.() ||
    interaction.isStringSelectMenu?.() ||
    interaction.isModalSubmit?.();
  if (!isSupported) return false;

  if (!interaction.inGuild?.()) {
    await interaction.reply({
      content: 'Temp VC setup can only be used inside a server.',
      ephemeral: true
    });
    return true;
  }

  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return true;
  }

  if (interaction.isModalSubmit?.() && customId === 'tempvc-setup:modal') {
    return handleSetupModal(interaction);
  }

  const [, action, param] = customId.split(':');
  const settings = await getGuildSettings(interaction.guildId);

  if (action === 'edit') {
    await interaction.showModal(buildEditModal(settings));
    return true;
  }

  await interaction.deferUpdate();

  if (action === 'close') {
    await interaction.editReply(buildClosedSetupPayload());
    return true;
  }

  if (action === 'home' || action === 'refresh') {
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'hubs') {
    await refreshHubsView(interaction);
    return true;
  }

  if (action === 'hub-create') {
    await runCreatePresets(interaction, settings, param || 'all');
    await refreshHubsView(interaction);
    return true;
  }

  if (action === 'hub-remove' && interaction.isStringSelectMenu?.() && interaction.values?.[0]) {
    const { hubs, primaryHubChannelId } = removeHub(settings, interaction.values[0]);
    await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubs);
    await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubChannelId);
    if (hubs.length === 0) {
      await updateGuildSetting(interaction.guildId, 'tempVcEnabled', false);
    }
    await refreshHubsView(interaction);
    return true;
  }

  if (action === 'toggle') {
    const configuredHubs = getConfiguredHubs(settings);
    if (!settings.tempVcEnabled && configuredHubs.length === 0) {
      await sendNotice(
        interaction,
        'Bind a trigger voice channel first or click **Auto Setup** / **+ Duo/Trio/Squad**.'
      );
      await refreshMainView(interaction);
      return true;
    }
    await updateGuildSetting(interaction.guildId, 'tempVcEnabled', !settings.tempVcEnabled);
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'auto-setup') {
    await runAutoSetup(interaction, settings);
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'presets') {
    await runCreatePresets(interaction, settings, 'all');
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'hub' && interaction.isChannelSelectMenu?.() && interaction.values?.[0]) {
    const channelId = interaction.values[0];
    const selectedChannel = interaction.guild?.channels?.cache?.get?.(channelId) || null;
    try {
      const { hubs, primaryHubChannelId } = upsertHub(settings, {
        channelId,
        categoryId: settings.tempVcCategoryId ?? selectedChannel?.parentId ?? null,
        nameTemplate: settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE,
        userLimit: settings.tempVcDefaultUserLimit ?? 0,
        preset: 'custom'
      });
      await updateGuildSetting(interaction.guildId, 'tempVcHubs', hubs);
      await updateGuildSetting(interaction.guildId, 'tempVcHubChannelId', primaryHubChannelId);
      await updateGuildSetting(interaction.guildId, 'tempVcEnabled', true);
    } catch (error) {
      await sendNotice(interaction, `${E.warning} ${error.message}`);
    }
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'category' && interaction.isChannelSelectMenu?.() && interaction.values?.[0]) {
    await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', interaction.values[0]);
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'log' && interaction.isChannelSelectMenu?.() && interaction.values?.[0]) {
    await updateGuildSetting(interaction.guildId, 'tempVcLogChannelId', interaction.values[0]);
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'clear-category') {
    await updateGuildSetting(interaction.guildId, 'tempVcCategoryId', null);
    await refreshMainView(interaction);
    return true;
  }

  if (action === 'clear-log') {
    await updateGuildSetting(interaction.guildId, 'tempVcLogChannelId', null);
    await refreshMainView(interaction);
    return true;
  }

  await refreshMainView(interaction);
  return true;
}

module.exports = {
  buildTempVcSetupPayload,
  buildTempVcHubsSetupPayload,
  buildClosedSetupPayload,
  handleTempVcSetupInteraction
};
