/**
 * Emoji registry.
 *
 * These IDs are the `ofa_*` emojis uploaded in the One For All Test server.
 * `emoji.<name>` is the `<:name:id>` string used in embeds and text;
 * `emoji.btn.<name>` is the raw ID for button builders.
 */
const IDS = {
  shield: '1573341242971136070',
  crown: '1573353205440712967',
  user: '1573353298235236372',
  channel: '1573353185089822961',
  globe: '1573353220313710722',
  link: '1573353233928167549',
  online: '1573353248205840458',
  offline: '1573353241205407784',
  play: '1573353262395031658',
  pause: '1573353255084359784',
  add: '1573353152064004137',
  remove: '1573353276563521596',
  trash: '1573353290840801381',
  back: '1573353170300575804',
  refresh: '1573353269692993628',
  settings: '1573353283370614957',
  close: '1573353198738219169',
  check: '1573353192089977004',
  warning: '1573353305432789072',
  bot: '1573353178081140746',
  info: '1573353227255021749',
  gavel: '1573353213137260676'
};

const emoji = {};
for (const [key, id] of Object.entries(IDS)) {
  emoji[key] = `<:ofa_${key}:${id}>`;
}

emoji.id = IDS;
emoji.btn = IDS;

module.exports = emoji;
