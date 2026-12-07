const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const database = require('../utils/database');
const config = require('../config/config');
const { scamDetector } = require('../utils/scamDetector');

const SCAM_DEBUG = process.env.SCAM_DEBUG === 'true';

/**
 * Check if URL ends with an image extension
 */
function isImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const cleanUrl = url.split('?')[0].toLowerCase();
  return ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.tiff', '.avif', '.gif'].some(ext => cleanUrl.endsWith(ext));
}

/**
 * Extract all image URLs from a Discord message
 */
function extractImageUrls(message) {
  const urls = [];

  // Check attachments
  if (message.attachments && message.attachments.size > 0) {
    message.attachments.forEach(attachment => {
      if (attachment.contentType?.startsWith('image/') || isImageUrl(attachment.url)) {
        urls.push(attachment.url);
      }
    });
  }

  // Check embeds
  if (message.embeds && message.embeds.length > 0) {
    message.embeds.forEach(embed => {
      if (embed.image && embed.image.url) {
        urls.push(embed.image.url);
      } else if (embed.thumbnail && embed.thumbnail.url) {
        urls.push(embed.thumbnail.url);
      }
    });
  }

  // Check URLs in text content
  const urlRegex = /(https?:\/\/[^\s"'<>]+)/g;
  const matches = message.content ? message.content.match(urlRegex) : null;
  if (matches) {
    matches.forEach(url => {
      if (isImageUrl(url) && !urls.includes(url)) {
        urls.push(url);
      }
    });
  }

  return urls;
}

/**
 * Check a message for scam images
 */
async function checkMessageForScams(message, threshold = 12) {
  const imageUrls = extractImageUrls(message);
  if (imageUrls.length === 0) return null;

  const results = await Promise.all(
    imageUrls.map(async (url) => {
      const scanResult = await scamDetector.isScamImage(url, threshold);
      return { url, ...scanResult };
    })
  );

  if (SCAM_DEBUG) {
    console.log(`[ScamDetector][debug] ${imageUrls.length} image(s) vs threshold ${threshold}: ` +
      results.map(r => `${r.minDistance}`).join(', '));
  }

  const scamMatch = results.find(res => res.isScam);
  return scamMatch || null;
}

/**
 * Real-time message listener for detecting scam images
 */
async function handleScamMessageCreate(message) {
  if (!message || message.author?.bot || !message.guild) return;

  const guildId = message.guild.id;

  try {
    // Check if Scam Detector is enabled for this guild (enabled by default)
    const dbEnabled = await database.getSetting(guildId, 'scamDetectorEnabled');
    if (dbEnabled === false) {
      if (SCAM_DEBUG) console.log(`[ScamDetector][debug] Skipped: disabled for guild ${guildId}`);
      return;
    }

    // Get Target Channel ID setting for guild, or fall back to process.env.TARGET_CHANNEL_ID
    const targetChannelId = (await database.getSetting(guildId, 'scamDetectorTargetChannelId')) || process.env.TARGET_CHANNEL_ID;
    
    // Get custom similarity threshold (default: 12)
    const thresholdSetting = await database.getSetting(guildId, 'scamDetectorSimilarityThreshold');
    const threshold = Number(thresholdSetting) || Number(process.env.SIMILARITY_THRESHOLD) || 12;

    // Get optional punishment configuration ('none' | 'timeout' | 'kick' | 'ban')
    const punishment = (await database.getSetting(guildId, 'scamDetectorPunishment')) || 'none';
    const timeoutDurationMinutes = Number(await database.getSetting(guildId, 'scamDetectorTimeoutDuration')) || 60;

    // If a target channel ID is specified, strictly enforce ONLY in that channel (unless set to 'all')
    if (targetChannelId && targetChannelId !== 'all' && message.channel.id !== targetChannelId) {
      if (SCAM_DEBUG) console.log(`[ScamDetector][debug] Skipped: #${message.channel.id} not target ${targetChannelId}`);
      return;
    }

    // Run scan on incoming message
    const scamResult = await checkMessageForScams(message, threshold);
    if (scamResult) {
      // Delete scam message
      await message.delete().catch(err => {
        console.error(`[ScamDetector] Failed to delete message ${message.id} in #${message.channel.name}:`, err.message);
      });

      console.log(`🚨 [SCAM DETECTED & DELETED] User ${message.author.tag} in #${message.channel.name} matched [${scamResult.matchedFile}] (Distance: ${scamResult.minDistance})`);

      // Execute optional punishment if configured
      let punishmentAppliedText = 'Message Auto-Deleted';
      if (message.member) {
        try {
          if (punishment === 'timeout' && message.member.moderatable) {
            const durationMs = timeoutDurationMinutes * 60 * 1000;
            await message.member.timeout(durationMs, 'Automated Scam Image Filter');
            punishmentAppliedText = `Message Deleted & Member Timed Out (${timeoutDurationMinutes} min)`;
          } else if (punishment === 'kick' && message.member.kickable) {
            await message.member.kick('Automated Scam Image Filter');
            punishmentAppliedText = 'Message Deleted & Member Kicked';
          } else if (punishment === 'ban' && message.member.bannable) {
            await message.member.ban({ reason: 'Automated Scam Image Filter', deleteMessageSeconds: 86400 });
            punishmentAppliedText = 'Message Deleted & Member Banned';
          }
        } catch (punishErr) {
          console.error(`[ScamDetector] Failed to apply punishment (${punishment}) on ${message.author.tag}:`, punishErr.message);
        }
      }

      // Send temporary warning in channel (auto-deleted after 5 seconds)
      const warnMsg = await message.channel.send(`⚠️ <@${message.author.id}>, your message was removed because it contained an image matching known scam media. (${punishmentAppliedText})`).catch(() => null);
      if (warnMsg) {
        setTimeout(() => warnMsg.delete().catch(() => {}), 5000);
      }

      // Log action to server moderation log channel if configured
      const logChannelId = await database.getLogChannel(guildId, 'modlogs') || await database.getLogChannel(guildId, 'moderation');
      if (logChannelId) {
        const logChannel = message.guild.channels.cache.get(logChannelId);
        if (logChannel) {
          const logEmbed = new EmbedBuilder()
            .setColor(config.colors?.error || 0xED4245)
            .setTitle('🛡️ Scam Image Detected & Action Taken')
            .addFields(
              { name: 'User', value: `<@${message.author.id}> (\`${message.author.tag}\`)`, inline: true },
              { name: 'Channel', value: `<#${message.channel.id}>`, inline: true },
              { name: 'Punishment Action', value: `\`${punishmentAppliedText}\``, inline: true },
              { name: 'Matched Reference', value: `\`${scamResult.matchedFile}\``, inline: true },
              { name: 'Hamming Distance', value: `\`${scamResult.minDistance} / ${threshold}\``, inline: true },
              { name: 'Image URL', value: `[View Media](${scamResult.url})`, inline: false }
            )
            .setFooter({ text: `User ID: ${message.author.id}` })
            .setTimestamp();

          await logChannel.send({ embeds: [logEmbed] }).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.error('Error in ScamDetector message handler:', err);
  }
}

/**
 * Text prefix command handler for scam detector commands:
 * !scamcheck [limit], !scan_history [limit], !reload_scams, !scamstatus
 */
async function handleScamCommand(message) {
  if (!message || message.author?.bot || !message.guild) return;

  const content = message.content?.trim() || '';
  const lower = content.toLowerCase();

  const isCommand = lower.startsWith('ur!scamcheck') ||
                    lower.startsWith('ur!scan_history') ||
                    lower.startsWith('ur!scan') ||
                    lower.startsWith('ur!purge_scams') ||
                    lower.startsWith('ur!reload_scams') ||
                    lower.startsWith('ur!scamstatus') ||
                    lower.startsWith('ur!scamhelp') ||
                    lower.startsWith('ur!scam');

  if (!isCommand) return;

  const args = content.split(/ +/);
  const command = args.shift().toLowerCase().replace(/^ur!/, '');

  const member = message.member;
  const isAdmin = message.guild.ownerId === member?.id ||
                  member?.permissions?.has(PermissionsBitField.Flags.Administrator) ||
                  member?.permissions?.has(PermissionsBitField.Flags.ManageMessages);

  if (!isAdmin) {
    return message.reply('❌ You need `Administrator` or `Manage Messages` permissions to run Scam Detector commands.').catch(() => {});
  }

  const guildId = message.guild.id;

  // Command: scamcheck / scan_history / scan / purge_scams
  if (command === 'scamcheck' || command === 'scan_history' || command === 'scan' || command === 'purge_scams') {
    const limitArg = parseInt(args[0] || '100', 10);
    const safeLimit = Math.min(Math.max(limitArg, 1), 500);

    const thresholdSetting = await database.getSetting(guildId, 'scamDetectorSimilarityThreshold');
    const threshold = Number(thresholdSetting) || Number(process.env.SIMILARITY_THRESHOLD) || 12;

    const statusMsg = await message.reply(`🔍 Starting scan of up to **${safeLimit}** past messages in <#${message.channel.id}>...`);

    let scannedCount = 0;
    let scamCount = 0;
    let lastId = message.id;

    try {
      let remainingToFetch = safeLimit;

      while (remainingToFetch > 0) {
        const fetchAmount = Math.min(remainingToFetch, 100);
        const fetched = await message.channel.messages.fetch({ limit: fetchAmount, before: lastId });

        if (fetched.size === 0) break;

        for (const msg of fetched.values()) {
          scannedCount++;
          lastId = msg.id;

          if (msg.author.bot) continue;

          const scamResult = await checkMessageForScams(msg, threshold);
          if (scamResult) {
            try {
              await msg.delete();
              scamCount++;
              console.log(`[Historical Scan] Deleted scam message ${msg.id} by ${msg.author.tag} (Match: ${scamResult.matchedFile}, Distance: ${scamResult.minDistance})`);
            } catch (err) {
              console.error(`[Historical Scan] Failed to delete message ${msg.id}: ${err.message}`);
            }
          }
        }

        remainingToFetch -= fetched.size;
      }

      await statusMsg.edit(`✅ **Scan complete!** Inspected **${scannedCount}** messages and deleted **${scamCount}** scam images.`);
    } catch (err) {
      console.error('[Historical Scan Error]:', err);
      await statusMsg.edit(`❌ An error occurred during historical scan: ${err.message}`);
    }
    return;
  }

  // Command: reload_scams
  if (command === 'reload_scams' || command === 'reload') {
    const statusMsg = await message.reply(`🔄 Reloading scam reference images...`);
    await scamDetector.loadScamImages();
    return statusMsg.edit(`✅ Successfully reloaded **${scamDetector.scamHashes.length}** scam reference image hashes.`);
  }

  // Command: scamstatus / scamhelp (scanstatus accepted as an alias)
  if (command === 'scamstatus' || command === 'scamhelp' || command === 'scanstatus') {
    const targetChannelId = (await database.getSetting(guildId, 'scamDetectorTargetChannelId')) || process.env.TARGET_CHANNEL_ID;
    const dbEnabled = await database.getSetting(guildId, 'scamDetectorEnabled');
    const isEnabled = dbEnabled !== false;
    const thresholdSetting = await database.getSetting(guildId, 'scamDetectorSimilarityThreshold');
    const threshold = Number(thresholdSetting) || Number(process.env.SIMILARITY_THRESHOLD) || 12;

    const embed = new EmbedBuilder()
      .setColor(isEnabled ? 0x57F287 : 0xED4245)
      .setTitle('🛡️ Scam Image Detector Status')
      .setDescription(
        `• **Status:** ${isEnabled ? '✅ Enabled' : '❌ Disabled'}\n` +
        `• **Target Channel:** ${targetChannelId ? `<#${targetChannelId}>` : 'All Channels / Unrestricted'}\n` +
        `• **Trained Scam Hashes:** ${scamDetector.scamHashes.length} cached\n` +
        `• **Similarity Threshold:** ${threshold} (lower = stricter match)\n\n` +
        `**Commands:**\n` +
        `• \`!scamcheck [limit]\` - Scans past messages in this channel and deletes scam images.\n` +
        `• \`!reload_scams\` - Reloads reference images from \`bot/image\` folder.\n` +
        `• \`!scamstatus\` - Shows this status summary.`
      )
      .setTimestamp();

    return message.reply({ embeds: [embed] });
  }

  // Fallback: matched the ur!scam*/ur!scan* prefix but no known subcommand — never fail silently
  return message.reply('❓ Unknown Scam Detector command. Try `ur!scamstatus`, `ur!scamcheck [limit]` or `ur!scamhelp`.').catch(() => {});
}

/**
 * Slash command handler for `/scamcheck`
 */
async function handleScamcheckSlash(interaction) {
  if (!interaction || !interaction.guild) return;

  const member = interaction.member;
  const isAdmin = interaction.guild.ownerId === member?.id ||
                  member?.permissions?.has(PermissionsBitField.Flags.Administrator) ||
                  member?.permissions?.has(PermissionsBitField.Flags.ManageMessages);

  if (!isAdmin) {
    return interaction.reply({ content: '❌ You need `Administrator` or `Manage Messages` permissions to run this command.', ephemeral: true }).catch(() => {});
  }

  await interaction.deferReply().catch(() => {});

  const guildId = interaction.guild.id;
  const limit = interaction.options.getInteger('limit') || 100;
  const safeLimit = Math.min(Math.max(limit, 1), 500);

  const thresholdSetting = await database.getSetting(guildId, 'scamDetectorSimilarityThreshold');
  const threshold = Number(thresholdSetting) || Number(process.env.SIMILARITY_THRESHOLD) || 12;

  let scannedCount = 0;
  let scamCount = 0;
  let lastId = null;

  try {
    let remainingToFetch = safeLimit;

    while (remainingToFetch > 0) {
      const fetchAmount = Math.min(remainingToFetch, 100);
      const fetchOptions = { limit: fetchAmount };
      if (lastId) fetchOptions.before = lastId;
      const fetched = await interaction.channel.messages.fetch(fetchOptions);

      if (fetched.size === 0) break;

      for (const msg of fetched.values()) {
        scannedCount++;
        lastId = msg.id;

        if (msg.author.bot) continue;

        const scamResult = await checkMessageForScams(msg, threshold);
        if (scamResult) {
          try {
            await msg.delete();
            scamCount++;
          } catch (err) {
            console.error(`[Slash Scan] Failed to delete message ${msg.id}: ${err.message}`);
          }
        }
      }

      remainingToFetch -= fetched.size;
    }

    await interaction.editReply(`✅ **Scan complete!** Inspected **${scannedCount}** messages in <#${interaction.channel.id}> and deleted **${scamCount}** scam images.`);
  } catch (err) {
    console.error('[Slash Scan Error]:', err);
    await interaction.editReply(`❌ An error occurred during scan: ${err.message}`);
  }
}

module.exports = {
  checkMessageForScams,
  handleScamMessageCreate,
  handleScamCommand,
  handleScamcheckSlash
};
