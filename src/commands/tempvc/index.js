/** `/tempvc setup` — opens the interactive Components V2 Temp VC setup container. */
const { data } = require('./data');
const { getGuildSettings } = require('../../data/guildConfig');
const { listGuildTempVcs } = require('../../data/tempVoice');
const { buildTempVcSetupPayload } = require('../../features/tempvc/setupPanel');
const { hasManageGuild } = require('../../utils/permissions');

async function execute(interaction) {
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This command can only be used inside a server.', ephemeral: true });
    return;
  }
  if (!hasManageGuild(interaction)) {
    await interaction.reply({ content: 'You need Manage Server permission.', ephemeral: true });
    return;
  }

  const [settings, active] = await Promise.all([
    getGuildSettings(interaction.guildId),
    listGuildTempVcs(interaction.guildId)
  ]);

  await interaction.reply(buildTempVcSetupPayload(settings, active, { ephemeral: true }));
}

module.exports = { data, execute };
