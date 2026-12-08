/**
 * Central command registry.
 *
 * Every command is a folder with `data` (slash definition) and `execute`:
 *
 *   commands/<name>/data.js   -> name, description, options/subcommands
 *   commands/<name>/index.js  -> execute() and helpers
 *
 * To add a command: create that folder, then add it to `slashCommands` below.
 * Registration and routing both read this list.
 */
const ping = require('./ping');
const settings = require('./settings');
const config = require('./config');
const antilinks = require('./antilinks');
const gifonly = require('./gifonly');
const nickedit = require('./nickedit');
const emoji = require('./emoji');
const emoji2png = require('./emoji2png');
const sticker = require('./sticker');
const tempchat = require('./tempchat');
const tempvc = require('./tempvc');
const scamcheck = require('./scamcheck');
const vcmoveall = require('./vcmoveall');

const slashCommands = [
  ping,
  settings,
  config,
  antilinks,
  gifonly,
  nickedit,
  emoji,
  emoji2png,
  sticker,
  tempchat,
  tempvc,
  scamcheck,
  vcmoveall
];

const commands = slashCommands.map((command) => command.data.toJSON());
const commandMap = new Map(slashCommands.map((command) => [command.data.name, command]));

module.exports = { commands, commandMap, slashCommands };
