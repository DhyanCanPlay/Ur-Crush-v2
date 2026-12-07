/**
 * Guild command registration.
 *
 * A full PUT replaces the guild's command list, so commands left over from an
 * older version disappear on startup. Global commands are cleared for the same
 * reason: this bot only ever uses guild commands.
 */
const { REST, Routes } = require('discord.js');
const { discordToken, clientId } = require('../config');
const { commands } = require('../commands');

const rest = new REST({ version: '10' }).setToken(discordToken);

async function clearGlobalCommands() {
  await rest.put(Routes.applicationCommands(clientId), { body: [] });
  console.log('Cleared global commands.');
}

async function registerCommands(guild) {
  await rest.put(Routes.applicationGuildCommands(clientId, guild.id), { body: commands });
  console.log(`Registered private guild commands in ${guild.name} (${guild.id})`);
}

async function registerAll(guilds) {
  await clearGlobalCommands().catch((error) => {
    console.error('Unable to clear global commands:', error.message);
  });

  for (const guild of guilds.values()) {
    await registerCommands(guild).catch((error) => {
      console.error(`Unable to register commands in ${guild.name}:`, error.message);
    });
  }
}

module.exports = { clearGlobalCommands, registerCommands, registerAll };
