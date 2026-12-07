/** Optional member punishment after a scam image is removed. */
async function applyPunishment(member, punishment, timeoutMinutes) {
  if (!member) return 'Message deleted';

  try {
    if (punishment === 'timeout' && member.moderatable) {
      await member.timeout(timeoutMinutes * 60 * 1000, 'Automated scam image filter');
      return `Message deleted and member timed out (${timeoutMinutes} min)`;
    }
    if (punishment === 'kick' && member.kickable) {
      await member.kick('Automated scam image filter');
      return 'Message deleted and member kicked';
    }
    if (punishment === 'ban' && member.bannable) {
      await member.ban({ reason: 'Automated scam image filter', deleteMessageSeconds: 86400 });
      return 'Message deleted and member banned';
    }
  } catch (error) {
    console.error(`[ScamDetector] Could not apply ${punishment}:`, error.message);
  }

  return 'Message deleted';
}

module.exports = { applyPunishment };
