import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, n) {
    return n(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { createQuestView, normalizedQuestId } = await import('../src/views/console.command-center/main/quest-view.ts');
const { uiPreferences } = await import('../src/views/console.command-center/main/ui-preferences.ts');
const { QUEST_BROWSER_ENTRIES } = await import('../src/views/console.command-center/main/quest-browser.ts');

globalThis.CSS = { escape: (value) => value };

const record = (editorId, extra = {}) => ({
  quest: `Quest ${editorId}`,
  editorId,
  questId: `0000${editorId.slice(-4)}`,
  localFormId: editorId.slice(-4),
  plugin: 'Starfield.esm',
  stages: [10, 20, 30],
  source: 'Base Game',
  requirement: null,
  category: 'Main Quests',
  internal: false,
  ...extra,
});
const MAIN = record('MQ000101');
const SIDE = record('SQ000202', { category: 'Side Quests & Encounters', stages: [5] });
const SUPPORT = record('IN000303', { category: 'Internal / System', internal: true });
const DLC = record('DL000404', { source: 'Shattered Space', plugin: 'ShatteredSpace.esm' });

// A button as the click handler sees it: closest() matches one attribute.
const clicked = (attribute, dataset = {}, extra = {}) => ({
  closest: (selector) => (selector === `[${attribute}]` ? { dataset, ...extra } : null),
});

function setup({ entries = [MAIN, SIDE, SUPPORT, DLC], advanced = true, plugins = null, scanned, values = {} } = {}) {
  uiPreferences.advanced = advanced;
  const log = { renders: 0, statuses: [], results: [], reads: [], executions: [], activity: [], recent: [], focus: [], forgot: 0 };
  const scroller = { scrollTop: 0 };
  const detail = {};
  const list = {
    innerHTML: '',
    querySelectorAll: () => [],
    querySelector: (selector) => (selector === '.quest-browser-list' ? scroller : selector === '.quest-browser-selection' ? detail : null),
  };
  const state = { query: '', active: true, ready: true, choosing: false, plugins };
  const view = createQuestView({
    list,
    resultCount: {},
    loadEntries: async () => entries,
    query: () => state.query,
    isActive: () => state.active,
    showsQuestState: () => state.active,
    isBackendReady: () => state.ready,
    isChoosingQuest: () => state.choosing,
    request: async (route, payload) => {
      log.reads.push([route, payload]);
      const value = values[payload.operation];
      if (value instanceof Error) throw value;
      return { ok: true, operation: payload.operation, value: typeof value === 'function' ? value(payload.stage) : value };
    },
    readPluginLoadOrder: async () => state.plugins && { ok: true, plugins: state.plugins },
    forgetPluginLoadOrder: () => {
      log.forgot += 1;
    },
    findScannedQuest: () => scanned,
    selectedRecordEditorId: () => undefined,
    render: () => {
      log.renders += 1;
      scroller.scrollTop = 0;
    },
    rerenderKeepingPosition: () => {
      log.renders += 1;
    },
    setStatus: (message, tone) => log.statuses.push([message, tone]),
    describe: (error) => error.message,
    recordDiagnostic() {},
    showResults: (title, command, output, phase) => log.results.push({ title, command, output, phase }),
    returnFocusTo: (target) => log.focus.push(target),
    requestExecution: (execution) => log.executions.push(execution),
    addRecent: (id) => log.recent.push(id),
    addActivity: (execution, outcome, message) => log.activity.push({ execution, outcome, message }),
  });
  return { view, log, list, detail, scroller, state };
}

const modQuest = {
  quest: 'Mod Quest',
  editorId: 'ExampleQuest',
  questId: 'FE123800',
  stages: [],
  source: 'Example.esm',
  requirement: null,
  category: 'Quests',
  internal: false,
};

test('a mod quest without scanned stages offers a live read and manual stage entry, not an invented list', () => {
  const html = setup().view.selectionHtml(modQuest, true);
  assert.match(html, /data-quest-inspect="stage"/);
  assert.match(html, /data-quest-id="FE123800"/);
  for (const action of ['start', 'stop', 'complete', 'reset']) assert.ok(html.includes(`data-quest-action="${action}"`));
  assert.match(html, /data-mod-quest-stage-input/);
  assert.match(html, /data-mod-quest-set-stage/);
  assert.doesNotMatch(html, /class="quest-stage-grid"/);
  assert.match(html, /Stage data is unavailable/);
  assert.match(html, /Start may not add a visible mission until a stage is activated/);
});

test('packaged and scanned quests show their recorded stage buttons and read full history', () => {
  const { view } = setup();
  const packaged = view.selectionHtml({ ...modQuest, source: 'Base Game', stages: [0, 10, 100] });
  assert.match(packaged, /data-quest-inspect="history"/);
  assert.match(packaged, /data-quest-command="setstage FE123800 100"/);
  assert.doesNotMatch(packaged, /data-mod-quest-stage-input/);
  const scanned = view.selectionHtml({ ...modQuest, stages: [0, 10, 100], stagesScanned: true }, true);
  assert.match(scanned, /data-quest-inspect="history"/);
  assert.match(scanned, /data-quest-command="setstage FE123800 100"/);
  assert.match(scanned, /ALL RECORDED STAGES/);
});

test('an inactive plugin or missing backend disables everything that touches the game', () => {
  const { view, state } = setup();
  const inactive = view.selectionHtml({ ...modQuest, source: 'Terran Armada', available: false, stages: [10] });
  for (const action of ['start', 'stop', 'complete', 'reset'])
    assert.match(inactive, new RegExp(`data-quest-action="${action}"[^>]* disabled`));
  assert.match(inactive, /data-quest-inspect="history"[^>]* disabled/);
  assert.match(inactive, /data-copy-text="FE123800"[^>]* disabled/);
  assert.match(inactive, /data-quest-stage="10"[^>]* disabled/);
  assert.match(inactive, /data-refresh-quest-plugins/);
  state.ready = false;
  assert.match(view.selectionHtml(MAIN), /data-quest-action="start"[^>]* disabled/);
});

test('technical details are Advanced only, and special quests are labelled', () => {
  const { view } = setup({ advanced: false });
  const html = view.selectionHtml(modQuest, true);
  assert.doesNotMatch(html, /<dt>(?:Category|Form ID|Editor ID)<\/dt>/);
  assert.match(html, /<dt>Source<\/dt>/);
  assert.match(html, /<dt>Stages<\/dt>/);
  assert.match(html, /Copy Quest ID/);
  assert.match(view.selectionHtml(SUPPORT), /SUPPORT \/ INTERNAL QUEST/);
  assert.match(view.selectionHtml({ ...MAIN, editorId: 'MQ101' }), /ORIGINAL STORY QUEST/);
  assert.match(view.selectionHtml({ ...MAIN, editorId: 'MQ401C' }), /NEW GAME PLUS VARIANT/);
});

test('the sidebar lists categories per source and selecting one filters the list', async () => {
  const { view, log, list } = setup();
  await view.ensureLoaded();
  const sidebar = view.sidebarHtml();
  for (const source of ['Base Game', 'Shattered Space', 'Free Lanes', 'Terran Armada']) assert.ok(sidebar.includes(`>${source}</div>`));
  assert.match(sidebar, /data-quest-source="Shattered Space" data-quest-category="Main Quests"/);
  assert.equal(view.selectCategory('Base Game', 'Side Quests & Encounters'), true);
  assert.equal(view.categoryTitle(), 'Side Quests & Encounters');
  view.render();
  assert.match(list.innerHTML, /Quest SQ000202/);
  assert.doesNotMatch(list.innerHTML, /Quest MQ000101/);
  const renders = log.renders;
  assert.equal(view.selectCategory('Unknown', 'Main Quests'), false);
  assert.equal(view.selectCategory('Free Lanes', 'Invalid Category'), false);
  assert.equal(view.selectCategory(undefined, 'Main Quests'), false);
  assert.equal(log.renders, renders);
  assert.equal(view.categoryTitle(), 'Side Quests & Encounters');
});

test('internal quests are hidden without Advanced, and an empty category falls back to a filled one', async () => {
  const { view } = setup();
  await view.ensureLoaded();
  view.selectCategory('Base Game', 'Internal / System');
  uiPreferences.advanced = false;
  assert.doesNotMatch(view.sidebarHtml(), /Internal \/ System/);
  view.keepSelectionVisible();
  assert.equal(view.categoryTitle(), 'Main Quests');
});

test('searching spans every source and category, and says when nothing matches', async () => {
  const { view, list, state } = setup();
  await view.ensureLoaded();
  state.query = 'quest';
  view.render();
  for (const name of ['MQ000101', 'SQ000202', 'DL000404']) assert.ok(list.innerHTML.includes(`Quest ${name}`));
  state.query = 'zzz';
  view.render();
  assert.match(list.innerHTML, /No matching quest/);
});

test('picking a quest for a command field adds the banner and the Use button', async () => {
  const { view, list, detail, state } = setup();
  await view.ensureLoaded();
  state.choosing = true;
  view.showAllQuests();
  view.keepSelectionVisible(); // every page render runs this first
  assert.equal(view.categoryTitle(), 'All Quests');
  view.render();
  for (const name of ['MQ000101', 'SQ000202', 'IN000303', 'DL000404']) assert.ok(list.innerHTML.includes(`Quest ${name}`), name);
  assert.match(list.innerHTML, /CHOOSE A QUEST/);
  const key = /data-select-quest="([^"]+)"/.exec(list.innerHTML)[1];
  view.selectQuest(key);
  assert.match(detail.outerHTML, /data-use-quest-id="/);
  assert.equal(view.findByFormId(SIDE.questId).editorId, 'SQ000202');
});

test('inspecting history reads every stage, marks the buttons, and keeps the list position', async () => {
  const { view, log, scroller } = setup({
    values: { currentStage: 20, isRunning: true, isCompleted: false, isStageDone: (stage) => stage <= 20 },
  });
  await view.inspect(MAIN.questId, MAIN.quest, 'history', undefined, 240);
  assert.deepEqual(
    log.reads.map(([route, payload]) => [route, payload.operation, payload.stage]),
    [
      ['console.command-center.questRead', 'currentStage', undefined],
      ['console.command-center.questRead', 'isRunning', undefined],
      ['console.command-center.questRead', 'isCompleted', undefined],
      ...[10, 20, 30].map((stage) => ['console.command-center.questRead', 'isStageDone', stage]),
    ],
  );
  const result = log.results.at(-1);
  assert.equal(result.phase, 'ready');
  assert.equal(result.command, `sqs ${normalizedQuestId(MAIN.questId)}`);
  assert.match(result.output, /State: Running/);
  assert.match(result.output, /\(done\)\t20\n\(not set\)\t30/);
  assert.equal(log.activity[0].outcome, 'success');
  assert.deepEqual(log.recent, []);
  assert.equal(scroller.scrollTop, 240);
  const html = view.selectionHtml(MAIN);
  assert.match(html, /quest-stage-button--done"[^>]*data-quest-stage="10"/);
  assert.match(html, /quest-stage-button--current"[^>]*data-quest-stage="20"/);
  assert.match(html, /quest-stage-button--unset"[^>]*data-quest-stage="30"/);
});

test('inspection reports an inactive plugin, missing stages, or a failed read without claiming success', async () => {
  const inactive = setup({ entries: [{ ...DLC }] });
  await inactive.view.inspect(DLC.questId, DLC.quest, 'history');
  assert.match(inactive.log.results.at(-1).output, /required quest plugin is not active/);
  assert.equal(inactive.log.reads.length, 0);

  const unscanned = setup();
  await unscanned.view.inspect('FE123800', 'Mod Quest', 'history');
  assert.match(unscanned.log.results.at(-1).output, /Run Scan Mods again/);

  const failed = setup({ values: { currentStage: new Error('quest not found') } });
  await failed.view.inspect(MAIN.questId, MAIN.quest, 'stage');
  assert.equal(failed.log.results.at(-1).phase, 'error');
  assert.equal(failed.log.activity[0].outcome, 'error');
});

test('the inspect button reads the quest and returns controller focus to it afterwards', async () => {
  const { view, log, list } = setup({ values: { currentStage: 0, isRunning: false, isCompleted: false } });
  assert.equal(
    view.handleClick(clicked('data-quest-inspect', { questInspect: 'stage', questId: MAIN.questId, questTitle: MAIN.quest })),
    true,
  );
  const button = { dataset: { questId: MAIN.questId } };
  list.querySelectorAll = (selector) => (selector === '[data-quest-inspect]' ? [{ dataset: { questId: 'other' } }, button] : []);
  assert.equal(log.focus[0](), button);
});

test('state and stage buttons ask for confirmation of dangerous commands', () => {
  const { view, log } = setup();
  for (const action of ['start', 'stop', 'complete', 'reset']) {
    assert.equal(view.handleClick(clicked('data-quest-action', { questAction: action, questId: 'ABC', questTitle: 'Q' })), true);
  }
  view.handleClick(clicked('data-quest-command', { questCommand: 'setstage ABC 40', questTitle: 'Q', questStage: '40' }));
  assert.deepEqual(
    log.executions.map((execution) => execution.command),
    ['startquest ABC', 'stopquest ABC', 'completequest ABC', 'resetquest ABC', 'setstage ABC 40'],
  );
  for (const execution of log.executions) {
    assert.equal(execution.definition.risk, 'danger');
    assert.equal(execution.definition.verifyInGame, true);
    assert.equal(execution.rememberRecent, false);
  }
  assert.equal(view.handleClick(clicked('data-favorite', { favorite: 'x' })), false);
});

test('a typed mod quest stage must be a number from 0 through 65535', () => {
  const { view, log } = setup();
  const press = (value) =>
    view.handleClick(
      clicked(
        'data-mod-quest-set-stage',
        { questId: 'FE123800', questTitle: 'Mod Quest' },
        {
          closest: () => ({ querySelector: () => ({ value, focus() {} }) }),
        },
      ),
    );
  for (const value of ['', '-1', '1.5', '65536', 'ten']) press(value);
  assert.equal(log.executions.length, 0);
  assert.equal(log.statuses.filter(([, tone]) => tone === 'error').length, 5);
  press(' 65535 ');
  assert.equal(log.executions[0].command, 'setstage FE123800 65535');
});

test('refresh recovers every installed DLC quest with live IDs and keeps missing DLC blocked', async () => {
  const plugins = [
    { plugin: 'Starfield.esm', pluginKind: 'full', index: 0 },
    { plugin: 'ShatteredSpace.esm', pluginKind: 'full', index: 6 },
    { plugin: 'SFBGS00D.esm', pluginKind: 'full', index: 7 },
    { plugin: 'SFBGS050.esm', pluginKind: 'full', index: 9 },
  ];
  const { view, log, list, state } = setup({ entries: QUEST_BROWSER_ENTRIES });
  await view.ensureLoaded();
  const refresh = async () => {
    view.handleClick(clicked('data-refresh-quest-plugins'));
    await new Promise((resolve) => setImmediate(resolve));
  };
  const entry = (source) => QUEST_BROWSER_ENTRIES.find((candidate) => candidate.source === source);
  const resolved = (source) => {
    const original = entry(source);
    const owner = plugins.find((plugin) => plugin.plugin === original.plugin);
    return view.findByFormId(owner.index.toString(16).padStart(2, '0').toUpperCase() + original.localFormId.padStart(6, '0'));
  };

  await refresh();
  assert.match(log.statuses.at(-1)[0], /Could not read the active plugin load order/);

  state.plugins = plugins;
  await refresh();
  for (const source of ['Base Game', 'Shattered Space', 'Free Lanes', 'Terran Armada'])
    assert.equal(resolved(source).available, true, source);

  state.plugins = plugins.slice(0, 2);
  await refresh();
  state.query = entry('Terran Armada').editorId.toLowerCase();
  view.render();
  const key = /data-select-quest="([^"]+)"/.exec(list.innerHTML)[1];
  const detail = {};
  list.querySelector = (selector) => (selector === '.quest-browser-selection' ? detail : null);
  view.selectQuest(key);
  assert.match(detail.outerHTML, /Required plugin is not active/);
  assert.equal(log.forgot, 3);
});
