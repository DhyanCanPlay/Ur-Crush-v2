/**
 * Application emoji registry.
 *
 * These are application emojis (app 1365761071822147584), so they render in
 * every server the bot joins. `emoji.<name>` is the `<:name:id>` string used in
 * embeds and text; `emoji.btn.<name>` is the raw ID for button builders.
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

const FALLBACK = {
    shield: '🛡️', crown: '👑', user: '👤', channel: '📁', globe: '🌐', link: '🔗',
    online: '🟢', offline: '🔴', play: '▶️', pause: '⏸️', add: '➕', remove: '➖',
    trash: '🗑️', back: '◀️', refresh: '🔄', settings: '⚙️', close: '❌', check: '✅',
    warning: '⚠️', bot: '🤖', info: 'ℹ️', gavel: '🔨'
};

const emoji = {};
for (const [key, id] of Object.entries(IDS)) {
    emoji[key] = `<:ofa_${key}:${id}>`;
}

emoji.id = IDS;
emoji.fallback = FALLBACK;
emoji.btn = IDS;

module.exports = emoji;
