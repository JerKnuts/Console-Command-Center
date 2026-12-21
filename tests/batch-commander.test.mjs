import test from 'node:test';
import assert from 'node:assert/strict';
import { createBatchCommander } from '../src/views/console.command-center/main/batch-commander.ts';

// A very small stand-in for the panel: elements are created per selector and
// reset whenever the module redraws. Layout and focus still need a browser.
class Element {
  constructor(dataset = {}) {
    this.dataset = dataset;
    this.style = { setProperty() {} };
    this.handlers = {};
    this.value = '';
    this.scrollTop = 0;
  }
  addEventListener(type, handler) {
    this.handlers[type] = handler;
  }
  fire(type) {
    return this.handlers[type]?.({ preventDefault() {} });
  }
  focus() {}
  closest() {
    return { style: { setProperty() {} }, querySelector: () => null };
  }
}
Object.assign(globalThis, {
  HTMLElement: Element,
  HTMLFormElement: Element,
  HTMLInputElement: Element,
  HTMLTextAreaElement: Element,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  CSS: { escape: (value) => value },
});

function panel() {
  let html = '';
  let one = new Map();
  let many = new Map();
  return {
    get innerHTML() {
      return html;
    },
    set innerHTML(value) {
      html = value;
      one = new Map();
      many = new Map();
    },
    querySelector(selector) {
      if (!one.has(selector)) one.set(selector, new Element());
      return one.get(selector);
    },
    querySelectorAll(selector) {
      if (!many.has(selector)) {
        const attribute = selector.slice(1, -1);
        const key = attribute.replace('data-', '').replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
        many.set(
          selector,
          [...html.matchAll(new RegExp(attribute + '="([^"]*)"', 'g'))].map((match) => new Element({ [key]: match[1] })),
        );
      }
      return many.get(selector);
    },
  };
}

const file = (name, commands = 'tgm\n# comment\ntcl') => ({ id: name.toLowerCase(), name, commands, valid: true });

function setup({ files = [], stored = {}, connected = true, samples = [], included = {} } = {}) {
  const calls = [],
    statuses = [],
    confirmations = [],
    activity = [],
    arrays = {};
  let current = [...files];
  let autoRun = { ok: true, enabled: false, batches: [], delaySeconds: 3 };
  const storage = {
    getItem: (key) => stored[key] ?? null,
    removeItem: (key) => {
      delete stored[key];
    },
  };
  const replies = {
    commandBatchList: ({ legacyBatches }) => ({
      ok: true,
      directory: 'D:\\Batches',
      entries: current,
      migrationComplete: true,
      migrated: legacyBatches.length,
    }),
    commandBatchSave: ({ name, content }) => {
      current.push(file(name, content));
      return { ok: true };
    },
    commandBatchDelete: ({ name }) => {
      current = current.filter((entry) => entry.name !== name);
      return { ok: true };
    },
    commandBatchDeleteAll: () => {
      current = [];
      return { ok: true };
    },
    commandBatchAutoRunGet: () => autoRun,
    commandBatchAutoRunEnable: ({ enabled }) => (autoRun = { ...autoRun, enabled }),
    commandBatchAutoRunBatch: ({ name, enabled }) => (autoRun = { ...autoRun, batches: enabled ? [name] : [] }),
    commandBatchAutoRunReports: () => ({ ok: true, reports: [{ success: true, message: 'Ran 2 commands.' }] }),
    includedBatch: ({ name }) =>
      name === undefined
        ? {
            ok: true,
            directory: 'D:\\Included',
            entries: Object.keys(included).map((key) => ({ name: key, file: key + '.txt', commandCount: 1 })),
          }
        : { ok: true, entry: included[name] === undefined ? undefined : { commands: included[name] } },
  };
  const element = panel();
  const batches = createBatchCommander({
    panel: element,
    storage,
    samples,
    isBackendReady: () => connected,
    isConnected: () => connected,
    isActive: () => true,
    async request(route, payload) {
      const name = route.replace('console.command-center.', '');
      calls.push([name, payload]);
      return replies[name](payload);
    },
    readPluginLoadOrder: async () => ({ plugins: [] }),
    readStringArray: (key) => arrays[key] ?? [],
    writeStringArray: (key, values) => {
      arrays[key] = values;
    },
    setStatus: (message, kind) => statuses.push([message, kind]),
    describe: (error) => error.message,
    showConfirmation: (execution, message) => confirmations.push({ execution, message }),
    addActivitySummary: (...entry) => activity.push(entry),
    renderNavigation() {},
  });
  const routes = () => calls.map(([name]) => name);
  const lastStatus = () => statuses.at(-1)?.[0] ?? '';
  const editor = () => element.querySelector('#custom-command');
  const nameField = () => element.querySelector('#custom-command-name');
  return { batches, element, calls, routes, statuses, lastStatus, confirmations, activity, arrays, stored, editor, nameField };
}

test('refreshing lists user files, reads Auto-Run settings and prepares included files', async () => {
  const h = setup({ files: [file('Setup')] });
  await h.batches.refresh();
  h.batches.render();
  assert.deepEqual(h.routes(), ['commandBatchList', 'commandBatchAutoRunGet', 'includedBatch']);
  assert.match(h.element.innerHTML, /<strong>Setup<\/strong>/);
  assert.match(h.element.innerHTML, /2 commands/);
  assert.match(h.element.innerHTML, /1 \/ 100/);
  assert.match(h.element.innerHTML, /D:\\Batches/);
  assert.match(h.element.innerHTML, /D:\\Included/);
});

test('opening the page the first time migrates browser-stored batches once', async () => {
  const stored = {
    'consoleCommandCenter.customCommands': JSON.stringify([{ id: '1', name: 'Old', commands: 'tgm', updatedAt: 1, favorite: true }]),
  };
  const h = setup({ stored });
  await h.batches.refresh(true);
  assert.deepEqual(h.calls[0][1], { legacyBatches: [{ name: 'Old', commands: 'tgm' }] });
  assert.equal('consoleCommandCenter.customCommands' in h.stored, false);
  assert.deepEqual(h.arrays['consoleCommandCenter.customCommandFavorites'], ['old']);
  h.calls.length = 0;
  h.batches.open();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(h.calls[0][1], { legacyBatches: [] });
});

test('without the native backend nothing is read and the reason is shown', async () => {
  const h = setup({ connected: false });
  await h.batches.refresh();
  assert.deepEqual(h.routes(), []);
  assert.match(h.lastStatus(), /not connected/);
});

test('review sends only runnable lines to the confirmation dialog', () => {
  const h = setup();
  h.batches.render();
  h.editor().value = '# note\ntgm\n\nplayer.additem f 5 ; credits';
  h.element.querySelector('#custom-form').fire('submit');
  assert.deepEqual(h.confirmations[0].execution.commands, ['tgm', 'player.additem f 5']);
  assert.match(h.confirmations[0].message, /2 custom commands will run in order/);
});

test('review rejects an empty batch and an oversized command', () => {
  const h = setup();
  h.batches.render();
  h.editor().value = '# only a comment';
  h.element.querySelector('#custom-form').fire('submit');
  assert.match(h.lastStatus(), /at least one console command/);
  h.editor().value = 'x'.repeat(1025);
  h.element.querySelector('#custom-form').fire('submit');
  assert.match(h.lastStatus(), /exceeds the 1024-character limit/);
  assert.equal(h.confirmations.length, 0);
});

test('saving writes the text file with its comments intact, then rereads the folder', async () => {
  const h = setup();
  h.batches.render();
  h.nameField().value = '  My Setup ';
  h.editor().value = '# keep me\ntgm';
  await h.element.querySelector('#custom-save-form').fire('submit');
  assert.deepEqual(h.calls[0], ['commandBatchSave', { name: 'My Setup', content: '# keep me\ntgm' }]);
  assert.equal(h.routes()[1], 'commandBatchList');
  assert.match(h.element.innerHTML, /<strong>My Setup<\/strong>/);
});

test('saving needs a name', async () => {
  const h = setup();
  h.batches.render();
  h.editor().value = 'tgm';
  await h.element.querySelector('#custom-save-form').fire('submit');
  assert.deepEqual(h.routes(), []);
  assert.match(h.lastStatus(), /Enter a name/);
});

test('deleting one file also forgets it as a favorite', async () => {
  const h = setup({ files: [file('A'), file('B')] });
  await h.batches.refresh();
  h.batches.render();
  h.element.querySelectorAll('[data-custom-favorite]')[0].fire('click');
  assert.deepEqual(
    h.batches.favorites().map((entry) => entry.name),
    ['A'],
  );
  await h.element.querySelectorAll('[data-custom-delete]')[0].fire('click');
  assert.ok(h.routes().includes('commandBatchDelete'));
  assert.deepEqual(h.arrays['consoleCommandCenter.customCommandFavorites'], []);
  assert.doesNotMatch(h.element.innerHTML, /<strong>A<\/strong>/);
});

test('Delete All does nothing until the word Delete is typed', async () => {
  const h = setup({ files: [file('A')] });
  await h.batches.refresh();
  h.batches.render();
  const input = h.element.querySelector('[data-custom-delete-all-input]');
  const commit = h.element.querySelector('[data-custom-delete-all-commit]');
  input.value = 'delete';
  await commit.fire('click');
  assert.ok(!h.routes().includes('commandBatchDeleteAll'));
  input.value = 'Delete';
  await commit.fire('click');
  assert.ok(h.routes().includes('commandBatchDeleteAll'));
  assert.match(h.element.innerHTML, /No batch files found/);
});

test('Auto-Run has a master switch and a per-file selection', async () => {
  const h = setup({ files: [file('A')] });
  await h.batches.refresh();
  h.batches.render();
  await h.element.querySelectorAll('[data-custom-auto-run]')[0].fire('click');
  assert.deepEqual(h.calls.at(-1), ['commandBatchAutoRunBatch', { name: 'A', enabled: true }]);
  assert.match(h.lastStatus(), /once Auto-Run is turned on/);
  await h.element.querySelector('[data-custom-auto-run-master]').fire('click');
  assert.deepEqual(h.calls.at(-1), ['commandBatchAutoRunEnable', { enabled: true }]);
  assert.match(h.lastStatus(), /1 batch file will run 3 seconds after a save loads/);
});

test('Auto-Run results are added to the Command Log', async () => {
  const h = setup();
  await h.batches.importAutoRunReports();
  assert.deepEqual(h.activity[0], ['Automatic Batch Run', 'Batch Commander', 'Run after loading save', 'success', 'Ran 2 commands.']);
});

test('the draft survives redraws, accepts added commands and can be cleared', () => {
  const h = setup();
  assert.equal(h.batches.appendToDraft('tgm'), 1);
  assert.equal(h.batches.appendToDraft('tcl'), 2);
  h.batches.setDraft('Name <1>', '# a\n<b>');
  h.batches.render();
  assert.match(h.element.innerHTML, /# a\n&lt;b&gt;<\/textarea>/);
  assert.match(h.element.innerHTML, /value="Name &lt;1&gt;"/);
  h.element.querySelector('[data-custom-clear]').fire('click');
  assert.match(h.element.innerHTML, /><\/textarea>/);
});

test('loading an included file fills the editor with its contents', async () => {
  const h = setup({ included: { Starter: '# Starter\ntgm' } });
  await h.batches.loadIncluded('Starter');
  assert.match(h.element.innerHTML, /# Starter\ntgm<\/textarea>/);
  assert.match(h.element.innerHTML, /value="Starter"/);
  assert.match(h.lastStatus(), /Loaded Starter\.txt/);
});

test('a missing included file reports an error and keeps the draft', async () => {
  const h = setup();
  h.batches.setDraft('Mine', 'tgm');
  await h.batches.loadIncluded('Gone');
  assert.match(h.lastStatus(), /Could not load Gone/);
  h.batches.render();
  assert.match(h.element.innerHTML, />tgm<\/textarea>/);
});
