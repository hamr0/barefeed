// Active feed view ("For you", "Most relevant first", ...) and the control that switches to the chronological one.
// Pure: every function takes tree text. Only view controls are ever returned: never a control whose name is a
// posting/engagement verb (a tab named "Following" is fine, a button "Follow" is not).
import { parseTree, walk, squash, nodeName } from './tree.mjs';

export const ALGO_VIEW_RE = /^(for you|voor jou|most relevant|meest relevant|best|beste|home|popular)/i;
const VIEW_CTRL_RE = /^(?:select\s+)?(?:feed view|sort(?:ed)?(?: by)?|sorteer(?:d)?(?: op)?)\s*:?\s*(\S.*)$/i;
const CHRONO_TAB_RE = /^(following|volgend|recent|latest|nieuwste|new)\b/i;
const CHRONO_CHOICE_RE = /^(?:(?:most recent|recent|newest|latest|nieuwste|meest recent)|(?:new|nieuw)$)/i;   // "New" only as the whole name
const ENGAGE_RE = /\b(follow|unfollow|like|repost|post|subscribe|share|send|reply|comment|connect|join)\b/i;
const MENU_ROLES = ['menuitem', 'menuitemradio', 'option', 'radio'];

// Selected tab, or a view/sort control whose name carries the active choice. -> { label, via, algorithmic } or null.
export function detectView(treeText) {
  const cands = [];
  walk(parseTree(treeText), (n) => {
    if (n.role === 'tab' && n.selected) {
      let label = null;
      walk(n, (x) => { if (!label && x.role === 'StaticText' && x.name.trim()) label = squash(x.name); });
      if (!label) walk(n, (x) => { if (!label && x.role === 'tab' && x.name.trim()) label = squash(x.name); });
      if (!label && n.name) label = nodeName(n);
      if (label) cands.push({ label, via: 'tab' });
    } else if ((n.role === 'button' || n.role === 'combobox') && n.name) {
      const m = squash(n.name).match(VIEW_CTRL_RE);
      if (m) cands.push({ label: m[1], via: 'control' });
    }
  });
  const all = cands.map((c) => ({ ...c, algorithmic: ALGO_VIEW_RE.test(c.label) }));
  return all.find((c) => c.algorithmic) || all[0] || null;
}

// -> { ref, label, kind: 'tab' | 'menu' } or null (already chronological / unknown / nothing safe to click)
export function findViewSwitch(treeText) {
  const v = detectView(treeText);
  if (!v || !v.algorithmic) return null;
  const root = parseTree(treeText);
  if (v.via === 'tab') {
    let sel = null;
    walk(root, (n) => { if (!sel && n.role === 'tab' && n.selected) sel = n; });
    for (let a = sel && sel.parent; a; a = a.parent) {
      if (a.role !== 'tablist') continue;
      let hit = null;
      walk(a, (n) => { if (!hit && n.role === 'tab' && n !== sel && n.ref && CHRONO_TAB_RE.test(nodeName(n))) hit = n; });
      if (hit) return { ref: hit.ref, label: nodeName(hit), kind: 'tab' };
    }
    return null;
  }
  let ctrl = null;
  walk(root, (n) => {
    if (!ctrl && (n.role === 'button' || n.role === 'combobox') && n.ref && n.name && VIEW_CTRL_RE.test(squash(n.name)) && !ENGAGE_RE.test(n.name)) ctrl = n;
  });
  return ctrl ? { ref: ctrl.ref, label: nodeName(ctrl), kind: 'menu' } : null;
}

// Opened sort/view menu -> ref of the "most recent" choice (menu-ish roles preferred), or null.
export function findMenuChoice(treeText) {
  let best = null, rank = 9;
  walk(parseTree(treeText), (n) => {
    if (!n.ref) return;
    const r = MENU_ROLES.includes(n.role) ? 0 : (n.role === 'button' || n.role === 'link' || n.role === 'listitem' || n.role === 'generic') ? 1 : 9;
    const name = nodeName(n);
    if (r < rank && name && CHRONO_CHOICE_RE.test(name) && !ENGAGE_RE.test(name)) { best = n.ref; rank = r; }
  });
  return best;
}

// The selected tab when it is itself a popup control (has an `expanded` attribute), e.g. X's "Following" sort menu.
export function findSortTab(treeText) {
  let hit = null;
  walk(parseTree(treeText), (n) => { if (!hit && n.role === 'tab' && n.selected && n.expanded && n.ref) hit = { ref: n.ref, label: nodeName(n) }; });
  return hit;
}

// Names of menu-ish nodes plus the children of open menus/listboxes (diagnostics when no choice was found). Max 20.
export function menuNamesSeen(treeText) {
  const out = [], seen = new Set();
  const add = (s) => { s = s.slice(0, 80); if (!seen.has(s)) { seen.add(s); out.push(s); } };
  walk(parseTree(treeText), (n) => {
    if (MENU_ROLES.includes(n.role) || n.role === 'menu') { const t = nodeName(n); if (t) add(`${n.role}: ${t}`); }
    if (n.role === 'menu' || n.role === 'listbox') {
      walk(n, (x) => { if (x === n || x.role === 'StaticText') return; const t = nodeName(x); if (t) add(`${n.role} > ${x.role}: ${t}`); });
    }
  });
  return out.slice(0, 20);
}
