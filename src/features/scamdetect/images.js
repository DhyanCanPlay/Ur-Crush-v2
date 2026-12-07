/** Finding and downloading image files attached to or linked from messages. */
const path = require('node:path');
const { IMAGE_EXTENSIONS, MAX_DOWNLOAD_BYTES, MAX_IMAGES_PER_MESSAGE } = require('./constants');

function isImageUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    return IMAGE_EXTENSIONS.has(path.extname(new URL(value).pathname).toLowerCase());
  } catch {
    return IMAGE_EXTENSIONS.has(path.extname(value.split('?')[0]).toLowerCase());
  }
}

/** Image URLs from attachments, embeds and image links in the message text. */
function extractImageUrls(message) {
  const urls = new Set();

  for (const attachment of message.attachments?.values?.() || []) {
    if (attachment?.contentType?.startsWith('image/') || isImageUrl(attachment?.url)) {
      if (attachment.url) urls.add(attachment.url);
    }
  }

  for (const embed of message.embeds || []) {
    for (const candidate of [embed?.image?.url, embed?.thumbnail?.url]) {
      if (isImageUrl(candidate)) urls.add(candidate);
    }
  }

  if (message.content) {
    for (const match of message.content.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
      if (isImageUrl(match[0])) urls.add(match[0]);
    }
  }

  return [...urls].slice(0, MAX_IMAGES_PER_MESSAGE);
}

async function downloadImage(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const declaredLength = Number(response.headers.get('content-length'));
  if (declaredLength > MAX_DOWNLOAD_BYTES) throw new Error('Image is too large to scan.');

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel();
      throw new Error('Image is too large to scan.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

module.exports = { isImageUrl, extractImageUrls, downloadImage };
