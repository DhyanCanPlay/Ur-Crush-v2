/**
 * `/emoji` slash definition.
 * Options only — behaviour lives in ./handlers.js.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('emoji')
  .setDescription('Manage custom emojis.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('add')
      .setDescription('Add an emoji from an image URL.')
      .addStringOption((option) => option.setName('name').setDescription('Emoji name').setRequired(true))
      .addStringOption((option) => option.setName('url').setDescription('Image URL').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('steal')
      .setDescription('Copy an emoji from another server.')
      .addStringOption((option) => option.setName('emoji').setDescription('Custom emoji').setRequired(true))
      .addStringOption((option) => option.setName('name').setDescription('New name').setRequired(false))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('remove')
      .setDescription('Remove an emoji.')
      .addStringOption((option) => option.setName('emoji').setDescription('Emoji ID or mention').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('list')
      .setDescription('List server emojis.')
      .addStringOption((option) =>
        option
          .setName('filter')
          .setDescription('Filter by type')
          .setRequired(false)
          .addChoices(
            { name: 'all', value: 'all' },
            { name: 'static', value: 'static' },
            { name: 'animated', value: 'animated' }
          )
      )
      .addIntegerOption((option) => option.setName('page').setDescription('Page number').setMinValue(1).setRequired(false))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('png')
      .setDescription('Download an emoji as a PNG.')
      .addStringOption((option) => option.setName('emoji').setDescription('Custom emoji').setRequired(true))
  );

module.exports = { data };
