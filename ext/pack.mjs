// Makes the two files addons.mozilla.org takes: the extension zip and the source zip a reviewer rebuilds it from. Stdlib only.
// Run: npm ci && node pack.mjs   (writes ext/out/, gitignored). It builds first, always from the barebrowse version pinned in
// package.json. Only the files listed below go in: the folder also holds private saved pages and test output, so a new file
// is added here by hand, and the run fails when the extension loads a file that is not listed. The zips are deterministic:
// sorted names, one fixed date, no owner or permissions of this machine (another Node version may compress differently;
// the files inside are the same).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const words = (s) => s.trim().split(/\s+/);

// shipped as they are in ext/, and part of the source zip
const RUNTIME = words(`
  manifest.json bg.js version.js ui.css
  popup/popup.html popup/popup.js
  dashboard/dashboard.html dashboard/dashboard.js dashboard/paper.js
  following/follow.html following/follow.js
  paper/paper.css paper/paper.html paper/paper.js
  lib/months.mjs lib/follow/check.mjs
  lib/extract/normalize.mjs lib/extract/page-fields.mjs lib/extract/quality.mjs
  lib/paper/choose.mjs lib/paper/layout.mjs lib/paper/pieces.mjs lib/paper/run.mjs lib/paper/store.mjs lib/paper/story.mjs
  font/Chomsky.otf font/LICENSE.txt
  icons/icon-16.png icons/icon-32.png icons/icon-48.png icons/icon-96.png icons/icon-128.png
`);
// made by build.mjs
const BUILT = ['dist/barefeed.js'];
// only in the source zip: what build.mjs bundles into dist/barefeed.js (besides RUNTIME's), and the build itself
const SOURCE_ONLY = words(`
  layer/draw.mjs layer/run.mjs layer/wordmark.mjs
  lib/routes/detect.mjs lib/routes/rss.mjs lib/routes/text.mjs
  lib/extract/article.mjs lib/extract/dom-post.mjs lib/extract/fields.mjs lib/extract/filters.mjs lib/extract/find.mjs
  lib/extract/index.mjs lib/extract/markdown.mjs lib/extract/pipeline.mjs lib/extract/post.mjs lib/extract/rich.mjs
  lib/extract/route.mjs lib/extract/shape-session.mjs lib/extract/shape.mjs lib/extract/stats.mjs lib/extract/thread.mjs
  lib/extract/tree.mjs lib/extract/video-still.mjs
  build.mjs bundle.mjs pack.mjs package.json package-lock.json
`);
const NOTES = ['LICENSE', 'NOTICE'];   // at the root of the repo and of both zips
// licence texts of the third-party code in the built script, taken from the installed packages themselves
const THIRD_PARTY = {
  'licenses/readability-LICENSE.md': 'node_modules/@mozilla/readability/LICENSE.md',
  'licenses/barebrowse-LICENSE': 'node_modules/barebrowse/LICENSE',
  'licenses/barebrowse-NOTICE': 'node_modules/barebrowse/NOTICE',
};

const fail = (why) => { console.error(`pack: ${why}`); process.exit(1); };
const isFile = (f) => fs.existsSync(f) && fs.statSync(f).isFile();

// Every file of ext/ that is reached from `starts`: what the manifest names, what a script imports or names in a string,
// what a page or a style sheet links to. An import or a link to a file that is not there fails.
function loaded(starts) {
  const seen = new Set();
  const add = (f) => {
    if (seen.has(f) || f.startsWith('vendor/')) return;   // vendor/ is made by the build and ends up inside dist/barefeed.js
    if (!isFile(path.join(HERE, f))) fail(`missing: ext/${f}`);
    seen.add(f);
    if (f.startsWith('dist/') || !/\.(m?js|html|css|json)$/.test(f)) return;
    const text = fs.readFileSync(path.join(HERE, f), 'utf8'), dir = path.posix.dirname(f);
    const rel = (r) => add(path.posix.join(dir, r));
    if (/\.m?js$/.test(f)) for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\(\s*)'(\.[^']+)'/g)) rel(m[1]);
    if (f.endsWith('.html')) for (const m of text.matchAll(/\b(?:src|href)="([^"#?:]+)/g)) rel(m[1]);
    if (f.endsWith('.css')) for (const m of text.matchAll(/url\(\s*["']?([^)"':]+)/g)) rel(m[1]);
    // paths given to the browser as strings ('dist/barefeed.js', 'paper/paper.css'), from the root of ext/ or beside the file
    for (const m of text.matchAll(/["']([\w./-]+\.(?:m?js|html|css|png|otf))["']/g)) {
      for (const g of [path.posix.normalize(m[1]), path.posix.join(dir, m[1])]) if (!g.startsWith('..') && isFile(path.join(HERE, g))) add(g);
    }
  };
  starts.forEach(add);
  return [...seen];
}

// A zip as the format asks for it, nothing more: deflated files, names in order, the date 1980-01-01 00:00.
function zip(file, entries) {
  const local = [], central = [];
  let at = 0;
  for (const [name, from] of Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!isFile(from)) fail(`missing: ${path.relative(ROOT, from)}`);
    const data = fs.readFileSync(from), packed = zlib.deflateRawSync(data, { level: 9 });
    const head = Buffer.alloc(26);   // the fields both headers share, from "version needed" on
    head.writeUInt16LE(20, 0); head.writeUInt16LE(8, 4); head.writeUInt16LE(0x21, 8);
    head.writeUInt32LE(zlib.crc32(data), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(Buffer.byteLength(name), 22);
    const l = Buffer.alloc(4); l.writeUInt32LE(0x04034b50);
    const c = Buffer.alloc(6); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    local.push(l, head, Buffer.from(name), packed);
    central.push(c, head, tail, Buffer.from(name));
    at += 30 + Buffer.byteLength(name) + packed.length;
  }
  const end = Buffer.alloc(22), dir = Buffer.concat(central), n = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  fs.writeFileSync(file, Buffer.concat([...local, dir, end]));
  console.log(path.relative(ROOT, file), ':', n, 'files,', fs.statSync(file).size, 'bytes');
}

const pinned = path.join(HERE, 'node_modules', 'barebrowse', 'src');
if (!fs.existsSync(pinned)) fail('run "npm ci" in ext/ first');
execFileSync(process.execPath, [path.join(HERE, 'build.mjs')], { stdio: 'inherit', env: { ...process.env, BAREBROWSE_SRC: pinned } });

const shipped = [...RUNTIME, ...BUILT];
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.json'), 'utf8'));
const named = [];   // the manifest's own file names
JSON.stringify(manifest, (k, v) => { if (typeof v === 'string' && isFile(path.join(HERE, v))) named.push(v); return v; });
for (const f of loaded(['manifest.json', ...named])) if (!shipped.includes(f)) fail(`the extension loads ext/${f}, which is not listed`);
for (const f of loaded(['layer/run.mjs'])) if (![...RUNTIME, ...SOURCE_ONLY].includes(f)) fail(`the build bundles ext/${f}, which is not listed`);

const notes = Object.fromEntries(NOTES.map((f) => [f, path.join(ROOT, f)]));
const out = path.join(HERE, 'out');
fs.mkdirSync(out, { recursive: true });
zip(path.join(out, `barefeed-${manifest.version}.zip`), {
  ...notes,
  ...Object.fromEntries(shipped.map((f) => [f, path.join(HERE, f)])),
  ...Object.fromEntries(Object.entries(THIRD_PARTY).map(([to, from]) => [to, path.join(HERE, from)])),
});
zip(path.join(out, `barefeed-${manifest.version}-source.zip`), {
  ...notes, 'BUILD.md': path.join(ROOT, 'BUILD.md'),
  ...Object.fromEntries([...RUNTIME, ...SOURCE_ONLY].map((f) => [`ext/${f}`, path.join(HERE, f)])),
});
