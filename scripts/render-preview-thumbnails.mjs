// Offline authoring tool. Normal builds consume the checked-in images and never run this.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { previewOrientation } from '../src/views/console.command-center/main/preview-orientation.ts';
import { createServer } from 'vite';
import { GENERATED_ID_CATALOG } from '../src/views/console.command-center/main/id-browser-data.ts';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  args = process.argv.slice(2),
  option = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
const selectedType = option('--type')?.toUpperCase();
const plugins = ['Starfield.esm', 'ShatteredSpace.esm', 'SFBGS00D.esm', 'SFBGS050.esm'];
const items = [
  ...new Map(
    GENERATED_ID_CATALOG.filter(
      (x) =>
        (!selectedType || x.type === selectedType) &&
        plugins.includes(x.plugin) &&
        ['ALCH', 'AMMO', 'ARMO', 'WEAP', 'MISC', 'FURN', 'STAT', 'MSTT', 'ACTI', 'CONT', 'DOOR', 'GBFM', 'PKIN', 'COBJ'].includes(x.type),
    )
      .map((x) => ({
        ...x,
        value: plugins.indexOf(x.plugin).toString(16).toUpperCase().padStart(2, '0') + x.localFormId.toUpperCase().padStart(6, '0'),
      }))
      .map((x) => [x.value, x]),
  ).values(),
];
if (option('--write-list')) {
  fs.writeFileSync(option('--write-list'), items.map((x) => x.value).join('\n'));
  console.log(`${items.length} records written`);
  process.exit(0);
}
if (!option('--packets') || !option('--status'))
  throw Error('Use --write-list FILE, or --packets DIR --status NATIVE_LOG [--playwright MODULE_PATH] [--force] [--type AMMO].');
const packets = path.resolve(option('--packets')),
  statuses = new Map(
    [...fs.readFileSync(option('--status'), 'utf8').matchAll(/^([0-9A-F]{8}) (OK|ERROR) (.*)\r?$/gm)].map(([, id, status, message]) => [
      id,
      { status, message: message.trim() },
    ]),
  );
const main = 'src/views/console.command-center/main/',
  out = path.join(root, main, 'public/thumbnails');
fs.mkdirSync(out, { recursive: true });
const manifest = selectedType ? JSON.parse(fs.readFileSync(path.join(root, main, 'preview-thumbnail-manifest.json'), 'utf8')) : {},
  hashes = new Map(),
  failures = {};
const require = createRequire(import.meta.url),
  { chromium } = require(option('--playwright') ?? 'playwright');
const server = await createServer({
  configFile: false,
  root,
  optimizeDeps: { noDiscovery: true, entries: [] },
  server: { host: '127.0.0.1', port: 36958, strictPort: true, fs: { allow: [root, packets] } },
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: 'msedge', args: process.platform === 'win32' ? ['--use-angle=d3d11'] : [] });
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.route('**/thumbnail-export', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<style>body{margin:0}canvas{width:384px;height:256px}</style><canvas></canvas><script type="module">const m=await import('/${main}preview-renderer.ts');window.renderThumbnail=async(url,yaw,pitch,roll,absoluteYaw,modelPitch)=>{const data=await(await fetch(url)).arrayBuffer();let renderer;try{const meshes=m.decodePreview(data,'low');const {orientPreviewMeshes}=await import('/${main}preview-orientation.ts');orientPreviewMeshes(meshes,{yawOffset:yaw,pitch,roll,modelPitch});renderer=m.createPreviewRenderer(document.querySelector('canvas'),meshes,'low',yaw,pitch,absoluteYaw);return document.querySelector('canvas').toDataURL('image/webp',.86);}finally{renderer?.dispose();}};window.ready=true;</script>`,
    }),
  );
  await page.goto('http://127.0.0.1:36958/thumbnail-export', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  for (const [i, item] of items.entries()) {
    const result = statuses.get(item.value),
      file = path.join(packets, item.value + '.bin');
    if (result?.status !== 'OK' || !fs.existsSync(file)) {
      failures[item.value] = { label: item.label, error: result?.message ?? 'Packet not exported' };
      continue;
    }
    try {
      const bytes = fs.readFileSync(file),
        orientation = previewOrientation(item.type, item.category, item.label, item.keywords?.[0]),
        yaw = orientation.yawOffset,
        pitch = orientation.pitch,
        hash = crypto
          .createHash('sha256')
          .update(bytes)
          .update(
            JSON.stringify({
              yaw,
              pitch,
              ...(orientation.roll ? { roll: orientation.roll } : {}),
              ...(orientation.yaw !== undefined ? { absoluteYaw: orientation.yaw } : {}),
              ...(orientation.modelPitch ? { modelPitch: orientation.modelPitch } : {}),
            }),
          )
          .digest('hex')
          .slice(0, 24);
      let name = hashes.get(hash);
      if (!name) {
        name = hash + '.webp';
        if (args.includes('--force') || !fs.existsSync(path.join(out, name))) {
          const data = await page.evaluate(
            async ({ url, yaw, pitch, roll, absoluteYaw, modelPitch }) =>
              window.renderThumbnail(url, yaw, pitch, roll, absoluteYaw, modelPitch),
            {
              url: '/@fs/' + file.replaceAll('\\', '/'),
              yaw,
              pitch,
              roll: orientation.roll ?? 0,
              absoluteYaw: orientation.yaw,
              modelPitch: orientation.modelPitch,
            },
          );
          fs.writeFileSync(path.join(out, name), Buffer.from(data.split(',')[1], 'base64'));
        }
        hashes.set(hash, name);
      }
      manifest[item.plugin.toLowerCase() + ':' + item.localFormId.toUpperCase().padStart(6, '0')] = name;
    } catch (e) {
      failures[item.value] = { label: item.label, error: String(e) };
    }
    if (i % 100 === 0) console.log(`${i + 1}/${items.length}`);
  }
  fs.writeFileSync(path.join(root, main, 'preview-thumbnail-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(
    path.join(packets, 'thumbnail-report.json'),
    JSON.stringify({ attempted: items.length, covered: Object.keys(manifest).length, unique: hashes.size, failures }, null, 2),
  );
  console.log(`Exported ${Object.keys(manifest).length} entries using ${hashes.size} image files.`);
} finally {
  if (browser) await browser.close();
  await server.close();
}
