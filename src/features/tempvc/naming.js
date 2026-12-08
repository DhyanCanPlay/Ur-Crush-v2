/**
 * Channel naming helpers for temporary voice channels.
 */

const DEFAULT_NAME_TEMPLATE = "{user}'s VC";
const MAX_CHANNEL_NAME_LENGTH = 100;

/**
 * Normalizes a raw voice channel name for Discord by collapsing control
 * whitespace, trimming, and clamping to 100 characters. Returns null if blank.
 */
function sanitizeChannelName(rawName) {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, MAX_CHANNEL_NAME_LENGTH)
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function applyTemplateTokens(template, displayName, username) {
  // Single-pass replacement avoids expanding tokens embedded in a member's name.
  return template.replace(/\{(?:user|username)\}/g, (token) =>
    token === '{user}' ? displayName : username
  );
}

/**
 * Formats a guild temp-VC name template for a joining member.
 */
function formatTempVcName(template, member) {
  const username = member?.user?.username ?? 'User';
  const displayName = member?.displayName ?? username;
  const activeTemplate =
    typeof template === 'string' && template.trim() ? template : DEFAULT_NAME_TEMPLATE;

  const formatted = sanitizeChannelName(
    applyTemplateTokens(activeTemplate, displayName, username)
  );
  if (formatted) return formatted;

  const safeUser =
    (typeof displayName === 'string' && displayName.trim()) ||
    (typeof username === 'string' && username.trim()) ||
    'User';
  return (
    sanitizeChannelName(applyTemplateTokens(DEFAULT_NAME_TEMPLATE, safeUser, safeUser)) ||
    "User's VC"
  );
}

module.exports = {
  DEFAULT_NAME_TEMPLATE,
  MAX_CHANNEL_NAME_LENGTH,
  formatTempVcName,
  sanitizeChannelName
};
