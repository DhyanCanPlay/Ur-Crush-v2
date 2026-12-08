const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionsBitField, PermissionFlagsBits, OverwriteType, Collection } = require('discord.js');

// Ensure OWNER_ID is deterministic before loading config/permissions.
process.env.OWNER_ID = 'bot-owner-999';
delete require.cache[require.resolve('../../config')];
delete require.cache[require.resolve('../../utils/permissions')];

const {
  isUserInVoiceChannel,
  canManageTempVc,
  canRejectTarget,
  canTransferTarget,
  canClaimTempVc,
  buildInitialOverwrites,
  applyLockState,
  applyGhostState,
  applyOwnerTransferOverwrites
} = require('./permissions');

function makeRecord(overrides = {}) {
  return {
    channelId: 'vc-1',
    guildId: 'guild-1',
    ownerId: 'room-owner-1',
    panelMessageId: 'msg-1',
    locked: false,
    ...overrides
  };
}

function makeInteraction(userId, permissions = []) {
  return {
    user: { id: userId },
    memberPermissions: new PermissionsBitField(permissions)
  };
}

function makeMember(id, permissions = []) {
  return {
    id,
    user: { id, bot: false },
    permissions: new PermissionsBitField(permissions)
  };
}

test('canManageTempVc allows room owner, ManageChannels, ManageGuild, and OWNER_ID, and denies ordinary members', () => {
  const record = makeRecord({ ownerId: 'room-owner-1' });

  assert.equal(canManageTempVc(makeInteraction('room-owner-1'), record), true);
  assert.equal(
    canManageTempVc(makeInteraction('mod-1', [PermissionFlagsBits.ManageChannels]), record),
    true
  );
  assert.equal(
    canManageTempVc(makeInteraction('mod-2', [PermissionFlagsBits.ManageGuild]), record),
    true
  );
  assert.equal(canManageTempVc(makeInteraction('bot-owner-999'), record), true);

  assert.equal(
    canManageTempVc(
      makeInteraction('regular-1', [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]),
      record
    ),
    false
  );
});

test('canRejectTarget allows regular members and blocks self, room owner, bot, and admins / OWNER_ID', () => {
  const record = makeRecord({ ownerId: 'room-owner-1' });
  const botUserId = 'bot-1';

  assert.deepEqual(
    canRejectTarget('room-owner-1', makeMember('regular-1'), record, botUserId),
    { ok: true }
  );

  assert.deepEqual(
    canRejectTarget('room-owner-1', makeMember('room-owner-1'), record, botUserId),
    { ok: false, reason: 'You cannot reject yourself.' }
  );

  assert.deepEqual(
    canRejectTarget('admin-1', makeMember('room-owner-1'), record, botUserId),
    { ok: false, reason: 'You cannot reject the room owner.' }
  );

  assert.deepEqual(
    canRejectTarget(
      'room-owner-1',
      makeMember(botUserId, [PermissionFlagsBits.Administrator]),
      record,
      botUserId
    ),
    { ok: false, reason: 'You cannot reject the bot.' }
  );

  assert.deepEqual(
    canRejectTarget(
      'room-owner-1',
      makeMember('admin-channels', [PermissionFlagsBits.ManageChannels]),
      record,
      botUserId
    ),
    { ok: false, reason: 'You cannot reject a server administrator.' }
  );

  assert.deepEqual(
    canRejectTarget(
      'room-owner-1',
      makeMember('admin-guild', [PermissionFlagsBits.ManageGuild]),
      record,
      botUserId
    ),
    { ok: false, reason: 'You cannot reject a server administrator.' }
  );

  assert.deepEqual(
    canRejectTarget(
      'room-owner-1',
      makeMember('admin-full', [PermissionFlagsBits.Administrator]),
      record,
      botUserId
    ),
    { ok: false, reason: 'You cannot reject a server administrator.' }
  );

  assert.deepEqual(
    canRejectTarget('room-owner-1', makeMember('bot-owner-999'), record, botUserId),
    { ok: false, reason: 'You cannot reject a server administrator.' }
  );
});

test('buildInitialOverwrites preserves category overwrites, deduplicates bot/owner, and adds explicit member allows', () => {
  const category = {
    permissionOverwrites: {
      cache: new Collection([
        [
          'role-everyone',
          {
            id: 'role-everyone',
            type: OverwriteType.Role,
            allow: new PermissionsBitField([PermissionFlagsBits.ViewChannel]),
            deny: new PermissionsBitField([PermissionFlagsBits.SendMessages])
          }
        ],
        [
          'bot-1',
          {
            id: 'bot-1',
            type: OverwriteType.Member,
            allow: new PermissionsBitField([]),
            deny: new PermissionsBitField([PermissionFlagsBits.Connect])
          }
        ],
        [
          'owner-1',
          {
            id: 'owner-1',
            type: OverwriteType.Member,
            allow: new PermissionsBitField([]),
            deny: new PermissionsBitField([PermissionFlagsBits.ViewChannel])
          }
        ]
      ])
    }
  };

  const overwrites = buildInitialOverwrites({
    category,
    botUserId: 'bot-1',
    ownerId: 'owner-1'
  });

  assert.equal(overwrites.length, 3);

  const everyoneEntry = overwrites.find((o) => o.id === 'role-everyone');
  assert.ok(everyoneEntry);
  assert.equal(everyoneEntry.type, OverwriteType.Role);
  assert.equal(
    new PermissionsBitField(everyoneEntry.allow).has(PermissionFlagsBits.ViewChannel),
    true
  );
  assert.equal(
    new PermissionsBitField(everyoneEntry.deny).has(PermissionFlagsBits.SendMessages),
    true
  );

  const botEntries = overwrites.filter((o) => o.id === 'bot-1');
  assert.equal(botEntries.length, 1);
  assert.equal(botEntries[0].type, OverwriteType.Member);
  const botAllow = new PermissionsBitField(botEntries[0].allow);
  for (const bit of [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.MoveMembers,
    PermissionFlagsBits.SendMessages
  ]) {
    assert.equal(botAllow.has(bit), true);
  }

  const ownerEntries = overwrites.filter((o) => o.id === 'owner-1');
  assert.equal(ownerEntries.length, 1);
  assert.equal(ownerEntries[0].type, OverwriteType.Member);
  const ownerAllow = new PermissionsBitField(ownerEntries[0].allow);
  assert.equal(ownerAllow.has(PermissionFlagsBits.ViewChannel), true);
  assert.equal(ownerAllow.has(PermissionFlagsBits.Connect), true);
});

test('buildInitialOverwrites handles null category cleanly', () => {
  const overwrites = buildInitialOverwrites({
    category: null,
    botUserId: 'bot-1',
    ownerId: 'owner-1'
  });

  assert.equal(overwrites.length, 2);
  assert.deepEqual(
    overwrites.map((o) => ({ id: o.id, type: o.type })),
    [
      { id: 'bot-1', type: OverwriteType.Member },
      { id: 'owner-1', type: OverwriteType.Member }
    ]
  );
});

test('buildInitialOverwrites filters cloned overwrites and BOT_OVERWRITE_PERMISSIONS for non-Administrator bots while preserving all for Administrators', () => {
  const category = {
    permissionOverwrites: {
      cache: new Collection([
        [
          'role-mod',
          {
            id: 'role-mod',
            type: OverwriteType.Role,
            allow: new PermissionsBitField([
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.ManageRoles,
              PermissionFlagsBits.ManageWebhooks
            ]),
            deny: new PermissionsBitField([
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageChannels,
              PermissionFlagsBits.PrioritySpeaker
            ])
          }
        ]
      ])
    }
  };

  // Non-admin bot holds ViewChannel, ManageChannels, MoveMembers, ManageRoles (lacks SendMessages, Connect, ManageWebhooks, PrioritySpeaker)
  const nonAdminOverwrites = buildInitialOverwrites({
    category,
    botUserId: 'bot-1',
    ownerId: 'owner-1',
    botPerms: new PermissionsBitField([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.MoveMembers,
      PermissionFlagsBits.ManageRoles
    ])
  });

  const modEntry = nonAdminOverwrites.find((o) => o.id === 'role-mod');
  const modAllow = new PermissionsBitField(modEntry.allow);
  const modDeny = new PermissionsBitField(modEntry.deny);
  assert.equal(modAllow.has(PermissionFlagsBits.ViewChannel), true);
  assert.equal(modAllow.has(PermissionFlagsBits.ManageRoles), false);
  assert.equal(modAllow.has(PermissionFlagsBits.ManageWebhooks), false);
  assert.equal(modDeny.has(PermissionFlagsBits.ManageChannels), true);
  assert.equal(modDeny.has(PermissionFlagsBits.SendMessages), false);
  assert.equal(modDeny.has(PermissionFlagsBits.PrioritySpeaker), false);

  const botEntry = nonAdminOverwrites.find((o) => o.id === 'bot-1');
  const botAllow = new PermissionsBitField(botEntry.allow);
  assert.equal(botAllow.has(PermissionFlagsBits.ViewChannel), true);
  assert.equal(botAllow.has(PermissionFlagsBits.ManageChannels), true);
  assert.equal(botAllow.has(PermissionFlagsBits.MoveMembers), true);
  assert.equal(botAllow.has(PermissionFlagsBits.Connect), false);
  assert.equal(botAllow.has(PermissionFlagsBits.SendMessages), false);

  // Administrator bot preserves all inherited bits (including ManageRoles) and full BOT_OVERWRITE_PERMISSIONS
  const adminOverwrites = buildInitialOverwrites({
    category,
    botUserId: 'bot-1',
    ownerId: 'owner-1',
    botPerms: new PermissionsBitField([PermissionFlagsBits.Administrator])
  });

  const adminModEntry = adminOverwrites.find((o) => o.id === 'role-mod');
  const adminModAllow = new PermissionsBitField(adminModEntry.allow);
  assert.equal(adminModAllow.has(PermissionFlagsBits.ManageRoles), true);
  assert.equal(adminModAllow.has(PermissionFlagsBits.ManageWebhooks), true);

  const adminBotAllow = new PermissionsBitField(
    adminOverwrites.find((o) => o.id === 'bot-1').allow
  );
  assert.equal(adminBotAllow.has(PermissionFlagsBits.SendMessages), true);
  assert.equal(adminBotAllow.has(PermissionFlagsBits.Connect), true);
});

test('applyLockState locks and unlocks channel permissions correctly', async () => {
  const calls = [];
  const channel = {
    guild: { id: 'guild-1' },
    permissionOverwrites: {
      edit: async (id, perms, options) => {
        calls.push({ id, perms, options });
      }
    }
  };
  const record = makeRecord({ ownerId: 'owner-1' });

  await applyLockState(channel, record, true, 'bot-1');

  assert.deepEqual(
    calls.find((c) => c.id === 'guild-1')?.perms,
    { Connect: false }
  );
  assert.deepEqual(
    calls.find((c) => c.id === 'owner-1')?.perms,
    { ViewChannel: true, Connect: true }
  );
  assert.deepEqual(
    calls.find((c) => c.id === 'bot-1')?.perms,
    {
      ViewChannel: true,
      Connect: true,
      ManageChannels: true,
      MoveMembers: true,
      SendMessages: true
    }
  );

  calls.length = 0;
  await applyLockState(channel, record, false, 'bot-1');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'guild-1');
  assert.deepEqual(calls[0].perms, { Connect: null });
});

test('applyGhostState hides and unhides channel permissions while preserving bot and owner access', async () => {
  const calls = [];
  const channel = {
    guild: { id: 'guild-1' },
    permissionOverwrites: {
      edit: async (id, perms, options) => {
        calls.push({ id, perms, options });
      }
    }
  };
  const record = makeRecord({ ownerId: 'owner-1' });

  await applyGhostState(channel, record, true, 'bot-1');
  assert.deepEqual(calls.find((c) => c.id === 'guild-1')?.perms, { ViewChannel: false });
  assert.deepEqual(calls.find((c) => c.id === 'owner-1')?.perms, { ViewChannel: true, Connect: true });
  assert.ok(calls.some((c) => c.id === 'bot-1'));

  calls.length = 0;
  await applyGhostState(channel, record, false, 'bot-1');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].perms, { ViewChannel: null });
});

test('canTransferTarget, canClaimTempVc, and applyOwnerTransferOverwrites enforce ownership rules', async () => {
  const record = makeRecord({ channelId: 'vc-1', ownerId: 'owner-1' });

  assert.equal(canTransferTarget('owner-1', null, record, 'bot-1').ok, false);
  assert.equal(
    canTransferTarget('owner-1', { id: 'bot-2', user: { id: 'bot-2', bot: true } }, record, 'bot-1').ok,
    false
  );
  assert.equal(
    canTransferTarget('owner-1', { id: 'owner-1', user: { id: 'owner-1', bot: false } }, record, 'bot-1').ok,
    false
  );
  assert.equal(
    canTransferTarget('owner-1', { id: 'u-2', user: { id: 'u-2', bot: false } }, record, 'bot-1').ok,
    true
  );

  const channel = { id: 'vc-1', members: new Collection() };
  const guildOwnerInside = {
    voiceStates: {
      cache: new Collection([
        ['owner-1', { id: 'owner-1', channelId: 'vc-1' }],
        ['u-2', { id: 'u-2', channelId: 'vc-1' }]
      ])
    }
  };
  assert.equal(isUserInVoiceChannel(guildOwnerInside, channel, 'u-2'), true);
  assert.equal(
    canClaimTempVc({ user: { id: 'owner-1' }, guild: guildOwnerInside }, channel, record).ok,
    false
  );
  assert.equal(
    canClaimTempVc({ user: { id: 'u-2' }, guild: guildOwnerInside }, channel, record).ok,
    false
  );
  assert.equal(
    canClaimTempVc({ user: { id: 'outsider' }, guild: guildOwnerInside }, channel, record).ok,
    false
  );

  const guildOwnerLeft = {
    voiceStates: {
      cache: new Collection([['u-2', { id: 'u-2', channelId: 'vc-1' }]])
    }
  };
  assert.equal(
    canClaimTempVc({ user: { id: 'u-2' }, guild: guildOwnerLeft }, channel, record).ok,
    true
  );

  const edits = [];
  const mockChannel = {
    permissionOverwrites: {
      edit: async (id, perms, options) => edits.push({ id, perms, options })
    }
  };
  await applyOwnerTransferOverwrites(mockChannel, 'u-2', 'bot-1');
  assert.deepEqual(edits, [
    { id: 'u-2', perms: { ViewChannel: true, Connect: true }, options: { type: OverwriteType.Member } }
  ]);
});
