# UrCrush Discord Bot

Private Discord bot using Discord slash commands and Supabase Postgres.

## Setup

1. Install Node.js 20 or newer.
2. Fill in the existing private `.env` file with `DISCORD_TOKEN`, `CLIENT_ID`, and Supabase credentials:
   - `SUPABASEURL` — the Postgres connection string (direct `db.<ref>.supabase.co` is IPv6-only).
   - `SUPABASE_POOLER_URL` — the IPv4 session-pooler connection string (preferred). Find it in
     Supabase Dashboard → Connect → Session pooler, or set `SUPABASEURL` to it directly.
3. Run `npm start`.

Tables (`guild_configs`, `temp_channels`) are created automatically on startup.

The bot automatically registers commands privately in every server where it is installed. It never registers global commands, and settings are stored separately by each server ID.
Enable the **Message Content Intent** in the Discord Developer Portal for anti-links and GIF-only filtering.

## Available commands

- `/settings` opens the interactive settings menu with buttons and channel/role/user selectors. The panel is locked to the member who opened it.
- `/ping` checks that the bot is online.
- `/config list` shows the current server settings.
- `/config get key:<setting>` shows one setting.
- `/config set key:<setting> value:<value>` changes a setting.
- `/config reset` restores defaults.
- `/antilinks` enables link filtering (URLs, bare domains, and embed links; filenames and emails are ignored), full user/role/channel/category bypasses, and per-user/per-role allowed-domain rules. Use `*` as a rule/group domain to allow every domain.
- `/settings` → **Anti-links** holds the link settings: user rules, role rules, and named groups (create a group, add its domains, then attach channels, categories, roles, or users — e.g. a “Socials” group allowed only in `#socials`). Channel/role exclusions remain available through `/antilinks`. `/config set antiLinksGroups` is intentionally blocked because groups are edited from the panel.
- `/gifonly` configures a channel that converts image/video uploads to GIFs (videos are capped at five seconds) and removes original posts and non-GIF messages.
- `/scamcheck [limit]` scans recent messages in the current channel for images that match the reference scam screenshots, deleting matches.
- `/settings` → **Scam images** enables the detector, chooses delete/timeout/kick/ban, edits the timeout length (presets, or custom `30m` / `2h` / `1d` / `1w` / `1 month`), turns the warning notice on/off, sets how long it stays, manages custom warning messages (add/delete, `{user}` and `{action}` placeholders), and toggles **Text scan**. Images are scanned in every channel: first by pixel hash, then (when Text scan is on) by reading the text inside tall screenshots, so edited reposts with a different creator or amount are caught as well. Reference images live in `src/hacked-id-images`.
- `/nickedit` changes a member’s nickname.
- `/emoji` adds, steals, removes, lists, and converts custom emojis to PNG.
- `/sticker` adds, steals, removes, lists, and converts stickers to PNG.
- `/tempchat start|stop` tracks and removes messages from a temporary session in the current channel.
- `/vcmoveall from:<voice> to:<voice>` moves all connected members from one voice channel to another.

Only members with the relevant Discord permission can use management commands. Settings and temporary-chat records are stored in Supabase Postgres.
