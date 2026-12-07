/**
 * UrCrush entry point.
 *
 * Builds the client, wires events, registers commands and logs in. Everything
 * else lives in bot/, commands/, panels/, features/, data/ and utils/.
 *
 * sharp is capped before anything else loads it: the deployment target is a
 * free Oracle instance with 1 GB of RAM and one shared core, so image work must
 * not keep its own cache or fight over threads.
 */
const sharp = require('sharp');

sharp.cache(false);
sharp.concurrency(1);

const { Events } = require('discord.js');
const { client } = require('./bot/client');
const { discordToken, ownerId } = require('./config');
const { connectDatabase } = require('./data/database');
const { registerCommands, registerAll } = require('./bot/registerCommands');
const { handleMessage } = require('./bot/events/messageCreate');
const { handleInteraction } = require('./bot/events/interactionCreate');
const { loadScamImages } = require('./features/scamdetect');

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  await registerAll(readyClient.guilds.cache);
  loadScamImages().catch((error) => {
    console.error('Unable to load scam reference images:', error.message);
  });
});

client.on(Events.GuildCreate, (guild) => {
  registerCommands(guild).catch((error) => {
    console.error(`Unable to register commands in ${guild.name}:`, error.message);
  });
});

client.on(Events.MessageCreate, (message) => {
  handleMessage(message).catch((error) => {
    console.error('Message handling error:', error);
  });
});

client.on(Events.InteractionCreate, handleInteraction);

client.rest.on('rateLimited', (info) => {
  console.warn(
    `[RateLimit] ${info.method} ${info.route} retry ${Math.round(info.timeToReset)}ms` +
      `${info.global ? ' (global)' : ''}`
  );
});

async function start() {
  await connectDatabase();
  await client.login(discordToken);
}

if (ownerId) {
  console.log(`Owner controls enabled for ${ownerId}`);
}

start().catch((error) => {
  console.error('Unable to start bot:', error);
  process.exitCode = 1;
});
