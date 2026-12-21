import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, next) {
    return next(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { createModScanner } = await import('../src/views/console.command-center/main/mod-scanner.ts');

globalThis.HTMLElement ??= class {};
globalThis.document = { activeElement: null };
globalThis.window = { setInterval: () => 1, clearInterval() {} };
globalThis.requestAnimationFrame = (callback) => setImmediate(callback);

const record = (value) => ({ label: `Item ${value}`, value, localFormId: value.slice(-3), type: 'WEAP', category: 'Weapons' });
const catalog = (plugin, records = []) => ({ file: plugin, loaded: true, name: plugin, plugin, records });
const reply = (catalogs, extra = {}) => ({ ok: true, directory: 'Data', totalRecords: 0, catalogs, ...extra });

function setup({ plugins = {}, discovery, ready = true, onRecords } = {}) {
  const log = { requests: [], replaced: [], activity: [], statuses: [], renders: 0 };
  const elements = { overlay: { hidden: true }, detail: {}, count: {}, elapsed: {}, cancelButton: { focus() {} } };
  const scanner = createModScanner({
    ...elements,
    isBackendReady: () => ready,
    request: async (route, payload, options) => {
      log.requests.push([route, payload, options]);
      if (route === 'console.command-center.modCatalogs') return discovery ?? reply(Object.keys(plugins).map((name) => catalog(name)));
      await onRecords?.(payload.plugin, scanner);
      if (!plugins[payload.plugin]) throw new Error('unreadable');
      return reply([catalog(payload.plugin, plugins[payload.plugin])]);
    },
    knownCatalogCount: () => 0,
    replaceCatalogs: (catalogs) => log.replaced.push(catalogs),
    addActivitySummary: (label, category, command, outcome, message) => log.activity.push({ label, command, outcome, message }),
    setStatus: (message, tone) => log.statuses.push([message, tone]),
    describe: (error) => error.message,
    renderNavigation() {},
    render: () => {
      log.renders += 1;
    },
  });
  return { scanner, log, elements };
}

test('nothing is scanned until asked, or while the backend is not ready', async () => {
  const idle = setup({ plugins: { 'a.esm': [] } });
  assert.equal(idle.log.requests.length, 0);
  assert.equal(idle.scanner.isRunning(), false);
  assert.equal(idle.scanner.isComplete(), false);
  const offline = setup({ ready: false });
  await offline.scanner.scan();
  assert.equal(offline.log.requests.length, 0);
});

test('a scan reads each mod separately and keeps the largest first', async () => {
  const f = setup({ plugins: { 'small.esm': [record('01000001')], 'big.esm': [record('02000001'), record('02000002')], 'empty.esm': [] } });
  const running = f.scanner.scan();
  assert.equal(f.scanner.isRunning(), true);
  assert.equal(f.elements.overlay.hidden, false);
  await running;
  assert.deepEqual(
    f.log.requests.map(([route, payload]) => [route.split('.').at(-1), payload.plugin]),
    [
      ['modCatalogs', undefined],
      ['modCatalogRecords', 'small.esm'],
      ['modCatalogRecords', 'big.esm'],
      ['modCatalogRecords', 'empty.esm'],
    ],
  );
  assert.ok(
    f.log.requests.every(([, , options]) => options.timeoutMs === 0),
    'large load orders must not time out',
  );
  assert.deepEqual(
    f.log.replaced[0].map((item) => item.plugin),
    ['big.esm', 'small.esm', 'empty.esm'],
  );
  assert.equal(f.scanner.isRunning(), false);
  assert.equal(f.scanner.isComplete(), true);
  assert.equal(f.elements.overlay.hidden, true);
  assert.equal(f.log.renders, 1);
  const [entry] = f.log.activity;
  assert.equal(entry.outcome, 'success');
  for (const line of [
    'Active load-order entries: 3',
    'Supported IDs found: 3',
    'Mods with no supported IDs: 1',
    'Mods that could not be read: 0',
    'Elapsed:',
  ])
    assert.ok(entry.message.includes(line), line);
  assert.match(f.log.statuses.at(-1)[0], /loaded 3 IDs for this session/);
});

test('a mod that cannot be read is counted without losing the others', async () => {
  const f = setup({ plugins: { 'good.esm': [record('01000001')], 'bad.esm': null } });
  await f.scanner.scan();
  assert.deepEqual(
    f.log.replaced[0].map((item) => item.plugin),
    ['good.esm'],
  );
  assert.match(f.log.activity[0].message, /Mods that could not be read: 1/);
  assert.equal(f.log.statuses.at(-1)[1], 'normal');
});

test('a failed scan keeps the existing catalog', async () => {
  for (const options of [
    { plugins: { 'bad.esm': null } },
    { discovery: { ok: false, error: 'no load order' } },
    { discovery: reply([], { loadOrderEntries: 12 }) },
  ]) {
    const f = setup(options);
    await f.scanner.scan();
    assert.equal(f.log.replaced.length, 0);
    assert.equal(f.log.activity[0].outcome, 'error');
    assert.equal(f.log.statuses.at(-1)[1], 'error');
    assert.equal(f.scanner.isComplete(), false);
    assert.equal(f.scanner.isRunning(), false);
  }
});

test('cancelling stops after the current mod and keeps the previous result', async () => {
  let cancel = false;
  const f = setup({
    plugins: { 'a.esm': [], 'b.esm': [] },
    onRecords: (_plugin, scanner) => {
      if (cancel) scanner.cancel();
    },
  });
  await f.scanner.scan();
  cancel = true;
  f.log.requests.length = 0;
  await f.scanner.scan();
  assert.equal(f.log.requests.length, 2, 'discovery and one mod, then stop');
  assert.equal(f.log.replaced.length, 1);
  assert.equal(f.scanner.isComplete(), true, 'the earlier complete scan still counts');
  assert.equal(f.elements.overlay.hidden, true);
  assert.match(f.log.activity.at(-1).message, /cancelled by the user. The existing catalog was kept/);
});
