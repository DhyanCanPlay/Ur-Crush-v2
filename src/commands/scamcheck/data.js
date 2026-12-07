/** `/scamcheck` slash definition. */
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('scamcheck')
  .setDescription('Scan recent messages for known scam images.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addIntegerOption((option) =>
    option
      .setName('limit')
      .setDescription('How many recent messages to scan (default 100, max 500)')
      .setMinValue(1)
      .setMaxValue(500)
      .setRequired(false)
  );

module.exports = { data };
