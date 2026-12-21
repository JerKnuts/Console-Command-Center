import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commandActionDefinitionFor,
  commandActionTemplateFor,
  fillCommandTemplate,
  validateCommandInputs,
} from '../src/views/console.command-center/main/command-build.ts';

const reader = (values) => (key) => (key in values ? { value: values[key].value, valid: values[key].valid ?? true } : null);
const card = (inputs, command = 'player.additem {item} {count}') => ({ id: 'c', title: 'Add', command, inputs });
const item = { key: 'item', label: 'Item', type: 'text' };
const count = { key: 'count', label: 'Count', type: 'number', min: 1, max: 10, step: 1 };

test('placeholders are filled from the inputs and extra spaces are removed', () => {
  const out = fillCommandTemplate(
    card([item, count]),
    'player.additem {item}   {count}',
    reader({ item: { value: ' 0000000F ' }, count: { value: '5' } }),
  );
  assert.equal(out, 'player.additem 0000000F 5');
});

test('a missing input falls back to its default; a blank required one stays visible; a blank optional one disappears', () => {
  const withDefault = { ...count, defaultValue: 3 };
  assert.equal(fillCommandTemplate(card([item, withDefault]), 'x {item} {count}', reader({ item: { value: 'a' } })), 'x a 3');
  assert.equal(
    fillCommandTemplate(card([item, count]), 'x {item} {count}', reader({ item: { value: '' }, count: { value: '2' } })),
    'x {item} 2',
  );
  assert.equal(
    fillCommandTemplate(
      card([item, { ...count, optional: true }]),
      'x {item} {count}',
      reader({ item: { value: 'a' }, count: { value: '' } }),
    ),
    'x a',
  );
});

test('inputs are checked in order with the wording shown to players', () => {
  const c = card([item, count]);
  assert.equal(validateCommandInputs(c, reader({ item: { value: '' }, count: { value: '1' } })), 'Item is required.');
  assert.equal(validateCommandInputs(c, reader({ item: { value: 'a' }, count: { value: 'x' } })), 'Count must be a number.');
  assert.equal(validateCommandInputs(c, reader({ item: { value: 'a' }, count: { value: '0' } })), 'Count must be at least 1.');
  assert.equal(validateCommandInputs(c, reader({ item: { value: 'a' }, count: { value: '11' } })), 'Count must be no more than 10.');
  assert.equal(validateCommandInputs(c, reader({ item: { value: 'a' }, count: { value: '2.5' } })), 'Count must use increments of 1.');
  assert.equal(validateCommandInputs(c, reader({ item: { value: 'a' }, count: { value: '4' } })), null);
});

test('step increments count from the minimum', () => {
  const stepped = card([{ key: 'n', label: 'Level', type: 'number', min: 1, step: 5 }]);
  assert.equal(validateCommandInputs(stepped, reader({ n: { value: '6' } })), null);
  assert.equal(validateCommandInputs(stepped, reader({ n: { value: '5' } })), 'Level must use increments of 5.');
});

test('browser validity is reported with the hint, optional blanks and absent inputs are skipped', () => {
  const hinted = card([{ ...item, hint: '1-8 hex characters' }]);
  assert.equal(validateCommandInputs(hinted, reader({ item: { value: 'zz', valid: false } })), 'Item is not valid (1-8 hex characters).');
  assert.equal(validateCommandInputs(card([{ ...item, optional: true }]), reader({ item: { value: '' } })), null);
  assert.equal(validateCommandInputs(card([item]), reader({})), null);
});

test('the secondary action swaps the command, title, warning and risk, and drops itself', () => {
  const dual = {
    id: 'speech',
    title: 'Always Succeed',
    command: 'on',
    warning: 'w1',
    risk: 'low',
    secondaryAction: { title: 'Restore', command: 'off', warning: 'w2', risk: 'none' },
  };
  assert.equal(commandActionTemplateFor(dual, 'primary'), 'on');
  assert.equal(commandActionTemplateFor(dual, 'secondary'), 'off');
  assert.equal(commandActionDefinitionFor(dual, 'primary'), dual);
  const secondary = commandActionDefinitionFor(dual, 'secondary');
  assert.deepEqual(
    [secondary.title, secondary.command, secondary.warning, secondary.risk, secondary.secondaryAction],
    ['Restore', 'off', 'w2', 'none', undefined],
  );
  assert.equal(commandActionTemplateFor({ id: 'x', title: 'x', command: 'solo' }, 'secondary'), 'solo');
});
