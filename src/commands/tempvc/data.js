/**
 * `/tempvc` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

function addConfigOptions(subcommand) {
  return subcommand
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
    )
    .addChannelOption((option) =>
      option
        .setName('log_channel')
        .setDescription('Text channel for Temp VC activity logs')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    );
}

const data = new SlashCommandBuilder()
  .setName('tempvc')
  .setDescription('Configure Join-to-Create temporary voice channels.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    addConfigOptions(
      subcommand
        .setName('setup')
        .setDescription('Set up or bind the Join-to-Create voice hub and enable Temp VC.')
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
  );

module.exports = { data };
