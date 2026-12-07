/**
 * Panel response helper.
 *
 * Panel interactions are acknowledged with deferUpdate() before any work runs,
 * so a slow database or a busy event loop can never trip Discord's 3-second
 * deadline. Once acknowledged, the original message is edited instead of
 * updated in place.
 */
async function applyView(interaction, payload) {
  if (interaction.deferred || interaction.replied) return interaction.editReply(payload);
  return interaction.update(payload);
}

module.exports = { applyView };
