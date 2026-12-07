/**
 * Download and parse helpers used by /emoji and /sticker.
 */
async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download that URL (${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

function parseEmoji(value) {
  const match = value.match(/^<?(a?):?([\w~-]+):(\d{15,25})>?$/);
  const id = match ? match[3] : value.replace(/[<:>]/g, '');
  if (!/^\d{15,25}$/.test(id)) throw new Error('Provide a custom emoji mention or emoji ID.');
  return { id, name: match?.[2] || null, animated: Boolean(match?.[1]) };
}

function parseStickerId(value) {
  const id = value.replace(/[<:>]/g, '');
  if (!/^\d{15,25}$/.test(id)) throw new Error('Provide a sticker ID.');
  return id;
}

module.exports = { download, parseEmoji, parseStickerId };
