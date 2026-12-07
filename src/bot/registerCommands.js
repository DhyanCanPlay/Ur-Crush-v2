/**
 * Guild command registration.
 *
 * Guild commands update instantly, which is why this bot never registers global
 * commands.
 */
const { REST, Routes } = require('discord.js');
const { discordToken, clientId } = require('../config');
const { commands } = require('../commands');

async function registerCommands(guild) {
  const rest = new REST({ version: '10' }).setToken(discordToken);
  await rest.put(Routes.applicationGuildCommands(clientId, guild.id), { body: commands });
  console.log(`Registered private guild commands in ${guild.name} (${guild.id})`);
}

async function registerAll(guilds) {
  for (const guild of guilds.values()) {
    await registerCommands(guild).catch((error) => {
      console.error(`Unable to register commands in ${guild.name}:`, error.message);
    });
  }
}

module.exports = { registerCommands, registerAll };
