import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const modules = new Map();
function loadSource(url) {
  if (modules.has(url.href)) return modules.get(url.href);
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const exports = {};
  modules.set(url.href, exports);
  new Function('require', 'exports', outputText)(name => {
    assert.ok(name.startsWith('.'), `unexpected runtime dependency: ${name}`);
    return loadSource(new URL(`${name}.ts`, url));
  }, exports);
  return exports;
}
const { IndexingManager } = loadSource(new URL('../src/indexing/manager.ts', import.meta.url));

test('voice playlist matching prefers collected normal playlists over radio/uncollected ones', async () => {
  const playlists = [
    { id: 3, type: 'radio', name: '周杰伦', labels: [], song_count: 1 },
    { id: 4, type: 'normal', name: '周杰伦电台', labels: [], song_count: 1 },
    { id: 2, type: 'normal', name: '周杰伦', labels: [], song_count: 1 },
  ];
  globalThis.songloft = {
    log: { info() {}, warn() {}, error() {} },
    songs: { list: async () => [], getById: async () => null },
    playlists: {
      list: async () => playlists,
      getSongs: async () => [],
    },
  };
  const manager = new IndexingManager();
  assert.equal((await manager.refresh()).success, true);
  assert.equal(manager.findPlaylistByName('周杰伦')?.id, 2);
  assert.equal(manager.searchPlaylist('周杰伦')[0]?.id, 2);
  const all = manager.searchPlaylist('').map(pl => pl.id);
  assert.ok(all.indexOf(3) > all.indexOf(2), `radio playlist should rank after collected ones: ${all}`);
});
