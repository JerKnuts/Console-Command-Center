import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml } from '../src/views/console.command-center/main/html.ts';
import {
  createResultsView,
  extractResultIds,
  inventoryResultsHtml,
  parseInventoryResults,
} from '../src/views/console.command-center/main/results-window.ts';

const inventory = [
  'CCC_INVENTORY_V1',
  'TYPE\tFORM_ID\tCOUNT\tNAME',
  'WEAP\t00ab12cd\t2\tBeowulf',
  'AID\t000055aa\t12\tMed Pack',
  'SUMMARY\t2 inventory entries.',
].join('\n');

function view() {
  const elements = {
    dialog: {
      open: false,
      opened: 0,
      showModal() {
        this.open = true;
        this.opened += 1;
      },
    },
    title: {},
    command: {},
    status: { dataset: {}, setAttribute() {}, prepend() {} },
    idActions: {},
    output: {},
    inventoryToolbar: {},
    inventorySearch: { value: 'old search' },
    inventorySearchClear: {},
    inventorySort: { value: 'count' },
    inventory: {},
    footer: {},
  };
  return { elements, ...createResultsView(elements, { createSpinner: () => ({}), syncSearchClear() {} }) };
}

test('escaping covers every character that can break out of markup', () => {
  assert.equal(escapeHtml(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});

test('Form IDs are collected once each in upper case', () => {
  assert.deepEqual(extractResultIds('ff1c8011, 00ABCDEF and FF1C8011; not 1234567 or 123456789'), ['FF1C8011', '00ABCDEF']);
});

test('structured inventory is searchable data with normalized IDs and counts', () => {
  assert.deepEqual(parseInventoryResults(inventory), [
    { type: 'WEAP', id: '00AB12CD', count: 2, name: 'Beowulf' },
    { type: 'AID', id: '000055AA', count: 12, name: 'Med Pack' },
  ]);
});

test('inventory type categories start collapsed and search opens matching groups', () => {
  const rows = parseInventoryResults(inventory);
  const closed = inventoryResultsHtml(rows, '', 'type');
  assert.match(closed, /<details class="inventory-type-group">/);
  assert.doesNotMatch(closed, /inventory-type-group" open/);

  const searched = inventoryResultsHtml(rows, ' med ', 'type');
  assert.match(searched, /inventory-type-group" open/);
  assert.match(searched, /Med Pack/);
  assert.doesNotMatch(searched, /Beowulf/);
});

test('inventory sorts by quantity, ID or name without grouping', () => {
  const rows = parseInventoryResults(inventory);
  const order = (sort) => [...inventoryResultsHtml(rows, '', sort).matchAll(/inventory-result-name">([^<]+)/g)].map((match) => match[1]);
  assert.deepEqual(order('count'), ['Med Pack', 'Beowulf']);
  assert.deepEqual(order('id'), ['Med Pack', 'Beowulf']);
  assert.deepEqual(order('name'), ['Beowulf', 'Med Pack']);
  assert.doesNotMatch(inventoryResultsHtml(rows, '', 'name'), /inventory-type-group/);
});

test('item names from the game cannot inject markup', () => {
  const rows = parseInventoryResults('CCC_INVENTORY_V1\nheader\nWEAP\t00000001\t1\t<img src=x onerror=alert(1)>');
  const html = inventoryResultsHtml(rows, '', 'name');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

test('opening inventory resets the search and sort, and hides raw output', () => {
  const v = view();
  v.show('Inventory', 'player.showinventory', inventory, 'ready');
  assert.equal(v.elements.inventorySearch.value, '');
  assert.equal(v.elements.inventorySort.value, 'type');
  assert.equal(v.elements.output.hidden, true);
  assert.equal(v.elements.inventory.hidden, false);
  assert.match(v.elements.inventory.innerHTML, /2 of 2 entries/);
});

test('an already open window is updated rather than opened twice', () => {
  const v = view();
  v.show('Value', 'getgs x', '', 'loading');
  v.show('Value', 'getgs x', '5', 'ready');
  assert.equal(v.elements.dialog.opened, 1);
  assert.equal(v.elements.output.textContent, '5');
});

test('a requested focus target is handed out once when the window closes', () => {
  const v = view();
  const target = () => null;
  assert.equal(v.takeReturnFocus(), null);
  v.returnFocusTo(target);
  assert.equal(v.takeReturnFocus(), target);
  assert.equal(v.takeReturnFocus(), null);
});
