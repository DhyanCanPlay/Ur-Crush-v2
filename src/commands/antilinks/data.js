/**
 * `/antilinks` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const ACTIONS = [
  { name: 'add', value: 'add' },
  { name: 'remove', value: 'remove' }
];

const data = new SlashCommandBuilder()
  .setName('antilinks')
  .setDescription('Configure link filtering.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) => subcommand.setName('status').setDescription('Show link filtering settings.'))
  .addSubcommand((subcommand) =>
    subcommand
      .setName('toggle')
      .setDescription('Enable or disable link filtering.')
      .addBooleanOption((option) => option.setName('enabled').setDescription('Enable filtering').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('exclude-channel')
      .setDescription('Add or remove an excluded channel.')
      .addStringOption((option) =>
        option.setName('action').setDescription('Action').setRequired(true).addChoices(...ACTIONS)
      )
      .addChannelOption((option) => option.setName('channel').setDescription('Channel').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('exclude-role')
      .setDescription('Add or remove an excluded role.')
      .addStringOption((option) =>
        option.setName('action').setDescription('Action').setRequired(true).addChoices(...ACTIONS)
      )
      .addRoleOption((option) => option.setName('role').setDescription('Role').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('allow-user')
      .setDescription('Allow a user to post only selected domains.')
      .addStringOption((option) =>
        option
          .setName('action')
          .setDescription('Action')
          .setRequired(true)
          .addChoices(
            { name: 'add or replace', value: 'add' },
            { name: 'remove', value: 'remove' },
            { name: 'list', value: 'list' }
          )
      )
      .addUserOption((option) => option.setName('user').setDescription('User').setRequired(false))
      .addStringOption((option) => option.setName('domains').setDescription('Comma-separated domains').setRequired(false))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('allow-role')
      .setDescription('Allow a role to post only selected domains.')
      .addStringOption((option) =>
        option
          .setName('action')
          .setDescription('Action')
          .setRequired(true)
          .addChoices(
            { name: 'add or replace', value: 'add' },
            { name: 'remove', value: 'remove' },
            { name: 'list', value: 'list' }
          )
      )
      .addRoleOption((option) => option.setName('role').setDescription('Role').setRequired(false))
      .addStringOption((option) => option.setName('domains').setDescription('Comma-separated domains').setRequired(false))
  );

module.exports = { data };
