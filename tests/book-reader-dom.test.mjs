import assert from 'node:assert/strict';
import test from 'node:test';
import { createDom } from './helpers/dom.mjs';
import {
  installBookReader,
  renderBookText,
  validateBookMedia,
  validateBookReply,
} from '../src/views/console.command-center/main/book-reader.ts';

const ID = '0001ABCD';
const reply = (extra = {}) => ({ ok: true, formId: ID, bookText: '<p>Hello</p>', ...extra });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function withDialogSupport(env) {
  // jsdom does not implement modal dialogs; honor the open attribute.
  const proto = env.dom.window.HTMLDialogElement.prototype;
  proto.showModal = function () {
    this.setAttribute('open', '');
  };
  proto.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new env.dom.window.Event('close'));
  };
}

function render(value) {
  const env = createDom();
  const host = env.document.createElement('div');
  renderBookText(host, value);
  return { host, ...env };
}

test('book formatting keeps safe tags and drops scripts, styles, links and event handlers', () => {
  const { host, close } = render(
    '<p onclick="x()">One <b>two</b></p><script>alert(1)</script><style>p{}</style><a href="http://x">link</a><iframe src="y"></iframe>',
  );
  assert.equal(host.querySelector('script, style, a, iframe'), null);
  assert.equal(host.querySelector('p').getAttribute('onclick'), null);
  assert.equal(host.textContent.includes('alert'), false);
  assert.equal(host.querySelector('b').textContent, 'two');
  close();
});

test('book images become a plain label and page breaks become rules', () => {
  const { host, close } = render('Before<img src="http://x/y.png">After<pagebreak>End');
  assert.equal(host.querySelector('img'), null);
  assert.match(host.textContent, /\[Illustration\]/);
  assert.equal(host.querySelectorAll('hr').length, 1);
  close();
});

test('entities cannot be used to smuggle elements into a book', () => {
  const { host, close } = render('&lt;img src=x onerror=alert(1)&gt; and &amp; more');
  assert.equal(host.querySelector('img'), null);
  assert.match(host.textContent, /<img src=x onerror=alert\(1\)> and & more/);
  close();
});

test('the leading ID tag is removed, nesting is bounded and an empty book explains itself', () => {
  const { host, close } = render('<ID=0001ABCD>Text');
  assert.equal(host.textContent, 'Text');
  const deep = render('<div>'.repeat(200) + 'deep');
  assert.ok(deep.host.textContent.includes('deep'));
  const empty = render('<script>only</script>');
  assert.match(empty.host.textContent, /No readable text is stored/);
  close();
  deep.close();
  empty.close();
});

test('replies are validated before they are shown', () => {
  assert.equal(validateBookReply(reply(), ID), '<p>Hello</p>');
  assert.equal(validateBookReply(reply({ formId: ID.toLowerCase() }), ID), '<p>Hello</p>');
  for (const bad of [null, { ok: false }, reply({ formId: '00000001' }), reply({ bookText: 5 }), reply({ bookText: 'x'.repeat(262145) })])
    assert.throws(() => validateBookReply(bad, ID), /could not be loaded/);
  assert.throws(() => validateBookMedia(reply({ audioTracks: [{ index: 1, text: 'x' }] }), ID), /Invalid slate recording/);
  assert.throws(
    () => validateBookMedia(reply({ audioTracks: Array.from({ length: 257 }, (_, index) => ({ index, text: '' })) }), ID),
    /Invalid slate recording/,
  );
  assert.equal(validateBookMedia(reply({ audioError: 'e'.repeat(2000) }), ID).audioError.length, 1024);
});

test('Read opens a dialog with the text, caches it, and returns focus when closed', async () => {
  const env = createDom();
  withDialogSupport(env);
  env.document.body.innerHTML = `<button data-read-book="${ID}" data-book-title="Old Note">Read</button>`;
  const calls = [];
  installBookReader(async (name, payload) => (calls.push([name, payload]), reply()), { available: () => true });
  const button = env.document.querySelector('button');
  button.focus();
  button.click();
  await settle();
  const dialog = env.document.querySelector('dialog.book-reader-dialog');
  assert.ok(dialog.hasAttribute('open'));
  assert.equal(dialog.getAttribute('aria-label'), 'Old Note');
  assert.equal(dialog.querySelector('.book-reader-text').textContent, 'Hello');
  assert.deepEqual(calls, [['console.command-center.inspectRecord', { formId: ID, operation: 'read-book' }]]);
  dialog.querySelector('header button').click();
  assert.equal(env.document.querySelector('dialog'), null);
  assert.equal(env.document.activeElement, button);
  button.click();
  await settle();
  assert.equal(calls.length, 1, 'second read comes from the cache');
  env.close();
});

test('Escape closes the reader and a failed load offers Retry', async () => {
  const env = createDom();
  withDialogSupport(env);
  env.document.body.innerHTML = `<button data-read-book="${ID}">Read</button>`;
  let attempts = 0;
  installBookReader(async () => (++attempts === 1 ? Promise.reject(new Error('down')) : reply()), { available: () => true });
  env.document.querySelector('button').click();
  await settle();
  const body = env.document.querySelector('.book-reader-text');
  assert.match(body.textContent, /could not be loaded/);
  body.querySelector('button').click();
  await settle();
  assert.equal(body.textContent, 'Hello');
  env.document.querySelector('dialog').dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(env.document.querySelector('dialog'), null);
  env.close();
});

test('buttons with an invalid ID do nothing, and without the plugin the reader explains why', async () => {
  const env = createDom();
  withDialogSupport(env);
  env.document.body.innerHTML = '<button id="bad" data-read-book="xyz">Bad</button><button id="ok" data-read-book="0001ABCD">Ok</button>';
  let called = 0;
  installBookReader(async () => (called++, reply()), { available: () => false });
  env.document.getElementById('bad').click();
  assert.equal(env.document.querySelector('dialog'), null);
  env.document.getElementById('ok').click();
  await settle();
  assert.match(env.document.querySelector('.book-reader-text').textContent, /available in-game with the CCC plugin/);
  assert.equal(called, 0);
  env.close();
});
