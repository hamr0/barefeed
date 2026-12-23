// Tree reading. The page structure comes from barebrowse's page-side code (ax-snapshot -> prune -> aria text,
// vendored by ext/build.mjs into ext/vendor/). Here: that text -> a small node tree the other modules walk.
// A line of the text looks like:  - role "name" [flags] [ref=N]   (two spaces of indent per level)

const LINE_RE = /^(\s*)- (\S+)(?: "((?:[^"\\]|\\.)*)")?.*?(?:\[ref=(\d+)\])?\s*$/;

export function parseTree(text) {
  const root = { role: 'root', name: '', ref: null, children: [], depth: -1 };
  const stack = [root];
  for (const line of text.split('\n')) {
    const m = line.match(LINE_RE);
    if (!m) continue;
    const depth = m[1].length / 2;
    const node = {
      role: m[2], name: (m[3] || '').replace(/\\"/g, '"'), ref: m[4] || null,
      selected: /\[[^\]]*\bselected\b[^\]]*\]/.test(line),
      expanded: /\[[^\]]*\bexpanded=(?:true|false)\b[^\]]*\]/.test(line),
      children: [], depth,
    };
    while (stack[stack.length - 1].depth >= depth) stack.pop();
    node.parent = stack[stack.length - 1];
    node.parent.children.push(node);
    stack.push(node);
  }
  return root;
}

export const walk = (n, fn) => { fn(n); n.children.forEach((c) => walk(c, fn)); };
export const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export const textOf = (n) => {
  const t = [];
  walk(n, (x) => { if (x.role === 'StaticText' && x.name) t.push(x.name); });
  return squash(t.join(' '));
};
export const hasLink = (n) => { let f = false; walk(n, (x) => { if (x.role === 'link') f = true; }); return f; };
export const findByRef = (root, ref) => { let hit = null; walk(root, (n) => { if (!hit && n.ref === ref) hit = n; }); return hit; };

export const firstHeading = (block) => {
  let h = null;
  walk(block, (x) => { if (!h && x.role === 'heading' && x.name) h = squash(x.name); });
  return h;
};

// Some sites double a name ("FollowFollow", "FollowingFollowing"): fold it back to one copy.
export const undouble = (t) => {
  const h = t.length / 2;
  return t.length > 0 && t.length % 2 === 0 && t.slice(0, h) === t.slice(h) ? t.slice(0, h) : t;
};
// Visible name of a control: its own name, else the first text inside it.
export const nodeName = (n) => {
  let t = undouble(squash(n.name));
  if (!t) walk(n, (x) => { if (!t && x.role === 'StaticText' && x.name.trim()) t = squash(x.name); });
  return t;
};

// Live page -> tree text. axJson = the JSON string vendor/ax-inpage.js returns in the page.
// prune/aria are barebrowse's own modules (ext/vendor/, built by ext/build.mjs); loaded on demand so the pure
// modules stay importable (and testable) without the build.
export async function treeTextFromPage(axJson) {
  const { prune } = await import('../../vendor/prune.js');
  const { formatTree } = await import('../../vendor/aria.js');
  const { tree } = typeof axJson === 'string' ? JSON.parse(axJson) : axJson;
  const pruned = prune(tree, { mode: 'read' });
  return pruned ? formatTree(pruned) : '';
}
