/**
 * `/settings` → Scam images.
 *
 * Screens:
 *   scamView         main panel (Action, Timeout, Messages, Warning, Enable/Disable, Back)
 *   scamActionView   pick delete / timeout / kick / ban
 *   scamTimeoutView  timeout presets + custom input
 *   scamWarningView  warning on/off, lifetime, custom input
 *   scamMessagesView custom warning templates with add/delete
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');
const { getGuildSettings, updateGuildSetting } = require('../../data/guildConfig');
const { parseDuration, formatDuration } = require('../../utils/duration');
const { applyView } = require('../../utils/respond');
const E = require('../../emoji');

const MIN_TIMEOUT = 1;
const MAX_TIMEOUT = 40320; // Discord allows up to 28 days
const MIN_LIFETIME = 0;
const MAX_LIFETIME = 2592000; // 30 days
const MAX_MESSAGES = 20;

const PUNISHMENTS = [
  { label: 'Delete message only', value: 'none', description: 'No action against the member' },
  { label: 'Timeout', value: 'timeout', description: 'Mute the member for the configured length' },
  { label: 'Kick', value: 'kick', description: 'Remove the member from the server' },
  { label: 'Ban', value: 'ban', description: 'Ban the member and their recent messages' }
];

const TIMEOUT_PRESETS = [1, 5, 10, 30, 60, 360, 1440, 10080];

const LIFETIME_PRESETS = [
  { label: '5s', value: 5 },
  { label: '10s', value: 10 },
  { label: '30s', value: 30 },
  { label: '1m', value: 60 },
  { label: '5m', value: 300 },
  { label: '1h', value: 3600 },
  { label: '1d', value: 86400 }
];

function clamp(value, min, max) {
  return Math.min(Math.max(Math.round(value), min), max);
}

function minutesLabel(minutes) {
  return formatDuration(minutes * 60);
}

function lifetimeLabel(seconds) {
  if (seconds <= 0) return 'Kept';
  return formatDuration(seconds);
}

function button(customId, label, style, emoji) {
  const built = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function baseEmbed(settings) {
  const enabled = settings.scamDetectEnabled;
  const punishment = settings.scamDetectPunishment || 'none';
  const timeout = settings.scamDetectTimeoutMinutes ?? 60;
  const warning = settings.scamDetectWarningEnabled !== false;
  const lifetime = settings.scamDetectWarningLifetimeSeconds ?? 5;
  const messages = Array.isArray(settings.scamDetectMessages) ? settings.scamDetectMessages : [];
  const textScan = settings.scamDetectTextScan !== false;

  const fields = [
    { name: `${enabled ? E.online : E.offline} Status`, value: enabled ? 'Enabled' : 'Disabled', inline: true },
    { name: `${E.gavel} Action`, value: punishment === 'none' ? 'Delete message only' : punishment, inline: true }
  ];

  if (punishment === 'timeout') {
    fields.push({ name: `${E.pause} Timeout`, value: minutesLabel(timeout), inline: true });
  }

  fields.push(
    {
      name: `${E.warning} Warning`,
      value: warning ? `On · ${lifetimeLabel(lifetime)}` : 'Off',
      inline: true
    },
    {
      name: `${E.info} Messages`,
      value: messages.length ? `${messages.length} custom` : 'Default text',
      inline: true
    },
    {
      name: `${E.link} Text scan`,
      value: textScan ? 'On · reads image text' : 'Off',
      inline: true
    }
  );

  return new EmbedBuilder()
    .setColor(enabled ? 0x57f287 : 0x95a5a6)
    .setTitle(`${E.gavel} Scam image detection`)
    .setDescription(
      'Compares images posted anywhere in the server with known scam screenshots and removes matches. ' +
        'Pixels are hashed first, then the text inside the image is read, so edited reposts with a different creator or amount are caught too.'
    )
    .addFields(fields);
}

/** Main screen. */
function scamView(settings) {
  const enabled = settings.scamDetectEnabled;
  const timeoutAction = settings.scamDetectPunishment === 'timeout';

  const navigation = [
    button('settings:scam:action', 'Action', ButtonStyle.Primary, E.gavel)
  ];
  if (timeoutAction) {
    navigation.push(button('settings:scam:timeout', 'Timeout', ButtonStyle.Secondary, E.pause));
  }
  navigation.push(button('settings:scam:messages', 'Messages', ButtonStyle.Secondary, E.info));
  navigation.push(
    button(
      'settings:scam:text-scan',
      settings.scamDetectTextScan === false ? 'Text scan: Off' : 'Text scan: On',
      ButtonStyle.Secondary,
      E.link
    )
  );

  return {
    embeds: [baseEmbed(settings)],
    components: [
      new ActionRowBuilder().addComponents(navigation),
      new ActionRowBuilder().addComponents(
        button('settings:scam:warning', 'Warning', ButtonStyle.Secondary, E.warning),
        button(
          'settings:scam:toggle',
          enabled ? 'Disable' : 'Enable',
          enabled ? ButtonStyle.Danger : ButtonStyle.Success,
          enabled ? E.pause : E.play
        ),
        button('settings:home', 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

/** Pick the action taken after a match. */
function scamActionView(settings) {
  const punishment = settings.scamDetectPunishment || 'none';

  return {
    embeds: [baseEmbed(settings)],
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('settings:scam:punish')
          .setPlaceholder('Choose what happens after a scam image is removed')
          .addOptions(
            PUNISHMENTS.map((option) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(option.label)
                .setValue(option.value)
                .setDescription(option.description)
                .setDefault(option.value === punishment)
            )
          )
      ),
      new ActionRowBuilder().addComponents(
        button('settings:scam', 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

/** Timeout duration: presets plus a custom modal. */
function scamTimeoutView(settings) {
  const timeout = settings.scamDetectTimeoutMinutes ?? 60;
  const rows = [];

  rows.push(
    new ActionRowBuilder().addComponents(
      TIMEOUT_PRESETS.slice(0, 5).map((minutes) =>
        button(
          `settings:scam:timeout:${minutes}`,
          minutesLabel(minutes),
          minutes === timeout ? ButtonStyle.Primary : ButtonStyle.Secondary
        )
      )
    )
  );
  rows.push(
    new ActionRowBuilder().addComponents(
      TIMEOUT_PRESETS.slice(5).map((minutes) =>
        button(
          `settings:scam:timeout:${minutes}`,
          minutesLabel(minutes),
          minutes === timeout ? ButtonStyle.Primary : ButtonStyle.Secondary
        )
      )
    )
  );
  rows.push(
    new ActionRowBuilder().addComponents(
      button('settings:scam:timeout-custom', 'Custom', ButtonStyle.Secondary, E.settings),
      button('settings:scam', 'Back', ButtonStyle.Secondary, E.back)
    )
  );

  return {
    embeds: [
      new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`${E.pause} Timeout length`)
        .setDescription(`Current length: **${minutesLabel(timeout)}**.\nUsed when **Action** is set to Timeout.`)
    ],
    components: rows
  };
}

/** Warning notice: enable/disable, lifetime, custom lifetime. */
function scamWarningView(settings) {
  const warning = settings.scamDetectWarningEnabled !== false;
  const lifetime = settings.scamDetectWarningLifetimeSeconds ?? 5;

  return {
    embeds: [
      new EmbedBuilder()
        .setColor(warning ? 0x57f287 : 0x95a5a6)
        .setTitle(`${E.warning} Warning notice`)
        .setDescription(
          `Current: **${warning ? 'On' : 'Off'}** · ${lifetimeLabel(lifetime)}.\n` +
            'When on, a notice is posted after a scam image is removed. `0` keeps it forever.'
        )
    ],
    components: [
      new ActionRowBuilder().addComponents(
        button(
          'settings:scam:warning-toggle',
          warning ? 'Turn off warnings' : 'Turn on warnings',
          warning ? ButtonStyle.Danger : ButtonStyle.Success,
          warning ? E.pause : E.play
        )
      ),
      new ActionRowBuilder().addComponents(
        LIFETIME_PRESETS.slice(0, 5).map((preset) =>
          button(
            `settings:scam:lifetime:${preset.value}`,
            preset.label,
            preset.value === lifetime ? ButtonStyle.Primary : ButtonStyle.Secondary
          )
        )
      ),
      new ActionRowBuilder().addComponents([
        ...LIFETIME_PRESETS.slice(5).map((preset) =>
          button(
            `settings:scam:lifetime:${preset.value}`,
            preset.label,
            preset.value === lifetime ? ButtonStyle.Primary : ButtonStyle.Secondary
          )
        ),
        button(
          'settings:scam:lifetime:0',
          'Keep forever',
          0 === lifetime ? ButtonStyle.Primary : ButtonStyle.Secondary
        ),
        button('settings:scam:lifetime-custom', 'Custom', ButtonStyle.Secondary, E.settings)
      ]),
      new ActionRowBuilder().addComponents(
        button('settings:scam', 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

/** Custom warning templates: add and delete. */
function scamMessagesView(settings) {
  const messages = Array.isArray(settings.scamDetectMessages) ? settings.scamDetectMessages : [];
  const lines = messages.map((message, index) => {
    const text = message.length > 140 ? `${message.slice(0, 137)}…` : message;
    return `**${index + 1}.** ${text}`;
  });

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${E.info} Warning messages`)
    .setDescription(
      lines.length
        ? `${lines.join('\n')}\n\nOne is picked at random when a scam image is removed.`
        : 'No custom messages yet. The default warning text is used.'
    )
    .setFooter({ text: 'Placeholders: {user} and {action}' });

  const rows = [];
  for (let index = 0; index < messages.length && index < MAX_MESSAGES; index += 5) {
    rows.push(
      new ActionRowBuilder().addComponents(
        messages.slice(index, index + 5).map((message, offset) =>
          button(
            `settings:scam:msg-del:${index + offset}`,
            `Delete ${index + offset + 1}`,
            ButtonStyle.Danger,
            E.trash
          )
        )
      )
    );
  }

  const actions = [button('settings:scam:msg-add', 'Add message', ButtonStyle.Success, E.add)];
  actions.push(button('settings:scam', 'Back', ButtonStyle.Secondary, E.back));
  rows.push(new ActionRowBuilder().addComponents(actions));

  return { embeds: [embed], components: rows };
}

function timeoutModal() {
  return new ModalBuilder()
    .setCustomId('settings:scam:timeout-custom')
    .setTitle('Custom timeout length')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('minutes')
          .setLabel('Duration (30m, 2h, 1d, 1w)')
          .setPlaceholder('30m')
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(20)
          .setRequired(true)
      )
    );
}

function lifetimeModal() {
  return new ModalBuilder()
    .setCustomId('settings:scam:lifetime-custom')
    .setTitle('Custom warning lifetime')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('seconds')
          .setLabel('Lifetime (10s, 5m, 1h, 0 = forever)')
          .setPlaceholder('10s')
          .setStyle(TextInputStyle.Short)
          .setMinLength(1)
          .setMaxLength(20)
          .setRequired(true)
      )
    );
}

function messageModal() {
  return new ModalBuilder()
    .setCustomId('settings:scam:msg-add')
    .setTitle('Add warning message')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('message')
          .setLabel('Warning text')
          .setPlaceholder('That image matches a known scam, so the message was removed.')
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(1)
          .setMaxLength(1000)
          .setRequired(true)
      )
    );
}

async function handleScamSection(interaction, action, rest = []) {
  const { guildId } = interaction;
  const settings = await getGuildSettings(guildId);
  const target = rest[0];

  if (action === 'toggle') {
    await updateGuildSetting(guildId, 'scamDetectEnabled', !settings.scamDetectEnabled);
  } else if (action === 'action') {
    await applyView(interaction, scamActionView(settings));
    return true;
  } else if (action === 'timeout') {
    if (target !== undefined) {
      const minutes = clamp(Number(target), MIN_TIMEOUT, MAX_TIMEOUT);
      await updateGuildSetting(guildId, 'scamDetectTimeoutMinutes', minutes);
      await applyView(interaction, scamTimeoutView(await getGuildSettings(guildId)));
      return true;
    }
    await applyView(interaction, scamTimeoutView(settings));
    return true;
  } else if (action === 'timeout-custom') {
    await interaction.showModal(timeoutModal());
    return true;
  } else if (action === 'warning') {
    await applyView(interaction, scamWarningView(settings));
    return true;
  } else if (action === 'warning-toggle') {
    await updateGuildSetting(guildId, 'scamDetectWarningEnabled', !(settings.scamDetectWarningEnabled !== false));
  } else if (action === 'lifetime' && target !== undefined) {
    const seconds = clamp(Number(target), MIN_LIFETIME, MAX_LIFETIME);
    await updateGuildSetting(guildId, 'scamDetectWarningLifetimeSeconds', seconds);
    await applyView(interaction, scamWarningView(await getGuildSettings(guildId)));
    return true;
  } else if (action === 'lifetime-custom') {
    await interaction.showModal(lifetimeModal());
    return true;
  } else if (action === 'messages') {
    await applyView(interaction, scamMessagesView(settings));
    return true;
  } else if (action === 'msg-add') {
    await interaction.showModal(messageModal());
    return true;
  } else if (action === 'text-scan') {
    await updateGuildSetting(guildId, 'scamDetectTextScan', settings.scamDetectTextScan === false);
  } else if (action === 'msg-del') {
    const index = Number(target);
    const messages = Array.isArray(settings.scamDetectMessages) ? [...settings.scamDetectMessages] : [];
    if (Number.isInteger(index) && index >= 0 && index < messages.length) {
      messages.splice(index, 1);
      await updateGuildSetting(guildId, 'scamDetectMessages', messages);
    }
  } else if (action === 'punish' && interaction.isStringSelectMenu()) {
    await updateGuildSetting(guildId, 'scamDetectPunishment', interaction.values[0]);
  }

  await applyView(interaction, scamView(await getGuildSettings(guildId)));
  return true;
}

async function handleScamModal(interaction) {
  const { guildId } = interaction;
  const settings = await getGuildSettings(guildId);
  const customId = interaction.customId;
  let view;

  if (customId === 'settings:scam:timeout-custom') {
    const seconds = parseDuration(interaction.fields.getTextInputValue('minutes'), 'm');
    if (seconds === null) {
      await interaction.reply({
        content: 'Could not read that duration. Try `30m`, `2h`, `1d`, `1w`, `1 month`, or a plain number of minutes.',
        ephemeral: true
      });
      return true;
    }
    const minutes = clamp(seconds / 60, MIN_TIMEOUT, MAX_TIMEOUT);
    await updateGuildSetting(guildId, 'scamDetectTimeoutMinutes', minutes);
    view = scamTimeoutView(await getGuildSettings(guildId));
  } else if (customId === 'settings:scam:lifetime-custom') {
    const seconds = parseDuration(interaction.fields.getTextInputValue('seconds'), 's');
    if (seconds === null) {
      await interaction.reply({
        content: 'Could not read that duration. Try `10s`, `5m`, `1h`, `1d`, `1w`, `1 month`, or `0` to keep it forever.',
        ephemeral: true
      });
      return true;
    }
    const lifetime = clamp(seconds, MIN_LIFETIME, MAX_LIFETIME);
    await updateGuildSetting(guildId, 'scamDetectWarningLifetimeSeconds', lifetime);
    view = scamWarningView(await getGuildSettings(guildId));
  } else if (customId === 'settings:scam:msg-add') {
    const messages = Array.isArray(settings.scamDetectMessages) ? [...settings.scamDetectMessages] : [];
    const message = interaction.fields.getTextInputValue('message').trim();

    if (message && messages.length < MAX_MESSAGES) {
      messages.push(message);
      await updateGuildSetting(guildId, 'scamDetectMessages', messages);
    }
    view = scamMessagesView(await getGuildSettings(guildId));
  } else {
    return false;
  }

  if (interaction.isFromMessage()) {
    await applyView(interaction, view);
  } else {
    await interaction.reply({ content: 'Saved.', ephemeral: true });
  }
  return true;
}

module.exports = {
  scamView,
  scamActionView,
  scamTimeoutView,
  scamWarningView,
  scamMessagesView,
  handleScamSection,
  handleScamModal
};
