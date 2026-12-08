// Generates ext/vendor/ from barebrowse's page-side tree code, so there is one source of truth. Stdlib only.
// Run: node ext/build.mjs   (vendor/ is gitignored)
// barebrowse source: $BAREBROWSE_SRC, else a sibling checkout (../../barebrowse/src), else m0/node_modules.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'vendor');
const BB = [process.env.BAREBROWSE_SRC, path.join(HERE, '..', '..', 'barebrowse', 'src'), path.join(HERE, '..', 'm0', 'node_modules', 'barebrowse', 'src')]
  .filter(Boolean).find((d) => fs.existsSync(path.join(d, 'ax-snapshot.js')));
if (!BB) { console.error('barebrowse/src not found: set BAREBROWSE_SRC or check out barebrowse next to this repo'); process.exit(1); }
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// pure modules, copied byte for byte (prune.js has no imports; aria.js imports ./links.js)
for (const f of ['prune.js', 'aria.js', 'links.js']) fs.copyFileSync(path.join(BB, f), path.join(OUT, f));

// ax-snapshot.js keeps its in-page function private and exports only axSnapshotExpression(base, keep), which is
// "(<function source>)(<base>, "data-bb-ref", <keep>)". Take the function source from that export and wrap it as a
// content script whose completion value is the JSON tree; base/keep come from globalThis.__bfAX set by the caller.
const { axSnapshotExpression, REF_ATTR } = await import(pathToFileURL(path.join(BB, 'ax-snapshot.js')).href);
const expr = axSnapshotExpression(0, false);
const tail = `)(0, ${JSON.stringify(REF_ATTR)}, false)`;
if (!expr.startsWith('(') || !expr.endsWith(tail)) throw new Error('axSnapshotExpression shape changed; update build.mjs');
const fn = expr.slice(1, expr.length - tail.length);
fs.writeFileSync(path.join(OUT, 'ax-inpage.js'),
  `(() => {\n  const a = globalThis.__bfAX || { base: 0, keep: false };\n  return (${fn})(a.base, ${JSON.stringify(REF_ATTR)}, a.keep);\n})();\n`);
console.log('vendor/ built from', BB, ':', fs.readdirSync(OUT).join(', '));
