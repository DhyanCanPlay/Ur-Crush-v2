/**
 * `/tempvc` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

const PRESET_CHOICES = [
  { name: 'Unlimited (Default)', value: 'unlimited' },
  { name: 'Duo (2 users)', value: 'duo' },
  { name: 'Trio (3 users)', value: 'trio' },
  { name: 'Squad (4 users)', value: 'squad' }
];

function addPresetOption(subcommand) {
  return subcommand.addStringOption((option) =>
    option
      .setName('preset')
      .setDescription('Optional room template preset (Unlimited, Duo, Trio, or Squad)')
      .addChoices(...PRESET_CHOICES)
      .setRequired(false)
  );
}

function addConfigOptions(subcommand, { includeLog = true } = {}) {
  subcommand
    .addStringOption((option) =>
      option
        .setName('name_template')
        .setDescription('Name template for new temp VCs ({user}, {username})')
        .setMaxLength(100)
        .setRequired(false)
    )
    .addIntegerOption((option) =>
      option
        .setName('user_limit')
        .setDescription('Default user limit for new temp VCs (0 = unlimited, max 99)')
        .setMinValue(0)
        .setMaxValue(99)
        .setRequired(false)
    );

  if (includeLog) {
    subcommand.addChannelOption((option) =>
      option
        .setName('log_channel')
        .setDescription('Text channel for Temp VC activity logs')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    );
  }

  return subcommand;
}

const data = new SlashCommandBuilder()
  .setName('tempvc')
  .setDescription('Configure Join-to-Create temporary voice channels.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    addConfigOptions(
      addPresetOption(
        subcommand
          .setName('setup')
          .setDescription('Set up or bind a Join-to-Create voice hub and enable Temp VC.')
          .addChannelOption((option) =>
            option
              .setName('hub')
              .setDescription('Existing voice channel to use as the Join-to-Create hub')
              .addChannelTypes(ChannelType.GuildVoice)
              .setRequired(false)
          )
          .addChannelOption((option) =>
            option
              .setName('category')
              .setDescription('Category where temporary voice channels will be created')
              .addChannelTypes(ChannelType.GuildCategory)
              .setRequired(false)
          )
          .addBooleanOption((option) =>
            option
              .setName('create_presets')
              .setDescription('Also create Join Duo (2), Join Trio (3), and Join Squad (4) trigger VCs')
              .setRequired(false)
          )
      )
    )
  )
  .addSubcommand((subcommand) =>
    subcommand.setName('disable').setDescription('Disable Join-to-Create temporary voice channels.')
  )
  .addSubcommand((subcommand) =>
    subcommand.setName('status').setDescription('Show Temp VC settings and active temporary voice channels.')
  )
  .addSubcommand((subcommand) =>
    addConfigOptions(
      subcommand.setName('config').setDescription('Update Temp VC defaults for new channels.')
    ).addBooleanOption((option) =>
      option
        .setName('clear_log_channel')
        .setDescription('Disable Temp VC activity logging by clearing the log channel')
        .setRequired(false)
    )
  )
  .addSubcommandGroup((group) =>
    group
      .setName('hub')
      .setDescription('Manage multiple Join-to-Create voice hubs (e.g. Duo, Trio, Squad).')
      .addSubcommand((subcommand) =>
        addConfigOptions(
          addPresetOption(
            subcommand
              .setName('add')
              .setDescription('Add or update a Join-to-Create hub with optional Duo/Trio/Squad preset.')
              .addChannelOption((option) =>
                option
                  .setName('hub')
                  .setDescription('Existing voice channel to bind (leave empty to auto-create)')
                  .addChannelTypes(ChannelType.GuildVoice)
                  .setRequired(false)
              )
              .addChannelOption((option) =>
                option
                  .setName('category')
                  .setDescription('Category where temp VCs from this hub will be created')
                  .addChannelTypes(ChannelType.GuildCategory)
                  .setRequired(false)
              )
          ),
          { includeLog: false }
        )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName('remove')
          .setDescription('Unlink a Join-to-Create hub voice channel.')
          .addChannelOption((option) =>
            option
              .setName('hub')
              .setDescription('Configured hub voice channel to remove')
              .addChannelTypes(ChannelType.GuildVoice)
              .setRequired(true)
          )
      )
      .addSubcommand((subcommand) =>
        subcommand
          .setName('presets')
          .setDescription('Create Join Duo (2), Join Trio (3), and Join Squad (4) trigger voice channels.')
          .addChannelOption((option) =>
            option
              .setName('category')
              .setDescription('Category for the Duo, Trio, and Squad trigger VCs (optional)')
              .addChannelTypes(ChannelType.GuildCategory)
              .setRequired(false)
          )
      )
      .addSubcommand((subcommand) =>
        subcommand.setName('list').setDescription('List all configured Join-to-Create hubs.')
      )
  );

module.exports = { data };
