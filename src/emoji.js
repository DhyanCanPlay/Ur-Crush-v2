/**
 * Application emoji registry.
 *
 * Emoji IDs differ per Discord application, so the registry is resolved at
 * startup from the bot's own application emojis and from the emojis of every
 * guild it is in. There is no Unicode fallback: if an emoji cannot be found,
 * the built-in production IDs are kept.
 *
 * `emoji.<name>` is the `<:name:id>` string used in embeds and text;
 * `emoji.btn.<name>` is the raw ID for button builders.
 */
const IDS = {
  shield: '1573502683677991033',
  crown: '1573502753794433156',
  user: '1573502801236070512',
  channel: '1573502742410956910',
  globe: '1573502764619661345',
  link: '1573502770978234559',
  online: '1573502778809127228',
  offline: '1573504425803128862',
  play: '1573502785306234932',
  pause: '1573502781963108412',
  add: '1573502732747407370',
  remove: '1573502791333322896',
  trash: '1573502798161510480',
  back: '1573502735893135521',
  refresh: '1573502788518805575',
  settings: '1573502794944741476',
  close: '1573502749713240246',
  check: '1573502745703350365',
  warning: '1573502804444717220',
  bot: '1573502739055648898',
  info: '1573502768025440308',
  gavel: '1573502761075474514'
};

const emoji = {};
for (const [key, id] of Object.entries(IDS)) {
  emoji[key] = `<:ofa_${key}:${id}>`;
}

emoji.id = { ...IDS };
emoji.btn = emoji.id;

function listEmojis(source) {
  if (!source) return [];
  if (typeof source.values === 'function') return [...source.values()];
  return Array.isArray(source) ? source : [];
}

/**
 * Match `ofa_*` emojis by name, preferring application emojis (they render in
 * every guild) and then guild emojis. Unmatched names keep the built-in IDs.
 */
function applyEmojis(applicationEmojis, guildEmojis = []) {
  const applications = listEmojis(applicationEmojis);
  const guilds = listEmojis(guildEmojis);
  const counts = { application: 0, guild: 0, builtIn: 0 };

  for (const [key, staticId] of Object.entries(IDS)) {
    const name = `ofa_${key}`;
    const applicationMatch = applications.find((entry) => entry.name === name);
    const guildMatch = guilds.find((entry) => entry.name === name);
    const match = applicationMatch || guildMatch;

    if (applicationMatch) counts.application += 1;
    else if (guildMatch) counts.guild += 1;
    else counts.builtIn += 1;

    emoji[key] = match ? match.toString() : `<:${name}:${staticId}>`;
    emoji.id[key] = match ? match.id : staticId;
  }

  return counts;
}

/** Resolve emoji IDs from the running bot's application and guilds. */
async function loadEmojis(client) {
  let applicationEmojis = [];

  try {
    applicationEmojis = await client.application.emojis.fetch();
  } catch (error) {
    console.error('[Emoji] Could not load application emojis:', error.message);
  }

  const guildEmojis = [];
  for (const guild of client.guilds.cache.values()) {
    guildEmojis.push(...guild.emojis.cache.values());
  }

  const counts = applyEmojis(applicationEmojis, guildEmojis);
  console.log(
    `[Emoji] Resolved ${counts.application} application and ${counts.guild} guild emoji(s)` +
      (counts.builtIn ? `, ${counts.builtIn} built-in` : '') +
      '.'
  );
  return emoji;
}

emoji.applyEmojis = applyEmojis;
emoji.loadEmojis = loadEmojis;

module.exports = emoji;
