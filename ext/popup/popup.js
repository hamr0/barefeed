// The toolbar button's popup: Read, and the way to our pages. It reads nothing itself: bg.js does, the same way as for the
// address bar button. Wrapped, so a test can run it more than once in one page.
(async () => {
  const $ = (id) => document.getElementById(id);
  const done = () => window.close();
  $('dashboard').addEventListener('click', async () => { await browser.runtime.openOptionsPage(); done(); });
  // a row that is a link opens its page in a tab
  for (const a of document.querySelectorAll('a.row')) {
    a.addEventListener('click', async (e) => { e.preventDefault(); await browser.tabs.create({ url: a.href }); done(); });
  }

  // Read is greyed out where the page cannot be read: not a web address, or Firefox lets nothing be injected there
  let tab, can = false;
  try {
    [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (/^https?:/i.test(tab?.url || '')) {
      const [r] = (await browser.scripting.executeScript({ target: { tabId: tab.id }, func: () => true, injectImmediately: true })) || [];
      can = !!r && !r.error;
    }
  } catch { /* cannot be read */ }
  const read = $('read');
  read.disabled = !can;
  read.title = can ? '' : 'This page cannot be read';
  read.addEventListener('click', async () => { await browser.runtime.sendMessage({ type: 'bf-read', tabId: tab.id }); done(); });   // bg.js answers at once
  // Firefox ignores focus() in a popup it has not laid out yet, so it is tried again on the next frame until it takes; not when
  // the keyboard has already moved on while the page was being asked
  const first = can ? read : document.querySelector('.row');
  const focus = () => {
    if (document.activeElement !== document.body) return;
    first.focus();
    if (document.activeElement === document.body) requestAnimationFrame(focus);
  };
  focus();
})();
