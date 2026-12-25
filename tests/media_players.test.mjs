import assert from 'node:assert/strict';
import test from 'node:test';
import { loader } from './chat_loader.mjs';

test('exposes managed targets, preserves zero volume, and revalidates controls', async () => {
  let group = [];
  const managed = new Set(['a', 'b']);
  const calls = [];
  const observed = new Map([['a', Date.now()], ['b', Date.now()]]);
  const ref = device_id => ({ account_id: 'account', device_id });
  const played = [];
  const manager = {
    getStatus: () => ({ state: 'playing', position: 2 }),
    getCurrentSong: () => ({ id: 9, title: 'Song', artist: 'Artist' }),
    getSongs: () => [{}, {}],
    getTargets: () => group[0]?.members ?? [ref('a')],
    pause: async () => { calls.push('pause'); return true; },
    setAnnounceOnSongChange: () => {},
    playWithSongs: async (songs, index, mode, label) => {
      played.push({ songs, index, mode, label });
      return true;
    },
    replayCurrent: async position => { calls.push(['seek', position]); return true; },
  };
  const load = loader({
    './playlist': {
      DEVICE_STATUS_TTL: 5000,
      getDeviceStatusCache: (_, id) => ({ observedAt: observed.get(id) }),
      resolvePlayerStatus: async () => ({ state: 'playing', position: 0, duration: 12, volume: 0 }),
      updateDeviceStatusCache: () => {},
    },
  });
  const { createRouter } = load('../../../toolchain/packages/plugin-sdk/src/index.ts');
  const { registerMediaPlayerHandlers } = load('../src/handlers/media_players.ts');
  const router = createRouter();
  registerMediaPlayerHandlers(
    router,
    {
      getAccounts: async () => [{ id: 'account' }],
      getManagedDevices: async () => Array.from(managed, device_id => ({ device_id, device_name: device_id })),
    },
    { getDeviceGroups: async () => group },
    { get: () => manager, getOrCreate: async () => manager },
    { setVolume: async (_, id, value) => { calls.push([id, value]); return true; } },
    { fanOutSetVolume: async (_, id, value) => { calls.push(['group', id, value]); } },
    (_, id) => calls.push(['invalidate', id]),
  );
  const list = async () => JSON.parse((await router.handle({ method: 'GET', path: '/_host/media-players/list' })).body).devices;
  const control = async body => router.handle({ method: 'POST', path: '/_host/media-players/action', body: JSON.stringify(body) });
  const standalone = await list();
  assert.equal(standalone.length, 2);
  assert.equal(standalone[0].volume, 0);
  assert.equal(standalone[0].position, 0);
  assert.equal(standalone[0].media.cover_url, '/api/v1/songs/9/cover');

  group = [{ id: 'room', name: 'Room', members: [ref('a'), ref('b')] }];
  const devices = await list();
  assert.deepEqual(devices.map(device => device.type), ['group']);
  const id = devices[0].id;
  assert.equal((await control({ id, action: 'set_volume', volume: 0.2 })).statusCode, 204);
  assert.equal((await control({ id, action: 'pause' })).statusCode, 204);
  assert.deepEqual(calls, [['a', 20], ['group', 'a', 20], ['invalidate', 'a'], ['invalidate', 'b'], 'pause']);
  assert.deepEqual(standalone[0].capabilities.sort(), ['next', 'pause', 'play', 'previous', 'seek', 'set_queue', 'set_volume', 'stop']);

  const queued = await control({
    id,
    action: 'set_queue',
    queue: {
      songs: [{ id: 1, title: 'A', type: 'local' }, { id: 2, title: 'B', type: 'remote', url: 'https://x/b.mp3' }],
      index: 1,
      play_mode: 'single',
    },
  });
  assert.equal(queued.statusCode, 204);
  assert.equal(played.length, 1);
  assert.equal(played[0].index, 1);
  assert.equal(played[0].mode, 'single');
  assert.equal(played[0].label, '投送');
  assert.deepEqual(played[0].songs.map(song => [song.id, song.type, song.title]), [[1, 'local', 'A'], [2, 'remote', 'B']]);

  assert.equal((await control({ id, action: 'seek', position: 7.5 })).statusCode, 204);
  assert.ok(calls.includes('seek') || calls.some(call => Array.isArray(call) && call[0] === 'seek' && call[1] === 7.5));
  assert.equal((await control({ id, action: 'set_queue', queue: { songs: [], index: 0 } })).statusCode, 409);
  assert.equal((await control({ id, action: 'seek', position: -1 })).statusCode, 409);

  observed.delete('b');
  assert.equal((await list())[0].available, false);
  assert.equal((await control({ id, action: 'pause' })).statusCode, 503);
  managed.delete('b');
  assert.deepEqual(await list(), []);
  assert.equal((await control({ id, action: 'pause' })).statusCode, 404);
});
