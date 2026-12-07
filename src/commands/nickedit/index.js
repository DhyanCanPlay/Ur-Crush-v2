/** `/nickedit` — set another member's nickname. */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { hasPermission } = require('../../utils/permissions');

const data = new SlashCommandBuilder()
  .setName('nickedit')
  .setDescription('Edit a user’s nickname.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames)
  .addUserOption((option) => option.setName('user').setDescription('Member').setRequired(true))
  .addStringOption((option) => option.setName('nickname').setDescription('New nickname').setRequired(true));

async function execute(interaction) {
  if (!hasPermission(interaction, PermissionFlagsBits.ManageNicknames)) {
    throw new Error('You need Manage Nicknames permission.');
  }

  const member = await interaction.guild.members.fetch(interaction.options.getUser('user', true).id);
  if (!member.manageable) throw new Error('I cannot manage that member.');

  await member.setNickname(interaction.options.getString('nickname', true), 'Nickname edited by command');
  await interaction.reply({ content: `Updated ${member}’s nickname.`, ephemeral: true });
}

module.exports = { data, execute };
