/**
 * Environment variables. `.env` supplies DISCORD_TOKEN, CLIENT_ID and
 * optionally OWNER_ID (owner always passes permission checks).
 */
require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

module.exports = {
  discordToken: required('DISCORD_TOKEN'),
  clientId: required('CLIENT_ID'),
  ownerId: process.env.OWNER_ID || ''
};
