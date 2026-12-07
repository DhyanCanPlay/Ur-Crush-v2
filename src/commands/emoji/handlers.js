/** One function per `/emoji` subcommand. */
const { AttachmentBuilder } = require('discord.js');
const sharp = require('sharp');
const { download, parseEmoji } = require('../../utils/assets');

async function list(interaction) {
  const filter = interaction.options.getString('filter') || 'all';
  const page = interaction.options.getInteger('page') || 1;
  const emojis = interaction.guild.emojis.cache
    .filter((emoji) => filter === 'all' || (filter === 'animated' ? emoji.animated : !emoji.animated))
    .toJSON();
  const pageItems = emojis.slice((page - 1) * 20, page * 20);

  await interaction.reply({
    content: pageItems.map((emoji) => `${emoji} \`${emoji.name}\``).join('\n') || 'No custom emojis.',
    ephemeral: true
  });
}

async function remove(interaction) {
  const emoji = parseEmoji(interaction.options.getString('emoji', true));
  const existing = interaction.guild.emojis.cache.get(emoji.id);
  if (!existing) throw new Error('That emoji is not in this server.');

  await existing.delete('Removed by command');
  await interaction.reply({ content: 'Emoji removed.', ephemeral: true });
}

async function create(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const requestedName = interaction.options.getString('name', false);
  const source = subcommand === 'add'
    ? interaction.options.getString('url', true)
    : interaction.options.getString('emoji', true);
  const parsed = subcommand === 'add' ? null : parseEmoji(source);
  const url = subcommand === 'add'
    ? source
    : `https://cdn.discordapp.com/emojis/${parsed.id}.${parsed.animated ? 'gif' : 'png'}`;

  const buffer = await download(url);
  const created = await interaction.guild.emojis.create({
    attachment: buffer,
    name: requestedName || parsed?.name || `emoji_${parsed?.id || Date.now()}`
  });

  await interaction.reply({ content: `Created ${created}.`, ephemeral: true });
}

async function png(interaction) {
  const emoji = parseEmoji(interaction.options.getString('emoji', true));
  const source = `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}`;
  const buffer = await sharp(await download(source)).png().toBuffer();

  await interaction.reply({
    files: [new AttachmentBuilder(buffer, { name: `${emoji.id}.png` })],
    ephemeral: true
  });
}

module.exports = { list, remove, create, png };
