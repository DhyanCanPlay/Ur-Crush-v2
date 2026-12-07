/**
 * Human-readable durations.
 *
 * `parseDuration` turns "30m", "2 hours", "1d", "1w" or "1 month" into seconds.
 * A bare number uses the caller's default unit (minutes for timeouts, seconds
 * for warning lifetimes). "0" is allowed and means "none/forever" to callers.
 */
const UNIT_SECONDS = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  d: 86400,
  day: 86400,
  days: 86400,
  w: 604800,
  wk: 604800,
  wks: 604800,
  week: 604800,
  weeks: 604800,
  mo: 2592000,
  month: 2592000,
  months: 2592000
};

function parseDuration(input, defaultUnit = 'm') {
  if (typeof input !== 'string') return null;

  const text = input.trim().toLowerCase().replace(/\s+/g, ' ');
  const match = text.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)?$/);
  if (!match) return null;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) return null;

  const factor = UNIT_SECONDS[match[2] || defaultUnit];
  if (!factor) return null;

  return Math.round(amount * factor);
}

/** Short label such as 45m, 2h, 7d or 30d. */
function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

module.exports = { parseDuration, formatDuration };
