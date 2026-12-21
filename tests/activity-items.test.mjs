import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(s, c, next) {
    return next(s.startsWith('.') && !/\.[a-z]+$/i.test(s) ? s + '.ts' : s, c);
  },
});
const { activityItemIsTeleport, activityItemFromRecord, readActivityItem, resolveActivityItem, sameActivityItem } =
  await import('../src/views/console.command-center/main/activity-items.ts');
const mod = {
  label: 'Mod weapon',
  value: '05001234',
  type: 'WEAP',
  category: 'Weapons',
  source: 'mod',
  plugin: 'Weapon.esm',
  localFormId: '001234',
};

test('log item snapshots contain explicit bounded identities, not live state or raw command guesses', () => {
  const item = activityItemFromRecord({ ...mod, available: true, keywords: ['extra'], arbitrary: 'not stored' });
  assert.equal(item.plugin, 'Weapon.esm');
  assert.equal(item.localFormId, '001234');
  assert.ok(!('available' in item) && !('keywords' in item) && !('arbitrary' in item));
  assert.equal(activityItemFromRecord({ ...mod, plugin: undefined }), undefined);
  assert.equal(activityItemFromRecord({ ...mod, localFormId: undefined }), undefined);
  assert.equal(activityItemFromRecord({ label: 'Credits', type: 'MISC', category: 'Inventory', value: '0000000F' }).localFormId, '00000F');
  for (const invalid of [
    null,
    {},
    { ...item, plugin: '../Weapon.esm' },
    { ...item, localFormId: '01001234' },
    { ...item, value: 'tgm' },
    { ...item, label: 'x'.repeat(513) },
  ])
    assert.equal(readActivityItem(invalid), undefined);
});

test('reopening resolves full, medium and small plugin slots and blocks missing owners', () => {
  for (const [kind, index, local, expected] of [
    ['full', 9, '001234', '09001234'],
    ['medium', 6, '1234', 'FD061234'],
    ['small', 5, '234', 'FE005234'],
  ]) {
    const item = activityItemFromRecord({ ...mod, localFormId: local });
    const resolved = resolveActivityItem(item, [], { ok: true, plugins: [{ plugin: 'weapon.ESM', pluginKind: kind, index }] });
    assert.equal(resolved.value, expected);
    assert.equal(resolved.available, true);
    assert.equal(item.value, mod.value, 'historical ID remains unchanged');
    assert.equal(resolveActivityItem(item, [], { ok: true, plugins: [] }).available, false);
    assert.equal(resolveActivityItem(item, [], null).available, false);
  }
});

test('current record restrictions and labels replace saved metadata without confusing another plugin', () => {
  const current = { ...mod, label: 'Renamed weapon', referenceOnly: true };
  const other = { ...current, plugin: 'Other.esm', label: 'Wrong weapon' };
  const resolved = resolveActivityItem(activityItemFromRecord(mod), [other, current], {
    ok: true,
    plugins: [{ plugin: mod.plugin, pluginKind: 'full', index: 7 }],
  });
  assert.equal(resolved.label, 'Renamed weapon');
  assert.equal(resolved.referenceOnly, true);
  assert.equal(resolved.value, '07001234');
  assert.equal(sameActivityItem(current, { ...mod, localFormId: '1234' }), true);
  assert.equal(sameActivityItem(other, mod), false);
});
