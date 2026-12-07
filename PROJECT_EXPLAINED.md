# UrCrush — Project Explained

A private Discord bot written in plain Node.js (CommonJS), using **discord.js v14** for the
Discord API and **Postgres (Supabase)** via `pg` for storage. No web server, no build step, no
TypeScript, no sharding. One process, one database.

---

## 1. What it does

| Area | Behaviour |
| --- | --- |
| **Anti-links** | Deletes messages containing links, with channel/role exclusions from `/antilinks`, per-user / per-role allow-lists of domains, and named groups that scope allowed domains to channels, categories, roles or users. |
| **Scam images** | Hashes posted images against reference scam screenshots and removes matches. Managed from `/settings` → Scam images; `/scamcheck` scans recent history. |
| **GIF-only channels** | Converts image/video uploads (videos capped at five seconds) in the chosen channel to GIFs, removes original posts and non-GIF messages, and preserves existing GIF uploads. |
| **Temp chat** | Tracks every message in a channel so they can all be deleted when the session is stopped. |
| **Voice** | `/vcmoveall` moves everyone from one voice channel to another. |
| **Emoji tools** | Add, steal, remove, list, and convert emojis to PNG. |
| **Sticker tools** | Add, steal, list, remove, and convert stickers to PNG. |
| **Utility** | `/ping`, `/nickedit`, `/config` get/set/list/reset. |
| **Settings panel** | `/settings` — an interactive embed with buttons, channel/role/user select menus, and modals, locked to the user who opened it. |

Settings are **per server** (guild). Commands are registered **per guild only** — the bot never
creates global commands, so it stays private to the servers it is invited to.

---

## 2. Tech stack

```
node >= 20
discord.js ^14.18   Discord gateway + REST + builders
pg                  Postgres client (Supabase)
sharp               image conversion (emoji/sticker -> PNG)
ffmpeg-static       bundled media conversion (image/video -> GIF)
dotenv              .env loading
```

Scripts: `npm start` (`node src/index.js`), `npm run dev` (`node --watch src/index.js`).

Required environment variables (`.env`):

- `DISCORD_TOKEN` — bot token (required)
- `CLIENT_ID` — application ID used for slash-command registration (required)
- `OWNER_ID` — optional; this user bypasses every permission check for commands and the panel
  (anti-links still filters them unless explicitly bypassed)
- `SUPABASEURL` — Postgres connection string (required unless `SUPABASE_POOLER_URL` is set)
- `SUPABASE_POOLER_URL` — IPv4 session-pooler connection string; preferred because Supabase's
  direct `db.<ref>.supabase.co` host is IPv6-only

Fatal error at startup if `DISCORD_TOKEN` or `CLIENT_ID` is missing (`src/config.js`), or if neither
Supabase URL is set (`src/data/database.js`).

---

## 3. File map

```
src/
  index.js            Entry point: client login, guild command registration, event wiring
  config.js           .env loading + required-variable validation
  emoji.js            Application emoji registry
  bot/
    client.js         discord.js client + intents
    registerCommands.js  Per-guild slash-command registration
    events/           messageCreate + interactionCreate handlers
  commands/           One folder per slash command
  data/
    database.js       Postgres pool, table creation, guild/temp-chat helpers
    guildConfig.js    getGuildSettings / updateGuildSetting / resetGuildSettings
    settings.js       Setting definitions (types + defaults), parsing/validation
    tempChannel.js    Temp-chat session read/write helpers
  features/           antilinks, gifonly, scamdetect/, tempchat
  panels/settings/    /settings views, interactions, modals
  utils/              permissions, formatting, duration parsing
```

`src/data/database.js` is the only file that runs SQL. It keeps a `pg.Pool` connected through
Supabase's IPv4 session pooler and exposes async helpers; the rest of the app uses
`guildConfig.js` / `tempChannel.js`.

Both of those keep an in-memory copy: settings for 30 seconds, temp-chat sessions until they are
saved or deleted. Supabase is in another region, and without the cache each chat message and each
panel click waited on network round trips, which pushed interactions past Discord's 3-second
deadline. Only writes touch the database now.

---

## 4. Startup flow

`src/index.js`:

1. **Client** created with intents: `Guilds`, `GuildMessages`, `MessageContent`, `GuildMembers`.
   `MessageContent` is required for anti-links and GIF-only; it must be enabled in the Discord
   Developer Portal.
2. `start()` → `connectDatabase()` (connects to Supabase via `pg` and creates the tables if
   missing) → `client.login()`.
3. On `ClientReady`, it loops every guild the bot is in and calls
   `REST.put(Routes.applicationGuildCommands(clientId, guild.id), { body: commands })`.
   Same thing on `GuildCreate`, so newly added servers get commands immediately.
4. Two event listeners:
   - `MessageCreate` → `handleMessage(message)`
   - `InteractionCreate` → `/settings` → `showSettings`, otherwise
     `handleSettingsInteraction` (returns `true` if consumed), otherwise `handleCommand`.
     Any thrown error is caught and replied to with an ephemeral "Something went wrong".

---

## 5. Data model

Two tables, created automatically on boot.

### `guild_configs`

| Column | Meaning |
| --- | --- |
| `guild_id` (PK) | Discord guild ID |
| `settings_json` | Whole settings object serialised as JSON |
| `updated_at` | Epoch ms of last write |

Because the schema is flexible, adding a new setting only requires an entry in
`src/settings.js` — no migration.

### `temp_channels`

| Column | Meaning |
| --- | --- |
| `guild_id` (PK) | **One temp session per guild**, not per channel |
| `channel_id` | Channel the session is running in |
| `started_by` | User who started it |
| `message_ids_json` | Array of tracked message IDs |
| `stats_json` | Counters: `total`, `text`, `images`, `stickers`, `attachments` |
| `started_at` | Epoch ms |

Note: the primary key is `guild_id`, so starting a session in a second channel the same guild will be
refused with "Temporary chat is already active in #channel".

---

## 6. Settings catalog (`src/settings.js`)

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `antiLinksEnabled` | boolean | `true` | Master switch for link deletion |
| `antiLinksExcludedChannels` | id-list | `[]` | Channels where links are fully allowed |
| `antiLinksExcludedRoles` | id-list | `[]` | Roles whose members may post any link |
| `antiLinksUserRules` | rules | `[]` | `[{ userId, domains: [] }]` |
| `antiLinksRoleRules` | rules | `[]` | `[{ roleId, domains: [] }]` |
| `gifOnlyEnabled` | boolean | `false` | Master switch for GIF filtering |
| `gifOnlyChannelId` | channel | `null` | The single GIF-only channel |
| `tempChatCategoryId` | channel | `null` | Currently unused (reserved) |

`defaults()` builds the full object from the definitions, and `getGuildSettings()`
does `{ ...defaults(), ...stored }`, so missing/new keys always resolve to a default.

`parseSetting()` validates values coming from `/config set`: booleans must be `true`/`false`,
channels accept `<#id>` or a raw snowflake, id-lists accept comma-separated mentions/IDs and are
de-duplicated. `rules` type is explicitly rejected — those are only editable through the
anti-links panel.

---

## 7. Message pipeline (`src/bot/events/messageCreate.js`)

For every non-bot guild message, in order:

1. Load settings.
2. **Scam images** (`src/features/scamdetect/`): when `scamDetectEnabled`, every image URL in every
   channel from attachments, embeds and image links is downloaded, hashed with a 64-bit dHash, and
   compared with the reference hashes in `src/hacked-id-images`. A Hamming distance within the
   built-in threshold deletes the message, applies the optional `timeout` / `kick` / `ban`
   punishment, and posts a warning. When no hash matches and `scamDetectTextScan` is on, tall
   screenshot-shaped images are run through OCR (`ocr.js`, tesseract in a worker thread) and the
   extracted text is scored against the scam wording in `phrases.js` — that catches edited reposts
   with a different creator, amount or domain. The warning can be disabled, kept forever, or
   auto-deleted after `scamDetectWarningLifetimeSeconds`, and its text comes from the custom
   templates in `scamDetectMessages` (random pick, `{user}` / `{action}` placeholders) or the
   default text.
   The module is split by responsibility:
   `images.js` (find/download), `hash.js` (dHash + distance), `references.js` (reference cache),
   `scan.js` (hash pass then text pass), `phrases.js` (scam wording score), `ocr.js` (tesseract),
   `punish.js` (moderation), `warning.js` (template pick/render),
   `enforce.js` (delete + warn).
3. **GIF-only**: if enabled, the message is in the configured channel and `hasGif()` is false →
   delete and return.
   `hasGif()` looks at attachment `contentType === 'image/gif'`, attachment filename/URL ending in
   `.gif`, any URL in the message content, and embed URL / embed image URL.
4. **Anti-links**: skip if disabled, the author is bypassed, the channel is bypassed, the channel's
   category is bypassed, or the author has an excluded role. Otherwise:
   - `getAllowedDomains()` unions domains from the author's user rule, every role rule, and every
     **group** whose channels, category, roles or users match this message. Groups let admins bundle
     domains with a scope, e.g. a `Socials` group with `instagram.com` attached to `#socials`.
     A rule or group containing `*` allows every hostname in its scope.
   - `messageHasDisallowedLink()` extracts URLs (`http(s)://`, `www.`, `discord.gg/…`,
     `discord.com/invite/…`), bare domains whose TLD is in a known list (`evil.com`, `x.dev/…`),
     and link URLs carried by embeds. Filenames (`image.png`), code (`node.js`) and emails
     (`foo@evil.com`) are ignored; Discord CDN attachment URLs are skipped.
   - Each hostname is matched against the allow-list, where a domain matches itself **and** its
     subdomains (`host === domain || host.endsWith('.' + domain)`).
   - If any link is disallowed: delete the message, then post a warning mentioning the author and
     delete it after 4 seconds. A failed delete is logged and reported as not actioned (no warning).
5. **Temp-chat tracking**: only when none of the filters removed the message. If a session exists
   for this guild **and** this channel, push the message ID and increment the counters.

Private-DM messages and bot authors are ignored entirely.

---

## 8. Commands (`src/commands.js`)

All definitions are built with `SlashCommandBuilder` and converted with `.toJSON()` for
registration. Most carry `setDefaultMemberPermissions(...)`, and handlers double-check
permissions themselves (`hasManageGuild` / `hasPermission`), with `OWNER_ID` always allowed.

- **/ping** — latency reply.
- **/settings** — opens the interactive panel (handled in `index.js`, not `commands.js`).
- **/config list | get | set | reset** — plain-text view/editor of the settings object.
  `reset` writes `defaults()` in one shot.
- **/antilinks status | toggle | exclude-channel | exclude-role | allow-user | allow-role** —
  CLI equivalent of the panel, including `add` / `remove` / `list` for domain rules. `status`
  replies with an embed (status, groups, exclusions, rules) and an **Open settings** button that
  jumps into `/settings`. Named groups are managed from `/settings` → Anti-links; channel/role
  exclusions live here.
- **/gifonly set | disable | status**
- **/scamcheck [limit]** — scans up to 500 recent messages in the current channel for images that
  match the reference scam screenshots and deletes them in bulk batches of 99 (no individual
  deletes; messages Discord skips because they are older than 14 days are counted as skipped).
  Refuses to run while the detector is disabled. `scamcheck/scanChannel.js` holds the paginated
  scan.
- **/nickedit user nickname** — checks `member.manageable` before editing.
- **/emoji add | steal | remove | list | png** and **/emoji2png** — `add` downloads a URL,
  `steal` pulls the emoji from Discord's CDN, `list` paginates 20 per page with an
  all/static/animated filter, `png` converts GIF/PNG through `sharp` and attaches the result.
- **/sticker add | steal | list | remove | convert** — same pattern; `convert` returns a PNG.
- **/tempchat start | stop | status** — `start` replies (and records the reply ID), `stop`
  fetches and deletes every tracked message, reports how many were deleted and how long the
  session ran, then removes the DB row.

Errors thrown inside a handler bubble up to the global `InteractionCreate` catch, which replies
ephemerally with a generic message — so `throw new Error('You need Manage Nicknames permission.')`
never reaches the user as-is.

---

## 9. Settings UI (`src/settingsUi.js`)

A small state machine driven by the `customId` prefix `settings:<section>:<action>[:<target>]`.

Views: `homeView`, `antiLinksView`, `antiUsersView`, `antiRolesView`, `antiGroupsView`,
`antiGroupView`, `antiGroupFieldView`, `antiGroupPickerView`, `antiGroupDeleteView`, `gifView`.
Each returns `{ embeds, components }` which is fed to
`interaction.update(...)`, so the panel edits in place instead of spamming new messages.

Interaction types handled:

- **Buttons** — navigation, toggles, clear exclusions, disable GIF-only, reset all.
- **Channel/Role/User select menus** — pick a channel, role, user, category or group member to
  open its configuration screen.
- **Modals** — `settings:anti:<user|role>-modal:<targetId>` with one `domains` text input.
  Submitting an empty value removes that rule; submitting domains upserts it.

Every interaction is permission-checked (`hasManageGuild`) before touching the DB, and the panel is
replied to ephemerally so only the caller sees it.

---

## 10. Permissions summary

| Gate | Where |
| --- | --- |
| `ManageGuild` | `/settings`, `/config`, `/antilinks`, `/gifonly`, general settings |
| `ManageGuildExpressions` | `/emoji*`, `/sticker` |
| `ManageNicknames` | `/nickedit` |
| `ManageMessages` | `/tempchat` |
| `OWNER_ID` | bypasses all permission checks above; anti-links still applies unless the user is explicitly bypassed |

The bot itself needs `Manage Messages` (to delete), `Manage Expressions` (emojis/stickers),
`Manage Nicknames`, and `Read Message History` in the relevant channels.

---

## 11. Things worth knowing / known rough edges

These were found by reading the code — useful before relying on it in production.

1. **`src/index.js:41` has a typo:** `handleMessage(message).catch((error) => {W`.
   The stray `W` is a valid expression, so the file parses, but any message-handling error throws
   a `ReferenceError: W is not defined` inside the catch block. Should be `{`.
2. **Temp chat is per guild, not per channel**, despite the wording of the command and the
   `/settings` embed ("in this channel"). The `temp_channels` primary key is `guild_id`.
3. **`/tempchat status` prints `undefined`** for "tracked messages" immediately after `start`,
   because `stats` is empty until the first message arrives (`existing.stats.total`).
4. **`removeExpiredTempChannels` is a no-op stub** (`return client`) and is never called — nothing
   ever expires automatically; sessions only end via `/tempchat stop`.
5. **Tracked message IDs are never pruned.** If a tracked message is deleted manually, the ID stays
   in the JSON array, and the array grows unbounded for long sessions.
6. **Groups have no on/off switch** — the only way to retire a group is the **Delete group** button in
   `/settings` → Anti-links → Groups; a disabled flag would let admins keep the configuration around
   while turning it off.
7. **`handleSticker` has a redundant ternary** — both branches read the `url` option.
8. **Anti-links is enabled by default** (`default: true`), so a fresh install starts deleting links
   in every channel until configured.
9. **Sensor/permissions mismatch:** `/antilinks allow-user` and `allow-role` accept `action: list`
   without requiring the user/role option, which is fine, but `add` silently falls through to
   `filtered.push(...)` even when domains normalise to an empty list — no, that case *is* guarded;
   the unguarded case is `action` values other than add/remove/list, which Discord prevents.
10. **No graceful shutdown** — no `SIGINT` handler, so the `pg` pool is not closed explicitly;
    Postgres cleans up the connection when the process exits, but a shutdown hook calling
    `closeDatabase()` would be tidier.

---

## 12. Running it

```bash
# 1. Node 20+
node -v

# 2. Create .env in the project root
DISCORD_TOKEN=your-bot-token
CLIENT_ID=your-application-id
OWNER_ID=optional-your-user-id
SUPABASEURL=postgresql://postgres:password@db.<ref>.supabase.co:5432/postgres
SUPABASE_POOLER_URL=postgresql://postgres.<ref>:password@aws-1-<region>.pooler.supabase.com:5432/postgres

# 3. Install and run
npm install
npm start                  # or: npm run dev
```

Then in the Discord Developer Portal:

- Enable **Message Content Intent** (required for anti-links and GIF-only).
- Invite the bot with `bot` + `applications.commands` scopes.
- The bot registers commands the moment it joins a guild and on every restart.

Wipe all settings and sessions by running `TRUNCATE guild_configs, temp_channels;` in the Supabase
SQL editor.

---

## 13. Architecture in one picture

```
Discord Gateway
   │
   ├─ MessageCreate ──► messageCreate.handleMessage
   │                      ├─ getGuildSettings ──► guildConfig ──► database.js ──► Supabase
   │                      ├─ Scam-image filter   (scamdetect/)
   │                      ├─ GIF-only filter      (delete / pass)
   │                      ├─ Anti-links filter    (antilinks.js) (delete + warn / pass)
   │                      └─ Temp-chat tracking   (tempchat.js)
   │
   └─ InteractionCreate
          ├─ /settings ──► panels/settings
          │                   └─ buttons/selects/modals ──► handleSettingsInteraction
          └─ other commands ──► commands/*
                                 └─ updateGuildSetting ──► database.js ──► Supabase
```
