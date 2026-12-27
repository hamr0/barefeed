// "Follow <site>?": opened by the + in the overlay. Allow asks Firefox once for all sites (no button when it is already
// given, or when this site alone was allowed earlier); bg.js then opens the page, reads it, and adds it when the reading is good.
// While this page is open its port keeps the background awake; closing it stops the check.
// Everything is set through textContent. Wrapped, so a test can run it more than once in one page.
(() => {
  const SUGGESTED = 20;   // from here on, one line says more makes the paper slower
  const $ = (id) => document.getElementById(id);
  const q = new URLSearchParams(location.search);
  const url = URL.parse(q.get('url') || ''), name = q.get('name') || (url && url.hostname) || '';
  const say = (text) => { $('say').textContent = text; };
  if (!url || !/^https?:$/.test(url.protocol)) { $('title').textContent = 'Follow a page'; say('Press + on the page you want to follow.'); return; }
  const ALL_SITES = ['http://*/*', 'https://*/*'];
  const title = (text) => { $('title').textContent = text; document.title = `barefeed: ${text}`; };
  $('address').textContent = url.href;
  title(`Follow ${name}?`);

  const port = browser.runtime.connect({ name: 'bf-check' });
  const send = (type) => port.postMessage({ type, url: url.href, name, pictures: Number(q.get('pictures')) || 0 });
  const ping = setInterval(() => send('ping'), 5000);
  let finished = false;
  const done = (head, text, count) => {
    finished = true;
    title(head); say(text);
    $('allow').hidden = true;
    $('more').hidden = !(count >= SUGGESTED);
    $('list').hidden = false;
  };
  const check = () => { $('allow').hidden = true; say('Checking: barefeed is opening the page and reading it. This can take a minute.'); send('check'); };

  port.onDisconnect.addListener(() => { clearInterval(ping); if (!finished) done('Not added', 'barefeed was restarted. Press + on the page again.'); });
  port.onMessage.addListener(async (m) => {
    if (m.type === 'ready') {
      if (m.followed) return done(`Following ${name}`, 'You already follow this page.');
      if (await browser.permissions.contains({ origins: [`${url.protocol}//${url.hostname}/*`] })) return check();
      say('To check it, barefeed opens this page by itself. Firefox asks you once, for all sites, and barefeed only opens pages you follow or are adding.');
      $('allow').hidden = false;
    }
    if (m.type === 'window') say('Still checking: trying again in a window of its own. It closes by itself.');
    if (m.type === 'done') {
      if (m.ok) {
        done('Added', `You now follow ${m.name}.`, m.count);
        // added: nothing left to read here, so this tab goes, unless the Dashboard link is taken first
        const closing = setTimeout(async () => browser.tabs.remove((await browser.tabs.getCurrent()).id), 2500);
        $('list').firstElementChild.addEventListener('click', () => clearTimeout(closing));
      } else done('Not added', m.reason);
    }
    return undefined;
  });
  // the request has to be made right in the click
  $('allow').addEventListener('click', async () => {
    let granted = false;
    try { granted = await browser.permissions.request({ origins: ALL_SITES }); } catch { /* treated as refused */ }
    if (granted) return check();
    say('Not added. Firefox did not give the permission, so barefeed cannot open the page.');
    return undefined;
  });
  send('hello');
})();
