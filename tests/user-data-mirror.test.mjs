import assert from 'node:assert/strict';
import test from 'node:test';
import { createDom } from './helpers/dom.mjs';
import { collectMirrorItems, createUserDataMirror, isMirroredKey } from '../src/views/console.command-center/main/user-data-mirror.ts';

function setup(nativeFile = {}, { failSave = false } = {}) {
  const env = createDom();
  const storage = env.dom.window.localStorage;
  const sent = [];
  const timers = [];
  const request = async (route, payload) => {
    if (route === 'console.command-center.userDataLoad') return { ok: true, items: nativeFile };
    if (failSave) throw new Error('native down');
    sent.push(payload.items);
    return { ok: true };
  };
  const mirror = createUserDataMirror({
    storage,
    storagePrototype: env.dom.window.Storage.prototype,
    request,
    setTimer: (callback) => (timers.push(callback), timers.length),
    clearTimer: () => {},
  });
  return { ...env, storage, sent, timers, mirror };
}

test('only CCC keys are mirrored, and history is left out', () => {
  assert.equal(isMirroredKey('consoleCommandCenter.favorites'), true);
  assert.equal(isMirroredKey('ccc.ui-preferences.v1'), true);
  assert.equal(isMirroredKey('consoleCommandCenter.activity'), false);
  assert.equal(isMirroredKey('someone.else'), false);
  assert.equal(isMirroredKey('ccc.bad key'), false);
});

test('collecting respects per-value and key-count limits', () => {
  const store = new Map([
    ['ccc.small', 'x'],
    ['ccc.huge', 'x'.repeat(200 * 1024 + 1)],
    ['other', 'y'],
    ['consoleCommandCenter.activity', 'log'],
  ]);
  const fake = {
    get length() {
      return store.size;
    },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null,
  };
  assert.deepEqual(collectMirrorItems(fake), { 'ccc.small': 'x' });
});

test('changes are sent after a pause, as one copy of everything', async () => {
  const { storage, sent, timers, mirror, close } = setup();
  mirror.install();
  await mirror.enable();
  storage.setItem('consoleCommandCenter.favorites', '["a"]');
  storage.setItem('ccc.ui-preferences.v1', '{"x":1}');
  storage.setItem('unrelated', 'nope');
  assert.equal(timers.length, 1, 'several changes wait for one send');
  await timers[0]();
  assert.deepEqual(sent.at(-1), { 'consoleCommandCenter.favorites': '["a"]', 'ccc.ui-preferences.v1': '{"x":1}' });
  mirror.uninstall();
  close();
});

test('removing a saved setting is mirrored too', async () => {
  const { storage, sent, timers, mirror, close } = setup();
  mirror.install();
  storage.setItem('ccc.a', '1');
  await mirror.enable();
  storage.removeItem('ccc.a');
  await timers.at(-1)();
  assert.deepEqual(sent.at(-1), {});
  mirror.uninstall();
  close();
});

test('nothing is sent until restore has had its chance, and identical data is not resent', async () => {
  const { storage, sent, mirror, close } = setup();
  mirror.install();
  storage.setItem('ccc.a', '1');
  await mirror.flush();
  assert.equal(sent.length, 0, 'not enabled yet');
  await mirror.enable();
  assert.equal(sent.length, 1);
  await mirror.flush();
  assert.equal(sent.length, 1, 'unchanged data is not sent again');
  mirror.uninstall();
  close();
});

test('restore fills in missing settings and never overwrites existing ones', async () => {
  const { storage, mirror, close } = setup({
    'consoleCommandCenter.favorites': '["restored"]',
    'ccc.ui-preferences.v1': '{"from":"file"}',
    'evil.key': 'x',
    'ccc.number': 5,
  });
  storage.setItem('ccc.ui-preferences.v1', '{"from":"browser"}');
  assert.equal(await mirror.restore(), 1);
  assert.equal(storage.getItem('consoleCommandCenter.favorites'), '["restored"]');
  assert.equal(storage.getItem('ccc.ui-preferences.v1'), '{"from":"browser"}');
  assert.equal(storage.getItem('evil.key'), null);
  assert.equal(storage.getItem('ccc.number'), null);
  close();
});

test('restoring does not itself trigger a save', async () => {
  const { timers, mirror, close } = setup({ 'ccc.a': '1' });
  mirror.install();
  await mirror.enable();
  const before = timers.length;
  await mirror.restore();
  assert.equal(timers.length, before);
  mirror.uninstall();
  close();
});

test('a failed save or load leaves the page working and tries again later', async () => {
  const failing = setup({}, { failSave: true });
  failing.mirror.install();
  failing.storage.setItem('ccc.a', '1');
  assert.equal(await failing.mirror.enable(), undefined);
  assert.equal(failing.storage.getItem('ccc.a'), '1');
  failing.mirror.uninstall();
  failing.close();
  const env = createDom();
  const mirror = createUserDataMirror({
    storage: env.dom.window.localStorage,
    storagePrototype: env.dom.window.Storage.prototype,
    request: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(await mirror.restore(), 0);
  env.close();
});
