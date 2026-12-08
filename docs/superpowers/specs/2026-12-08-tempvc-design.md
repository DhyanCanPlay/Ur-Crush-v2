# Temporary Voice Channels (Temp VC) — Design Spec

**Date:** 2026-12-08  
**Project:** Ur-Crush-v2  
**Status:** Draft (Pending User Review)

---

## 1. Overview & Goals

Add a Join-to-Create temporary voice channel subsystem to Ur-Crush-v2.

- **Intended outcome:** Server members join a designated "Join to Create" voice hub and are automatically moved into their own temporary voice channel with an in-channel control panel. When all non-bot members leave, the channel is automatically deleted.
- **Target audience:** Private Discord servers managed via Ur-Crush-v2.
- **Admin configuration:** One hub per server, manageable via both `/tempvc` slash commands and a dedicated **Temp VC** section in `/settings` (plus `/config`).
- **Owner controls (Core 5):** In-channel control panel posted in the temp VC's built-in text chat with **Rename**, **User Limit**, **Lock/Unlock**, **Permit user**, and **Reject/Kick user**.
- **Ownership policy:** If the creator leaves while other members remain inside, the room stays alive until empty and the original creator keeps ownership (no transfer/claim). Server admins (`ManageChannels`, `ManageGuild`, or `OWNER_ID`) can override controls.

---

## 2. Architecture & Module Map

The module follows the existing Ur-Crush-v2 layering (`bot/events` → `features` → `data`, with `commands` and `panels` handling Discord UI):

| Path | Responsibility |
| --- | --- |
| `src/data/database.js` | Add `temp_voice_channels` Postgres table and SQL CRUD helpers (`getTempVoiceChannel`, `listTempVoiceChannels`, `saveTempVoiceChannel`, `deleteTempVoiceChannel`). |
| `src/data/tempVoice.js` | Write-through in-memory cache (`channelId -> record`) over Postgres, mirroring `src/data/tempChannel.js`. Supports startup hydration, single lookup, guild listing, save, and delete. |
| `src/data/settings.js` | Add 5 Temp VC guild setting definitions and support `type: 'string'` and `min`/`max` validation for `type: 'number'` in `parseSetting()`. |
| `src/utils/format.js` | Format `*CategoryId` keys as `<#id>` alongside `*ChannelId`. |
| `src/features/tempvc/naming.js` | Pure channel name template formatter (`{user}`, `{username}`) and Discord-safe sanitization (1–100 chars, non-empty fallback). |
| `src/features/tempvc/permissions.js` | Authorization helpers (`canManageTempVc`, `canRejectTarget`) and Discord permission overwrite builders for room creation, lock/unlock, permit, and reject. |
| `src/features/tempvc/panel.js` | Builds the in-VC control panel embed + buttons and handles all `tempvc:*` button, select-menu, and modal interactions, including the local rename rate-limit guard. |
| `src/features/tempvc/index.js` | Core lifecycle orchestrator: `handleVoiceStateUpdate`, `handleChannelDelete`, `reconcileTempVcs`, and `createTempVcForMember` / `cleanupTempVcIfEmpty`. |
| `src/bot/events/voiceStateUpdate.js` | Thin Discord event wrapper forwarding `(oldState, newState)` to `features/tempvc`. |
| `src/bot/events/interactionCreate.js` | Route `tempvc:*` component/modal interactions before slash command dispatch (alongside `settings:*`). |
| `src/index.js` | Register `Events.VoiceStateUpdate`, `Events.ChannelDelete`, and call `reconcileTempVcs(readyClient)` during `Events.ClientReady`. |
| `src/commands/tempvc/data.js` | `/tempvc` slash command schema (`setup`, `disable`, `status`, `config`). |
| `src/commands/tempvc/index.js` | `/tempvc` command execution. |
| `src/commands/index.js` | Register `tempvc` in `slashCommands`. |
| `src/panels/settings/tempvc.js` | Dedicated `/settings` → Temp VC sub-panel (embed, controls, modal, interaction handler), mirroring `src/panels/settings/scam.js`. |
| `src/panels/settings/views.js` | Add Temp VC summary field and `Temp VC` button on `homeView`. |
| `src/panels/settings/interactions.js` | Route `settings:tempvc*` button, channel select, and modal interactions to `panels/settings/tempvc.js`. |

---

## 3. Data Model

### 3.1 Postgres Table (`temp_voice_channels`)

Created in `connectDatabase()` inside `src/data/database.js`:

```sql
CREATE TABLE IF NOT EXISTS temp_voice_channels (
  channel_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  panel_message_id TEXT,
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_temp_voice_channels_guild
  ON temp_voice_channels (guild_id);
```

Record shape returned by `database.js` and `tempVoice.js`:

```js
{
  channelId: string,
  guildId: string,
  ownerId: string,
  panelMessageId: string | null,
  locked: boolean,
  createdAt: Date
}
```

### 3.2 In-Memory Cache (`src/data/tempVoice.js`)

- `hydrated` boolean flag + `Map<channelId, record>`.
- `hydrateTempVcs()` loads all rows from Postgres into the cache once on startup (and returns all records for reconciliation).
- `getTempVc(channelId)` returns a `structuredClone` from cache (falls back to DB if not yet hydrated).
- `findOwnerTempVc(guildId, ownerId)` returns the first cached record for that `(guildId, ownerId)` pair, or `null`.
- `listGuildTempVcs(guildId)` returns cloned records belonging to `guildId`.
- `saveTempVc(record)` writes to Postgres first, then updates the cache.
- `removeTempVc(channelId)` deletes from Postgres first, then removes from cache.

### 3.3 Guild Settings (`src/data/settings.js`)

Five new keys (total 22 keys, safely within Discord's 25-choice limit on `/config`):

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `tempVcEnabled` | `boolean` | `false` | Enable Join-to-Create temporary voice channels |
| `tempVcHubChannelId` | `channel` | `null` | Join-to-Create voice channel |
| `tempVcCategoryId` | `channel` | `null` | Category for created temporary voice channels |
| `tempVcNameTemplate` | `string` | `"{user}'s VC"` | Name template for new temp VCs (`{user}`, `{username}`) |
| `tempVcDefaultUserLimit` | `number` | `0` | Default user limit for new temp VCs (0 = unlimited, max 99) |

`parseSetting()` additions:
- `type === 'string'`: trims value, rejects empty strings, and enforces `maxLength` (100 for `tempVcNameTemplate`).
- `type === 'number'`: honors optional `min` / `max` bounds (`0` to `99` for `tempVcDefaultUserLimit`, integer required when `integer: true`).

---

## 4. Voice Lifecycle & Edge-Case Handling

### 4.1 Joining the Hub Channel (`voiceStateUpdate`)

Triggered when `newState.channelId !== oldState.channelId` and `newState.channelId` equals the guild's `tempVcHubChannelId`:

1. **Guards:**
   - Ignore if `member.user.bot` is `true`.
   - Load guild settings via `getGuildSettings(guild.id)`; exit if `!settings.tempVcEnabled` or `settings.tempVcHubChannelId !== newState.channelId`.
2. **Existing room check:**
   - Look up `findOwnerTempVc(guild.id, member.id)`.
   - If an active room exists in the guild (`guild.channels.cache.get(existing.channelId)`), move the member into their existing room instead of creating a duplicate. If the cached channel no longer exists in Discord, remove the stale DB record and proceed to creation.
3. **Per-user concurrency lock & cooldown:**
   - Keyed by `${guild.id}:${member.id}`.
   - If already in `pendingCreations`, return immediately.
   - If the user created a temp VC less than `5000ms` ago (`creationCooldowns`), return immediately (prevents spam creation).
4. **Target category & permission verification:**
   - Resolve target category: `settings.tempVcCategoryId` (if it exists and is `ChannelType.GuildCategory`), otherwise the hub channel's `parentId` (may be `null` if the hub is uncategorized).
   - Check bot permissions (`ManageChannels` and `MoveMembers`) on the target category (or guild if uncategorized). If missing, log `[TempVC] Missing ManageChannels/MoveMembers in <guild>` and abort cleanly.
5. **Channel creation:**
   - Format name via `formatTempVcName(settings.tempVcNameTemplate, member)`.
   - Build initial permission overwrites:
     - Inherit target category overwrites (if any) by cloning `category.permissionOverwrites.cache`.
     - Upsert explicit allow for the **bot** (`ViewChannel`, `Connect`, `ManageChannels`, `MoveMembers`, `SendMessages`).
     - Upsert explicit allow for the **owner** (`ViewChannel`, `Connect`).
   - Call `guild.channels.create({ name, type: ChannelType.GuildVoice, parent: parentId, userLimit, permissionOverwrites })`.
6. **Persist before moving:**
   - Save `{ channelId, guildId, ownerId: member.id, panelMessageId: null, locked: false, createdAt: new Date() }` to Postgres + cache immediately so any rapid leave event sees it.
7. **Move member + instant-disconnect guard:**
   - Re-verify `member.voice.channelId === settings.tempVcHubChannelId`; if the user already disconnected or moved away before creation finished, delete the newly created channel and its DB record immediately.
   - Call `await member.voice.setChannel(createdChannel)`. If moving fails (user disconnected mid-request), delete the created channel and its DB record immediately.
8. **Post control panel:**
   - Post the panel embed + 5 buttons inside `createdChannel` (Discord Text-in-Voice).
   - If sending succeeds, update the saved record with `panelMessageId`. If sending fails (e.g., missing `SendMessages` in voice text), log a warning and keep the voice channel functional.
9. **Release lock** in `finally` and record the cooldown timestamp on successful creation.

### 4.2 Leaving / Switching Out of a Temp VC (`voiceStateUpdate`)

Triggered when `oldState.channelId` is set and `oldState.channelId !== newState.channelId`:

1. Check `getTempVc(oldState.channelId)`. Ignore if not tracked.
2. Fetch/read the live channel from `oldState.guild.channels.cache.get(oldState.channelId)`. If already gone, call `removeTempVc(oldState.channelId)`.
3. Count non-bot members: `[...channel.members.values()].filter((m) => !m.user.bot).length`.
4. If non-bot count is `> 0`, do nothing (if the owner left while others remain, the room stays alive and ownership remains with `ownerId`).
5. If non-bot count is `0`:
   - Acquire a per-channel lock (`pendingDeletions`) to prevent double deletes from simultaneous disconnects.
   - Delete the channel via `channel.delete('Temporary voice channel empty')`, treating Discord error code `10003` (Unknown Channel) as success.
   - Call `removeTempVc(oldState.channelId)` and clear any rename-rate-limit state for that channel.

### 4.3 Manual Channel Deletion (`channelDelete`)

When `Events.ChannelDelete` fires for a guild channel:
1. If `getTempVc(channel.id)` exists, call `removeTempVc(channel.id)` and clear rename-rate-limit state.
2. If `channel.id === settings.tempVcHubChannelId`, set `tempVcEnabled = false` and `tempVcHubChannelId = null` in guild settings and log a notice so the bot does not reference a deleted hub.

### 4.4 Startup Reconciliation (`reconcileTempVcs`)

Called once inside `Events.ClientReady` after the client is ready:
1. Call `hydrateTempVcs()` to load all `temp_voice_channels` rows from Postgres into the in-memory cache.
2. For each record:
   - Look up `guild = client.guilds.cache.get(record.guildId)`. If not in guild, delete record.
   - Look up `channel = guild.channels.cache.get(record.channelId) || await guild.channels.fetch(record.channelId).catch(() => null)`.
   - If channel no longer exists, delete record.
   - If channel exists and has `0` non-bot members, delete the channel and delete the record.
   - Otherwise keep the channel and record active in cache.

---

## 5. In-VC Control Panel & Permissions

### 5.1 Authorization Rules (`src/features/tempvc/permissions.js`)

- **`canManageTempVc(interaction, record)`** returns `true` if any of the following hold:
  - `interaction.user.id === record.ownerId`
  - `isOwner(interaction.user.id)` (`OWNER_ID` in `.env`)
  - `interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)`
  - `interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)`
- **`canRejectTarget(actorId, targetMember, record, botUserId)`** returns `{ ok: true }` or `{ ok: false, reason }`:
  - Rejects if `targetMember.id === actorId` ("You cannot reject yourself.")
  - Rejects if `targetMember.id === record.ownerId` ("You cannot reject the room owner.")
  - Rejects if `targetMember.id === botUserId` ("You cannot reject the bot.")
  - Rejects if `isOwner(targetMember.id)` or `targetMember.permissions.has(PermissionFlagsBits.ManageChannels)` or `targetMember.permissions.has(PermissionFlagsBits.ManageGuild)` ("You cannot reject a server administrator.")

### 5.2 Panel Embed & Buttons (`src/features/tempvc/panel.js`)

Single embed showing:
- **Title:** Temp VC Controls (`<channel.name>`)
- **Fields:**
  - Owner: `<@ownerId>`
  - Status: `Unlocked` or `Locked`
  - User Limit: `Unlimited` or `<limit>`
- **Footer:** `Only the room owner or server admins can use these controls.`

Single `ActionRow` with 5 stateless buttons:

| Button | Custom ID | Style | Behavior |
| --- | --- | --- | --- |
| Rename | `tempvc:rename:<channelId>` | Secondary | Opens modal `tempvc:modal:rename:<channelId>` prefilled with current name (1–100 chars). |
| Limit | `tempvc:limit:<channelId>` | Secondary | Opens modal `tempvc:modal:limit:<channelId>` accepting `0`–`99` (`0` = unlimited). |
| Lock / Unlock | `tempvc:lock:<channelId>` | Secondary (when unlocked) / Primary (when locked) | Toggles `Connect` overwrite for `@everyone` (`false` when locked, `null` when unlocked), ensures owner + bot keep `Connect: true`, updates DB `locked`, and refreshes the panel message. |
| Permit | `tempvc:permit:<channelId>` | Success | Replies ephemerally with a `UserSelectMenu` (`tempvc:select:permit:<channelId>`, 1–5 users). On select, sets `Connect: true` overwrite per user and replies ephemerally. |
| Reject | `tempvc:reject:<channelId>` | Danger | Replies ephemerally with a `UserSelectMenu` (`tempvc:select:reject:<channelId>`, 1–5 users). On select, validates each user via `canRejectTarget`, sets `Connect: false` overwrite, disconnects them if currently inside the temp VC, and reports results ephemerally. |

### 5.3 Rename Rate-Limit Guard

Discord enforces a hard bucket of **2 channel renames per 10 minutes per channel**; exceeding it causes discord.js to queue the REST call for up to 10 minutes, timing out the interaction.

- Maintain an in-memory `Map<channelId, number[]>` storing rename timestamps within the last `600_000ms`.
- Before calling `channel.setName(...)` (and even before opening the Rename modal), prune timestamps older than 10 minutes.
- If `timestamps.length >= 2`, reply ephemerally with the remaining wait time (e.g., `Discord limits channel renames to 2 every 10 minutes. Try again in 4m 12s.`) instead of calling `setName`.
- Record the timestamp only after `channel.setName(...)` succeeds.

### 5.4 Interaction Deferral & Refresh

- Modal-opening buttons (`tempvc:rename:*`, `tempvc:limit:*`) do **not** defer before `showModal()`.
- Non-modal actions (`tempvc:lock:*`, `tempvc:select:*`, `tempvc:modal:*`) defer promptly or reply ephemerally cleanly, and refresh the panel message via `panelMessage.edit(buildPanelPayload(channel, record))` whenever room metadata changes (catching `Unknown Message` if someone deleted the panel message).

---

## 6. Commands & `/settings` Integration

### 6.1 `/tempvc` Slash Command (`src/commands/tempvc/`)

Default member permission: `PermissionFlagsBits.ManageGuild` (runtime check uses `hasManageGuild(interaction)` so `OWNER_ID` also passes).

- **`/tempvc setup [hub] [category] [name_template] [user_limit]`**
  - `hub` (optional `GuildVoice` channel): bind an existing hub channel. If omitted, auto-creates a `"Join to Create"` voice channel inside the chosen/created category.
  - `category` (optional `GuildCategory` channel): target spawn category. If both `hub` and `category` are omitted, auto-creates a `"Temp Voice"` category first and places the new hub inside it. If `hub` is provided and `category` is omitted, defaults `tempVcCategoryId` to `hub.parentId || null`.
  - `name_template` (optional string, max 100): overrides `tempVcNameTemplate` if provided.
  - `user_limit` (optional integer, 0–99): overrides `tempVcDefaultUserLimit` if provided.
  - Verifies bot has `ManageChannels` and `MoveMembers` before creating channels or saving; saves settings and sets `tempVcEnabled = true`.
- **`/tempvc disable`**
  - Sets `tempVcEnabled = false`. Existing active temp VCs stay open until empty; the hub channel is left untouched.
- **`/tempvc status`**
  - Shows enabled state, hub channel, spawn category, name template, default user limit, and active temp VCs (`<#channelId>` — owner `<@ownerId>`, locked/unlocked).
- **`/tempvc config [name_template] [user_limit]`**
  - Requires at least one option; validates and updates the provided setting(s).

### 6.2 `/settings` Panel Integration (`src/panels/settings/tempvc.js`)

- **`homeView`** (`src/panels/settings/views.js`):
  - Add inline status field **Temp VC** (`Enabled` + hub mention, or `Disabled`).
  - Add button `Temp VC` (`settings:tempvc`) to the existing button row (5 buttons total: Anti-links, GIF-only, Scam images, Temp VC, Close).
- **`tempVcView(settings)`** (`src/panels/settings/tempvc.js`):
  - Embed displays Status, Hub Channel, Spawn Category, Name Template, and Default User Limit.
  - Components:
    1. Row 1: `ChannelSelectMenu` (`settings:tempvc:hub`, channel type `GuildVoice`) to pick the Join-to-Create hub.
    2. Row 2: `ChannelSelectMenu` (`settings:tempvc:category`, channel type `GuildCategory`) to pick the spawn category.
    3. Row 3: Buttons:
       - `Enable` / `Disable` (`settings:tempvc:toggle`) — enabling requires `tempVcHubChannelId` to be set (otherwise replies ephemerally asking the admin to pick a hub or run `/tempvc setup`).
       - `Name & Limit` (`settings:tempvc:edit`) — opens modal `settings:tempvc:modal` to edit `tempVcNameTemplate` and `tempVcDefaultUserLimit`.
       - `Clear Category` (`settings:tempvc:clear-category`) — resets `tempVcCategoryId` to `null` (inherit hub category).
       - `Back` (`settings:home`).
- **`settings:tempvc:edit` modal routing:** Add `'settings:tempvc:edit'` to `MODAL_IDS` in `src/panels/settings/interactions.js` so the click is not deferred before `showModal()`.
- **`/config` compatibility:** Adding 5 keys brings `definitions` to 22 keys (under Discord's 25-choice limit) and keeps `/config list` under Discord's 2,000-character message limit (~1,700 chars with defaults).

---

## 7. Error Handling

- **Discord API errors:** Missing permissions (`50013`), unknown channel (`10003`), unknown message (`10008`), or member not in voice (`40032`) are caught and handled gracefully—never crashing the bot or leaving stale DB records.
- **Database failures:** Because `tempVoice.js` writes to Postgres before mutating the cache, a failed DB write never desynchronizes the cache. If a DB error occurs during channel creation, the newly created Discord channel is deleted as rollback.
- **Event isolation:** `voiceStateUpdate` and `channelDelete` handlers catch and log errors in `src/index.js` just like `messageCreate`.

---

## 8. Testing Strategy (`npm test` / `node --test`)

All new logic will be covered by unit tests using Node's built-in `node:test` and `node:assert/strict` (no extra dependencies):

1. **`src/features/tempvc/naming.test.js`**
   - Substitutes `{user}` (display name) and `{username}`.
   - Falls back cleanly when template is empty/whitespace or resolves to blank.
   - Clamps output to Discord's 100-character channel name limit.
2. **`src/features/tempvc/permissions.test.js`**
   - `canManageTempVc`: allows room owner, `ManageChannels`, `ManageGuild`, `OWNER_ID`; denies ordinary members.
   - `canRejectTarget`: allows rejecting regular members; blocks self, room owner, bot, and admins.
   - Initial overwrite builder preserves category overwrites and adds bot + owner allows.
3. **`src/features/tempvc/lifecycle.test.js`**
   - Hub join creates VC, persists record, moves member, and posts panel.
   - Joining hub when already owning an active temp VC redirects into the existing VC instead of creating a duplicate.
   - Instant disconnect before/during move deletes the newly created VC and DB record.
   - Leaving a temp VC with other non-bot members keeps it alive (including when the owner leaves).
   - Last non-bot member leaving deletes the VC and removes the DB record (even if a bot remains).
   - Manual deletion of a temp VC removes the DB record; manual deletion of the hub disables Temp VC.
   - Startup reconciliation removes missing channels and deletes empty leftover temp VCs while keeping occupied ones.
   - Rename rate-limit helper allows 2 renames in 10 minutes, blocks the 3rd with remaining wait time, and resets after 10 minutes.
4. **`src/data/tempVoice.test.js`**
   - Cache hydration, cache hit/miss, write-through save, delete, and guild/owner lookups using an injected mock database layer.
5. **Existing test suite**
   - Verify `npm test` passes completely with zero regressions (including `src/data/settings.js` parsing updates).
