/** `/emoji2png` — shortcut for `/emoji png`. */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { hasPermission } = require('../../utils/permissions');
const { png } = require('../emoji/handlers');

const data = new SlashCommandBuilder()
  .setName('emoji2png')
  .setDescription('Convert a custom emoji to PNG.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
  .addStringOption((option) => option.setName('emoji').setDescription('Custom emoji').setRequired(true));

async function execute(interaction) {
  if (!hasPermission(interaction, PermissionFlagsBits.ManageGuildExpressions)) {
    await interaction.reply({ content: 'You need Manage Expressions permission.', ephemeral: true });
    return;
  }

  await png(interaction);
}

module.exports = { data, execute };
