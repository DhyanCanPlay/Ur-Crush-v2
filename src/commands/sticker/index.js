/** `/sticker` — routes each subcommand to handlers.js. */
const { PermissionFlagsBits } = require('discord.js');
const { data } = require('./data');
const handlers = require('./handlers');
const { hasPermission } = require('../../utils/permissions');

const ROUTES = {
  list: handlers.list,
  remove: handlers.remove,
  add: handlers.create,
  steal: handlers.create,
  convert: handlers.convert
};

async function execute(interaction) {
  if (!hasPermission(interaction, PermissionFlagsBits.ManageGuildExpressions)) {
    await interaction.reply({ content: 'You need Manage Expressions permission.', ephemeral: true });
    return;
  }

  const handler = ROUTES[interaction.options.getSubcommand()];
  if (handler) await handler(interaction);
}

module.exports = { data, execute };
