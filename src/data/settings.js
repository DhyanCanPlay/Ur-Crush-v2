/**
 * Settings schema.
 *
 * `definitions` is the single place that knows every key, its type and default.
 * Adding a setting here makes it available to /config automatically.
 */
const definitions = {
  antiLinksEnabled: {
    description: 'Delete links posted by members',
    type: 'boolean',
    default: true
  },
  antiLinksExcludedChannels: {
    description: 'Channels where links are allowed',
    type: 'id-list',
    default: []
  },
  antiLinksExcludedCategories: {
    description: 'Categories where links are allowed',
    type: 'id-list',
    default: []
  },
  antiLinksExcludedRoles: {
    description: 'Roles whose members may post links',
    type: 'id-list',
    default: []
  },
  antiLinksExcludedUsers: {
    description: 'Users who may post links anywhere',
    type: 'id-list',
    default: []
  },
  antiLinksUserRules: {
    description: 'Per-user allowed link domains',
    type: 'rules',
    default: []
  },
  antiLinksRoleRules: {
    description: 'Per-role allowed link domains',
    type: 'rules',
    default: []
  },
  antiLinksGroups: {
    description: 'Named groups bundling domains with channels, categories, roles and users',
    type: 'groups',
    default: []
  },
  scamDetectEnabled: {
    description: 'Remove images that match a known scam screenshot',
    type: 'boolean',
    default: true
  },
  scamDetectPunishment: {
    description: 'Action taken after a scam image is removed',
    type: 'choice',
    default: 'none',
    choices: ['none', 'timeout', 'kick', 'ban']
  },
  scamDetectTimeoutMinutes: {
    description: 'Timeout length in minutes when the punishment is timeout',
    type: 'number',
    default: 60
  },
  scamDetectWarningEnabled: {
    description: 'Post a warning when a scam image is removed',
    type: 'boolean',
    default: true
  },
  scamDetectWarningLifetimeSeconds: {
    description: 'Seconds before the warning deletes itself (0 = keep it)',
    type: 'number',
    default: 5
  },
  scamDetectMessages: {
    description: 'Custom warning messages (managed from /settings)',
    type: 'messages',
    default: []
  },
  gifOnlyEnabled: {
    description: 'Enable GIF-only filtering',
    type: 'boolean',
    default: false
  },
  gifOnlyChannelId: {
    description: 'Channel where only GIFs may be posted',
    type: 'channel',
    default: null
  },
  tempChatCategoryId: {
    description: 'Category for temporary chat channels',
    type: 'channel',
    default: null
  },
  tempVcEnabled: {
    description: 'Enable Join-to-Create temporary voice channels',
    type: 'boolean',
    default: false
  },
  tempVcHubChannelId: {
    description: 'Join-to-Create voice channel',
    type: 'channel',
    default: null
  },
  tempVcCategoryId: {
    description: 'Category for created temporary voice channels',
    type: 'channel',
    default: null
  },
  tempVcNameTemplate: {
    description: 'Name template for new temp VCs ({user}, {username})',
    type: 'string',
    default: "{user}'s VC",
    maxLength: 100
  },
  tempVcDefaultUserLimit: {
    description: 'Default user limit for new temp VCs (0 = unlimited, max 99)',
    type: 'number',
    default: 0,
    min: 0,
    max: 99,
    integer: true
  },
  tempVcLogChannelId: {
    description: 'Text channel for Temp VC activity logs',
    type: 'channel',
    default: null
  },
  tempVcHubs: {
    description: 'Configured Join-to-Create hubs (managed via /tempvc or /settings)',
    type: 'hubs',
    default: []
  }
};

function defaults() {
  return Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => [key, definition.default])
  );
}

function getSettingDescription(key) {
  return definitions[key]?.description || 'Unknown setting';
}

function parseSetting(key, value) {
  const definition = definitions[key];
  if (!definition) {
    throw new Error(`Unknown setting "${key}".`);
  }

  if (definition.type === 'boolean') {
    if (value !== 'true' && value !== 'false') {
      throw new Error(`"${key}" must be true or false.`);
    }
    return value === 'true';
  }

  if (definition.type === 'channel') {
    if (value === '' || value === 'none' || value === 'null') return null;
    const channelId = value.replace(/[<#>]/g, '');
    if (!/^\d{15,25}$/.test(channelId)) {
      throw new Error(`"${key}" must be a channel mention or channel ID.`);
    }
    return channelId;
  }

  if (definition.type === 'number') {
    const trimmed = String(value ?? '').trim();
    const number = trimmed === '' ? NaN : Number(trimmed);
    if (!Number.isFinite(number)) {
      throw new Error(`"${key}" must be a number.`);
    }
    if (definition.integer && !Number.isInteger(number)) {
      throw new Error(`"${key}" must be a whole number.`);
    }
    if (
      (definition.min !== undefined && number < definition.min) ||
      (definition.max !== undefined && number > definition.max)
    ) {
      if (definition.min !== undefined && definition.max !== undefined) {
        throw new Error(`"${key}" must be between ${definition.min} and ${definition.max}.`);
      }
      if (definition.min !== undefined && number < definition.min) {
        throw new Error(`"${key}" must be at least ${definition.min}.`);
      }
      throw new Error(`"${key}" must be at most ${definition.max}.`);
    }
    return number;
  }

  if (definition.type === 'string') {
    const trimmed = String(value ?? '').trim();
    if (!trimmed) {
      throw new Error(`"${key}" cannot be empty.`);
    }
    if (definition.maxLength && trimmed.length > definition.maxLength) {
      throw new Error(`"${key}" must be at most ${definition.maxLength} characters.`);
    }
    return trimmed;
  }

  if (definition.type === 'choice') {
    if (!definition.choices.includes(value)) {
      throw new Error(`"${key}" must be one of: ${definition.choices.join(', ')}.`);
    }
    return value;
  }

  if (definition.type === 'id-list') {
    const ids = value
      .split(',')
      .map((id) => id.trim().replace(/[<#@&>]/g, ''))
      .filter(Boolean);
    if (ids.some((id) => !/^\d{15,25}$/.test(id))) {
      throw new Error(`"${key}" must be a comma-separated list of Discord IDs.`);
    }
    return [...new Set(ids)];
  }

  if (definition.type === 'rules') {
    throw new Error(`"${key}" can only be changed from the anti-links settings panel.`);
  }

  if (definition.type === 'groups') {
    throw new Error(`"${key}" can only be changed from /settings -> Anti-links -> Groups.`);
  }

  if (definition.type === 'messages') {
    throw new Error(`"${key}" can only be changed from /settings -> Scam images -> Messages.`);
  }

  if (definition.type === 'hubs') {
    throw new Error(`"${key}" can only be changed via /tempvc setup or /settings -> Temp VC.`);
  }

  return value;
}

module.exports = { definitions, defaults, getSettingDescription, parseSetting };
