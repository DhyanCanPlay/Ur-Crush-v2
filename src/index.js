/**
 * UrCrush entry point.
 *
 * Builds the client, wires events, registers commands and logs in. Everything
 * else lives in bot/, commands/, panels/, features/, data/ and utils/.
 */
const { Events } = require('discord.js');
const { client } = require('./bot/client');
const { discordToken, ownerId } = require('./config');
const { connectDatabase } = require('./data/database');
const { registerCommands, registerAll } = require('./bot/registerCommands');
const { handleMessage } = require('./bot/events/messageCreate');
const { handleInteraction } = require('./bot/events/interactionCreate');
const { handleVoiceState } = require('./bot/events/voiceStateUpdate');
const { loadScamImages } = require('./features/scamdetect');
const { handleChannelDelete, reconcileTempVcs } = require('./features/tempvc');

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  reconcileTempVcs(readyClient).catch((error) => {
    console.error('Unable to reconcile temp VCs:', error);
  });
  loadScamImages().catch((error) => {
    console.error('Unable to load scam reference images:', error.message);
  });
  await registerAll(readyClient.guilds.cache);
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

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  handleVoiceState(oldState, newState).catch((error) => {
    console.error('Voice state handling error:', error);
  });
});

client.on(Events.ChannelDelete, (channel) => {
  handleChannelDelete(channel).catch((error) => {
    console.error('Channel delete handling error:', error);
  });
});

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
