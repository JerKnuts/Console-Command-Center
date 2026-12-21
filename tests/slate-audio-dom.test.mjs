import assert from 'node:assert/strict';
import test from 'node:test';
import { createDom } from './helpers/dom.mjs';
import { fetchSlateAudio, installSlateAudioPlayer, playableSlateAudio } from '../src/views/console.command-center/main/slate-audio.ts';

const ID = '0001ABCD';
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const chunkReply = (bytes, offset, extra = {}) => ({
  ok: true,
  formId: ID,
  track: 0,
  offset,
  totalBytes: bytes.length,
  data: b64(bytes.subarray(offset, offset + 32768)),
  ...extra,
});

function riff({ channels = 1, rate = 44100, samples = 1000, fmtSize = 28 } = {}) {
  const fmt = Buffer.alloc(8 + fmtSize);
  fmt.write('fmt ', 0);
  fmt.writeUInt32LE(fmtSize, 4);
  fmt.writeUInt16LE(channels, 8 + 2);
  fmt.writeUInt32LE(rate, 8 + 4);
  if (fmtSize >= 28) fmt.writeUInt32LE(samples, 8 + 24);
  const out = Buffer.alloc(12 + fmt.length);
  out.write('RIFF', 0);
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WAVE', 8);
  fmt.copy(out, 12);
  return new Uint8Array(out);
}

test('audio is downloaded in chunks and reassembled', async () => {
  const bytes = new Uint8Array(70000).map((_, index) => index % 251);
  const offsets = [];
  const result = await fetchSlateAudio(
    async (_name, payload) => (offsets.push(payload.offset), chunkReply(bytes, payload.offset)),
    ID,
    0,
    () => true,
  );
  assert.deepEqual(offsets, [0, 32768, 65536]);
  assert.deepEqual([...result.subarray(0, 5)], [...bytes.subarray(0, 5)]);
  assert.equal(result.length, bytes.length);
  assert.equal(result[69999], bytes[69999]);
});

test('a bad selection, wrong reply or changed audio is rejected', async () => {
  const bytes = new Uint8Array(100).fill(7);
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0),
      'nope',
      0,
      () => true,
    ),
    /Invalid audio selection/,
  );
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0),
      ID,
      256,
      () => true,
    ),
    /Invalid audio selection/,
  );
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0, { track: 1 }),
      ID,
      0,
      () => true,
    ),
    /Invalid slate audio reply/,
  );
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0, { data: '***' }),
      ID,
      0,
      () => true,
    ),
    /Invalid slate audio reply/,
  );
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0, { totalBytes: 9 * 1024 * 1024 }),
      ID,
      0,
      () => true,
    ),
    /Invalid slate audio reply/,
  );
  await assert.rejects(
    fetchSlateAudio(
      async () => chunkReply(bytes, 0),
      ID,
      0,
      () => false,
    ),
    /selection changed/,
  );
});

test('voice files are checked before conversion', async () => {
  await assert.rejects(playableSlateAudio(new Uint8Array(10)), /Invalid voice file size/);
  await assert.rejects(playableSlateAudio(new Uint8Array(64)), /Unsupported voice file/);
  await assert.rejects(playableSlateAudio(riff({ channels: 3 })), /audio player limit/);
  await assert.rejects(playableSlateAudio(riff({ rate: 4000 })), /audio player limit/);
  await assert.rejects(playableSlateAudio(riff({ samples: 0 })), /audio player limit/);
  await assert.rejects(playableSlateAudio(riff({ samples: 44100 * 301 })), /audio player limit/);
  await assert.rejects(playableSlateAudio(riff({ fmtSize: 16 })), /Missing voice format/);
});

function player(request, tracks) {
  const env = createDom();
  const media = env.dom.window.HTMLMediaElement.prototype;
  Object.assign(media, { pause() {}, load() {}, play: () => Promise.resolve() });
  env.dom.window.matchMedia = () => ({ matches: true });
  Object.defineProperty(globalThis, 'matchMedia', { value: env.dom.window.matchMedia, configurable: true, writable: true });
  env.dom.window.HTMLElement.prototype.scrollTo = function () {};
  const host = env.document.createElement('section');
  env.document.body.append(host);
  const dispose = installSlateAudioPlayer(host, request, ID, tracks);
  return { ...env, host, dispose };
}

test('the player lists every recorded line and starts on the first', () => {
  const { host, dispose, close } = player(
    async () => ({}),
    [
      { index: 0, text: 'First line' },
      { index: 1, text: '' },
    ],
  );
  const rows = [...host.querySelectorAll('.slate-audio-line')];
  assert.deepEqual(
    rows.map((row) => row.textContent),
    ['First line', 'Recorded dialogue'],
  );
  assert.equal(rows[0].getAttribute('aria-current'), 'true');
  assert.equal(rows[1].getAttribute('aria-current'), null);
  assert.match(host.querySelector('.slate-audio-status').textContent, /Line 1 of 2/);
  dispose();
  assert.equal(host.children.length, 0, 'disposing removes the player');
  close();
});

test('choosing a line requests that track and reports a failure instead of hanging', async () => {
  const requests = [];
  const { host, dispose, close } = player(
    async (_name, payload) => (requests.push(payload), { ok: false }),
    [
      { index: 0, text: 'One' },
      { index: 1, text: 'Two' },
    ],
  );
  host.querySelectorAll('.slate-audio-line')[1].click();
  await settle();
  assert.equal(requests[0].track, 1);
  assert.equal(requests[0].operation, 'read-slate-audio');
  assert.match(host.querySelector('.slate-audio-status').textContent, /Invalid slate audio reply/);
  assert.equal(host.querySelector('[data-slate-play]').getAttribute('aria-busy'), 'false');
  assert.equal(host.querySelectorAll('.slate-audio-line')[1].getAttribute('aria-current'), 'true');
  dispose();
  close();
});

test('closing the player while a line loads leaves nothing behind', async () => {
  let release;
  const { host, dispose, close } = player(() => new Promise((resolve) => (release = resolve)), [{ index: 0, text: 'One' }]);
  host.querySelector('.slate-audio-line').click();
  await settle();
  dispose();
  release({ ok: false });
  await settle();
  assert.equal(host.children.length, 0);
  close();
});
