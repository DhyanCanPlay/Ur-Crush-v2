/**
 * All interactions pass through here: the settings panel and Temp VC panel
 * first, then the slash command registry. Errors get one friendly reply
 * instead of a crash.
 *
 * Anything that took noticeably long is logged, so a slow host or a saturated
 * event loop is visible in the logs instead of only showing up as Discord's
 * "didn't respond in time" message.
 */
const { handleSettingsInteraction } = require('../../panels/settings');
const { handleTempVcInteraction } = require('../../features/tempvc/panel');
const { handleTempVcSetupInteraction } = require('../../features/tempvc/setupPanel');
const { commandMap } = require('../../commands');

const SLOW_QUEUE_MS = 400;
const SLOW_HANDLER_MS = 800;

function labelOf(interaction) {
  if (interaction.customId) return interaction.customId;
  if (interaction.isChatInputCommand()) return `/${interaction.commandName}`;
  return `interaction ${interaction.type}`;
}

async function handleInteraction(interaction) {
  const startedAt = Date.now();
  const queuedMs = startedAt - interaction.createdTimestamp;

  try {
    if (await handleSettingsInteraction(interaction)) return;
    if (await handleTempVcSetupInteraction(interaction)) return;
    if (await handleTempVcInteraction(interaction)) return;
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
  } finally {
    const handledMs = Date.now() - startedAt;
    if (queuedMs > SLOW_QUEUE_MS || handledMs > SLOW_HANDLER_MS) {
      console.warn(`[Perf] ${labelOf(interaction)} queued ${queuedMs}ms, handled ${handledMs}ms`);
    }
  }
}

module.exports = { handleInteraction };
