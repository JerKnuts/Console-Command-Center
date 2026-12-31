import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildCellPicker } from '../src/views/console.command-center/main/cell-picker.ts';
import { GENERATED_ID_CATALOG } from '../src/views/console.command-center/main/id-browser-data.ts';

const cell = (label, editorId, extra = {}) => ({
  label,
  value: '00000001',
  type: 'CELL',
  category: 'Cells',
  keywords: [editorId],
  ...extra,
});

test('Teleport to Cell offers both the popular list and the cell window', () => {
  // commands.ts imports its siblings without file extensions, which Node cannot load, so read the source.
  const source = readFileSync(new URL('../src/views/console.command-center/main/commands.ts', import.meta.url), 'utf8');
  const start = source.indexOf("id: 'center-on-cell'");
  const card = source.slice(start, source.indexOf("id: 'inspect-game-setting'"));
  assert.match(card, /picker: POP/);
  assert.match(card, /cellList: true/);
});

test('the window lists cells by Editor ID, sorted, without duplicates or unusable records', () => {
  const picker = buildCellPicker(
    [
      cell('Zeta', 'ZetaCell'),
      cell('Alpha', 'AlphaCell', { source: 'Shattered Space', detail: 'Requires DLC.' }),
      cell('Alpha again', 'alphacell'),
      cell('No ID', undefined, { keywords: [] }),
      cell('Spaced', 'two words'),
      cell('Gone', 'GoneCell', { available: false }),
      cell('Modded', 'ModCell', { source: 'mod' }),
      cell('Hidden', 'HiddenCell'),
      { ...cell('A gun', 'Gun'), type: 'WEAP' },
    ],
    (entry) => entry.label !== 'Hidden',
  );
  assert.deepEqual(
    picker.options.map((option) => option.value),
    ['AlphaCell', 'ZetaCell'],
  );
  assert.equal(picker.options[0].detail, 'Shattered Space · Requires DLC.');
});

test('the packaged catalog gives the window a large list', () => {
  assert.ok(buildCellPicker(GENERATED_ID_CATALOG, () => true).options.length > 1000);
});
