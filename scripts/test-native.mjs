// Builds and runs every native regression target ("...Tests") declared in xmake.lua.
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const env = { ...process.env };
delete env.XSE_SF_MODS_PATH;
delete env.XSE_SF_GAME_PATH;

function run(command, args) {
  return new Promise((fulfill, reject) => {
    const child = spawn(command, args, { cwd: projectRoot, env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? fulfill() : reject(new Error(`${command} ${args.join(' ')} exited with code ${code}`))));
  });
}

const xmakeLua = await readFile(resolve(projectRoot, 'xmake.lua'), 'utf8');
const targets = [...xmakeLua.matchAll(/^target\("(\w+Tests)"\)/gm)].map((match) => match[1]);
if (targets.length === 0) throw new Error('No native test targets found in xmake.lua.');

await run(process.execPath, [resolve(projectRoot, 'native', 'setup-deps.mjs')]);

const failures = [];
for (const target of targets) {
  console.log(`\n== ${target}`);
  try {
    await run('xmake', ['build', '-y', '-P', projectRoot, target]);
    await run('xmake', ['run', '-P', projectRoot, target]);
  } catch (error) {
    failures.push(target);
    console.error(error instanceof Error ? error.message : error);
  }
}

console.log(`\nNative tests: ${targets.length - failures.length} of ${targets.length} targets passed.`);
if (failures.length) {
  console.error(`Failed: ${failures.join(', ')}`);
  process.exit(1);
}
