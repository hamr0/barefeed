// Copies the built reader (ext/dist/barefeed.js, made by `node ext/build.mjs`) into this add-on. No fork: a byte copy.
// Run: node poc/tabs/build.mjs
import fs from 'node:fs';
const src = new URL('../../ext/dist/barefeed.js', import.meta.url);
if (!fs.existsSync(src)) { console.error('ext/dist/barefeed.js is missing: run node ext/build.mjs first'); process.exit(1); }
fs.copyFileSync(src, new URL('./barefeed.js', import.meta.url));
console.log('copied', fs.statSync(src).size, 'bytes of reader into poc/tabs/barefeed.js');
