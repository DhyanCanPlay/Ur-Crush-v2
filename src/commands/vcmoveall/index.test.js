const test = require('node:test');
const assert = require('node:assert');
const { Collection } = require('discord.js');
const { membersInChannel } = require('./index');

function fakeGuild({ voiceStates = [], cached = [], fetched = [] }) {
  return {
    voiceStates: { cache: new Collection(voiceStates.map((state) => [state.id, state])) },
    members: {
      cache: new Collection(cached.map((member) => [member.id, member])),
      fetch: async () => new Collection(fetched.map((member) => [member.id, member]))
    }
  };
}

const channel = { id: 'voice-1' };

test('voice states are used even when nobody is in the member cache', async () => {
  const guild = fakeGuild({
    voiceStates: [
      { id: '1', channelId: 'voice-1' },
      { id: '2', channelId: 'voice-1' },
      { id: '3', channelId: 'voice-2' }
    ],
    fetched: [{ id: '1' }, { id: '2' }]
  });

  const members = await membersInChannel(guild, channel);

  assert.deepEqual(members.map((member) => member.id), ['1', '2']);
});

test('cached members are reused without fetching', async () => {
  let fetched = false;
  const guild = fakeGuild({
    voiceStates: [{ id: '1', channelId: 'voice-1' }],
    cached: [{ id: '1' }]
  });
  guild.members.fetch = async () => {
    fetched = true;
    return new Collection();
  };

  const members = await membersInChannel(guild, channel);

  assert.deepEqual(members.map((member) => member.id), ['1']);
  assert.equal(fetched, false);
});

test('only the requested channel counts', async () => {
  const guild = fakeGuild({
    voiceStates: [{ id: '1', channelId: 'voice-2' }],
    cached: [{ id: '1' }]
  });

  assert.deepEqual(await membersInChannel(guild, channel), []);
});
