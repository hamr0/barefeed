// Page-side reader: what the accessibility tree drops. For each post block (found by its data-bb-ref) it reads pictures,
// video stills, time, link, author and the block's position. Runs INSIDE the page (stringified into IN_PAGE),
// so readFields() must not use anything outside itself: no imports, no module-level names.
//
//   reqs: [{ ref, skip } | { els, facts }]
//     ref   = data-bb-ref of a tree-finder block; skip = ref of a header element whose anchors must not be taken as author/link.
//     els   = element(s) of one DOM-shape item (several sibling rows for e.g. Hacker News), read as one block; they never
//             leave the page. facts: true also returns the raw anchors / text pieces / dates for the item-post choices (dom-post.mjs).
//   opts.base = the page's address for relative links. Live pages know it (default location.href); a saved page passes the real one.
//   -> [{ ref, missing } | { ref, images, posters, files, headlines, time, link, authorHref, author, headLink, x, y, w, h, dbg, comment?, facts? | segs? }]
//     headLink: only when link is null (normalize.mjs headlineLinked makes it the link of a labelled-feed post).
//     segs (tree-finder blocks) / facts.segs: the block's text pieces with their structure, for rich.mjs.
export function readFields(reqs, opts = {}) {
  // ---- SITE_HINTS: per-site facts, allowed only where module 0 measured a failure. Everything else is generic. ----
  // urn:li:(activity|share|ugcPost):<id> has no anchor on the page; the post lives at /feed/update/<urn>/ (seen on LinkedIn).
  // mediaJson: attribute on a player element whose value is a media JSON listing progressive mp4 files (seen on Reddit's player).
  const SITE_HINTS = { mediaJson: 'packaged-media-json', urnLink: [{ re: /^urn:li:(?:activity|share|ugcPost):\d{15,20}$/, path: (u) => '/feed/update/' + u + '/' }] };
  const urnToLink = (urn, origin) => { for (const h of SITE_HINTS.urnLink) if (h.re.test(urn)) return origin + h.path(urn); return null; };
  const decode = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  const urnsIn = (v) => (decode(String(v == null ? '' : v)).match(/urn:[a-z]+:[a-zA-Z]+:\d{6,}/g) || []);
  // ---- time ----
  // Date.parse accepts almost any text with a number in it ("Windows Server 2016", "ISO 4217"): a label counts as a date only when
  // a month name or a numeric date is in it and nothing but date words (weekday, at, am/pm, a time zone) is left around it
  const MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}/i;
  const DATE_WORD = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|at|am|pm|of|the|utc|gmt|z|t)$/i;
  const dateOf = (v) => (v && v.length < 80 && /\d{4}/.test(v) && MONTH.test(v) && v.split(/[^a-z]+/i).every((w) => !w || DATE_WORD.test(w) || /^[A-Z]{2,5}$/.test(w)) && !isNaN(Date.parse(v.replace(/ at /, ' '))) ? new Date(Date.parse(v.replace(/ at /, ' '))).toISOString() : null);
  // ---- profile addresses: the one definition of what a person's own page looks like (dom-post.mjs takes it from here) ----
  const WHO = '(?:users?|u|profile|member|channel|in|company|school)\\/(?:\\d+\\/)?[^/?#]+|[@~][^/?#]+';
  const IN_PROFILE = new RegExp('\\/(?:' + WHO + ')|\\/user\\?id=', 'i');                          // at or under one
  const AT_PROFILE = new RegExp('\\/(?:' + WHO + ')\\/?(?:\\?|$)|\\/user\\?id=[^&]+$', 'i');     // the page itself
  const parts = (u) => { try { const x = new URL(u); return { origin: x.origin, path: x.pathname, query: x.search }; } catch { return null; } };
  const inProfile = (path) => IN_PROFILE.test(path);
  // another address in the block lies under this one: it holds those pages
  const holds = (href, hrefs) => { const under = href.replace(/[?#].*$/, '').replace(/\/?$/, '/'); return hrefs.some((h) => h && h !== href && h.startsWith(under) && h.length > under.length); };
  // A ~name is also how a site files posts in groups: one the block's other links live under is that place, not a person.
  const isProfilePage = (href, hrefs = []) => { const u = parts(href); return !!u && AT_PROFILE.test(u.path + u.query) && !(/\/~/.test(u.path) && holds(href, hrefs)); };
  // The address of a person's or channel's page among a block's links [{ href, picture }] (picture: the link wraps one), else null.
  // A /c/ page is a channel on some sites and a category on others: it counts only when its picture links there too, and only
  // when no person's page does.
  const authorPages = (links) => {
    const hrefs = links.map((l) => l.href), pictured = new Set(links.filter((l) => l.picture).map((l) => l.href));
    const person = (h) => isProfilePage(h, hrefs);
    if (hrefs.some((h) => h && person(h))) return person;
    return (h) => pictured.has(h) && /\/c\/[^/]+\/?$/i.test((parts(h) || { path: '' }).path);
  };
  // ---- comments: the one definition of an element the page itself marks as a comment, a reply or their section ----
  // Whole names only: a post card's "comment-count" or a wrapper's "has-comments" says nothing, and neither does an element that
  // holds the page's title.
  const COMMENT_NAME = /^(?:comments?|commentlist|commentarea|replies|reply)(?:[-_](?:tree|list|thread|section|area|item|node|body|wrapper|container))?(?:[-_]?\d+)?$/i;
  const isComment = (e) => !/^(?:HTML|BODY|MAIN)$/.test(e.tagName) && (
    /-(?:comment|reply)(?:-(?:tree|list|thread|item|node))?$/.test(e.localName)
    || /schema\.org\/Comment$/i.test(e.getAttribute('itemtype') || '') || /(?:^|\s)comment(?:\s|$)/.test(e.getAttribute('itemprop') || '')
    || /(?:^|[-_])comment(?:[-_](?:item|tree|list|thread|section|wrapper))?$/i.test(e.getAttribute('data-testid') || '')
    || /^(?:comments?|replies)$/i.test(e.getAttribute('aria-label') || '')
    || [e.id, ...e.classList].some((n) => COMMENT_NAME.test(n))) && !e.querySelector('h1');
  const base = opts.base || (typeof location === 'undefined' ? '' : location.href);
  const abs = (u) => { try { return new URL(u, base).href; } catch { return null; } };

  // ---- headlines: the block's story headings. A short heading is a label over a story ("Asia", "Inland"), not a headline (the
  // same 20 characters the finder asks of a sub-item's text).
  const HEADLINE_MIN = 20;
  const level = (h) => (/^H[1-6]$/.test(h.tagName) ? +h.tagName[1] : +h.getAttribute('aria-level') || 2);
  const flat = (e) => (e.textContent || '').replace(/\s+/g, ' ').trim();
  const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const ART = 'article,[role="article"]';   // what the page declares one composition
  const headsOf = (el) => [...el.querySelectorAll(HEADINGS)].filter((h) => flat(h).length >= HEADLINE_MIN && h.checkVisibility());
  // the address of a heading that is a link of its own (inside one, or holding one over all its words)
  const linkOf = (h) => { const a = h.closest('a[href]') || h.querySelector('a[href]'); return a && flat(a).includes(flat(h)) ? (abs(a.getAttribute('href')) || '').replace(/#.*$/, '') : null; };

  // the headlines that are links, each with its address: a story finder's evidence of several stories in one block
  const storyHeads = (el) => headsOf(el).map((h) => ({ h, to: linkOf(h), level: level(h) })).filter((x) => x.to);

  if (reqs === 'helpers') return { urnToLink, urnsIn, dateOf, holds, inProfile, isProfilePage, authorPages, isComment, storyHeads, HEADINGS, ART };   // pure helpers (storyHeads reads elements)

  const deepQ = (sel) => {   // first match in the document or any open shadow root
    const f = (root) => { const r = root.querySelector(sel); if (r) return r; for (const h of root.querySelectorAll('*')) if (h.shadowRoot) { const x = f(h.shadowRoot); if (x) return x; } return null; };
    return f(document);
  };
  const origin = (() => { try { return new URL(base).origin; } catch { return location.origin; } })();

  // ---- pictures ----
  // As the HTML standard splits a srcset: an address runs to white space and may hold commas (image CDNs); a candidate ends at the
  // address's trailing commas, else at the first comma after its descriptors that is outside parentheses.
  const bestSrcset = (s) => {
    let best = null, bw = -1;
    for (const [, u, d] of s.matchAll(/[\s,]*(\S*[^\s,])(?:,+|((?:\([^)]*\)|[^,])*))/g)) { const w = parseFloat(d) || 1; if (w >= bw) { best = u; bw = w; } }
    return best;
  };
  const imgUrl = (i) => {
    const ss = i.getAttribute('srcset') || i.getAttribute('data-srcset');
    if (ss) { const b = bestSrcset(ss); if (b) return b; }
    return i.getAttribute('data-src') || i.getAttribute('data-delayed-url') || i.getAttribute('data-lazy-src') || i.currentSrc || i.getAttribute('src');
  };
  const small = (i) => {   // avatar / icon / 1x1
    const r = i.getBoundingClientRect();
    const w = r.width || +i.getAttribute('width') || i.naturalWidth || 0, h = r.height || +i.getAttribute('height') || i.naturalHeight || 0;
    if (w && h && (w < 90 || h < 90)) return true;
    const alt = (i.alt || '') + ' ' + (i.className || '') + ' ' + (i.getAttribute('src') || '');
    if (/avatar|profile[- ]?(photo|picture|image)|emoji|icon|logo|pixel|spacer/i.test(alt)) return true;
    const cs = getComputedStyle(i);
    return !!(cs.borderRadius && /50%/.test(cs.borderRadius) && w < 130);
  };
  const readImages = (el) => {
    // A blurred copy is a backdrop; a copy that is not rendered (a hidden zoom/lightbox layer) is the picture shown again, often
    // from another host, so it cannot be matched by address. Not rendered pictures count only when nothing on the card is rendered.
    const imgs = [...(el.matches && el.matches('img') ? [el] : []), ...el.querySelectorAll('img')].filter((i) => !small(i) && !/blur/.test(getComputedStyle(i).filter));
    const shown = imgs.filter((i) => i.checkVisibility());
    const out = [];
    for (const i of shown.length ? shown : imgs) { const raw = imgUrl(i), u = raw && abs(raw); if (u && !u.startsWith('data:') && !out.includes(u)) out.push(u); }
    return out;
  };
  // video stills: any element with a poster-ish attribute (custom players), plus <video> without poster -> nearest <img> in its parent
  const POSTER_ATTRS = ['poster', 'data-poster', 'data-poster-url', 'preview', 'preview-url', 'data-preview'];
  const readPosters = (el) => {
    const out = [];
    const add = (raw) => { const u = raw && abs(raw); if (u && !u.startsWith('data:') && !out.includes(u)) out.push(u); };
    for (const e of el.querySelectorAll('[poster],[data-poster],[data-poster-url],[preview],[preview-url],[data-preview]')) {
      for (const a of POSTER_ATTRS) { const v = e.getAttribute(a); if (v && /^(https?:)?\/|^https?:/i.test(v)) { add(v); break; } }
    }
    for (const v of el.querySelectorAll('video:not([poster])')) { const i = v.parentElement && v.parentElement.querySelector('img'); if (i && !small(i)) add(imgUrl(i)); }
    return out;
  };

  // video files Firefox plays by itself: <video src> / <video><source> with an mp4, webm or ogg type or extension, or a media JSON
  // the page declares that names such files. HLS (.m3u8) and DASH (.mpd) are not playable without a library and are skipped.
  // One file per video; a block with a declared media JSON uses only that (its other <video> is a tiny muted preview clip).
  const PLAY_EXT = /\.(?:mp4|m4v|webm|ogv|ogg)$/i, PLAY_TYPE = /^video\/(?:mp4|webm|ogg)\b/i;
  const playable = (raw, type) => {
    const u = raw && abs(raw); if (!u || !/^https?:/i.test(u)) return null;
    let path = ''; try { path = new URL(u).pathname; } catch { return null; }
    return PLAY_EXT.test(path) || PLAY_TYPE.test(type || '') ? u : null;
  };
  const jsonFile = (j) => {   // the largest listed file up to 854 px on its long side, else the smallest
    const found = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (typeof n.url === 'string') { const d = n.dimensions || {}; found.push({ u: playable(n.url), s: Math.max(+d.width || 0, +d.height || 0) }); }
      for (const k of Object.keys(n)) walk(n[k]);
    };
    walk(j);
    const ok = found.filter((f) => f.u), fit = ok.filter((f) => f.s <= 854);
    const pick = fit.length ? fit.reduce((a, b) => (b.s > a.s ? b : a)) : ok.reduce((a, b) => (!a || b.s < a.s ? b : a), null);
    return pick && pick.u;
  };
  const readFiles = (el) => {
    const declared = [];
    for (const e of el.querySelectorAll('[' + SITE_HINTS.mediaJson + ']')) {
      let j = null; try { j = JSON.parse(e.getAttribute(SITE_HINTS.mediaJson)); } catch { /* not JSON: no file */ }
      const u = j && jsonFile(j); if (u && !declared.includes(u)) declared.push(u);
    }
    if (declared.length) return declared;
    const out = [];
    for (const v of el.querySelectorAll('video:not([aria-hidden=true])')) {
      let u = playable(v.getAttribute('src'));
      if (!u) for (const s of v.querySelectorAll('source')) { u = playable(s.getAttribute('src'), s.getAttribute('type')); if (u) break; }
      if (u && !out.includes(u)) out.push(u);
    }
    return out;
  };

  const readTime = (el, timeEl) => {
    if (timeEl) return timeEl.getAttribute('datetime');
    for (const e of [el, ...el.querySelectorAll('*')]) {
      for (const a of e.getAttributeNames()) if (/^(datetime|created|timestamp|created-timestamp|data-timestamp)$/i.test(a)) return e.getAttribute(a);
    }
    for (const e of el.querySelectorAll('[aria-label],[title]')) { const t = dateOf(e.getAttribute('aria-label') || e.getAttribute('title')); if (t) return t; }
    return null;
  };
  const timeFromAnchor = (pa) => {   // the permalink anchor itself: title / aria-label / descendant time or [datetime]
    const d = pa.querySelector('time[datetime],[datetime]');
    let t = (d && d.getAttribute('datetime')) || dateOf(pa.getAttribute('title')) || dateOf(pa.getAttribute('aria-label')) || null;
    if (!t) for (const e of pa.querySelectorAll('[aria-label],[title]')) { t = dateOf(e.getAttribute('aria-label')) || dateOf(e.getAttribute('title')); if (t) break; }
    return t;
  };

  // ---- link ----
  const POSTISH = /\/(status|comments|posts?|update|activity|article|story|p)\//i;
  const anchorsOf = (el, hdr) => [...el.querySelectorAll('a[href]')].filter((a) => !a.getAttribute('href').startsWith('#') && !a.getAttribute('href').startsWith('javascript') && !(hdr && hdr.contains(a)));
  // a link on a line of its own (beside it at most a bracketed word, as a list's "(domain)"), not one inside a sentence
  const alone = (a) => {
    let box = a;
    while (box.parentElement && /^(inline|contents)/.test(getComputedStyle(box).display)) box = box.parentElement;
    return !/[\p{L}\p{N}]/u.test(flat(box).replace(flat(a), '').replace(/\([^()]*\)/g, ''));
  };
  // this site: its own host, or one above or under it (a site files its stories on subdomains); "www." is no difference
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const sameSite = (u) => { const a = host(u), b = host(base); return !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a)); };
  const readLink = (el, timeEl, anchors, idScope) => {
    // anchor wrapping <time>, else 'permalink' attribute, else post-ish href on this site
    const ta = timeEl && timeEl.closest('a[href]'); if (ta) return abs(ta.getAttribute('href'));
    for (const e of [el, ...el.querySelectorAll('[permalink],[content-href]')]) { const v = e.getAttribute('permalink') || e.getAttribute('content-href'); if (v) return abs(v); }
    const postish = anchors.filter((a) => POSTISH.test(a.getAttribute('href')));
    const here = postish.find((a) => sameSite(abs(a.getAttribute('href')))); if (here) return abs(here.getAttribute('href'));
    // no anchor: the post id may sit in an attribute value (data-urn, data-id, JSON-ish blobs) on the block, its descendants or 4 ancestors
    for (const e of idScope) for (const at of e.getAttributeNames()) for (const u of urnsIn(e.getAttribute(at))) { const l = urnToLink(u, origin); if (l) return l; }
    // a post-ish address on another site is the post's own only where it is the item itself (a link list): not one written in the
    // post's words, and not beside a headline that leads elsewhere
    const headline = headlineLink(el, anchors);
    const away = postish.find((a) => alone(a) && (!headline || headline === (abs(a.getAttribute('href')) || '').replace(/#.*$/, '')));
    return away ? abs(away.getAttribute('href')) : null;
  };
  // Nothing above marks the post's own address (a dated or plain slug): the link its headline is. Only the block's first headline
  // (a later one may be a related story), never a profile, never from the activity header. A shorter heading counts only when it is
  // the block's one heading and no other address carries a title's worth of words (else it is a label over that other link).
  const headlineLink = (el, anchors) => {
    const long = headsOf(el)[0], all = long ? [] : [...el.querySelectorAll(HEADINGS)].filter((h) => flat(h) && h.checkVisibility());
    const h = long || (all.length === 1 ? all[0] : null), to = h && linkOf(h);
    if (!to) return null;
    const own = anchors.map((a) => ({ to: (abs(a.getAttribute('href')) || '').replace(/#.*$/, ''), words: a.checkVisibility() ? flat(a).length : 0 }));
    if (isProfilePage(to, own.map((o) => o.to)) || !own.some((o) => o.to === to)) return null;
    // (a link to a place the heading's address lies under, its group or section, is no rival)
    return long || !own.some((o) => o.to !== to && o.words >= HEADLINE_MIN && !holds(o.to, [to])) ? to : null;
  };

  // ---- author ----
  // Only what the page shows as the author: an explicit mark, else a link to a person's own page. Never the first link there is.
  const JUNK = /^(?:Please reload|Sponsor\b|View profile\b|Follow\b|Sign in|Log in)/i;   // a button or label on a profile link
  // the label's words name the link, unless they are its own words and a note on them ("ada - New user")
  const nameOf = (x) => { const l = (x.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' '), t = (x.textContent || '').trim().replace(/\s+/g, ' '); return l && !JUNK.test(l) && !(t && l.startsWith(t + ' - ')) ? l : t; };
  const readAuthor = (el, anchors, link) => {
    let author = el.getAttribute('author') || (el.querySelector('[author]') || { getAttribute() { return null; } }).getAttribute('author') || null;
    if (!author) { const a = el.querySelector('[rel~=author],[itemprop=author]'); if (a) author = (a.textContent || '').trim(); }
    const hrefs = anchors.map((a) => abs(a.getAttribute('href')));
    // A bare /name is a person's page only with proof: the block shows @name, or the link reads exactly as its address and the
    // block links to pages under it (an owner beside what they own).
    // shown on its own: a mention inside a sentence proves nothing
    const shown = new Set([...el.querySelectorAll('*')].map((e) => (e.textContent || '').trim().toLowerCase()).filter((t) => t[0] === '@'));
    const isHandle = (a, href) => {
      const u = parts(href), name = u && u.origin === origin && !u.query && (u.path.match(/^\/([A-Za-z0-9_][\w.-]*)\/?$/) || [])[1];
      if (!name) return false;
      return shown.has('@' + name.toLowerCase()) || ((a.textContent || '').trim() === name && holds(href, hrefs));
    };
    const profile = authorPages(anchors.map((a, i) => ({ href: hrefs[i], picture: !!a.querySelector('img,picture') })));
    const person = (a) => { const href = abs(a.getAttribute('href')); return !!href && (profile(href) || isHandle(a, href)); };
    if (!author) {
      const a = anchors.find((a) => { const t = (a.textContent || '').trim(); return t && t.length < 60 && abs(a.getAttribute('href')) !== link && !/^(#|\d|View |Open |Hide |Skip )/.test(t) && !JUNK.test(nameOf(a)) && person(a); });
      if (a) author = nameOf(a);
    }
    const aa = anchors.find((a) => isProfilePage(abs(a.getAttribute('href')), hrefs) || (author && (a.textContent || '').replace(/\s+/g, ' ').trim().startsWith(author)));
    return { author, authorHref: aa ? abs(aa.getAttribute('href')) : null };
  };

  // How many separate stories the block holds. Another one is a heading that is a link of its own, or a heading
  // at the level of the block's linked title. A heading inside a text body is neither: where the page declares the title's block
  // one composition (<article>), an unlinked heading in it heads a section of that text.
  const countHeadlines = (el) => {
    const heads = headsOf(el);
    if (!heads.length) return 0;
    const titled = !!linkOf(heads[0]), links = new Set(), peers = new Set();
    const own = [...(el.matches && el.matches(ART) ? [el] : []), ...el.querySelectorAll(ART)].filter((a) => a.contains(heads[0]));
    for (const h of heads) {
      const to = linkOf(h);
      if (to) links.add(to);
      if (titled && level(h) === level(heads[0]) && (to || !own.some((a) => a.contains(h)))) peers.add(flat(h));
    }
    return Math.max(1, links.size, peers.size);
  };

  // ---- diagnosis, only when something is missing: structure, never text ----
  const whyNoLink = (el, anchors, idScope) => {
    const hrefs = anchors.slice(0, 15).map((a) => { try { return new URL(a.href).pathname.slice(0, 60); } catch { return null; } });
    const urns = new Set(), idAttrs = [];
    for (const e of idScope) for (const a of e.getAttributeNames()) {
      const v = decode(e.getAttribute(a) || '');
      for (const u of urnsIn(v)) urns.add(a + '=' + u);
      if (idAttrs.length < 10 && (/urn/i.test(v) || /(?<!\d)\d{15,20}(?!\d)/.test(v))) idAttrs.push({ attr: a, value: v.slice(0, 80) });
    }
    const menus = [...el.querySelectorAll('button,[role=button]')].map((b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()).filter((n) => /more|options|actions|menu|^[…⋯.]+$/i.test(n) && n.length < 60);
    return { hrefs, urns: [...urns].slice(0, 5), idAttrs, menuButtons: [...new Set(menus)].slice(0, 5) };
  };

  // several sibling rows read as one block: the few element calls this reader makes, over all rows
  const group = (els) => {
    if (els.length === 1) return els[0];
    const all = (sel) => els.flatMap((e) => (e.matches(sel) ? [e] : []).concat([...e.querySelectorAll(sel)]));
    return {
      querySelectorAll: all, querySelector: (sel) => all(sel)[0] || null,
      getAttribute: (a) => els[0].getAttribute(a), getAttributeNames: () => els[0].getAttributeNames(),
      parentElement: els[0].parentElement,
      getBoundingClientRect: () => {
        const rs = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height);
        if (!rs.length) return els[0].getBoundingClientRect();
        const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top));
        return { left: l, top: t, width: Math.max(...rs.map((r) => r.right)) - l, height: Math.max(...rs.map((r) => r.bottom)) - t };
      },
    };
  };

  // ---- raw facts of a block: every link, text piece (with the elements it sits in) and date-ish attribute ----
  const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // Text pieces in reading order: { t, sp (white space before it), br (a line break before it; a number: that many <br>), path, btn, sr, head?, lines?, raw? }.
  // head = data-bb-ref of the heading the piece sits in: the tree keeps a heading's name only, so post.mjs takes its words from here.
  // path = the elements from the block down that shape the text: { id, k (p h li ul ol quote pre strong em a), href, block }.
  // deep: walk as the tree reader does (shadow roots, slots). skip(el, style) prunes a subtree, shows(el) judges a text piece.
  const KIND = { P: 'p', LI: 'li', UL: 'ul', OL: 'ol', BLOCKQUOTE: 'quote', PRE: 'pre', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', A: 'a' };
  const textPieces = (els, { deep, skip, shows }) => {
    const out = [];
    let gap = false, br = false, ids = 0;
    const rec = (n, path, btn, sr, keep, head) => {
      if (n.nodeType === 3) {
        const raw = n.nodeValue, t = squash(raw), pre = path.some((x) => x.k === 'pre');
        if (!t || !shows(n)) { if (!t) gap = true; return; }
        const seg = { t, sp: gap || /^\s/.test(raw), br: br || (keep && /^\s*\n/.test(raw)), path, btn, sr };
        if (head) seg.head = head;
        if (n.parentElement?.closest('svg')) seg.drawing = true;
        if (pre) seg.raw = raw;
        else if (keep && raw.trim().includes('\n')) seg.lines = raw.split('\n').map(squash).filter(Boolean);
        out.push(seg);
        gap = /\s$/.test(raw); br = !!keep && /\n\s*$/.test(raw);
        return;
      }
      if (n.nodeType !== 1) return;
      const cs = getComputedStyle(n);
      if (skip(n, cs)) return;
      if (n.tagName === 'BR') { br = (typeof br === 'number' ? br : 0) + 1; return; }
      const k = /^H[1-6]$/.test(n.tagName) ? 'h' : KIND[n.tagName], block = !/^(inline|contents)/.test(cs.display);
      if (k || block) path = path.concat({ id: ++ids, k, block, ...(k === 'a' ? { href: abs(n.getAttribute('href')), ref: n.getAttribute('data-bb-ref') } : {}) });
      btn = btn || n.tagName === 'BUTTON' || n.getAttribute('role') === 'button';
      // the screen-reader copy: taken out of sight, not out of the page
      sr = sr || (cs.position === 'absolute' && (/^rect\(0px,? 0px/.test(cs.clip) || cs.clipPath === 'inset(50%)' || (cs.overflow === 'hidden' && n.offsetWidth <= 1)));
      if (/^H[1-6]$/.test(n.tagName) || n.getAttribute('role') === 'heading') head = n.getAttribute('data-bb-ref');
      else if (n.tagName === 'svg') head = null;   // a drawing's label, not the heading's words
      const assigned = deep && n.tagName === 'SLOT' ? n.assignedNodes({ flatten: true }) : [];
      const kids = assigned.length ? assigned : deep && n.shadowRoot ? n.shadowRoot.childNodes : n.childNodes;
      for (const c of kids) rec(c, path, btn, sr, /^(pre|break-spaces)/.test(cs.whiteSpace), head);
    };
    for (const el of els) rec(el, [], false, false, false, null);
    return out;
  };
  const unseen = (e, cs) => /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/i.test(e.tagName) || cs.display === 'none' || cs.visibility === 'hidden' || e.hasAttribute('hidden') || e.getAttribute('aria-hidden') === 'true';   // the tree reader's own rule
  const readFacts = (els, hdr) => {
    const anchors = [], dates = [], controls = [];
    const shows = (n) => !!n.parentElement && !n.parentElement.closest('script,style,noscript,template,button,svg,summary,details:not([open])') && n.parentElement.checkVisibility();
    const segs = textPieces(els, { deep: false, skip: () => false, shows });
    for (const el of els) {
      for (const c of el.querySelectorAll('button,[role="button"],a[href],[role="link"]')) {
        if (c.checkVisibility()) controls.push({ button: c.matches('button,[role="button"]'), name: squash(c.getAttribute('aria-label') || c.textContent).slice(0, 100) });
      }
      for (const a of [...(el.matches('a[href]') ? [el] : []), ...el.querySelectorAll('a[href]')]) {
        if (hdr && hdr.contains(a)) continue;
        const href = abs(a.getAttribute('href'));
        if (!href || /^(javascript:|#)/i.test(a.getAttribute('href')) || /^https?:\/\/[^/]+\/?#/.test(href)) continue;
        anchors.push({ href, picture: !!a.querySelector('img,picture'), text: squash(a.textContent), heading: !!a.closest('h1,h2,h3,h4,[role=heading]'), title: a.getAttribute('title') || '', cls: String(a.className || '') });
      }
      for (const e of [...(el.matches('time,[title],[datetime]') ? [el] : []), ...el.querySelectorAll('time,[title],[datetime]')]) {
        const d = { datetime: e.getAttribute('datetime') || '', title: e.getAttribute('title') || '', text: squash(e.textContent).slice(0, 40) };
        if (d.datetime || d.title || d.text) dates.push(d);
      }
    }
    return { origin, anchors, segs, controls, dates: dates.slice(0, 30) };
  };

  const out = [];
  for (const req of reqs) {
    const { ref, skip } = req;
    const el = req.els ? group(req.els) : deepQ('[data-bb-ref="' + ref + '"]');
    if (!el) { out.push({ ref, missing: true }); continue; }
    const hdr = skip ? deepQ('[data-bb-ref="' + skip + '"]') : null;
    const timeEl = el.querySelector('time[datetime]');
    const anchors = anchorsOf(el, hdr);
    const idScope = [el, ...el.querySelectorAll('*')];
    { let p = el.parentElement; for (let k = 0; p && k < 4; k++, p = p.parentElement) idScope.push(p); }
    let time = readTime(el, timeEl);
    const link = readLink(el, timeEl, anchors, idScope);
    const pa = link ? anchors.find((a) => abs(a.getAttribute('href')) === link) || null : null;
    if (!time && pa) time = timeFromAnchor(pa);
    const { author, authorHref } = readAuthor(el, anchors, link);
    let dbg = link ? null : whyNoLink(el, anchors, idScope);
    if (!time && pa) {   // tag + attribute NAMES only: shows where the page keeps the time
      dbg = dbg || {};
      dbg.time_anchor = [pa, ...pa.querySelectorAll('*')].slice(0, 15).map((e) => e.tagName.toLowerCase() + '[' + e.getAttributeNames().join(',') + ']');
    }
    const r = el.getBoundingClientRect();
    let comment = false;   // the block is a comment, or sits in a comment section
    for (let e = req.els ? req.els[0] : el; e && !comment; e = e.parentElement || e.getRootNode().host) comment = isComment(e);
    const res = { ref, images: readImages(el), posters: readPosters(el), files: readFiles(el), headlines: countHeadlines(el), time, link, authorHref, author, headLink: link ? null : headlineLink(el, anchors), y: Math.round(r.top + scrollY), h: Math.round(r.height), x: Math.round(r.left + scrollX), w: Math.round(r.width), dbg };
    if (comment) res.comment = true;
    if (req.facts) res.facts = readFacts(req.els || [el], hdr);
    if (ref != null) res.segs = textPieces([el], { deep: true, skip: unseen, shows: () => true });
    out.push(res);
  }
  return out;
}

export const urnToLink = (urn, origin) => readFields('helpers').urnToLink(urn, origin);
export const dateOf = (v) => readFields('helpers').dateOf(v);
export const urnsIn = (v) => readFields('helpers').urnsIn(v);
export const inProfile = (path) => readFields('helpers').inProfile(path);
export const holds = (href, hrefs) => readFields('helpers').holds(href, hrefs);
export const isProfilePage = (href, hrefs) => readFields('helpers').isProfilePage(href, hrefs);
export const authorPages = (links) => readFields('helpers').authorPages(links);
export const isComment = (e) => readFields('helpers').isComment(e);
// Expression for executeScript / evaluate: IN_PAGE + '(' + JSON.stringify(reqs) + ',' + JSON.stringify({ base }) + ')'
export const IN_PAGE = `(${readFields.toString()})`;
