// The stats page: draws the counts bg.js keeps (storage.local "stats"). It only reads them; Clear asks bg.js, the one writer.
// Everything is set through textContent, never innerHTML. Wrapped, so a test can run it more than once in one page.
(() => {
  const MIN_ITEMS = 10;   // fewer posts and hidden items than this on a site and a share of them says nothing
  const HOW = { labelled: 'page labels', dom: 'page layout', feed: "the site's feed", article: 'article' };
  const PARTS = [['posts', 'posts'], ['ads', 'ads'], ['other', 'reposts and suggestions']];

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const $ = (id) => document.getElementById(id);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const monthName = (m) => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString('en', { month: 'long', year: 'numeric' });
  const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  let chosen = null;   // the month picked in the list

  function share(host, s) {
    const total = s.posts + s.ads + s.other;
    const li = el('li'), bar = el('div', 'bar'), text = el('p', 'soft share');
    bar.setAttribute('aria-hidden', 'true');   // the line under it says the same in words
    for (const [k, label] of PARTS) {
      if (!s[k]) continue;
      const part = el('span', k); part.style.flex = `${s[k]} 1 0`; bar.appendChild(part);
      const pct = Math.round((100 * s[k]) / total);
      const item = el('span'), key = el('span', `key ${k}`);
      key.setAttribute('aria-hidden', 'true');
      item.append(key, `${pct || '<1'}% ${label}`);
      text.append(item, ' ');
    }
    li.append(el('h3', '', host), bar, text);
    return li;
  }

  function problems(s) {
    const out = [];
    if (s.failed) out.push(`${s.failed} of ${s.readings} failed`);
    if (s.rescued) out.push(s.rescued === s.readings ? 'page unreadable, feed used' : `page unreadable ${plural(s.rescued, 'time')}, feed used`);
    return out.join('; ') || 'none';
  }

  function site(host, s) {
    const li = el('li');
    const ways = Object.keys(HOW).filter((k) => s.how[k]);
    const how = ways.map((k) => (ways.length > 1 ? `${HOW[k]} (${s.how[k]})` : HOW[k])).join(', ');
    li.append(el('h3', '', host), el('p', '', `Read ${plural(s.readings, 'time')}`));
    if (how) li.appendChild(el('p', 'soft', `Read from: ${how}`));
    li.appendChild(el('p', 'soft', `Problems: ${problems(s)}`));
    return li;
  }

  const section = (title, items) => { const h = el('h2', '', title), ul = el('ul'); ul.append(...items); return [h, ul]; };

  async function render() {
    const content = $('content');
    let data;
    try { data = (await browser.storage.local.get('stats')).stats; } catch { content.replaceChildren(el('p', 'empty', 'The counts could not be read.')); return; }
    const all = (data && data.v === 1 && data.months) || {};
    const months = Object.keys(all).filter((m) => Object.keys(all[m]).length).sort().reverse();
    const month = months.includes(chosen) ? chosen : months.includes(thisMonth()) ? thisMonth() : months[0];
    $('title').textContent = month ? monthName(month) : 'barefeed stats';
    $('clear').hidden = !months.length;
    $('pick').hidden = months.length < 2;
    $('month').replaceChildren(...months.map((m) => { const o = el('option', '', monthName(m)); o.value = m; o.selected = m === month; return o; }));
    if (!month) { content.replaceChildren(el('p', 'empty', 'Nothing counted yet. Press the barefeed button on a page, and it shows up here.')); return; }

    const sites = Object.entries(all[month]);
    const sum = (k) => sites.reduce((n, [, s]) => n + s[k], 0);
    const totals = el('dl', 'totals');
    for (const [label, n] of [['posts read', sum('posts')], ['articles read', sum('articles')], ['ads hidden', sum('ads')], ['sites', sites.length]]) {
      const box = el('div'); box.append(el('dt', '', label), el('dd', '', n.toLocaleString('en'))); totals.appendChild(box);
    }
    const mixed = sites.filter(([, s]) => s.ads + s.other > 0 && s.posts + s.ads + s.other >= MIN_ITEMS).sort((a, b) => (b[1].posts + b[1].ads + b[1].other) - (a[1].posts + a[1].ads + a[1].other));
    const used = sites.slice().sort((a, b) => b[1].readings - a[1].readings || a[0].localeCompare(b[0]));
    content.replaceChildren(totals,
      ...(mixed.length ? section('What your feeds are made of', mixed.map(([h, s]) => share(h, s))) : []),
      ...section('Your sites', used.map(([h, s]) => site(h, s))));
  }

  $('month').addEventListener('change', (e) => { chosen = e.target.value; render(); });
  $('clear').addEventListener('click', async () => {
    if (!confirm('Clear all barefeed counts? This cannot be undone.')) return;
    await browser.runtime.sendMessage({ type: 'bf-clear' });
    render();
  });
  browser.storage.onChanged.addListener(() => render());   // an open stats tab follows new readings
  render();
})();
