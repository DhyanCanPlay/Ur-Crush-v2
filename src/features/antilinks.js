/**
 * Link detection and enforcement.
 *
 * A link is allowed when its hostname matches an allow-listed domain exactly or
 * as a subdomain. Domains come from per-user rules, per-role rules, and named
 * groups scoped to channels, categories, roles or users. Users, roles, channels
 * and categories can also be excluded from filtering entirely.
 */
const { ChannelType, EmbedBuilder } = require('discord.js');

/**
 * Category that owns a channel. Threads point at their parent text channel, so
 * walk one more level to reach the category.
 */
function categoryIdOf(channel) {
  if (!channel) return null;
  if (channel.type === ChannelType.GuildCategory) return channel.id;
  const parent = channel.parent;
  if (parent?.type === ChannelType.GuildCategory) return parent.id;
  if (parent) return parent.parentId || null;
  return channel.parentId || null;
}

function normalizeDomain(domain) {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/^\*\./, '')
    .split('/')[0]
    .split(':')[0];
}

function normalizeDomains(value) {
  const domains = Array.isArray(value) ? value : value.split(',');
  return [
    ...new Set(
      domains
        .map(normalizeDomain)
        .filter((domain) => domain === '*' || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain))
    )
  ];
}

const LINK_PATTERN = /(?:https?:\/\/|www\.|discord\.gg\/|discord(?:app)?\.com\/invite\/)[^\s<]+/gi;
const BARE_DOMAIN_PATTERN =
  /(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?![a-z0-9-])(?:\/[^\s<]*)?/gi;

// Only treat a bare token as a domain when its TLD is real. This keeps
// `image.png`, `node.js` and version strings from being deleted as links.
const KNOWN_TLDS = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'io', 'ai', 'app', 'dev', 'co', 'me', 'tv',
  'gg', 'xyz', 'info', 'biz', 'online', 'site', 'store', 'shop', 'link', 'live', 'news', 'blog',
  'cloud', 'tech', 'social', 'media', 'video', 'music', 'art', 'design', 'studio', 'agency',
  'email', 'chat', 'fun', 'games', 'life', 'world', 'space', 'zone', 'club', 'pro', 'vip', 'top',
  'icu', 'ltd', 'group', 'team', 'network', 'systems', 'solutions', 'services', 'digital',
  'marketing', 'finance', 'money', 'bank', 'tax', 'law', 'legal', 'health', 'care', 'clinic',
  'doctor', 'hospital', 'pharmacy', 'school', 'academy', 'university', 'college', 'institute',
  'church', 'foundation', 'charity', 'ngo', 'wiki', 'page', 'website', 'host', 'press', 'review',
  'reviews', 'rocks', 'codes', 'tools', 'run', 'build', 'work', 'works', 'city', 'land', 'earth',
  'today', 'now', 'one', 'plus', 'cool', 'love', 'dating',
  'us', 'uk', 'in', 'ca', 'au', 'de', 'fr', 'es', 'it', 'nl', 'be', 'ch', 'at', 'se', 'no', 'dk',
  'fi', 'pl', 'pt', 'ie', 'nz', 'sg', 'my', 'id', 'ph', 'th', 'vn', 'jp', 'kr', 'cn', 'hk', 'tw',
  'br', 'mx', 'ar', 'cl', 'za', 'ng', 'ke', 'eg', 'sa', 'ae', 'il', 'tr', 'ru', 'ua', 'cz', 'gr',
  'hu', 'ro', 'bg', 'hr', 'sk', 'si', 'rs', 'lt', 'lv', 'ee', 'is', 'lu', 'mt', 'cy'
]);

function extractLinks(content) {
  const rawLinks = [...content.matchAll(LINK_PATTERN)].map(([raw]) => raw);
  const explicitLinks = new Set(rawLinks);
  const withoutLinks = content.replace(LINK_PATTERN, ' ');
  const bareLinks = [...withoutLinks.matchAll(BARE_DOMAIN_PATTERN)].map(([raw]) => raw);

  return [...new Set([...rawLinks, ...bareLinks])].map((raw) => {
    try {
      const url = new URL(raw.match(/^https?:\/\//i) ? raw : `https://${raw}`);
      const hostname = normalizeDomain(url.hostname);
      const tld = hostname.split('.').pop();
      if (!explicitLinks.has(raw) && !KNOWN_TLDS.has(tld)) return null;
      return { raw, hostname };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

/**
 * Text the filter should inspect. Discord users cannot author rich embeds
 * directly, but link-preview and webhook embeds still carry a URL worth
 * checking; attachment CDN URLs are deliberately ignored so normal uploads do
 * not look like links.
 */
function isDiscordCdn(url) {
  try {
    return /(^|\.)(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/i.test(
      new URL(url).hostname
    );
  } catch {
    return false;
  }
}

function collectMessageText(message) {
  const parts = [message.content || ''];
  for (const embed of message.embeds || []) {
    if (embed?.url && !isDiscordCdn(embed.url)) parts.push(embed.url);
    if (embed?.author?.url && !isDiscordCdn(embed.author.url)) parts.push(embed.author.url);
  }
  return parts.filter(Boolean).join('\n');
}

function domainAllowed(hostname, domains) {
  return domains.includes('*') || domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

/**
 * A group applies to a message when the channel, its parent category, the
 * author, or one of the author's roles is listed in the group. Groups are
 * additive: every matching group contributes its allowed domains.
 */
function groupMatchesContext(message, group, roleCache = message.member?.roles.cache) {
  if ((group.channelIds || []).includes(message.channelId)) return true;
  const categoryId = categoryIdOf(message.channel);
  if (categoryId && (group.categoryIds || []).includes(categoryId)) return true;
  if ((group.userIds || []).includes(message.author?.id)) return true;
  return Boolean(roleCache && (group.roleIds || []).some((roleId) => roleCache.has(roleId)));
}

function getGroupAllowedDomains(message, settings) {
  const roleCache = message.member?.roles.cache;
  const domains = [];
  for (const group of settings.antiLinksGroups || []) {
    if (groupMatchesContext(message, group, roleCache)) domains.push(...(group.domains || []));
  }
  return domains;
}

function getAllowedDomains(message, settings) {
  const domains = [];
  const userRule = settings.antiLinksUserRules.find((rule) => rule.userId === message.author.id);
  if (userRule) domains.push(...userRule.domains);

  for (const role of message.member?.roles.cache.values() || []) {
    const roleRule = settings.antiLinksRoleRules.find((rule) => rule.roleId === role.id);
    if (roleRule) domains.push(...roleRule.domains);
  }

  domains.push(...getGroupAllowedDomains(message, settings));
  return [...new Set(domains)];
}

function messageHasDisallowedLink(content, allowedDomains) {
  const links = extractLinks(content);
  return links.some((link) => !domainAllowed(link.hostname, allowedDomains));
}

function isExcluded(message, settings) {
  if (settings.antiLinksExcludedUsers?.includes(message.author.id)) return true;
  if (settings.antiLinksExcludedChannels.includes(message.channelId)) return true;
  const categoryId = categoryIdOf(message.channel);
  if (categoryId && settings.antiLinksExcludedCategories?.includes(categoryId)) return true;
  return Boolean(
    message.member?.roles.cache.some((role) => settings.antiLinksExcludedRoles.includes(role.id))
  );
}

/**
 * Deletes the message and posts a short warning when it contains a link that is
 * not allowed. Returns true when action was taken. No implicit bypass exists:
 * owners and managers are filtered too unless explicitly listed.
 */
async function enforceAntiLinks(message, settings) {
  if (!settings.antiLinksEnabled || isExcluded(message, settings)) {
    return false;
  }

  const allowedDomains = getAllowedDomains(message, settings);
  if (!messageHasDisallowedLink(collectMessageText(message), allowedDomains)) return false;

  try {
    await message.delete();
  } catch (error) {
    console.error('Unable to delete message for anti-links:', error.message);
    return false;
  }

  const warning = await message.channel
    .send({
      content: `${message.author}`,
      embeds: [
        new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle('Link removed')
          .setDescription('That message contained a link, and links aren’t allowed in this channel.')
          .setFooter({ text: 'This notice disappears in 4 seconds.' })
      ]
    })
    .catch((error) => {
      console.error('Unable to send anti-links warning:', error.message);
      return null;
    });

  if (warning) setTimeout(() => warning.delete().catch(() => {}), 4000);
  return true;
}

module.exports = {
  normalizeDomains,
  extractLinks,
  domainAllowed,
  groupMatchesContext,
  getGroupAllowedDomains,
  getAllowedDomains,
  messageHasDisallowedLink,
  enforceAntiLinks
};
