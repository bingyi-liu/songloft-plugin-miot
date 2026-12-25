import assert from 'node:assert/strict';
import test from 'node:test';
import { chatOf, load } from './chat_fixture.mjs';
import { deferred, flush } from './chat_loader.mjs';
const { createSpeechStreamSource } = load('../src/chat/speech.ts');

test('stream source emits complete sentence before model finishes and flushes tail on finish', async () => {
  const source = createSpeechStreamSource();
  source.push('第一句。第二句还没说完');
  assert.equal(await source.next(() => true), '第一句。');
  source.finish('第一句。第二句还没说完！尾巴');
  assert.equal(await source.next(() => true), '第二句还没说完！');
  assert.equal(await source.next(() => true), '尾巴');
  assert.equal(await source.next(() => true), null);
});

test('stream source keeps unbalanced code fences until closed, then sanitizes', async () => {
  const source = createSpeechStreamSource();
  source.push('看代码```js\nalpha。beta');
  let waiting = source.next(() => true);
  let resolved = false;
  void waiting.then(() => { resolved = true; });
  await flush();
  assert.equal(resolved, false);
  source.finish('看代码```js\nalpha。beta```结束');
  const first = await waiting;
  assert.equal(first, '看代码（代码请查看对话记录）结束');
  assert.equal(await source.next(() => true), null);
});

test('chat streams first sentence to TTS before the model answer resolves', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const model = deferred();
  const received = [];
  let progress;
  const speech = {
    acknowledge: async () => { },
    stop: async () => { },
    speak: async () => 'completed',
    speakStream: async (source, _token, current) => {
      while (true) {
        const text = await source.next(current);
        if (text == null) break;
        received.push(text);
      }
      return 'completed';
    },
  };
  const h = chatOf(t, {
    config: { streaming_enabled: true, waiting_feedback: false },
    speech,
    request: async (_config, _messages, _kind, _current, _scope, options) => {
      progress = options.onProgress;
      return model.promise;
    },
  });
  await h.chat.submit('a', 'd', '问题');
  t.mock.timers.tick(0);
  await flush();
  progress('第一句。');
  await flush();
  assert.deepEqual(received, ['第一句。']);
  assert.equal(h.chat.status('a', 'd').phase, 'speaking');
  progress('第一句。第二句。');
  model.resolve('第一句。第二句。');
  await flush();
  assert.deepEqual(received, ['第一句。', '第二句。']);
  assert.equal(h.chat.status('a', 'd').phase, 'completed');
});

test('chat with streaming speech still speaks failure hint only when no segment was spoken', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = deferred();
  const received = [];
  const h = chatOf(t, {
    config: { streaming_enabled: true, waiting_feedback: false },
    speech: {
      acknowledge: async () => { },
      stop: async () => { },
      speak: async (text) => { received.push(text); return 'completed'; },
      speakStream: async () => 'failed',
    },
    request: () => failure.promise,
  });
  await h.chat.submit('a', 'd', '问题');
  t.mock.timers.tick(0);
  await flush();
  failure.reject(new Error('模型失败'));
  await flush();
  assert.ok(received.includes('抱歉，暂时无法回答，请稍后再试。'));
  assert.equal(h.chat.status('a', 'd').phase, 'failed');
});
