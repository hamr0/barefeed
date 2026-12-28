// A tiny ES-module bundler (stdlib only): the entry and everything it imports become ONE classic script (an IIFE), because a
// content script cannot load ES modules. Each module becomes a function scope that returns its exports, so equal names in
// different modules (textOf, squash) cannot clash. It accepts only what the code base uses, and fails loudly on anything else:
//   import { a, b } from './x.mjs'      one line, relative path, no aliases
//   export function / async function / const / let / class        ("export " is dropped, the name is returned)
//   export { a } from './y.mjs'  and  export { a }                 (dropped: re-exports; import from the real module instead)
// Import cycles and top-level destructuring are refused. `prologue` is code placed outside the modules (globals they may use).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IMPORT = /^import\s+\{([^}]*)\}\s+from\s+'(\.[^']*)';?\s*$/;
const DECL = /^(?:async\s+function\*?|function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/;

// file names in the output and in errors are relative to ext/, never to the folder the build is run from
const HERE = path.dirname(fileURLToPath(import.meta.url));
const rel = (file) => path.relative(HERE, file).split(path.sep).join('/');

export function bundle(entry, { prologue = '' } = {}) {
  const ids = new Map(), visiting = new Set(), out = [];
  const visit = (file) => {
    if (ids.has(file)) return ids.get(file);
    if (visiting.has(file)) throw new Error(`import cycle through ${rel(file)}`);
    visiting.add(file);
    const body = [], names = [];
    for (const [i, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
      const where = `${rel(file)}:${i + 1}`;
      if (/^import\b/.test(line)) {
        const m = line.match(IMPORT);
        if (!m) throw new Error(`unsupported import at ${where}: ${line}`);
        if (/\bas\b/.test(m[1])) throw new Error(`import alias not supported at ${where}`);
        body.push(`const {${m[1]}} = __m${visit(path.resolve(path.dirname(file), m[2]))};`);
        continue;
      }
      if (/^export\s*\{/.test(line)) continue;
      if (/^export\s+(default|\*)/.test(line)) throw new Error(`unsupported export at ${where}: ${line}`);
      const exported = /^export\s+(?=(?:async\s+function|function|const|let|class)\b)/.test(line);
      const l = line.replace(/^export\s+(?=(?:async\s+function|function|const|let|class)\b)/, '');
      if (/^(?:const|let)\s*[{[]/.test(l)) throw new Error(`top-level destructuring not supported at ${where}`);
      const d = l.match(DECL);
      if (exported && d) names.push(d[1]);
      body.push(l);
    }
    visiting.delete(file);
    const id = ids.size;
    ids.set(file, id);   // numbered after its imports, so every __mN used above is already defined
    out.push(`// ---- ${rel(file)} ----\nconst __m${id} = (() => {\n${body.join('\n')}\nreturn { ${names.join(', ')} };\n})();`);
    return id;
  };
  visit(path.resolve(entry));
  return `(() => {\n'use strict';\n${prologue}\n${out.join('\n')}\n})();\n`;
}
