// The Dashboard: draws what the background keeps, the counts (storage.local "stats"), the newspapers made per month ("papers")
// and the followed pages ("follows"). It only reads them; Clear and Unfollow ask bg.js, the one writer. Everything is set through textContent, never innerHTML.
// Wrapped, so a test can run it more than once in one page.
(() => {
  const MIN_ITEMS = 10;   // fewer posts and hidden items than this on a site and a share of them says nothing
  const SUGGESTED = 20;   // followed pages: from here on, one line says more makes the paper slower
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
    const li = el('li'), bar = el('div', 'bar'), text = el('p', 'share');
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
    li.append(el('h4', '', host), bar, text);
    return li;
  }

  function problems(s) {
    const out = [];
    if (s.failed) out.push(`${s.failed} of ${s.readings} failed`);
    if (s.rescued) out.push(s.rescued === s.readings ? 'page unreadable, feed used' : `page unreadable ${plural(s.rescued, 'time')}, feed used`);
    return out.join('; ');
  }

  function site(host, s) {
    const li = el('li');
    const ways = Object.keys(HOW).filter((k) => s.how[k]);
    const how = ways.map((k) => (ways.length > 1 ? `${HOW[k]} (${s.how[k]})` : HOW[k])).join(', ');
    const trouble = problems(s);
    li.append(el('h4', '', host), el('p', '', `read ${plural(s.readings, 'time')}${trouble ? `, ${trouble}` : ''}`));
    if (how) li.appendChild(el('p', 'note', `Read from: ${how}`));
    return li;
  }

  const section = (title, items) => { const box = el('section'), ul = el('ul'); ul.append(...items); box.append(el('h2', '', title), ul); return box; };

  function entry(p) {
    const li = el('li', 'followed'), text = el('div'), a = el('a', 'address', p.url.replace(/^https:\/\//i, '').replace(/\/$/, '')), stop = el('button', '', 'Unfollow');
    if (/^https?:/i.test(p.url)) { a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    text.append(el('h3', '', p.name), a);
    // the last newspaper run could not read it (bg.js writes this, and takes it away once a run reads the page)
    if (p.unread) text.appendChild(el('p', 'note', `Could not be read on ${new Date(p.unread.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}: ${p.unread.reason}`));
    stop.type = 'button';
    stop.setAttribute('aria-label', `Unfollow ${p.name}: ${p.url}`);
    stop.addEventListener('click', async () => { await browser.runtime.sendMessage({ type: 'bf-unfollow', url: p.url }); render(); });
    li.append(text, stop);
    return li;
  }

  function drawFollows(pages) {
    const box = $('follows'), head = $('followhead');
    head.textContent = pages ? `Pages you follow (${pages.length})` : 'Pages you follow';
    $('more').hidden = !pages || pages.length < SUGGESTED;
    // the keyboard stays at the same place in the list: after Unfollow that is the next entry's button
    const at = [...box.querySelectorAll('button')].indexOf(document.activeElement);
    if (!pages) box.replaceChildren(el('p', 'empty', 'The list could not be read.'));
    else if (!pages.length) box.replaceChildren(el('p', 'empty', 'To follow a page, open it, press Read, then press +.'));
    else { const ul = el('ul'); ul.append(...pages.map(entry)); box.replaceChildren(ul); }
    if (at < 0) return;
    const buttons = box.querySelectorAll('button');
    (buttons[Math.min(at, buttons.length - 1)] || head).focus();
  }

  function drawCounts(data, papers) {
    const all = (data && data.v === 1 && data.months) || {};
    const made = (papers && papers.v === 1 && papers.made) || {};   // newspapers made, by month (lib/paper/store.mjs)
    const months = [...new Set([...Object.keys(all).filter((m) => Object.keys(all[m]).length), ...Object.keys(made)])].sort().reverse();
    const month = months.includes(chosen) ? chosen : months.includes(thisMonth()) ? thisMonth() : months[0];
    $('monthname').textContent = monthName(month || thisMonth());
    $('monthname').hidden = months.length > 1;
    $('month').hidden = months.length < 2;
    $('month').replaceChildren(...months.map((m) => { const o = el('option', '', monthName(m)); o.value = m; o.selected = m === month; return o; }));
    $('clear').hidden = !months.length;

    const sites = Object.entries(all[month] || {});
    const sum = (k) => sites.reduce((n, [, s]) => n + s[k], 0);
    $('totals').replaceChildren(...(data === null ? [] : [['volumes generated', made[month] || 0], ['posts read', sum('posts')], ['articles read', sum('articles')], ['ads hidden', sum('ads')], ['sites', sites.length]])
      .map(([label, n]) => { const box = el('div'); box.append(el('dt', '', label), el('dd', '', n.toLocaleString('en'))); return box; }));

    if (data === null) { $('counts').replaceChildren(el('p', 'empty', 'The counts could not be read.')); return; }
    if (!sites.length) { $('counts').replaceChildren(el('p', 'empty', 'Nothing counted yet. Press Read on a page, and it shows up here.')); return; }
    const mixed = sites.filter(([, s]) => s.ads + s.other > 0 && s.posts + s.ads + s.other >= MIN_ITEMS).sort((a, b) => (b[1].posts + b[1].ads + b[1].other) - (a[1].posts + a[1].ads + a[1].other));
    const used = sites.slice().sort((a, b) => b[1].readings - a[1].readings || a[0].localeCompare(b[0]));
    $('counts').replaceChildren(
      ...(mixed.length ? [section('What your feeds are made of', mixed.map(([h, s]) => share(h, s)))] : []),
      section('Your sites', used.map(([h, s]) => site(h, s))));
  }

  // what is stored under a key; null = it could not be read
  const stored = async (key) => { try { return (await browser.storage.local.get(key))[key] || false; } catch { return null; } };
  async function render() {
    const [stats, papers, follows] = await Promise.all([stored('stats'), stored('papers'), stored('follows')]);
    drawCounts(stats, papers);
    drawFollows(follows === null ? null : (follows && follows.v === 1 && follows.pages) || []);
  }

  $('month').addEventListener('change', (e) => { chosen = e.target.value; render(); });
  $('clear').addEventListener('click', async () => {
    if (!confirm('Clear all barefeed counts? This cannot be undone.')) return;
    await browser.runtime.sendMessage({ type: 'bf-clear' });
    render();
  });
  browser.storage.onChanged.addListener(() => render());   // an open Dashboard follows new readings and follows
  render();
})();
