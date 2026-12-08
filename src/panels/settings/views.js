/**
 * Settings panel screens.
 *
 * Each function returns a `{ embeds, components }` payload and never touches
 * the database. That makes the screens easy to preview and reuse.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  UserSelectMenuBuilder
} = require('discord.js');
const E = require('../../emoji');
const { getConfiguredHubs } = require('../../features/tempvc/hubs');

const GROUP_FIELDS = {
  domains: { key: 'domains', label: 'Domains', singular: 'domain', mention: (value) => value },
  channels: { key: 'channelIds', label: 'Channels', singular: 'channel', mention: (id) => `<#${id}>` },
  categories: { key: 'categoryIds', label: 'Categories', singular: 'category', mention: (id) => `<#${id}>` },
  roles: { key: 'roleIds', label: 'Roles', singular: 'role', mention: (id) => `<@&${id}>` },
  users: { key: 'userIds', label: 'Users', singular: 'user', mention: (id) => `<@${id}>` }
};

function channelMention(channelId) {
  return channelId ? `<#${channelId}>` : 'Not set';
}

function clip(text, max = 1024) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function mentionText(values, formatter) {
  return values.length ? clip(values.map(formatter).join(', ')) : 'None';
}

function displayName(guild, type, id) {
  if (type === 'users') {
    return guild?.members?.cache.get(id)?.user.username || guild?.users?.cache.get(id)?.username || id;
  }
  if (type === 'roles') return guild?.roles?.cache.get(id)?.name || id;
  return guild?.channels?.cache.get(id)?.name || id;
}

function optionLabel(guild, field, value) {
  if (field === 'domains') return value;
  const prefix = field === 'roles' || field === 'users' ? '@' : '#';
  return `${prefix}${displayName(guild, field, value)}`;
}

function channelTypesFor(field) {
  return field === 'categories'
    ? [ChannelType.GuildCategory]
    : [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildForum];
}

function removeMenu(group, field, guild) {
  const definition = GROUP_FIELDS[field];
  const values = group[definition.key] || [];

  return new StringSelectMenuBuilder()
    .setCustomId(`settings:anti:g:${group.id}:remove:${field}`)
    .setPlaceholder(`${E.trash} Select ${definition.label.toLowerCase()} to remove`)
    .setMinValues(1)
    .setMaxValues(Math.min(values.length, 25))
    .addOptions(
      values.slice(0, 25).map((value) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(clip(optionLabel(guild, field, value), 100))
          .setValue(value)
      )
    );
}

/**
 * One red button per current value so removal reads as removal. Falls back to
 * the select menu when there are more values than fit in the message.
 */
function removeButtonRows(group, field, guild) {
  const definition = GROUP_FIELDS[field];
  const values = group[definition.key] || [];

  if (values.length > 20) {
    return [new ActionRowBuilder().addComponents(removeMenu(group, field, guild))];
  }

  const rows = [];
  for (let index = 0; index < values.length; index += 5) {
    const row = new ActionRowBuilder();
    values.slice(index, index + 5).forEach((value, offset) => {
      row.addComponents(
        button(
          `settings:anti:g:${group.id}:rmitem:${field}:${index + offset}`,
          clip(optionLabel(guild, field, value), 80),
          ButtonStyle.Danger,
          E.trash
        )
      );
    });
    rows.push(row);
  }
  return rows;
}

function groupEmbed(group) {
  return new EmbedBuilder()
    .setColor(0x1abc9c)
    .setTitle(`${E.globe} ${group.name}`)
    .setDescription('Allowed domains apply wherever this group matches: its channels, categories, roles or users.')
    .addFields(
      { name: `${E.link} Domains`, value: mentionText(group.domains, GROUP_FIELDS.domains.mention), inline: false },
      { name: `${E.channel} Channels`, value: mentionText(group.channelIds, GROUP_FIELDS.channels.mention), inline: true },
      { name: `${E.channel} Categories`, value: mentionText(group.categoryIds, GROUP_FIELDS.categories.mention), inline: true },
      { name: `${E.crown} Roles`, value: mentionText(group.roleIds, GROUP_FIELDS.roles.mention), inline: true },
      { name: `${E.user} Users`, value: mentionText(group.userIds, GROUP_FIELDS.users.mention), inline: true }
    );
}

function button(customId, label, style = ButtonStyle.Secondary, emoji = null) {
  const built = new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function ruleText(rules, targetKey, mentionPrefix) {
  return rules.length
    ? rules.map((rule) => `${mentionPrefix}${rule[targetKey]}>: ${rule.domains.join(', ')}`).join('\n')
    : 'No rules configured.';
}

function homeView(settings) {
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`${E.settings} UrCrush Settings`)
    .setDescription('Choose a feature below to customize it. Changes are saved automatically.')
    .addFields(
      {
        name: `${E.shield} Anti-links`,
        value: `${settings.antiLinksEnabled ? E.online : E.offline} ${settings.antiLinksEnabled ? 'Enabled' : 'Disabled'}`,
        inline: true
      },
      {
        name: `${E.play} GIF-only channel`,
        value: settings.gifOnlyEnabled
          ? `${E.channel} ${channelMention(settings.gifOnlyChannelId)}`
          : `${E.offline} Disabled`,
        inline: true
      },
      {
        name: `${E.gavel} Scam images`,
        value: `${settings.scamDetectEnabled ? E.online : E.offline} ${settings.scamDetectEnabled ? 'Enabled' : 'Disabled'}`,
        inline: true
      },
      {
        name: `${E.channel} Temp VC`,
        value: (() => {
          if (!settings.tempVcEnabled) return `${E.offline} Disabled`;
          const hubs = getConfiguredHubs(settings);
          if (!hubs.length) return `${E.online} Enabled`;
          const extra = hubs.length > 1 ? ` +${hubs.length - 1} more` : '';
          return `${E.online} Enabled (${channelMention(hubs[0].channelId)}${extra})`;
        })(),
        inline: true
      },
      {
        name: `${E.channel} Temporary chat`,
        value: 'Use `/tempchat start` in a channel',
        inline: true
      }
    )
    .setFooter({ text: 'Only members with Manage Server can change settings.' });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button('settings:anti', 'Anti-links', ButtonStyle.Secondary, E.shield),
        button('settings:gif', 'GIF-only', ButtonStyle.Secondary, E.play),
        button('settings:scam', 'Scam images', ButtonStyle.Secondary, E.gavel),
        button('settings:tempvc', 'Temp VC', ButtonStyle.Secondary, E.channel),
        button('settings:close', 'Close', ButtonStyle.Danger, E.close)
      )
    ]
  };
}

function antiLinksView(settings) {
  const embed = new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle(`${E.shield} Anti-links Settings`)
    .setDescription('Manage user/role domain rules, or create named groups that scope allowed domains to channels, categories, roles or users.')
    .addFields(
      {
        name: `${E.online} Status`,
        value: settings.antiLinksEnabled ? 'Enabled' : 'Disabled',
        inline: true
      },
      {
        name: `${E.user} User rules`,
        value: `${settings.antiLinksUserRules.length} configured`,
        inline: true
      },
      {
        name: `${E.crown} Role rules`,
        value: `${settings.antiLinksRoleRules.length} configured`,
        inline: true
      },
      {
        name: `${E.globe} Groups`,
        value: `${settings.antiLinksGroups.length} configured`,
        inline: true
      }
    );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button('settings:anti:users', 'User rules', ButtonStyle.Secondary, E.user),
        button('settings:anti:roles', 'Role rules', ButtonStyle.Secondary, E.crown),
        button('settings:anti:groups', 'Groups', ButtonStyle.Secondary, E.globe)
      ),
      new ActionRowBuilder().addComponents(
        button(
          'settings:anti:toggle',
          settings.antiLinksEnabled ? 'Disable anti-links' : 'Enable anti-links',
          settings.antiLinksEnabled ? ButtonStyle.Danger : ButtonStyle.Success,
          settings.antiLinksEnabled ? E.pause : E.play
        ),
        button('settings:home', 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

function antiUsersView(settings) {
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(`${E.user} Anti-links: User rules`)
    .setDescription('A user with a rule may post links only from these domains. Use `*` to allow every domain. Leave domains empty in the modal to remove the rule.')
    .addFields({ name: `${E.user} Configured users`, value: ruleText(settings.antiLinksUserRules, 'userId', '<@') });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('settings:anti:user-select')
          .setPlaceholder('Choose a user to configure')
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(button('settings:anti', 'Back', ButtonStyle.Secondary, E.back))
    ]
  };
}

function antiRolesView(settings) {
  const embed = new EmbedBuilder()
    .setColor(0x9b59b6)
    .setTitle(`${E.crown} Anti-links: Role rules`)
    .setDescription('Members with a configured role may post links only from that role’s approved domains. Use `*` to allow every domain.')
    .addFields({ name: `${E.crown} Configured roles`, value: ruleText(settings.antiLinksRoleRules, 'roleId', '<@&') });

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId('settings:anti:role-rule-select')
          .setPlaceholder('Choose a role to configure')
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(button('settings:anti', 'Back', ButtonStyle.Secondary, E.back))
    ]
  };
}

function antiGroupsView(settings) {
  const groups = settings.antiLinksGroups;
  const embed = new EmbedBuilder()
    .setColor(0x1abc9c)
    .setTitle(`${E.globe} Anti-links: Groups`)
    .setDescription(
      groups.length
        ? clip(
            groups
              .slice(0, 15)
              .map(
                (group) =>
                  `**${group.name}** — ${group.domains.length} domain(s), ${group.channelIds.length} channel(s), ${group.categoryIds.length} category(ies), ${group.roleIds.length} role(s), ${group.userIds.length} user(s)`
              )
              .join('\n') + (groups.length > 15 ? `\n…and ${groups.length - 15} more.` : '')
          )
        : 'No groups yet. A group bundles allowed domains with the channels, categories, roles or users that may use them.'
    );

  const components = [];

  if (groups.length) {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('settings:anti:group-open')
          .setPlaceholder('Open a group')
          .addOptions(
            groups.slice(0, 25).map((group) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(clip(group.name, 100))
                .setValue(group.id)
                .setDescription(
                  clip(
                    `${group.domains.length} domain(s) · ${group.channelIds.length} channel(s) · ${group.roleIds.length} role(s)`,
                    100
                  )
                )
            )
          )
      )
    );
  }

  components.push(
    new ActionRowBuilder().addComponents(
      button('settings:anti:group-create', 'Create group', ButtonStyle.Success, E.add),
      button('settings:anti', 'Back', ButtonStyle.Secondary, E.back)
    )
  );

  return { embeds: [embed], components };
}

function antiGroupView(group) {
  const embed = groupEmbed(group);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button(`settings:anti:g:${group.id}:field:domains`, 'Domains', ButtonStyle.Secondary, E.link),
        button(`settings:anti:g:${group.id}:field:channels`, 'Channels', ButtonStyle.Secondary, E.channel),
        button(`settings:anti:g:${group.id}:field:categories`, 'Categories', ButtonStyle.Secondary, E.channel)
      ),
      new ActionRowBuilder().addComponents(
        button(`settings:anti:g:${group.id}:field:roles`, 'Roles', ButtonStyle.Secondary, E.crown),
        button(`settings:anti:g:${group.id}:field:users`, 'Users', ButtonStyle.Secondary, E.user),
        button(`settings:anti:g:${group.id}:delete`, 'Delete group', ButtonStyle.Danger, E.trash)
      ),
      new ActionRowBuilder().addComponents(button('settings:anti:groups', 'Back to groups', ButtonStyle.Secondary, E.back))
    ]
  };
}

function antiGroupFieldView(group, field, guild) {
  const definition = GROUP_FIELDS[field];
  const values = group[definition.key] || [];
  const plural = definition.label.toLowerCase();
  const singular = definition.singular;

  const embed = new EmbedBuilder()
    .setColor(0x1abc9c)
    .setTitle(`${E.globe} ${group.name}: ${definition.label}`)
    .setDescription(
      field === 'domains'
        ? `Use the green **Add domain** button to allow a domain, or tap a red **${singular}** button to remove it. Use \`*\` to allow every domain. Subdomains are included automatically.`
        : `Use the green **Add ${singular}** button, or tap a red item to remove it.`
    )
    .addFields({ name: `Current ${plural}`, value: mentionText(values, definition.mention) });

  const components = [
    new ActionRowBuilder().addComponents(
      button(`settings:anti:g:${group.id}:add:${field}`, `Add ${singular}`, ButtonStyle.Success, E.add),
      button(`settings:anti:g:${group.id}:view`, 'Back', ButtonStyle.Secondary, E.back)
    )
  ];

  if (values.length) components.push(...removeButtonRows(group, field, guild));

  return { embeds: [embed], components };
}

function antiGroupPickerView(group, field) {
  const definition = GROUP_FIELDS[field];

  const embed = new EmbedBuilder()
    .setColor(0x1abc9c)
    .setTitle(`${E.globe} ${group.name}: add ${definition.singular}`)
    .setDescription(`Select the ${definition.label.toLowerCase()} to add to this group.`);

  const select =
    field === 'users'
      ? new UserSelectMenuBuilder()
          .setCustomId(`settings:anti:g:${group.id}:add:users`)
          .setPlaceholder('Select users')
          .setMinValues(1)
          .setMaxValues(10)
      : field === 'roles'
        ? new RoleSelectMenuBuilder()
            .setCustomId(`settings:anti:g:${group.id}:add:roles`)
            .setPlaceholder('Select roles')
            .setMinValues(1)
            .setMaxValues(10)
        : new ChannelSelectMenuBuilder()
            .setCustomId(`settings:anti:g:${group.id}:add:${field}`)
            .setPlaceholder(`Select ${definition.label.toLowerCase()}`)
            .setMinValues(1)
            .setMaxValues(10)
            .setChannelTypes(...channelTypesFor(field));

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(select),
      new ActionRowBuilder().addComponents(
        button(`settings:anti:g:${group.id}:field:${field}`, 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

function antiGroupDeleteView(group) {
  const embed = new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle(`${E.warning} Delete ${group.name}?`)
    .setDescription('This removes the group and its domains/scopes. Links that were allowed only by this group will be filtered again.');

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        button(`settings:anti:g:${group.id}:delete-yes`, 'Delete permanently', ButtonStyle.Danger, E.trash),
        button(`settings:anti:g:${group.id}:view`, 'Cancel', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

function gifView(settings) {
  const embed = new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle(`${E.play} GIF-only / Media Channel`)
    .setDescription('Plain text is removed in the selected channel. Images, GIFs and videos are allowed.')
    .addFields(
      {
        name: `${settings.gifOnlyEnabled ? E.online : E.offline} Status`,
        value: settings.gifOnlyEnabled ? 'Enabled' : 'Disabled',
        inline: true
      },
      { name: `${E.channel} Channel`, value: channelMention(settings.gifOnlyChannelId), inline: true }
    );

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:gif:channel')
          .setPlaceholder('Choose the GIF-only channel')
          .setMinValues(1)
          .setMaxValues(1)
      ),
      new ActionRowBuilder().addComponents(
        button('settings:gif:disable', 'Disable GIF-only', ButtonStyle.Danger, E.pause),
        button('settings:home', 'Back', ButtonStyle.Secondary, E.back)
      )
    ]
  };
}

module.exports = {
  homeView,
  antiLinksView,
  antiUsersView,
  antiRolesView,
  antiGroupsView,
  antiGroupView,
  antiGroupFieldView,
  antiGroupPickerView,
  antiGroupDeleteView,
  gifView
};
