/**
 * `/tempchat` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('tempchat')
  .setDescription('Manage a disappearing chat session in this channel.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand((subcommand) =>
    subcommand.setName('start').setDescription('Start tracking messages in this channel.')
  )
  .addSubcommand((subcommand) => subcommand.setName('stop').setDescription('Delete your temporary channel.'))
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Show your temporary channel.'));

module.exports = { data };
