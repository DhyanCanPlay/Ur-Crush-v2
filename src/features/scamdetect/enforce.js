/** Message-level enforcement: delete a matching image, punish, and warn. */
const { EmbedBuilder } = require('discord.js');
const { DEFAULT_THRESHOLD } = require('./constants');
const { loadScamImages, getReferenceHashes } = require('./references');
const { checkMessageForScams } = require('./scan');
const { applyPunishment } = require('./punish');
const { pickWarningTemplate, renderWarning } = require('./warning');

/**
 * Deletes a message when one of its images matches a reference scam
 * screenshot, or when the text inside the image reads like a giveaway scam.
 * Returns true when the message was removed.
 */
async function enforceScamImages(message, settings) {
  if (!settings?.scamDetectEnabled) return false;

  await loadScamImages();
  if (!getReferenceHashes().length) return false;

  const match = await checkMessageForScams(message, DEFAULT_THRESHOLD, getReferenceHashes(), {
    textScan: settings.scamDetectTextScan !== false
  });
  if (!match) return false;

  try {
    await message.delete();
  } catch (error) {
    console.error('[ScamDetector] Could not delete scam message:', error.message);
    return false;
  }

  const member = message.member || message.guild?.members?.cache?.get(message.author.id);
  const outcome = await applyPunishment(
    member,
    settings.scamDetectPunishment,
    Math.max(1, Number(settings.scamDetectTimeoutMinutes) || 60)
  );

  if (settings.scamDetectWarningEnabled !== false) {
    await sendWarning(message, settings, outcome);
  }

  const detail =
    match.reason === 'text'
      ? `text score ${match.score}: ${match.hits.join(', ')}`
      : `match: ${match.matchedFile}, distance: ${match.minDistance}`;

  console.log(
    `[ScamDetector] Removed scam image from ${message.author.tag || message.author.id} (${detail}).`
  );
  return true;
}

async function sendWarning(message, settings, outcome) {
  const template = pickWarningTemplate(settings.scamDetectMessages);
  const description = renderWarning(template, { userId: message.author.id, outcome });
  const lifetimeSeconds = Math.max(0, Number(settings.scamDetectWarningLifetimeSeconds ?? 5) || 0);

  const embed = new EmbedBuilder()
    .setColor(0xed4245)
    .setTitle('Scam image removed')
    .setDescription(description)
    .addFields({ name: 'Action', value: outcome });

  if (lifetimeSeconds > 0) {
    embed.setFooter({
      text: `This notice disappears in ${lifetimeSeconds} second${lifetimeSeconds === 1 ? '' : 's'}.`
    });
  }

  const warning = await message.channel
    .send({
      content: `<@${message.author.id}>`,
      embeds: [embed],
      allowedMentions: { parse: [] }
    })
    .catch((error) => {
      console.error('[ScamDetector] Could not send warning:', error.message);
      return null;
    });

  if (warning && lifetimeSeconds > 0) {
    setTimeout(() => warning.delete().catch(() => {}), lifetimeSeconds * 1000);
  }
}

module.exports = { enforceScamImages };
