/** Warning text: choose a template and fill in placeholders. */
const DEFAULT_WARNING_MESSAGE = 'That image matches a known scam, so the message was removed.';

/** Pick a random custom template, or fall back to the default text. */
function pickWarningTemplate(messages) {
  const templates = Array.isArray(messages) ? messages.filter((entry) => typeof entry === 'string' && entry.trim()) : [];
  if (!templates.length) return DEFAULT_WARNING_MESSAGE;
  return templates[Math.floor(Math.random() * templates.length)];
}

/** Replace `{user}` and `{action}` in a warning template. */
function renderWarning(template, { userId, outcome }) {
  return String(template)
    .replaceAll('{user}', `<@${userId}>`)
    .replaceAll('{action}', outcome);
}

module.exports = { DEFAULT_WARNING_MESSAGE, pickWarningTemplate, renderWarning };
