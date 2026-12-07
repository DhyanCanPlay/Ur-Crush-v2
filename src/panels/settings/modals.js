/**
 * Settings panel modals: allowed domains for a user/role, plus group creation
 * and a group's domain list.
 */
const {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');

function ruleModal(type, targetId) {
  const input = new TextInputBuilder()
    .setCustomId('domains')
    .setLabel('Allowed domains')
    .setPlaceholder('youtube.com, twitch.tv or * for all')
    .setStyle(TextInputStyle.Short)
    .setRequired(false);

  return new ModalBuilder()
    .setCustomId(`settings:anti:${type}-modal:${targetId}`)
    .setTitle(`${type === 'user' ? 'User' : 'Role'} link rule`)
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function groupCreateModal() {
  const input = new TextInputBuilder()
    .setCustomId('name')
    .setLabel('Group name')
    .setPlaceholder('Socials')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(60)
    .setRequired(true);

  return new ModalBuilder()
    .setCustomId('settings:anti:group-create')
    .setTitle('Create anti-link group')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function groupDomainModal(group) {
  const input = new TextInputBuilder()
    .setCustomId('domains')
    .setLabel('Allowed domains')
    .setPlaceholder('instagram.com, tiktok.com or * for all')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(400)
    .setRequired(true);

  return new ModalBuilder()
    .setCustomId(`settings:anti:g:${group.id}:add:domains`)
    .setTitle(`${group.name}: domains`.slice(0, 45))
    .addComponents(new ActionRowBuilder().addComponents(input));
}

module.exports = { ruleModal, groupCreateModal, groupDomainModal };
