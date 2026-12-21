import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import test from 'node:test';
import { REQUIRED, checkEntries, dllHasVersion, readZip } from '../scripts/check-package.mjs';

const crc = (data) => {
  let c,
    table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let v = 0xffffffff;
  for (const b of data) v = table[(v ^ b) & 0xff] ^ (v >>> 8);
  return (v ^ 0xffffffff) >>> 0;
};
function makeZip(files) {
  const locals = [],
    central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text),
      packed = deflateRawSync(raw),
      nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc(raw), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(8, 10);
    head.writeUInt32LE(crc(raw), 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    central.push(head, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('a complete package has no problems', () => assert.deepEqual(checkEntries(REQUIRED), []));

test('a missing license file is reported by name', () => {
  const problems = checkEntries(REQUIRED.filter((name) => name !== 'licenses/LICENSE.txt'));
  assert.deepEqual(problems, ['Missing required file: licenses/LICENSE.txt']);
});

test('stray, unsafe and legacy entries are reported', () => {
  const problems = checkEntries([
    ...REQUIRED,
    'debug.log',
    'SFSE\\Plugins\\x.dll',
    'SFSE/Plugins/OSFUI/views/old.js',
    'SFSE/a.js.map',
    '../escape.txt',
  ]);
  for (const expected of ['debug.log', 'Backslash', 'OSFUI', '.map', 'Unsafe path'])
    assert.ok(
      problems.some((text) => text.includes(expected)),
      expected,
    );
});

test('the DLL must carry the release version', () => {
  assert.equal(dllHasVersion(Buffer.from('xx 1.4.21 yy'), '1.4.21'), true);
  assert.equal(dllHasVersion(Buffer.from('xx 1.4.20 yy'), '1.4.21'), false);
});

test('the zip reader lists names and reads compressed content', () => {
  const zip = readZip(makeZip({ 'licenses/LICENSE.txt': 'GPL text', 'SFSE/a.dll': 'v1.4.21' }));
  assert.deepEqual(zip.names, ['licenses/LICENSE.txt', 'SFSE/a.dll']);
  assert.equal(zip.read('licenses/LICENSE.txt').toString(), 'GPL text');
});
