import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// OSF UI keeps only the first lifecycle owner of a view and silently rejects the
// rest, which once left the menu hotkey unaware that CCC had closed.
test('exactly one place registers the view lifecycle and it feeds both observers', () => {
  const files = ['native/src', 'native/include'].flatMap((dir) =>
    readdirSync(dir)
      .filter((name) => name !== 'OSFUI.h')
      .map((name) => `${dir}/${name}`),
  );
  const calls = files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bRegisterViewLifecycle\s*\(/g)].map(() => file));
  assert.deepEqual(calls, ['native/src/main.cpp']);
  const main = readFileSync('native/src/main.cpp', 'utf8');
  assert.match(main, /CCC::MenuHotkey::OnView\(phase\);\s*CCC::PreviewTriggerInput::OnView\(/);
});
