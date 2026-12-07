/** `/settings` — opens the interactive settings panel. */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { showSettings } = require('../../panels/settings');

const data = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Open the server settings panel.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);

async function execute(interaction) {
  await showSettings(interaction);
}

module.exports = { data, execute };
