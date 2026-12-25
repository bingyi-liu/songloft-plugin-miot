import assert from 'node:assert/strict';
import test from 'node:test';
import { loader, deferred, flush } from './chat_loader.mjs';

const load = loader();
const { VoiceDispatcher } = load('../src/voicecmd/dispatcher.ts');

function message(text) {
  return { account_id: 'a', device_id: 'd', message: { request_id: 'r', timestamp_ms: 1, response: { answer: [{ question: text }] } } };
}

test('dispatcher fires quickInterrupt before slow music handling and marks preInterrupted', async t => {
  const calls = [];
  const slow = deferred();
  const playback = {
    invalidate() {},
    quickInterrupt(account, device) {
      calls.push(['quick', account, device]);
      return Promise.resolve({ status: 'accepted', stop_rounds: 2 });
    },
  };
  const music = {
    cancelPendingResume() {},
    classifyRule: async () => ({ search: true, rule: { command: { type: 'play_song', keywords: ['播放'] }, keyword: '播放', argument: '晴天' } }),
    handleMessage: async (_msg, options) => {
      calls.push(['music', options.preInterrupted === true, options.preclassifiedRule?.argument]);
      await slow.promise;
      return true;
    },
    resumeUnmatched() {},
  };
  const chat = { status: () => ({ phase: 'idle', followup_until: 0 }), interruptForRouting: async () => undefined, cancel: async () => {}, submit: async () => {} };
  const config = { getChatConfig: async () => ({ enabled: true, trigger_words: [], fallback_enabled: false, followup_enabled: false, followup_seconds: 0 }) };
  const dispatcher = new VoiceDispatcher(config, music, chat, playback);
  t.after(() => dispatcher.close());
  dispatcher.submit(message('播放晴天'));
  await flush();
  assert.deepEqual(calls[0], ['quick', 'a', 'd']);
  assert.deepEqual(calls[1], ['music', true, '晴天']);
  slow.resolve();
});

test('dispatcher starts quickInterrupt for chat fallback before music search resolves', async t => {
  const calls = [];
  const slow = deferred();
  const playback = {
    invalidate() {},
    quickInterrupt(account, device) {
      calls.push(['quick', account, device]);
      return Promise.resolve({ status: 'accepted', stop_rounds: 2 });
    },
  };
  const music = {
    cancelPendingResume() {},
    classifyRule: async () => ({ search: false }),
    handleMessage: async (_msg, options) => {
      calls.push(['music', options.preInterrupted === true]);
      await slow.promise;
      return false;
    },
    resumeUnmatched() {},
  };
  const chat = {
    status: () => ({ phase: 'idle', followup_until: 0 }),
    interruptForRouting: async () => undefined,
    cancel: async () => { calls.push(['cancel']); },
    submit: async () => { calls.push(['chat']); },
  };
  const config = { getChatConfig: async () => ({ enabled: true, trigger_words: [], fallback_enabled: true, followup_enabled: false, followup_seconds: 0 }) };
  const dispatcher = new VoiceDispatcher(config, music, chat, playback);
  t.after(() => dispatcher.close());
  dispatcher.submit(message('今天天气怎么样'));
  await flush();
  assert.deepEqual(calls[0], ['quick', 'a', 'd']);
  assert.deepEqual(calls[1], ['music', true]);
  slow.resolve();
  await flush();
  assert.ok(calls.some(call => call[0] === 'chat'));
});
