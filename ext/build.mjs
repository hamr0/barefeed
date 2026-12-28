// Generates ext/vendor/ from barebrowse's page-side tree code, so there is one source of truth, then bundles the page-side
// code (layer/run.mjs + ext/lib + vendor) into ext/dist/barefeed.js, the one script the extension injects. Stdlib only.
// Run: node ext/build.mjs   (vendor/ and dist/ are gitignored)
// barebrowse source: $BAREBROWSE_SRC, else the version pinned in package.json (ext/node_modules, after npm ci), else a sibling
// checkout (../../barebrowse/src), else m0/node_modules.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundle } from './bundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'vendor');
const BB = [process.env.BAREBROWSE_SRC, path.join(HERE, 'node_modules', 'barebrowse', 'src'), path.join(HERE, '..', '..', 'barebrowse', 'src'), path.join(HERE, '..', 'm0', 'node_modules', 'barebrowse', 'src')]
  .filter(Boolean).find((d) => fs.existsSync(path.join(d, 'ax-snapshot.js')));
if (!BB) { console.error('barebrowse/src not found: run npm ci in ext/, set BAREBROWSE_SRC, or check out barebrowse next to this repo'); process.exit(1); }
// Other processes (the test files run in parallel) read vendor/ and dist/ while this runs: never remove them, and replace each file
// in one step (write beside, rename over), so a reader sees the old file or the new one, never a missing or half-written one.
const put = (file, data) => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); };
fs.mkdirSync(OUT, { recursive: true });

// pure modules, copied byte for byte (prune.js has no imports; aria.js imports ./links.js)
for (const f of ['prune.js', 'aria.js', 'links.js']) put(path.join(OUT, f), fs.readFileSync(path.join(BB, f)));

// ax-snapshot.js keeps its in-page function private and exports only axSnapshotExpression(base, keep), which is
// "(<function source>)(<base>, "data-bb-ref", <keep>)". Take the function source from that export and wrap it as a
// content script whose completion value is the JSON tree; base/keep come from globalThis.__bfAX set by the caller.
const { axSnapshotExpression, REF_ATTR } = await import(pathToFileURL(path.join(BB, 'ax-snapshot.js')).href);
const expr = axSnapshotExpression(0, false);
const tail = `)(0, ${JSON.stringify(REF_ATTR)}, false)`;
if (!expr.startsWith('(') || !expr.endsWith(tail)) throw new Error('axSnapshotExpression shape changed; update build.mjs');
const fn = expr.slice(1, expr.length - tail.length);
put(path.join(OUT, 'ax-inpage.js'),
  `(() => {\n  const a = globalThis.__bfAX || { base: 0, keep: false };\n  return (${fn})(a.base, ${JSON.stringify(REF_ATTR)}, a.keep);\n})();\n`);
// Mozilla Readability: the same two files barebrowse's readable.js reads (resolved from barebrowse's own node_modules, as it does),
// wrapped as one function that returns { Readability, isProbablyReaderable } so nothing leaks into the page's globals.
const rq = createRequire(path.join(BB, 'readable.js'));
const rd = ['Readability.js', 'Readability-readerable.js'].map((f) => fs.readFileSync(rq.resolve('@mozilla/readability/' + f), 'utf8')).join('\n');
put(path.join(OUT, 'readability.js'), `(() => {\n${rd}\nreturn { Readability, isProbablyReaderable };\n})();\n`);
console.log('vendor/ built from', BB, ':', fs.readdirSync(OUT).join(', '));

// The extension script. The in-page tree reader is a script whose completion value is the JSON, so it is wrapped as a function.
const ax = fs.readFileSync(path.join(OUT, 'ax-inpage.js'), 'utf8');
const readability = fs.readFileSync(path.join(OUT, 'readability.js'), 'utf8');
const DIST = path.join(HERE, 'dist');
fs.mkdirSync(DIST, { recursive: true });
put(path.join(DIST, 'barefeed.js'), bundle(path.join(HERE, 'layer', 'run.mjs'), { prologue: `function axInPage() {\nreturn ${ax}}\nconst readabilityLib = ${readability}` }));
console.log('dist/ built:', fs.statSync(path.join(DIST, 'barefeed.js')).size, 'bytes barefeed.js');
