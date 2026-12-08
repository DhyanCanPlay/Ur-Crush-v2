/**
 * `/settings` -> Temp VC.
 *
 * Configures Join-to-Create temporary voice channels: hub channel, optional
 * spawn category, enabled state, room name template, and default user limit.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { parseSetting } = require('../../data/settings');
const { applyView } = require('../../utils/respond');
const E = require('../../emoji');

const DEFAULT_TEMPLATE = "{user}'s VC";

function button(customId, label, style, emoji) {
  const built = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function tempVcEmbed(settings) {
  const enabled = Boolean(settings.tempVcEnabled);
  const template = settings.tempVcNameTemplate || DEFAULT_TEMPLATE;
  const userLimit = settings.tempVcDefaultUserLimit ? String(settings.tempVcDefaultUserLimit) : 'Unlimited';

  return new EmbedBuilder()
    .setColor(enabled ? 0x57f287 : 0x95a5a6)
    .setTitle(`${E.channel} Temp VC`)
    .setDescription(
      'Members who join the hub voice channel get their own temporary room with owner controls.'
    )
    .addFields(
      {
        name: `${enabled ? E.online : E.offline} Status`,
        value: enabled ? 'Enabled' : 'Disabled',
        inline: true
      },
      {
        name: `${E.channel} Hub channel`,
        value: settings.tempVcHubChannelId ? `<#${settings.tempVcHubChannelId}>` : 'Not set',
        inline: true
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
          .setPlaceholder('Select Join-to-Create hub voice channel')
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
      )
    ]
  };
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

async function handleTempVcSection(interaction, action) {
  const { guildId } = interaction;
  const settings = await getGuildSettings(guildId);

  if (!action) {
    await applyView(interaction, tempVcView(settings));
    return true;
  }

  if (action === 'edit') {
    await interaction.showModal(tempVcModal(settings));
    return true;
  }

  if (action === 'toggle') {
    if (!settings.tempVcEnabled && !settings.tempVcHubChannelId) {
      const notice = {
        content: 'Pick a Join-to-Create hub voice channel first (or run `/tempvc setup`).',
        ephemeral: true
      };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(notice);
      } else {
        await interaction.reply(notice);
      }
      await applyView(interaction, tempVcView(settings));
      return true;
    }
    await updateGuildSetting(guildId, 'tempVcEnabled', !settings.tempVcEnabled);
  } else if (action === 'hub' && interaction.isChannelSelectMenu() && interaction.values?.[0]) {
    await updateGuildSetting(guildId, 'tempVcHubChannelId', interaction.values[0]);
    await updateGuildSetting(guildId, 'tempVcEnabled', true);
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
  handleTempVcSection,
  handleTempVcModal
};
