/**
 * Permission helpers.
 *
 * OWNER_ID in .env always passes, so the bot owner can fix settings even without
 * a role in the server.
 */
const { ownerId } = require('../config');

function isOwner(userId) {
  return Boolean(ownerId) && userId === ownerId;
}

function hasManageGuild(interaction) {
  return isOwner(interaction.user.id) || Boolean(interaction.memberPermissions?.has('ManageGuild'));
}

function hasPermission(interaction, permission) {
  return isOwner(interaction.user.id) || Boolean(interaction.memberPermissions?.has(permission));
}

module.exports = { isOwner, hasManageGuild, hasPermission };
