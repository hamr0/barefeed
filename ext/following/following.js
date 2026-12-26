// The Following list: draws what bg.js keeps (storage.local "follows"). It only reads it; Unfollow asks bg.js, the one writer.
// Everything is set through textContent, never innerHTML. Wrapped, so a test can run it more than once in one page.
(() => {
  const SUGGESTED = 20;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let next = null;   // where the keyboard goes after an Unfollow: the place of the removed entry

  function entry(p, i) {
    const li = el('li', 'followed'), text = el('div'), a = el('a', '', p.url), stop = el('button', '', 'Unfollow');
    if (/^https?:/i.test(p.url)) { a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    text.append(el('h3', '', p.name), a);
    stop.type = 'button';
    stop.setAttribute('aria-label', `Unfollow ${p.name}: ${p.url}`);
    stop.addEventListener('click', async () => { next = i; await browser.runtime.sendMessage({ type: 'bf-unfollow', url: p.url }); render(); });
    li.append(text, stop);
    return li;
  }

  async function render() {
    let data;
    try { data = (await browser.storage.local.get('follows')).follows; } catch { $('content').replaceChildren(el('p', 'empty', 'The list could not be read.')); return; }
    const pages = (data && data.v === 1 && data.pages) || [];
    $('more').hidden = pages.length < SUGGESTED;
    if (!pages.length) $('content').replaceChildren(el('p', 'empty', 'To follow a page, open it, press the barefeed button, then press +.'));
    else { const ul = el('ul'); ul.append(...pages.map(entry)); $('content').replaceChildren(ul); }
    if (next === null) return;
    const buttons = $('content').querySelectorAll('button');
    (buttons[Math.min(next, buttons.length - 1)] || $('title')).focus();
    next = null;
  }

  browser.storage.onChanged.addListener(() => render());
  render();
})();
