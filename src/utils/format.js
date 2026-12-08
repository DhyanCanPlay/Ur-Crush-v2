/** Human-readable value for /config replies. */
const ID_MENTIONS = {
  antiLinksExcludedChannels: (id) => `<#${id}>`,
  antiLinksExcludedCategories: (id) => `<#${id}>`,
  antiLinksExcludedRoles: (id) => `<@&${id}>`,
  antiLinksExcludedUsers: (id) => `<@${id}>`
};

function formatValue(value, key) {
  if (value === null || value === undefined || value === '') return 'not set';
  if (Array.isArray(value)) {
    if (key === 'antiLinksGroups') return `${value.length} group(s)`;
    if (key === 'scamDetectMessages') return value.length ? `${value.length} message(s)` : 'default text';
    if (key === 'tempVcHubs') return value.length ? `${value.length} hub(s)` : 'none';
    if (!value.length) return 'none';
    const mention = ID_MENTIONS[key] || ((id) => `<#${id}>`);
    return value.map(mention).join(', ');
  }
  if (typeof value === 'boolean') return value ? 'enabled' : 'disabled';
  if (key?.endsWith('ChannelId') || key?.endsWith('CategoryId')) return `<#${value}>`;
  return key ? String(value) : `<#${value}>`;
}

module.exports = { formatValue };
