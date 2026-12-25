import assert from 'node:assert/strict';
import test from 'node:test';
import { loader } from './chat_loader.mjs';

const config = loader();
const { ConfigManager } = config('../src/config/manager.ts');

test('hot config readers cache storage results and writes refresh the cache', async () => {
  const store = new Map();
  let gets = 0;
  const previous = globalThis.songloft;
  globalThis.songloft = {
    storage: {
      get: async key => { gets++; return store.get(key) ?? null; },
      set: async (key, value) => { store.set(key, value); },
    },
  };
  try {
    const manager = new ConfigManager();
    const chat1 = await manager.getChatConfig();
    const chat2 = await manager.getChatConfig();
    assert.equal(gets, 1);
    chat1.enabled = true;
    assert.equal((await manager.getChatConfig()).enabled, false, 'returned config is a clone');

    await manager.getVoiceCommands();
    await manager.getVoiceCommands();
    await manager.getCustomVoiceCommands();
    await manager.getCustomVoiceCommands();
    await manager.getAIConfig();
    await manager.getAIConfig();
    assert.equal(gets, 4, 'one storage read per cached domain');

    await manager.saveVoiceCommands([{ type: 'play_song', keywords: ['播放歌曲'], enabled: true }]);
    const commands = await manager.getVoiceCommands();
    assert.ok(commands.some(command => command.keywords.includes('播放歌曲')));
    assert.equal(gets, 4, 'write-through does not re-read storage');

    await manager.saveCustomVoiceCommands([]);
    assert.deepEqual(await manager.getCustomVoiceCommands(), []);
    await manager.saveAIConfig({ ...(await manager.getAIConfig()), model: 'cached-model' });
    assert.equal((await manager.getAIConfig()).model, 'cached-model');
    await manager.saveChatConfig({ enabled: true });
    assert.equal((await manager.getChatConfig()).enabled, true);
  } finally {
    globalThis.songloft = previous;
  }
});
