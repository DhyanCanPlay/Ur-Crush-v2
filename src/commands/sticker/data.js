/**
 * `/sticker` slash definition.
 * Options only — behaviour lives in ./handlers.js.
 */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('sticker')
  .setDescription('Manage stickers.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('add')
      .setDescription('Add a sticker from a URL.')
      .addStringOption((option) => option.setName('name').setDescription('Sticker name').setRequired(true))
      .addStringOption((option) => option.setName('url').setDescription('Sticker URL').setRequired(true))
      .addStringOption((option) => option.setName('tags').setDescription('Related emoji').setRequired(true))
      .addStringOption((option) => option.setName('description').setDescription('Description').setRequired(false))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('steal')
      .setDescription('Copy a sticker by its CDN URL.')
      .addStringOption((option) => option.setName('url').setDescription('Sticker URL').setRequired(true))
      .addStringOption((option) => option.setName('name').setDescription('New name').setRequired(true))
      .addStringOption((option) => option.setName('tags').setDescription('Related emoji').setRequired(true))
  )
  .addSubcommand((subcommand) => subcommand.setName('list').setDescription('List server stickers.'))
  .addSubcommand((subcommand) =>
    subcommand
      .setName('remove')
      .setDescription('Remove a sticker.')
      .addStringOption((option) => option.setName('sticker').setDescription('Sticker ID').setRequired(true))
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('convert')
      .setDescription('Convert a sticker image to PNG.')
      .addStringOption((option) => option.setName('url').setDescription('Sticker image URL').setRequired(true))
  );

module.exports = { data };
