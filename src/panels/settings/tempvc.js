/**
 * `/settings` -> Temp VC.
 *
 * Configures Join-to-Create temporary voice channels: multiple hubs
 * (including Duo / Trio / Squad templates), spawn category, activity log
 * channel, enabled state, room name template, and default user limit.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { parseSetting } = require('../../data/settings');
const {
  createPresetTriggerHubs,
  formatHubSummary,
  getConfiguredHubs,
  getPreset,
  removeHub,
  upsertHub
} = require('../../features/tempvc/hubs');
const { applyView } = require('../../utils/respond');
const E = require('../../emoji');

const DEFAULT_TEMPLATE = "{user}'s VC";

function button(customId, label, style, emoji) {
  const built = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function formatHubsField(settings) {
  const hubs = getConfiguredHubs(settings);
  if (!hubs.length) return 'Not set';
  if (hubs.length === 1 && hubs[0].preset === 'custom') {
    return `<#${hubs[0].channelId}>`;
  }
  return hubs.map(formatHubSummary).join('\n').slice(0, 1024);
}

function tempVcEmbed(settings) {
  const enabled = Boolean(settings.tempVcEnabled);
  const template = settings.tempVcNameTemplate || DEFAULT_TEMPLATE;
  const userLimit = settings.tempVcDefaultUserLimit ? String(settings.tempVcDefaultUserLimit) : 'Unlimited';
  const hubs = getConfiguredHubs(settings);

  return new EmbedBuilder()
    .setColor(enabled ? 0x57f287 : 0x95a5a6)
    .setTitle(`${E.channel} Temp VC`)
    .setDescription(
      'Members who join a configured hub voice channel get their own temporary room with owner controls.'
    )
    .addFields(
      {
        name: `${enabled ? E.online : E.offline} Status`,
        value: enabled ? 'Enabled' : 'Disabled',
        inline: true
      },
      {
        name: `${E.channel} ${hubs.length > 1 ? `Hub channels (${hubs.length})` : 'Hub channel'}`,
        value: formatHubsField(settings),
        inline: hubs.length <= 1
      },
      {
        name: `${E.settings} Spawn category`,
        value: settings.tempVcCategoryId ? `<#${settings.tempVcCategoryId}>` : 'Inherit hub category',
        inline: true
      },
      {
        name: 'Name template',
        value: template,
        inline: true
      },
      {
        name: 'Default user limit',
        value: userLimit,
        inline: true
      },
      {
        name: `${E.info} Log channel`,
        value: settings.tempVcLogChannelId ? `<#${settings.tempVcLogChannelId}>` : 'Not set',
        inline: true
      }
    );
}

/** Main Temp VC settings view. */
function tempVcView(settings) {
  const enabled = Boolean(settings.tempVcEnabled);

  return {
    embeds: [tempVcEmbed(settings)],
    components: [
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:tempvc:hub')
          .setPlaceholder('Add or select a Join-to-Create hub voice channel')
          .addChannelTypes(ChannelType.GuildVoice)
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:tempvc:category')
          .setPlaceholder('Select category for new temp VCs')
          .addChannelTypes(ChannelType.GuildCategory)
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:tempvc:log')
          .setPlaceholder('Select text channel for Temp VC logs')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        button(
          'settings:tempvc:toggle',
          enabled ? 'Disable' : 'Enable',
          enabled ? ButtonStyle.Danger : ButtonStyle.Success,
          enabled ? E.pause : E.play
        ),
        button('settings:tempvc:edit', 'Name & Limit', ButtonStyle.Secondary, E.settings),
        button('settings:tempvc:clear-category', 'Clear Category', ButtonStyle.Secondary, E.trash),
        button('settings:tempvc:clear-log', 'Clear Log', ButtonStyle.Secondary, E.trash),
        button('settings:home', 'Back', ButtonStyle.Secondary, E.back)
      ),
      new ActionRowBuilder().addComponents(
        button('settings:tempvc:hubs', 'Manage Hubs & Presets', ButtonStyle.Primary, E.channel)
      )
    ]
  };
}

/** Sub-view for managing multiple hubs and creating Duo / Trio / Squad preset hubs. */
function tempVcHubsView(settings) {
  const hubs = getConfiguredHubs(settings);
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${E.channel} Temp VC Hubs (${hubs.length})`)
    .setDescription(
      'Create quick **Duo**, **Trio**, or **Squad** Join-to-Create hubs or unlink existing ones.'
    )
    .addFields({
      name: 'Configured Hubs',
      value: hubs.length ? hubs.map((h) => `• ${formatHubSummary(h)}`).join('\n').slice(0, 1024) : 'None'
    });

  const components = [];

  if (hubs.length > 0) {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('settings:tempvc:hub-remove')
          .setPlaceholder('Select a hub to unlink')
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

  components.push(
    new ActionRowBuilder().addComponents(
      button('settings:tempvc:hub-create:duo', '+ Duo (2)', ButtonStyle.Success, E.add),
      button('settings:tempvc:hub-create:trio', '+ Trio (3)', ButtonStyle.Success, E.add),
      button('settings:tempvc:hub-create:squad', '+ Squad (4)', ButtonStyle.Success, E.add),
      button('settings:tempvc:hub-create:all', '+ All 3', ButtonStyle.Primary, E.channel),
      button('settings:tempvc', 'Back', ButtonStyle.Secondary, E.back)
    )
  );

  return { embeds: [embed], components };
}

function tempVcModal(settings) {
  const template = String(settings.tempVcNameTemplate || DEFAULT_TEMPLATE).slice(0, 100);
  const userLimit = String(settings.tempVcDefaultUserLimit ?? 0);

  return new ModalBuilder()
    .setCustomId('settings:tempvc:modal')
    .setTitle('Temp VC Name & Limit')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('name_template')
          .setLabel('Name template ({user}, {username})')
          .setPlaceholder(DEFAULT_TEMPLATE)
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

async function sendEphemeralNotice(interaction, content) {
  const notice = { content, ephemeral: true };
  if (interaction.deferred || interaction.replied) {
    await interaction.followUp(notice);
  } else {
    await interaction.reply(notice);
  }
}

async function handlePresetHubCreate(interaction, settings, presetKey) {
  if (!interaction.guild?.channels?.create) {
    await sendEphemeralNotice(interaction, `${E.warning} Unable to create trigger VC here.`);
    await applyView(interaction, tempVcHubsView(settings));
    return true;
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
        await sendEphemeralNotice(
          interaction,
          `${E.check} Created trigger VCs: ${result.created.map((h) => `<#${h.channelId}>`).join(', ')}.`
        );
      } else {
        await sendEphemeralNotice(
          interaction,
          `${E.info} Duo, Trio, and Squad trigger VCs are already configured.`
        );
      }
    } catch (error) {
      await sendEphemeralNotice(
        interaction,
        `${E.warning} Could not create Duo/Trio/Squad trigger VCs (${error?.message || 'missing permissions'}).`
      );
    }

    await applyView(interaction, tempVcHubsView(await getGuildSettings(interaction.guildId)));
    return true;
  }

  const preset = getPreset(presetKey);
  if (!preset) {
    await sendEphemeralNotice(interaction, `${E.warning} Unable to create preset hub channel here.`);
    await applyView(interaction, tempVcHubsView(settings));
    return true;
  }

  let parentId = settings.tempVcCategoryId || null;
  let createdCategory = null;
  try {
    if (!parentId) {
      createdCategory = await interaction.guild.channels.create({
        name: 'Temp Voice',
        type: ChannelType.GuildCategory,
        reason: `Temp VC ${preset.label} hub setup`
      });
      parentId = createdCategory.id;
    }

    const createdHub = await interaction.guild.channels.create({
      name: preset.defaultHubName,
      type: ChannelType.GuildVoice,
      parent: parentId,
      reason: `Temp VC ${preset.label} hub setup`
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

    await sendEphemeralNotice(
      interaction,
      `${E.check} Created **${preset.label}** hub <#${createdHub.id}> (limit: **${preset.userLimit}**).`
    );
  } catch (error) {
    if (createdCategory) {
      await createdCategory.delete?.('Rollback failed preset hub creation').catch(() => {});
    }
    await sendEphemeralNotice(
      interaction,
      `${E.warning} Could not create **${preset.label}** hub (${error?.message || 'missing permissions'}).`
    );
  }

  await applyView(interaction, tempVcHubsView(await getGuildSettings(interaction.guildId)));
  return true;
}

async function handleTempVcSection(interaction, action, rest = []) {
  const { guildId } = interaction;
  const settings = await getGuildSettings(guildId);

  if (!action) {
    await applyView(interaction, tempVcView(settings));
    return true;
  }

  if (action === 'hubs') {
    await applyView(interaction, tempVcHubsView(settings));
    return true;
  }

  if (action === 'hub-create') {
    return handlePresetHubCreate(interaction, settings, rest[0]);
  }

  if (action === 'hub-remove' && interaction.isStringSelectMenu() && interaction.values?.[0]) {
    const { hubs, primaryHubChannelId } = removeHub(settings, interaction.values[0]);
    await updateGuildSetting(guildId, 'tempVcHubs', hubs);
    await updateGuildSetting(guildId, 'tempVcHubChannelId', primaryHubChannelId);
    if (hubs.length === 0) {
      await updateGuildSetting(guildId, 'tempVcEnabled', false);
    }
    await applyView(interaction, tempVcHubsView(await getGuildSettings(guildId)));
    return true;
  }

  if (action === 'edit') {
    await interaction.showModal(tempVcModal(settings));
    return true;
  }

  if (action === 'toggle') {
    const configuredHubs = getConfiguredHubs(settings);
    if (!settings.tempVcEnabled && configuredHubs.length === 0) {
      await sendEphemeralNotice(
        interaction,
        'Pick a Join-to-Create hub voice channel first (or run `/tempvc setup`).'
      );
      await applyView(interaction, tempVcView(settings));
      return true;
    }
    await updateGuildSetting(guildId, 'tempVcEnabled', !settings.tempVcEnabled);
  } else if (action === 'hub' && interaction.isChannelSelectMenu() && interaction.values?.[0]) {
    const channelId = interaction.values[0];
    try {
      const { hubs, primaryHubChannelId } = upsertHub(settings, {
        channelId,
        categoryId: settings.tempVcCategoryId ?? null,
        nameTemplate: settings.tempVcNameTemplate || DEFAULT_TEMPLATE,
        userLimit: settings.tempVcDefaultUserLimit ?? 0,
        preset: 'custom'
      });
      await updateGuildSetting(guildId, 'tempVcHubs', hubs);
      await updateGuildSetting(guildId, 'tempVcHubChannelId', primaryHubChannelId || channelId);
      await updateGuildSetting(guildId, 'tempVcEnabled', true);
    } catch (error) {
      await sendEphemeralNotice(interaction, `${E.warning} ${error.message}`);
    }
  } else if (action === 'category' && interaction.isChannelSelectMenu() && interaction.values?.[0]) {
    await updateGuildSetting(guildId, 'tempVcCategoryId', interaction.values[0]);
  } else if (action === 'log' && interaction.isChannelSelectMenu() && interaction.values?.[0]) {
    await updateGuildSetting(guildId, 'tempVcLogChannelId', interaction.values[0]);
  } else if (action === 'clear-category') {
    await updateGuildSetting(guildId, 'tempVcCategoryId', null);
  } else if (action === 'clear-log') {
    await updateGuildSetting(guildId, 'tempVcLogChannelId', null);
  }

  await applyView(interaction, tempVcView(await getGuildSettings(guildId)));
  return true;
}

async function handleTempVcModal(interaction) {
  if (interaction.customId !== 'settings:tempvc:modal') return false;

  let nameTemplate;
  let userLimit;
  try {
    nameTemplate = parseSetting('tempVcNameTemplate', interaction.fields.getTextInputValue('name_template'));
    userLimit = parseSetting('tempVcDefaultUserLimit', interaction.fields.getTextInputValue('user_limit'));
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return true;
  }

  const { guildId } = interaction;
  await updateGuildSetting(guildId, 'tempVcNameTemplate', nameTemplate);
  await updateGuildSetting(guildId, 'tempVcDefaultUserLimit', userLimit);

  if (interaction.isFromMessage()) {
    await applyView(interaction, tempVcView(await getGuildSettings(guildId)));
  } else {
    await interaction.reply({ content: 'Saved.', ephemeral: true });
  }
  return true;
}

module.exports = {
  tempVcView,
  tempVcHubsView,
  handleTempVcSection,
  handleTempVcModal
};
