import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(s, c, next) {
    return next(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { idSelectionHtml } = await import('../src/views/console.command-center/main/id-detail.ts');
const { uiPreferences } = await import('../src/views/console.command-center/main/ui-preferences.ts');

const weapon = {
  label: '<Mod> rifle',
  value: 'FE042800',
  localFormId: '800',
  type: 'WEAP',
  category: 'Weapons',
  source: 'mod',
  plugin: 'Mod.esm',
  sourceName: 'Mod',
  editorId: 'Mod_Rifle',
};
const context = (extra = {}) => ({
  favoriteKey: (entry) => `key:${entry.value}`,
  isFavorite: () => false,
  isChoosingId: false,
  quantity: 7,
  questSelectionHtml: () => '',
  ...extra,
});

test('the details panel offers the record action, quantity and copy buttons, with names escaped', () => {
  uiPreferences.advanced = false;
  const html = idSelectionHtml(weapon, context());
  assert.match(html, /&lt;Mod&gt; rifle/);
  assert.doesNotMatch(html, /<Mod>/);
  assert.match(html, /id="id-browser-quantity" type="text" value="7"/);
  assert.match(html, /data-id-browser-action="additem"/);
  assert.match(html, /data-copy-id-browser-id="FE042800"/);
  assert.match(html, /data-copy-id-browser-id="Mod_Rifle"/);
  assert.match(html, /data-id-favorite-toggle="key:FE042800"/);
  assert.doesNotMatch(html, /<dt>Form ID<\/dt>|data-use-id-browser-selection/);
  uiPreferences.advanced = true;
  assert.match(idSelectionHtml(weapon, context()), /<dt>Form ID<\/dt><dd><code>FE042800/);
  assert.match(
    idSelectionHtml(weapon, context({ isChoosingId: true, isFavorite: () => true })),
    /data-use-id-browser-selection[\s\S]*aria-pressed="true"/,
  );
  uiPreferences.advanced = false;
});

test('an unresolved plugin removes ID actions and offers a retry; nothing selected shows a prompt', () => {
  const html = idSelectionHtml({ ...weapon, available: false }, context({ isChoosingId: true }));
  assert.match(html, /data-retry-id-plugin/);
  assert.doesNotMatch(html, /data-id-browser-action|data-use-id-browser-selection|data-copy-id-browser-id="FE042800"/);
  assert.match(idSelectionHtml(null, context()), /Select an item/);
});

test('a scanned mod quest uses the quest panel and keeps the ID favorite controls', () => {
  let quest;
  const html = idSelectionHtml(
    { ...weapon, type: 'QUST', questStages: [10, 20] },
    context({
      questSelectionHtml: (value) => {
        quest = value;
        return '<aside class="quest-browser-selection"><div class="quest-browser-selection-scroll">body</div></aside>';
      },
    }),
  );
  assert.deepEqual([quest.questId, quest.stages, quest.stagesScanned, quest.source], ['FE042800', [10, 20], true, 'Mod']);
  assert.match(html, /mod-quest-selection/);
  assert.match(html, /mod-quest-id-actions[\s\S]*data-id-favorite-toggle[\s\S]*<\/aside>$/);
});
