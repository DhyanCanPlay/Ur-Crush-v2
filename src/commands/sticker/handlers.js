/** One function per `/sticker` subcommand. */
const { AttachmentBuilder } = require('discord.js');
const sharp = require('sharp');
const { download, parseStickerId } = require('../../utils/assets');

async function list(interaction) {
  await interaction.reply({
    content: interaction.guild.stickers.cache.map((sticker) => `\`${sticker.id}\` ${sticker.name}`).join('\n') || 'No stickers.',
    ephemeral: true
  });
}

async function remove(interaction) {
  const sticker = interaction.guild.stickers.cache.get(
    parseStickerId(interaction.options.getString('sticker', true))
  );
  if (!sticker) throw new Error('That sticker is not in this server.');

  await sticker.delete('Removed by command');
  await interaction.reply({ content: 'Sticker removed.', ephemeral: true });
}

async function create(interaction) {
  const buffer = await download(interaction.options.getString('url', true));
  const created = await interaction.guild.stickers.create({
    file: buffer,
    name: interaction.options.getString('name', true),
    tags: interaction.options.getString('tags', true),
    description: interaction.options.getString('description') || undefined,
    reason: 'Added by command'
  });

  await interaction.reply({ content: `Created sticker **${created.name}**.`, ephemeral: true });
}

async function convert(interaction) {
  const buffer = await sharp(await download(interaction.options.getString('url', true))).png().toBuffer();
  await interaction.reply({
    files: [new AttachmentBuilder(buffer, { name: 'sticker.png' })],
    ephemeral: true
  });
}

module.exports = { list, remove, create, convert };
