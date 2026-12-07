/**
 * `/vcmoveall` slash definition.
 * Options only — behaviour lives in ./index.js.
 */
const { ChannelType, SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const VOICE_TYPES = [ChannelType.GuildVoice, ChannelType.GuildStageVoice];

const data = new SlashCommandBuilder()
  .setName('vcmoveall')
  .setDescription('Move all connected members from one voice channel to another.')
  .setDefaultMemberPermissions(PermissionFlagsBits.MoveMembers)
  .addChannelOption((option) =>
    option
      .setName('from')
      .setDescription('Voice channel to move everyone out of')
      .addChannelTypes(...VOICE_TYPES)
      .setRequired(true)
  )
  .addChannelOption((option) =>
    option
      .setName('to')
      .setDescription('Voice channel to move everyone into')
      .addChannelTypes(...VOICE_TYPES)
      .setRequired(true)
  );

module.exports = { data };
