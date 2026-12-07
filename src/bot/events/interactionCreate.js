/**
 * All interactions pass through here: the settings panel first, then the slash
 * command registry. Errors get one friendly reply instead of a crash.
 */
const { handleSettingsInteraction } = require('../../panels/settings');
const { commandMap } = require('../../commands');

async function handleInteraction(interaction) {
  try {
    if (await handleSettingsInteraction(interaction)) return;
    if (!interaction.isChatInputCommand()) return;

    const command = commandMap.get(interaction.commandName);
    if (command) await command.execute(interaction);
  } catch (error) {
    console.error('Interaction error:', error);
    const response = {
      content: 'Something went wrong while processing that command.',
      ephemeral: true
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(response).catch(() => {});
    } else {
      await interaction.reply(response).catch(() => {});
    }
  }
}

module.exports = { handleInteraction };
