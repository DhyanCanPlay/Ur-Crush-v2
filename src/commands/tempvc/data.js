/**
 * `/tempvc` slash definition.
 * Single `/tempvc setup` command that opens the interactive Components V2 setup panel.
 */
const { PermissionFlagsBits, SlashCommandBuilder } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('tempvc')
  .setDescription('Configure Join-to-Create temporary voice channels.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('setup')
      .setDescription('Open the interactive Temp VC setup and trigger-channel panel.')
  );

module.exports = { data };
