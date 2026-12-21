import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes, registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, n) {
    return n(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { activityItemFromRecord } = await import('../src/views/console.command-center/main/activity-items.ts');
const { resolveFavoriteIds } = await import('../src/views/console.command-center/main/favorite-id-resolution.ts');
const { idBrowserAction, idQuickAction } = await import('../src/views/console.command-center/main/id-actions.ts');
test('using an ID favorite resolves the current load-order slot on every action and blocks removed owners', async () => {
  const source = fs.readFileSync(new URL('../src/views/console.command-center/main/main.ts', import.meta.url), 'utf8');
  const functions = [...source.matchAll(/^(?:async )?function (\w+)\b[\s\S]*?^}/gm)]
    .filter((m) => ['requestIdBrowserQuickAction'].includes(m[1]))
    .map((m) => m[0])
    .join('\n');
  let plugins = [{ plugin: 'Mod.esm', pluginKind: 'full', index: 7 }],
    calls = 0;
  const executions = [],
    statuses = [];
  const sandbox = {
    idQuickAction,
    CONSOLE_COMMAND_CENTER_VERSION: '1.4.3',
    recordDiagnostic() {},
    window: {
      osfui: {
        request: async (name) => {
          assert.equal(name, 'console.command-center.pluginLoadOrder');
          calls++;
          return { ok: true, plugins };
        },
      },
    },
    resolveFavoriteIds,
    activityItemFromRecord,
    packagedIdCatalog: [],
    idBrowserSelected: null,
    idFavorites: [],
    idFavoriteKey: (e) => e.plugin + ':' + e.localFormId,
    writeFavoriteIds() {},
    setStatus: (...s) => statuses.push(s),
    describe: String,
    requestExecution: (x) => executions.push(x),
  };
  vm.createContext(sandbox);
  vm.runInContext(stripTypeScriptTypes(functions), sandbox);
  const item = {
    plugin: 'Mod.esm',
    localFormId: '001234',
    value: '05001234',
    source: 'mod',
    label: 'Mod weapon',
    type: 'WEAP',
    category: 'Weapons',
  };
  await sandbox.requestIdBrowserQuickAction(item, 4);
  assert.equal(executions.at(-1).command, 'player.additem 07001234 4');
  plugins[0].index = 9;
  await sandbox.requestIdBrowserQuickAction(item, 2);
  assert.equal(executions.at(-1).command, 'player.additem 09001234 2');
  await sandbox.requestIdBrowserQuickAction({ ...item, localFormId: undefined });
  assert.equal(executions.at(-1).command, 'player.additem 09001234 1');
  plugins = [];
  const count = executions.length;
  await sandbox.requestIdBrowserQuickAction(item);
  assert.equal(executions.length, count);
  assert.equal(statuses.at(-1)[1], 'error');
  assert.equal(calls, 4);
  const evidence = {
    plugin: 'Starfield.esm',
    localFormId: '1DEDB1',
    value: '001DEDB1',
    source: 'Base Game',
    label: 'Request Denied (Evidence)',
    type: 'BOOK',
    category: 'Books / Notes',
  };
  for (const request of [
    async () => ({ ok: true, plugins: [] }),
    async () => ({ ok: false }),
    async () => {
      throw new Error('request unavailable');
    },
  ]) {
    sandbox.window.osfui.request = request;
    await sandbox.requestIdBrowserQuickAction(evidence, 2);
    assert.equal(executions.at(-1).command, 'player.additem 001DEDB1 2');
    const before = executions.length;
    await sandbox.requestIdBrowserQuickAction(item);
    assert.equal(executions.length, before);
    assert.match(statuses.at(-1)[0], /current plugin load order/);
  }
});
