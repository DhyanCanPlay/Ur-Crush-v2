/**
 * `/config` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { definitions } = require('../../data/settings');

const settingChoices = Object.keys(definitions).map((key) => ({ name: key, value: key }));

const data = new SlashCommandBuilder()
  .setName('config')
  .setDescription('Manage this server’s bot settings.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    subcommand.setName('list').setDescription('Show all current settings.')
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('get')
      .setDescription('Show one setting.')
      .addStringOption((option) =>
        option.setName('key').setDescription('Setting name').setRequired(true).addChoices(...settingChoices)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('set')
      .setDescription('Change one setting.')
      .addStringOption((option) =>
        option.setName('key').setDescription('Setting name').setRequired(true).addChoices(...settingChoices)
      )
      .addStringOption((option) =>
        option.setName('value').setDescription('Value, ID, or comma-separated IDs').setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand.setName('reset').setDescription('Reset all settings to defaults.')
  );

module.exports = { data };
