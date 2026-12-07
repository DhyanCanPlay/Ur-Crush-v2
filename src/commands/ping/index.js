/** `/ping` — quick latency check. */
const { SlashCommandBuilder } = require('discord.js');

const data = new SlashCommandBuilder()
  .setName('ping')
  .setDescription('Check whether the bot is online.');

async function execute(interaction) {
  await interaction.reply({ content: `Pong! ${interaction.client.ws.ping}ms`, ephemeral: true });
}

module.exports = { data, execute };
