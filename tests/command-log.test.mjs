import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, next) {
    return next(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { createCommandLog } = await import('../src/views/console.command-center/main/command-log.ts');
const { activityItemFromRecord } = await import('../src/views/console.command-center/main/activity-items.ts');

globalThis.CSS = { escape: (value) => value };

const mod = {
  label: 'Mod weapon',
  value: '05001234',
  type: 'WEAP',
  category: 'Weapons',
  source: 'mod',
  plugin: 'Weapon.esm',
  localFormId: '001234',
};
const cell = { label: 'The Rock', value: '00016758', type: 'CELL', category: 'Cells', editorId: 'CityAkilaTheRock01' };
const old = {
  id: 'old',
  timestamp: 1,
  command: 'player.additem 05001234 1',
  label: 'Old action',
  category: 'Inventory',
  outcome: 'success',
  message: 'Command sent: old',
};

function setup({ saved = [], plugins = [{ plugin: mod.plugin, pluginKind: 'full', index: 7 }], failStorage = false } = {}) {
  const log = { renders: 0, statuses: [], results: [], shown: [], teleports: [], focused: '', loadOrderReads: 0, returned: 0 };
  let stored = typeof saved === 'string' ? saved : JSON.stringify(saved);
  const list = { scrollTop: 0 };
  const buttons = new Map();
  const button = (selector, dataset) => {
    const value = {
      dataset,
      addEventListener: (_type, handler) => {
        value.click = handler;
      },
      focus() {
        log.focused = selector;
      },
      scrollIntoView() {},
    };
    return value;
  };
  const panel = {
    innerHTML: '',
    querySelectorAll(selector) {
      const attribute = selector.slice(1, -1);
      const key = attribute.replace('data-', '').replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
      const found = [...this.innerHTML.matchAll(new RegExp(`${attribute}="([^"]*)"`, 'g'))].map((match) =>
        button(selector, { [key]: match[1] }),
      );
      buttons.set(selector, found);
      return found;
    },
    querySelector(selector) {
      if (selector === '.activity-list') return list;
      if (!buttons.has(selector)) buttons.set(selector, button(selector, {}));
      return buttons.get(selector);
    },
  };
  const state = { active: true, plugins, teleportAllowed: true, catalogLoad: async () => {} };
  const commandLog = createCommandLog({
    panel,
    storage: {
      getItem: () => stored,
      setItem: (_key, value) => {
        if (failStorage) throw new Error('quota');
        stored = value;
      },
    },
    isActive: () => state.active,
    loadCatalog: () => state.catalogLoad(),
    catalog: () => [],
    readLoadOrder: async () => {
      log.loadOrderReads += 1;
      if (!state.plugins) throw new Error('not ready');
      return { ok: true, plugins: state.plugins };
    },
    canTeleport: (entry) => state.teleportAllowed && entry.available !== false,
    teleport: async (entry) => {
      log.teleports.push(entry);
    },
    showItem: (entry) => {
      log.shown.push(entry);
      list.scrollTop = 0;
    },
    showLog: () => {
      log.returned += 1;
    },
    render: () => {
      log.renders += 1;
    },
    setStatus: (message, tone) => log.statuses.push([message, tone]),
    showResults: (title, command, output, phase) => log.results.push({ title, command, output, phase }),
  });
  return { commandLog, log, panel, list, buttons, state, stored: () => JSON.parse(stored) };
}

test('saved entries survive a reload; only malformed entries and item links are dropped', () => {
  const { commandLog } = setup({
    saved: [old, { ...old, id: 'bad-item', item: { ...mod, plugin: '../Weapon.esm' } }, { id: 'broken' }, null],
  });
  assert.deepEqual(
    commandLog.entries().map((entry) => [entry.id, entry.item]),
    [
      ['old', undefined],
      ['bad-item', undefined],
    ],
  );
  assert.equal(setup({ saved: 'not json' }).commandLog.count(), 0);
  assert.equal(setup({ saved: '{}' }).commandLog.count(), 0);
});

test('new entries go first, keep their item link, and never guess one from raw text', () => {
  const { commandLog, log, stored } = setup({ saved: [old] });
  commandLog.record(
    {
      command: ' player.additem 05001234 4 ',
      definition: { title: 'Add weapon', category: 'Inventory' },
      item: activityItemFromRecord(mod),
    },
    'success',
    'Command sent: test',
  );
  const [first] = commandLog.entries();
  assert.equal(first.command, 'player.additem 05001234 4');
  assert.equal(first.label, 'Add weapon');
  assert.equal(first.item.plugin, mod.plugin);
  commandLog.record({ command: 'player.additem 05001234 1' }, 'success', 'Command sent: raw batch');
  assert.equal(commandLog.entries()[0].item, undefined);
  assert.equal(commandLog.entries()[0].label, 'Batch Commander');
  assert.equal(stored().length, 3);
  assert.equal(log.renders, 2, 'the open page redraws');
});

test('the log keeps at most 100 entries and about a million characters of results', () => {
  const { commandLog } = setup();
  for (let index = 0; index < 105; index += 1) commandLog.add(`entry ${index}`, 'Test', 'tgm', 'success', 'ok');
  assert.equal(commandLog.count(), 100);
  assert.equal(commandLog.entries()[0].label, 'entry 104');
  commandLog.add('big', 'Test', 'inv', 'success', 'x'.repeat(999_999));
  assert.equal(commandLog.count(), 1);
});

test('a webview that cannot save still keeps the log for the session', () => {
  const { commandLog } = setup({ failStorage: true });
  commandLog.add('a', 'Test', 'tgm', 'success', 'ok');
  assert.equal(commandLog.count(), 1);
});

test('saved output is escaped on the page and reopened as text without repeating the command', () => {
  const { commandLog, log, panel, buttons } = setup({
    saved: [
      { ...old, id: 'one', label: '<title>', message: 'Result: <script>bad()</script>' },
      { ...old, id: 'two', outcome: 'error', message: 'Reference not found' },
      { ...old, id: 'three' },
    ],
  });
  commandLog.render();
  assert.ok(!panel.innerHTML.includes('<script>'));
  assert.match(panel.innerHTML, /class="activity-command"/);
  assert.deepEqual(panel.innerHTML.match(/>(SUCCESS|ERROR|SENT)</g), ['>SUCCESS<', '>ERROR<', '>SENT<']);
  const [result, error] = buttons.get('[data-show-result]');
  result.click();
  error.click();
  assert.deepEqual(
    log.results.map((entry) => [entry.output, entry.phase]),
    [
      ['<script>bad()</script>', 'ready'],
      ['Reference not found', 'error'],
    ],
  );
  assert.equal(log.loadOrderReads, 0);
});

test('Clear Log empties the saved log', () => {
  const { commandLog, log, buttons, stored } = setup({ saved: [old] });
  commandLog.render();
  buttons.get('#clear-activity').click();
  assert.equal(commandLog.count(), 0);
  assert.deepEqual(stored(), []);
  assert.equal(log.renders, 1);
  assert.match(log.statuses.at(-1)[0], /cleared/);
});

const withItem = (record) => ({ saved: [{ ...old, id: 'logged', item: activityItemFromRecord(record) }] });

test('Open Item shows an unscanned mod record, and Back restores the log position and focus', async () => {
  const f = setup(withItem(mod));
  f.list.scrollTop = 280;
  await f.commandLog.openItem('logged');
  assert.equal(f.log.shown[0].value, '07001234');
  assert.equal(f.commandLog.openedItem(), f.log.shown[0]);
  assert.equal(f.log.teleports.length, 0);
  f.commandLog.returnFromItem();
  assert.equal(f.commandLog.openedItem(), null);
  assert.equal(f.log.returned, 1);
  assert.equal(f.list.scrollTop, 280);
  assert.match(f.log.focused, /data-open-activity-item="logged"/);
});

test('details still open when the load order cannot be read, with ID actions disabled', async () => {
  const f = setup({ ...withItem(mod), plugins: null });
  await f.commandLog.openItem('logged');
  assert.equal(f.log.shown[0].available, false);
  assert.match(f.log.statuses.at(-1)[0], /could not be resolved/);
});

test('entries without an item and navigation away during loading open nothing', async () => {
  const plain = setup({ saved: [{ ...old, id: 'logged' }] });
  await plain.commandLog.openItem('logged');
  assert.equal(plain.log.loadOrderReads, 0);

  const f = setup(withItem(mod));
  let finish;
  f.state.catalogLoad = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const opening = f.commandLog.openItem('logged');
  f.state.active = false;
  finish();
  await opening;
  assert.equal(f.log.shown.length, 0);
  assert.equal(f.commandLog.openedItem(), null);
});

test('teleport entries use the reviewed teleport action and keep current restrictions', async () => {
  const f = setup({ ...withItem(cell), plugins: [{ plugin: 'Starfield.esm', pluginKind: 'full', index: 0 }] });
  await f.commandLog.openItem('logged');
  assert.equal(f.log.teleports.length, 1);
  assert.equal(f.log.teleports[0].editorId, 'CityAkilaTheRock01');
  assert.equal(f.log.shown.length, 0);
  f.state.teleportAllowed = false;
  await f.commandLog.openItem('logged');
  assert.equal(f.log.teleports.length, 1);
  assert.equal(f.log.statuses.at(-1)[1], 'error');
});
