import assert from 'node:assert/strict';
import test from 'node:test';
import { loader, flush } from './chat_loader.mjs';

test('URLBuilder applies per-device audio format and prefetch query', async (t) => {
  const original = globalThis.songloft;
  globalThis.songloft = {
    plugin: { getToken: async () => 'token' },
    log: { info() {}, warn() {} },
  };
  t.after(() => { globalThis.songloft = original; });
  const load = loader({
    '../utils/http': {
      getHostBaseUrl: () => 'http://speaker.test',
      getHostAPIBaseUrl: async () => 'http://127.0.0.1:58091',
      callHostAPI: async () => ({}),
    },
  });
  const { URLBuilder, playbackOptionsOf } = load('../src/player/url_builder.ts');
  const song = { id: 12, url: '/api/v1/songs/12/play', type: 'local' };
  assert.equal(
    await URLBuilder.buildSongURL(song, { forceMp3: true, deviceFormat: 'mp3_320' }),
    'http://speaker.test/api/v1/songs/12/play?access_token=token&source_quality=320k',
  );
  assert.equal(
    await URLBuilder.buildSongURL(song, { forceMp3: true, deviceFormat: 'flac' }),
    'http://speaker.test/api/v1/songs/12/play?access_token=token&source_quality=flac',
  );
  assert.equal(
    await URLBuilder.buildSongURL(song, { normalize: true, deviceFormat: 'flac' }),
    'http://speaker.test/api/v1/songs/12/play?access_token=token&source_quality=flac',
  );
  assert.equal(
    URLBuilder.buildPrefetchPath(song, { forceMp3: true, deviceFormat: 'mp3_320' }),
    '/api/v1/songs/12/play?prefetch=1&source_quality=320k',
  );
  assert.equal(
    URLBuilder.buildPrefetchPath(song, { deviceFormat: 'flac' }),
    '/api/v1/songs/12/play?prefetch=1&source_quality=flac',
  );
  assert.equal(
    await URLBuilder.buildSongURL(song, { deviceFormat: 'mp3_128' }),
    'http://speaker.test/api/v1/songs/12/play?access_token=token&source_quality=128k',
  );
  assert.equal(
    await URLBuilder.buildSongURL(song, { deviceFormat: 'flac24bit' }),
    'http://speaker.test/api/v1/songs/12/play?access_token=token&source_quality=flac24bit',
  );
  assert.equal(
    URLBuilder.buildPrefetchPath(song, { deviceFormat: 'flac24bit' }),
    '/api/v1/songs/12/play?prefetch=1&source_quality=flac24bit',
  );
  const mp3 = playbackOptionsOf({ force_mp3: false, radio_force_mp3: false, volume_normalize: false }, { deviceFormat: 'mp3_320' });
  assert.equal(mp3.deviceFormat, 'mp3_320');
});

test('group targets receive independent URLs and prefetch both format variants', async (t) => {
  const original = globalThis.songloft;
  globalThis.songloft = {
    plugin: { getToken: async () => 'token' },
    log: { info() {}, warn() {}, error() {} },
  };
  t.after(() => { globalThis.songloft = original; });
  const hostCalls = [];
  const load = loader({
    '../utils/http': {
      getHostBaseUrl: () => 'http://speaker.test',
      getHostAPIBaseUrl: async () => 'http://127.0.0.1:58091',
      callHostAPI: async (method, path) => { hostCalls.push([method, path]); return {}; },
    },
  });
  const { PlaylistManager } = load('../src/player/manager.ts');
  const pushed = [];
  const minaService = {
    getHardwareModel: async (_accountId, deviceId) => deviceId,
    playURLs: async (targets, _url, _song, _current, urlForTarget) => targets.map((target) => {
      pushed.push([target.device_id, urlForTarget ? urlForTarget(target) : _url]);
      return true;
    }),
  };
  const config = {
    server_host: 'http://10.0.0.1:58091',
    force_mp3: false,
    radio_force_mp3: false,
    volume_normalize: false,
    song_transition_offset: 0,
    device_audio_formats: { L05C: 'mp3_320', L17A: 'flac' },
    play_announcement_scope: 'voice',
  };
  const configManager = {
    getConfig: async () => config,
    updateDevice: async () => {},
    savePlaylistProgress: async () => {},
  };
  const manager = new PlaylistManager('account', 'L05C', minaService, configManager);
  manager.setTargets([
    { account_id: 'account', device_id: 'L05C' },
    { account_id: 'account', device_id: 'L17A' },
  ]);
  manager.songs = [{ id: 5, title: 'test', artist: 'artist', duration: 180, url: '/api/v1/songs/5/play', type: 'remote' }];
  manager.currentIndex = 0;
  manager.state = 'playing';
  const ok = await manager.playCurrentInternal({ skipAnnouncement: true });
  assert.equal(ok, true);
  assert.deepEqual(pushed.map(([device]) => device), ['L05C', 'L17A']);
  assert.ok(pushed[0][1].includes('source_quality=320k'));
  assert.ok(pushed[1][1].includes('source_quality=flac'));
  manager.prefetchSong(manager.songs[0]);
  await flush();
  const paths = hostCalls.map(([, path]) => path).sort();
  assert.deepEqual(paths, [
    '/api/v1/songs/5/play?prefetch=1&source_quality=320k',
    '/api/v1/songs/5/play?prefetch=1&source_quality=flac',
  ]);
  manager.cleanup();
});
