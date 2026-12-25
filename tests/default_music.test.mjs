import assert from 'node:assert/strict';
import test from 'node:test';
import { loader } from './chat_loader.mjs';

const calls = [];
const api = {
  callHostAPI: async (method, path, body) => {
    calls.push({ method, path, body });
    if (path.startsWith('/api/v1/discover/leaderboard/boards')) {
      return [{ id: 'b-new', name: '新歌速递' }, { id: 'b-hot', name: '热歌榜' }];
    }
    if (path.startsWith('/api/v1/discover/leaderboard/list')) {
      return {
        items: [
          { key: 'k1', title: '晴天', artist: '周杰伦', album: '叶惠美', durationSec: 269, cover: 'https://img/a.jpg', source: 'tx', sourceData: { platform: 'tx', quality: 'lossless' } },
          { key: 'k2', title: '稻香', artist: '周杰伦', source: 'wy' },
        ],
      };
    }
    if (path === '/api/v1/songs/remote') {
      return { songs: body.map((item, i) => ({ id: i + 1, title: item.title, artist: item.artist })) };
    }
    throw new Error('unexpected ' + path);
  },
};
const load = loader({ '../utils/http': api });
const { defaultMusicKind, fetchDefaultMusicSongs } = load('../src/music/default_music.ts');

test('default music phrases map to hot chart or daily recommendations', () => {
  for (const text of ['播放音乐', '放点音乐', '来点歌', '来首歌', '随便听听', '播放热歌榜', '热歌']) {
    assert.equal(defaultMusicKind(text), 'hot', text);
  }
  for (const text of ['每日推荐', '播放每日推荐', '每日歌曲', '今天听什么', '新歌速递']) {
    assert.equal(defaultMusicKind(text), 'daily', text);
  }
  for (const text of ['播放晴天', '播放歌曲周杰伦', '播放歌单', '问一下今天天气']) {
    assert.equal(defaultMusicKind(text), null, text);
  }
});

test('default music fetches chart songs and imports them as lxmusic remote songs', async () => {
  calls.length = 0;
  const songs = await fetchDefaultMusicSongs('hot');
  assert.equal(songs.length, 2);
  assert.equal(songs[0].id, 1);
  assert.ok(calls[0].path.includes('/leaderboard/boards'));
  assert.ok(calls[1].path.includes('board_id=b-hot'));
  const payload = calls[2].body;
  assert.equal(payload[0].plugin_entry_path, 'lxmusic');
  assert.equal(payload[0].dedup_key, 'lxmusic:k1');
  assert.equal(payload[0].cover_url, 'https://img/a.jpg');
  assert.equal(payload[0].duration, 269);
  const sd = JSON.parse(payload[0].source_data);
  assert.equal(sd.platform, 'tx');
  assert.equal(sd.quality, 'lossless');
  assert.equal(sd.songInfo.name, '晴天');

  calls.length = 0;
  await fetchDefaultMusicSongs('daily');
  assert.ok(calls[1].path.includes('board_id=b-new'));
});
