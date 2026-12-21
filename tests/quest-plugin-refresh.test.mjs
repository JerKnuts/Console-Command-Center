import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
const source = readFileSync(new URL('../src/views/console.command-center/main/main.ts', import.meta.url), 'utf8');
test('native full-load-order requests do not require optional diagnostic fields', () => {
  const native = readFileSync(new URL('../native/src/main.cpp', import.meta.url), 'utf8');
  const endpoint = native.slice(native.indexOf('    void OnPluginLoadOrder('), native.indexOf('    void OnModCatalogRecords('));
  // JsonRequest.Get rejects the request immediately when a key is absent;
  // value_or cannot undo that rejection. The browser sends only uiVersion.
  assert.doesNotMatch(endpoint, /request\.Get</);
  for (const field of ['plugin', 'uiVersion', 'localFormId', 'formId']) {
    assert.ok(endpoint.includes(`payload.value("${field}", std::string{})`), field);
  }
});
const functions = stripTypeScriptTypes(source.match(/^async function readOfficialPluginLoadOrder\b[\s\S]*?^}/m)[0]);
const reply = {
  ok: true,
  plugins: [
    { plugin: 'Starfield.esm', pluginKind: 'full', index: 0 },
    { plugin: 'ShatteredSpace.esm', pluginKind: 'full', index: 6 },
    { plugin: 'SFBGS00D.esm', pluginKind: 'full', index: 7 },
    { plugin: 'SFBGS050.esm', pluginKind: 'full', index: 9 },
  ],
};
function setup(request) {
  const context = vm.createContext({
    window: { osfui: { request } },
    CONSOLE_COMMAND_CENTER_VERSION: 'test',
    officialLoadOrderLoading: null,
    describe: String,
    recordDiagnostic() {},
  });
  vm.runInContext(functions, context);
  return context;
}
test('failed, absent, and empty startup lookups can retry after native connection', async () => {
  for (const request of [
    undefined,
    async () => {
      throw Error('not ready');
    },
    async () => ({ ok: true, plugins: [] }),
  ]) {
    const c = setup(request);
    assert.equal(await c.readOfficialPluginLoadOrder(), null);
    assert.equal(c.officialLoadOrderLoading, null);
    c.window.osfui.request = async () => reply;
    assert.equal(await c.readOfficialPluginLoadOrder(), reply);
  }
});
