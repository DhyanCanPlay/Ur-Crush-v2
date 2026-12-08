/**
 * Voice state event handler delegating Temp VC lifecycle transitions.
 */
const { handleVoiceStateUpdate } = require('../../features/tempvc');

async function handleVoiceState(oldState, newState) {
  await handleVoiceStateUpdate(oldState, newState);
}

module.exports = { handleVoiceState };
