import assert from 'node:assert/strict';
import test from 'node:test';
import { BUTTON, createDom, fakeBridge, tap } from './helpers/dom.mjs';
import { installControllerSupport } from '../src/views/console.command-center/main/controller-support.ts';

function setup(markup) {
  const env = createDom();
  env.document.body.innerHTML = markup;
  const bridge = fakeBridge();
  installControllerSupport(bridge);
  return { ...env, bridge };
}

test('the controller asks OSF UI for raw gamepad input and back-button handling', () => {
  const { bridge, close } = setup('<button id="a">A</button>');
  assert.deepEqual(
    bridge.sent.map(([name]) => name),
    ['osfui.gamepadRaw', 'osfui.handleBack'],
  );
  close();
});

test('d-pad down and up move between stacked buttons', () => {
  const { document, bridge, place, close } = setup('<button id="one">1</button><button id="two">2</button><button id="three">3</button>');
  const [one, two, three] = ['one', 'two', 'three'].map((id) => document.getElementById(id));
  place(one, 0, 0);
  place(two, 0, 50);
  place(three, 0, 100);
  one.focus();
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, two);
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, three);
  tap(bridge, BUTTON.UP);
  assert.equal(document.activeElement, two);
  close();
});

test('moving down passes over controls hidden inside a closed group, then reaches them once it opens', () => {
  const { document, bridge, place, close } = setup(
    '<details id="group"><summary id="head">Aid</summary><button id="inside">Item</button></details><details id="next"><summary id="head2">Weapons</summary></details>',
  );
  const head = document.getElementById('head');
  const inside = document.getElementById('inside');
  const head2 = document.getElementById('head2');
  place(head, 0, 0);
  place(inside, 0, 40); // The webview reports a size even while the group is closed.
  place(head2, 0, 80);
  head.focus();
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, head2, 'closed group contents must not trap the controller');
  document.getElementById('group').open = true;
  head.focus();
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, inside);
  close();
});

test('A presses the focused button', () => {
  const { document, bridge, place, close } = setup('<button id="go">Go</button>');
  const go = document.getElementById('go');
  let clicks = 0;
  go.addEventListener('click', () => clicks++);
  place(go, 0, 0);
  go.focus();
  tap(bridge, BUTTON.A);
  assert.equal(clicks, 1);
  close();
});

test('A on a text field opens the controller keyboard and B closes it', () => {
  const { document, bridge, place, close } = setup('<input id="search" type="text" value="abc">');
  const search = document.getElementById('search');
  place(search, 0, 0, 200);
  const keyboard = document.querySelector('.controller-keyboard-backdrop');
  assert.ok(keyboard, 'keyboard backdrop exists');
  search.focus();
  assert.equal(keyboard.hidden, true);
  tap(bridge, BUTTON.A);
  assert.equal(keyboard.hidden, false);
  tap(bridge, BUTTON.B);
  assert.equal(keyboard.hidden, true);
  assert.equal(search.value, 'abc', 'cancel leaves the text unchanged');
  close();
});

test('input is ignored while the view is hidden and works again when it returns', () => {
  const { document, bridge, place, close } = setup('<button id="one">1</button><button id="two">2</button>');
  const [one, two] = ['one', 'two'].map((id) => document.getElementById(id));
  place(one, 0, 0);
  place(two, 0, 50);
  one.focus();
  bridge.emit('ui.visibility', { visible: false });
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, one);
  bridge.emit('ui.visibility', { visible: true });
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, two);
  close();
});

test('with a dialog open, navigation stays inside the dialog', () => {
  const { document, bridge, place, close } = setup(
    '<button id="behind">Behind</button><dialog id="box" open><button id="x">X</button><button id="y">Y</button></dialog>',
  );
  const [behind, x, y] = ['behind', 'x', 'y'].map((id) => document.getElementById(id));
  place(behind, 0, 0);
  place(x, 0, 100);
  place(y, 0, 150);
  x.focus();
  tap(bridge, BUTTON.UP);
  assert.notEqual(document.activeElement, behind, 'focus must not escape to the page behind the dialog');
  tap(bridge, BUTTON.DOWN);
  assert.equal(document.activeElement, y);
  close();
});

test('typing with the controller keyboard edits the field and Done applies it', () => {
  const { document, bridge, place, close } = setup('<input id="search" type="text" value="ab">');
  const search = document.getElementById('search');
  place(search, 0, 0, 200);
  let changes = 0;
  search.addEventListener('change', () => changes++);
  search.focus();
  tap(bridge, BUTTON.A); // open the keyboard; focus lands on the first key
  const key = document.activeElement;
  assert.ok(key.matches('[data-controller-key]'));
  const first = key.dataset.controllerKey;
  tap(bridge, BUTTON.A); // type that key
  assert.equal(document.querySelector('[data-controller-keyboard-value]').textContent.trim(), `ab${first}`);
  tap(bridge, BUTTON.Y); // space
  assert.ok(document.querySelector('[data-controller-keyboard-value]').textContent.startsWith(`ab${first} `));
  tap(bridge, BUTTON.X); // backspace removes the space
  tap(bridge, BUTTON.X); // and the key
  assert.equal(document.querySelector('[data-controller-keyboard-value]').textContent.trim(), 'ab');
  assert.equal(search.value, 'ab', 'nothing is written until Done');
  tap(bridge, BUTTON.A);
  document.querySelector('[data-controller-keyboard-done]').click();
  assert.equal(document.querySelector('.controller-keyboard-backdrop').hidden, true);
  assert.equal(search.value, `ab${first}`);
  assert.equal(changes, 1);
  close();
});

test('LB and RB move the text cursor in the controller keyboard', () => {
  const { document, bridge, place, close } = setup('<input id="search" type="text" value="abc">');
  const search = document.getElementById('search');
  place(search, 0, 0, 200);
  search.focus();
  tap(bridge, BUTTON.A);
  const caret = () => document.querySelector('.controller-keyboard-caret').textContent;
  assert.equal(caret().trim(), '', 'cursor starts after the last letter');
  bridge.emit('ui.gamepad', { kind: 'button', button: { id: 0x100, down: true } }); // LB
  assert.equal(caret(), 'c');
  bridge.emit('ui.gamepad', { kind: 'button', button: { id: 0x100, down: true } });
  assert.equal(caret(), 'b');
  bridge.emit('ui.gamepad', { kind: 'button', button: { id: 0x200, down: true } }); // RB
  assert.equal(caret(), 'c');
  close();
});

test('number fields get a number pad', () => {
  const { document, bridge, place, close } = setup('<input id="amount" type="number" value="5">');
  const amount = document.getElementById('amount');
  place(amount, 0, 0, 200);
  amount.focus();
  tap(bridge, BUTTON.A);
  const keys = [...document.querySelectorAll('[data-controller-key]')].map((button) => button.dataset.controllerKey);
  for (const digit of '0123456789') assert.ok(keys.includes(digit), digit);
  assert.equal(keys.includes('q'), false, 'no letters on a number pad');
  close();
});
