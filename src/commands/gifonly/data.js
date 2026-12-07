/**
 * `/gifonly` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { ChannelType, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('gifonly')
  .setDescription('Configure the GIF-only / media channel.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('set')
      .setDescription('Convert images and videos (max 5s) to GIFs; remove other posts.')
      .addChannelOption((option) =>
        option.setName('channel').setDescription('Text channel').addChannelTypes(ChannelType.GuildText).setRequired(true)
      )
  )
  .addSubcommand((subcommand) => subcommand.setName('disable').setDescription('Disable GIF-only filtering.'))
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Show GIF-only settings.'));

module.exports = { data };
