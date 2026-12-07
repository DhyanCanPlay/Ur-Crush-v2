/**
 * Convert image/video uploads in the configured channel to GIFs and remove
 * their original messages. Other non-GIF messages are deleted.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AttachmentBuilder } = require('discord.js');
const ffmpegPath = require('ffmpeg-static');

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 5;
const imageExtensions = new Set(['.avif', '.bmp', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp']);
const videoExtensions = new Set(['.avi', '.m4v', '.mkv', '.mov', '.mp4', '.webm']);

function classifyAttachment(attachment) {
  const contentType = (attachment.contentType || '').split(';')[0].toLowerCase();
  const extension = path.extname(attachment.name || attachment.url || '').toLowerCase();

  if (contentType === 'image/gif' || extension === '.gif') return 'gif';
  if (contentType.startsWith('image/') || imageExtensions.has(extension)) return 'image';
  if (contentType.startsWith('video/') || videoExtensions.has(extension)) return 'video';
  return null;
}

function isGifEmbed(embed) {
  if (!embed) return false;
  if (embed.type === 'gifv') return true;

  return [embed.url, embed.image?.url, embed.video?.url, embed.thumbnail?.url]
    .filter(Boolean)
    .some((url) => /\.gif(?:[?#]|$)/i.test(url));
}

async function downloadAttachment(attachment) {
  if (attachment.size > MAX_INPUT_BYTES) {
    throw new Error(`Attachment exceeds the ${MAX_INPUT_BYTES}-byte conversion limit.`);
  }

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Attachment download failed with HTTP ${response.status}.`);

  const declaredLength = Number(response.headers.get('content-length'));
  if (declaredLength > MAX_INPUT_BYTES) {
    throw new Error(`Attachment exceeds the ${MAX_INPUT_BYTES}-byte conversion limit.`);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_INPUT_BYTES) {
      await reader.cancel();
      throw new Error(`Attachment exceeds the ${MAX_INPUT_BYTES}-byte conversion limit.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

async function convertToGif(input) {
  if (!ffmpegPath) throw new Error('The bundled ffmpeg executable is unavailable.');

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'urcrush-gif-'));
  const outputPath = path.join(directory, 'converted.gif');

  try {
    await new Promise((resolve, reject) => {
      const ffmpeg = spawn(ffmpegPath, [
        '-hide_banner',
        '-loglevel', 'error',
        '-t', String(MAX_VIDEO_SECONDS),
        '-i', 'pipe:0',
        '-vf', 'scale=480:480:force_original_aspect_ratio=decrease:flags=lanczos',
        '-r', '10',
        '-loop', '0',
        '-fs', String(MAX_OUTPUT_BYTES),
        outputPath
      ], { windowsHide: true });

      let errorOutput = '';
      let settled = false;
      const timeout = setTimeout(() => {
        ffmpeg.kill();
        fail(new Error('Media conversion exceeded the 30-second limit.'));
      }, 30_000);
      timeout.unref();

      const fail = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error);
      };

      ffmpeg.stderr.on('data', (chunk) => {
        errorOutput = `${errorOutput}${chunk.toString()}`.slice(-4000);
      });

      ffmpeg.on('error', fail);
      ffmpeg.on('close', (code) => {
        if (settled) return;
        clearTimeout(timeout);
        if (code !== 0) {
          fail(new Error(`ffmpeg exited with code ${code}: ${errorOutput.trim()}`));
          return;
        }
        settled = true;
        resolve();
      });

      ffmpeg.stdin.on('error', (error) => {
        if (error.code !== 'EPIPE') fail(error);
      });
      ffmpeg.stdin.end(input);
    });

    const stats = await fs.stat(outputPath);
    if (stats.size > MAX_OUTPUT_BYTES) {
      throw new Error(`Converted GIF exceeds the ${MAX_OUTPUT_BYTES}-byte upload limit.`);
    }
    return await fs.readFile(outputPath);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function deleteOriginal(message) {
  try {
    await message.delete();
    return true;
  } catch (error) {
    console.error('Unable to delete GIF-only channel message:', error.message);
    return false;
  }
}

async function enforceGifOnlyChannel(message, settings) {
  if (!settings.gifOnlyEnabled || message.channelId !== settings.gifOnlyChannelId) return false;

  const attachments = [...message.attachments.values()];
  const kinds = attachments.map(classifyAttachment);
  const hasGifAttachment = kinds.includes('gif');
  const hasConvertibleAttachment = kinds.includes('image') || kinds.includes('video');
  const hasUnsupportedAttachment = kinds.includes(null);

  if (!hasConvertibleAttachment && !hasUnsupportedAttachment && hasGifAttachment && !message.content) {
    return false;
  }
  if (!attachments.length && (message.embeds || []).some(isGifEmbed) && !message.content) {
    return false;
  }

  const mediaAttachments = attachments.filter((attachment) => classifyAttachment(attachment));
  if (!mediaAttachments.length) {
    await deleteOriginal(message);
    return true;
  }

  try {
    const files = [];
    for (const attachment of mediaAttachments) {
      const buffer = await downloadAttachment(attachment);
      const gif = classifyAttachment(attachment) === 'gif' ? buffer : await convertToGif(buffer);
      const filename = `${path.parse(attachment.name || 'media').name}.gif`;
      files.push(new AttachmentBuilder(gif, { name: filename }));
    }

    await message.channel.send({ files });
    await deleteOriginal(message);
  } catch (error) {
    console.error('Unable to convert GIF-only channel media:', error.message);
    await deleteOriginal(message);
    try {
      await message.channel.send({
        content: 'I could not convert that upload to a GIF, so the original post was removed.',
        allowedMentions: { parse: [] }
      });
    } catch (sendError) {
      console.error('Unable to report GIF conversion failure:', sendError.message);
    }
  }

  return true;
}

module.exports = { classifyAttachment, convertToGif, enforceGifOnlyChannel };
