// Verifies what actually ships: the built dist folder and, when present, the
// Nexus zip. Catches missing license files, stray build debris, backslash zip
// entries and a DLL built for a different version than package.json.
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

export const REQUIRED = [
  'SFSE/Plugins/ConsoleCommandCenter.dll',
  'SFSE/Plugins/OSF/Settings/schemas/console.command-center.json',
  'SFSE/Plugins/OSF/UI/views/console.command-center/main/manifest.json',
  'SFSE/Plugins/OSF/UI/views/console.command-center/main/index.html',
  'licenses/LICENSE.txt',
  'licenses/EXCEPTIONS.txt',
  'licenses/THIRD_PARTY_NOTICES.md',
  'licenses/bcdec.txt',
];
const ALLOWED_ROOTS = new Set(['SFSE', 'licenses']);
const FORBIDDEN = [
  /\.map$/i,
  /\.log$/i,
  /\.zip$/i,
  /\.pdb$/i,
  /\.pyc$/i,
  /(^|\/)node_modules\//,
  /(^|\/)\.git/,
  /^SFSE\/Plugins\/OSFUI\//,
  /Thumbs\.db$|Desktop\.ini$|\.DS_Store$/,
];

/** Pure check over a list of entry names. Returns a list of problems. */
export function checkEntries(names) {
  const problems = [];
  for (const name of names) {
    if (name.includes('\\')) problems.push(`Backslash in entry name: ${name}`);
    if (name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').includes('..')) problems.push(`Unsafe path: ${name}`);
    const root = name.split('/')[0];
    if (!ALLOWED_ROOTS.has(root)) problems.push(`Unexpected top-level entry: ${name}`);
    if (FORBIDDEN.some((pattern) => pattern.test(name))) problems.push(`Forbidden file in package: ${name}`);
  }
  const set = new Set(names);
  for (const required of REQUIRED) if (!set.has(required)) problems.push(`Missing required file: ${required}`);
  if (set.size !== names.length) problems.push('Duplicate entry names.');
  return problems;
}

/** The plugin logs its build id, so the DLL must contain the release version. */
export function dllHasVersion(bytes, version) {
  return bytes.includes(Buffer.from(version, 'latin1'));
}

/** Minimal zip reader (central directory only): names plus a way to read one entry. */
export function readZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('Not a zip file.');
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Corrupt zip directory.');
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name, { method, compressed, local });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const read = (name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`No zip entry ${name}`);
    const start = entry.local + 30 + buffer.readUInt16LE(entry.local + 26) + buffer.readUInt16LE(entry.local + 28);
    const data = buffer.subarray(start, start + entry.compressed);
    return entry.method === 0 ? data : inflateRawSync(data);
  };
  return { names: [...entries.keys()].filter((name) => !name.endsWith('/')), read };
}

async function listFiles(directory) {
  const result = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) result.push(...(await listFiles(path)));
    else result.push(path);
  }
  return result;
}

async function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const version = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version;
  const problems = [];
  const dist = resolve(root, 'dist');
  const names = (await listFiles(dist)).map((file) => relative(dist, file).split('\\').join('/'));
  problems.push(...checkEntries(names).map((text) => `dist: ${text}`));
  const dll = resolve(dist, 'SFSE/Plugins/ConsoleCommandCenter.dll');
  if (!dllHasVersion(await readFile(dll), version)) problems.push(`dist: the DLL does not contain version ${version}.`);

  const zipPath = resolve(root, `artifacts/Console-Command-Center-v${version}-Nexus.zip`);
  let zipNote = 'no zip yet';
  try {
    await stat(zipPath);
    const zip = readZip(await readFile(zipPath));
    problems.push(...checkEntries(zip.names).map((text) => `zip: ${text}`));
    const distSet = new Set(names),
      zipSet = new Set(zip.names);
    for (const name of distSet) if (!zipSet.has(name)) problems.push(`zip: missing ${name} that dist has.`);
    for (const name of zipSet) if (!distSet.has(name)) problems.push(`zip: contains ${name} that dist does not.`);
    if (!dllHasVersion(zip.read('SFSE/Plugins/ConsoleCommandCenter.dll'), version))
      problems.push(`zip: the DLL does not contain version ${version}.`);
    zipNote = `${zip.names.length} zip entries`;
  } catch (error) {
    if (error?.code !== 'ENOENT') problems.push(`zip: ${error.message}`);
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`Package ${version}: ${names.length} dist files, ${zipNote}; required files present, nothing unexpected.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
