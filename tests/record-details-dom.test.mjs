import assert from 'node:assert/strict';
import test from 'node:test';
import { createDom } from './helpers/dom.mjs';
import { installRecordDetails, renderRecordDetails } from '../src/views/console.command-center/main/record-details.ts';

const ID = '0001ABCD';
const details = (extra = {}) => ({ ok: true, formId: ID, stats: [], effects: [], ...extra });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function render(value, recordType = '') {
  const env = createDom();
  const host = env.document.createElement('div');
  if (recordType) host.dataset.recordType = recordType;
  renderRecordDetails(host, value);
  return { host, ...env };
}

test('a record with nothing to show says so', () => {
  const { host, close } = render(details());
  assert.equal(host.textContent, 'No description or stats are supplied by this record.');
  close();
});

test('description, ranks, effects and stats are all shown as plain text', () => {
  const { host, close } = render(
    details({
      description: '<ID=0001ABCD>Heals <mag> health<br/>over <dur> sec',
      ranks: [{ rank: 2, description: 'More <b>healing</b>' }],
      effects: [{ name: 'Restore', description: '', magnitude: 25, duration: 10, area: 3, conditional: true }],
      stats: [
        { label: 'Damage', value: 1 },
        { label: 'Spread', value: 12.345, curve: true },
        { label: 'Damage', value: 99 },
      ],
      ammo: '5.56mm',
    }),
    'WEAP',
  );
  const text = host.textContent;
  assert.match(text, /Heals \[varies\] health\nover \[varies\] sec/);
  assert.match(text, /Rank 2More healing/);
  assert.match(text, /Restore/);
  assert.match(text, /Magnitude: 25 · 10 sec · Area: 3 · Conditional/);
  assert.equal(host.querySelectorAll('dt').length, 3, 'duplicate stat labels collapse (the later one wins); ammo is added');
  const values = [...host.querySelectorAll('dd')].map((el) => el.textContent);
  assert.deepEqual(values, ['99', '12.35 (scales)', '5.56mm']);
  assert.match(text, /Base record values/);
  assert.equal(host.querySelector('b, script'), null);
  close();
});

test('markup inside game text never becomes elements', () => {
  const { host, close } = render(details({ description: '<img src=x onerror=alert(1)>Hi <script>x</script>' }));
  assert.equal(host.querySelector('img, script'), null);
  close();
});

function mounted(request, options) {
  const env = createDom();
  env.document.body.innerHTML = `<div data-record-details="${ID}"></div>`;
  installRecordDetails(request, options);
  return { host: env.document.querySelector('[data-record-details]'), ...env };
}

test('details load once for a visible host and are cached by ID', async () => {
  const calls = [];
  const { host, document, close } = mounted(async (name, payload) => (calls.push([name, payload]), details({ description: 'Nice item' })));
  assert.match(host.textContent, /Loading/);
  await wait(320);
  assert.equal(host.querySelector('p').textContent, 'Nice item');
  document.body.insertAdjacentHTML('beforeend', `<div data-record-details="${ID.toLowerCase()}"></div>`);
  await wait(320);
  assert.equal(calls.length, 1, 'same record, one request');
  assert.deepEqual(calls[0], ['console.command-center.inspectRecord', { formId: ID, operation: 'inspect' }]);
  close();
});

test('a failure shows its reason and Retry tries again', async () => {
  let attempts = 0;
  const { host, close } = mounted(async () => {
    if (++attempts === 1) throw new Error('native busy');
    return details({ description: 'Recovered' });
  });
  await wait(320);
  assert.match(host.textContent, /could not be loaded\. native busy/);
  host.querySelector('button').click();
  await wait(50);
  assert.equal(host.querySelector('p').textContent, 'Recovered');
  close();
});

test('without the plugin it explains where details are available', async () => {
  let called = 0;
  const { host, close } = mounted(async () => (called++, details()), { available: () => false });
  await wait(320);
  assert.match(host.textContent, /available in-game with the CCC plugin/);
  assert.equal(called, 0);
  close();
});

test('a reply for the wrong record is rejected', async () => {
  const { host, close } = mounted(async () => details({ formId: '00000001' }));
  await wait(320);
  assert.match(host.textContent, /unavailable|could not be loaded/);
  close();
});
