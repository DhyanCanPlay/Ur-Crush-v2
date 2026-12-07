/**
 * Settings panel entry point.
 *
 *   views.js        -> embed/button payloads
 *   modals.js       -> domain-rule and group modals
 *   interactions.js -> click/select/modal routing + permission checks
 */
const { getGuildSettings } = require('../../data/guildConfig');
const { hasManageGuild } = require('../../utils/permissions');
const { homeView } = require('./views');
const { handleSettingsInteraction } = require('./interactions');

async function showSettings(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'Settings can only be used inside a server.', ephemeral: true });
    return;
  }
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  await interaction.reply(homeView(await getGuildSettings(interaction.guildId)));
}

module.exports = { showSettings, handleSettingsInteraction };
