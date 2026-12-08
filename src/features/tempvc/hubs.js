/**
 * Multi-hub configuration and Duo / Trio / Squad preset helpers for Temp VC.
 *
 * Guilds can configure multiple Join-to-Create hubs in `settings.tempVcHubs`
 * while staying backward-compatible with the legacy single-hub fields
 * (`tempVcHubChannelId`, `tempVcCategoryId`, `tempVcNameTemplate`,
 * `tempVcDefaultUserLimit`).
 */

const { ChannelType } = require('discord.js');
const { DEFAULT_NAME_TEMPLATE } = require('./naming');

const MAX_HUBS_PER_GUILD = 10;
const SQUAD_PRESET_IDS = Object.freeze(['duo', 'trio', 'squad']);

const TEMP_VC_PRESETS = Object.freeze({
  duo: Object.freeze({
    id: 'duo',
    label: 'Duo',
    description: '2-person voice room',
    userLimit: 2,
    defaultHubName: 'Join Duo',
    defaultNameTemplate: "{user}'s Duo"
  }),
  trio: Object.freeze({
    id: 'trio',
    label: 'Trio',
    description: '3-person voice room',
    userLimit: 3,
    defaultHubName: 'Join Trio',
    defaultNameTemplate: "{user}'s Trio"
  }),
  squad: Object.freeze({
    id: 'squad',
    label: 'Squad',
    description: '4-person voice room',
    userLimit: 4,
    defaultHubName: 'Join Squad',
    defaultNameTemplate: "{user}'s Squad"
  }),
  unlimited: Object.freeze({
    id: 'unlimited',
    label: 'Unlimited',
    description: 'No user limit',
    userLimit: 0,
    defaultHubName: 'Join to Create',
    defaultNameTemplate: DEFAULT_NAME_TEMPLATE
  })
});

const PRESET_ORDER = Object.freeze(['duo', 'trio', 'squad', 'unlimited']);

function getPreset(presetId) {
  if (!presetId) return null;
  return TEMP_VC_PRESETS[String(presetId).toLowerCase()] || null;
}

function normalizeHubEntry(entry, settings = {}) {
  if (!entry || typeof entry.channelId !== 'string' || !entry.channelId.trim()) return null;

  const presetObj = getPreset(entry.preset);
  const fallbackTemplate =
    presetObj?.defaultNameTemplate || settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE;
  const fallbackLimit = Number.isInteger(presetObj?.userLimit)
    ? presetObj.userLimit
    : Number.isInteger(settings.tempVcDefaultUserLimit)
      ? settings.tempVcDefaultUserLimit
      : 0;

  const rawLimit = entry.userLimit;
  const userLimit =
    Number.isInteger(rawLimit) && rawLimit >= 0 && rawLimit <= 99 ? rawLimit : fallbackLimit;

  const rawTemplate =
    typeof entry.nameTemplate === 'string' && entry.nameTemplate.trim()
      ? entry.nameTemplate.trim().slice(0, 100)
      : fallbackTemplate;

  return {
    channelId: entry.channelId.trim(),
    categoryId: entry.categoryId ? String(entry.categoryId).trim() : null,
    nameTemplate: rawTemplate,
    userLimit,
    preset: presetObj ? presetObj.id : 'custom'
  };
}

/**
 * Returns the deduplicated list of configured Temp VC hubs for a guild,
 * synthesizing the legacy `tempVcHubChannelId` entry if it is not yet in
 * `tempVcHubs`.
 */
function getConfiguredHubs(settings) {
  if (!settings) return [];

  const hubs = [];
  const seen = new Set();

  if (Array.isArray(settings.tempVcHubs)) {
    for (const raw of settings.tempVcHubs) {
      const normalized = normalizeHubEntry(raw, settings);
      if (!normalized || seen.has(normalized.channelId)) continue;
      seen.add(normalized.channelId);
      hubs.push(normalized);
    }
  }

  if (settings.tempVcHubChannelId && !seen.has(settings.tempVcHubChannelId)) {
    hubs.unshift({
      channelId: settings.tempVcHubChannelId,
      categoryId: settings.tempVcCategoryId ?? null,
      nameTemplate: settings.tempVcNameTemplate || DEFAULT_NAME_TEMPLATE,
      userLimit: Number.isInteger(settings.tempVcDefaultUserLimit)
        ? settings.tempVcDefaultUserLimit
        : 0,
      preset: 'custom'
    });
  }

  return hubs;
}

/**
 * Finds the configured hub matching `channelId`, or returns `null`.
 */
function findHubByChannelId(settings, channelId) {
  if (!channelId) return null;
  return getConfiguredHubs(settings).find((hub) => hub.channelId === channelId) || null;
}

/**
 * Inserts or updates a hub entry in the guild's hub list.
 * Throws if adding a brand-new hub would exceed `MAX_HUBS_PER_GUILD`.
 */
function upsertHub(settings, hubInput) {
  const normalized = normalizeHubEntry(hubInput, settings);
  if (!normalized) {
    throw new Error('A valid hub voice channel is required.');
  }

  const existing = getConfiguredHubs(settings);
  const index = existing.findIndex((entry) => entry.channelId === normalized.channelId);

  if (index >= 0) {
    const next = [...existing];
    next[index] = normalized;
    return {
      hubs: next,
      hub: normalized,
      primaryHubChannelId: next[0]?.channelId ?? null,
      updated: true
    };
  }

  if (existing.length >= MAX_HUBS_PER_GUILD) {
    throw new Error(`You can configure at most ${MAX_HUBS_PER_GUILD} Temp VC hubs per server.`);
  }

  const next = [...existing, normalized];
  return {
    hubs: next,
    hub: normalized,
    primaryHubChannelId: next[0]?.channelId ?? null,
    updated: false
  };
}

/**
 * Removes a hub by `channelId` from the guild's configured hubs.
 */
function removeHub(settings, channelId) {
  const existing = getConfiguredHubs(settings);
  const next = existing.filter((entry) => entry.channelId !== channelId);
  return {
    hubs: next,
    primaryHubChannelId: next[0]?.channelId ?? null,
    removed: next.length !== existing.length
  };
}

function formatHubSummary(hub) {
  const limitText = hub.userLimit ? `limit ${hub.userLimit}` : 'unlimited';
  const presetTag = hub.preset && hub.preset !== 'custom' ? `${hub.preset.toUpperCase()} · ` : '';
  return `<#${hub.channelId}> (${presetTag}${limitText} · \`${hub.nameTemplate}\`)`;
}

/**
 * Provisions Join-to-Create trigger voice channels for the given preset IDs
 * (defaults to Duo, Trio, Squad), skipping any preset that already has an
 * active configured hub in the guild.
 */
async function createPresetTriggerHubs({
  guild,
  settings,
  category = null,
  presetIds = SQUAD_PRESET_IDS,
  reason = 'Temp VC preset trigger channels'
}) {
  const existingHubs = getConfiguredHubs(settings);
  const channelsCache = guild?.channels?.cache;
  const skipped = [];
  const toCreate = [];

  for (const presetId of presetIds) {
    const preset = getPreset(presetId);
    if (!preset) continue;

    const already = existingHubs.find((hub) => {
      if (hub.preset !== preset.id) return false;
      if (channelsCache && typeof channelsCache.has === 'function' && channelsCache.size > 0) {
        return channelsCache.has(hub.channelId);
      }
      return true;
    });

    if (already) {
      skipped.push(already);
    } else {
      toCreate.push(preset);
    }
  }

  let workingSettings = {
    ...settings,
    tempVcHubs: existingHubs,
    tempVcHubChannelId: existingHubs[0]?.channelId ?? settings?.tempVcHubChannelId ?? null
  };

  if (!toCreate.length) {
    return {
      created: [],
      skipped,
      hubs: existingHubs,
      primaryHubChannelId: workingSettings.tempVcHubChannelId,
      categoryId: category?.id ?? settings?.tempVcCategoryId ?? null
    };
  }

  if (existingHubs.length + toCreate.length > MAX_HUBS_PER_GUILD) {
    throw new Error(
      `Adding ${toCreate.length} trigger hub(s) would exceed the limit of ${MAX_HUBS_PER_GUILD} hubs per server.`
    );
  }

  let targetCategoryId = category?.id ?? settings?.tempVcCategoryId ?? null;
  let createdCategory = null;

  if (!targetCategoryId) {
    createdCategory = await guild.channels.create({
      name: 'Temp Voice',
      type: ChannelType.GuildCategory,
      reason
    });
    targetCategoryId = createdCategory.id;
  }

  const created = [];
  try {
    for (const preset of toCreate) {
      const channel = await guild.channels.create({
        name: preset.defaultHubName,
        type: ChannelType.GuildVoice,
        parent: targetCategoryId,
        reason
      });

      const result = upsertHub(workingSettings, {
        channelId: channel.id,
        categoryId: targetCategoryId,
        nameTemplate: preset.defaultNameTemplate,
        userLimit: preset.userLimit,
        preset: preset.id
      });

      workingSettings = {
        ...workingSettings,
        tempVcHubs: result.hubs,
        tempVcHubChannelId: result.primaryHubChannelId
      };
      created.push(result.hub);
    }
  } catch (error) {
    if (createdCategory && created.length === 0) {
      await createdCategory.delete?.('Rollback failed Temp VC preset trigger setup').catch(() => {});
    }
    throw error;
  }

  return {
    created,
    skipped,
    hubs: workingSettings.tempVcHubs,
    primaryHubChannelId: workingSettings.tempVcHubChannelId,
    categoryId: targetCategoryId
  };
}

module.exports = {
  MAX_HUBS_PER_GUILD,
  SQUAD_PRESET_IDS,
  TEMP_VC_PRESETS,
  PRESET_ORDER,
  getPreset,
  normalizeHubEntry,
  getConfiguredHubs,
  findHubByChannelId,
  upsertHub,
  removeHub,
  formatHubSummary,
  createPresetTriggerHubs
};
