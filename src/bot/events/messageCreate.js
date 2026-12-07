/**
 * Message pipeline:
 *   1. known scam images (stops here when the message is removed)
 *   2. GIF-only check (stops here when the message is removed)
 *   3. anti-link filtering
 *   4. temp-chat tracking (skipped when a filter removed the message)
 */
const { getGuildSettings } = require('../../data/guildConfig');
const { enforceScamImages } = require('../../features/scamdetect');
const { enforceGifOnlyChannel } = require('../../features/gifonly');
const { enforceAntiLinks } = require('../../features/antilinks');
const { trackMessage } = require('../../features/tempchat');

async function handleMessage(message) {
  if (!message.guild || message.author.bot) return;

  const startedAt = Date.now();

  try {
    const settings = await getGuildSettings(message.guild.id);

    if (await enforceScamImages(message, settings)) return;

    if (await enforceGifOnlyChannel(message, settings)) return;

    if (await enforceAntiLinks(message, settings)) return;
    await trackMessage(message);
  } finally {
    const elapsed = Date.now() - startedAt;
    if (elapsed > 1500) {
      console.warn(`[Perf] message in ${message.guild.name} took ${elapsed}ms`);
    }
  }
}

module.exports = { handleMessage };
