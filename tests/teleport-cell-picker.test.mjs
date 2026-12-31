import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GENERATED_ID_CATALOG } from '../src/views/console.command-center/main/id-browser-data.ts';

// commands.ts imports its siblings without file extensions, which Node cannot load directly,
// so the card's definition is read from source.
const commandSource = readFileSync(new URL('../src/views/console.command-center/main/commands.ts', import.meta.url), 'utf8');
const start = commandSource.indexOf("id: 'center-on-cell'");
const card = commandSource.slice(start, commandSource.indexOf("id: 'inspect-game-setting'"));

test('Teleport to Cell offers both the popular list and the full cell browser', () => {
  assert.match(card, /picker: POP/);
  assert.match(
    card,
    /browserPicker: \{ browser: 'id', buttonLabel: 'Browse Cells', allowedTypes: \['CELL'\], allowedCategories: \['Cells'\], valueField: 'editorId' \}/,
  );
});

test('the cell browser has cells to choose, and they carry the Editor ID that coc needs', () => {
  const cells = GENERATED_ID_CATALOG.filter((entry) => entry.type.toUpperCase() === 'CELL' && entry.category === 'Cells');
  assert.ok(cells.length > 1000, `expected a large cell list, got ${cells.length}`);
  const usable = cells.filter((entry) => entry.editorId ?? entry.keywords?.[0]);
  assert.ok(usable.length / cells.length > 0.95, 'nearly every cell has an Editor ID');
  assert.ok(
    usable.every((entry) => /^\S+$/.test(entry.editorId ?? entry.keywords[0])),
    'Editor IDs pass the input check',
  );
});

test('choosing a cell fills the field with its Editor ID, and a cell without one is refused', () => {
  const main = readFileSync(new URL('../src/views/console.command-center/main/main.ts', import.meta.url), 'utf8');
  assert.match(
    main,
    /valueField === 'editorId'[\s\S]*?selected\.editorId \?\? selected\.keywords\?\.\[0\][\s\S]*?finishCatalogPicker\(editorId, selected\.label\)/,
  );
  assert.match(main, /has no Editor ID that Teleport to Cell can use/);
});
