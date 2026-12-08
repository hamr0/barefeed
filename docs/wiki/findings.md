# Findings

Dated learnings, newest last. Plain English. Each entry names its source (script, commit, run).

## 2026-12-08: facts checked before the PRD

Source: live curl from the laptop, main session.

- Reddit RSS is gone: `reddit.com/r/linux/new/.rss` returns 404. `new.json` returns 403. `old.reddit.com` redirects logged-out visitors to the login page.
- nos.nl RSS works: `feeds.nos.nl/nosnieuwsalgemeen` returned 20 items, each with an image enclosure.
- YouTube channel RSS works: `youtube.com/feeds/videos.xml?channel_id=…` returned 15 entries with `media:thumbnail` images.
- barebrowse `src/ax-snapshot.js` already builds the accessibility tree inside the page (Firefox code, no CDP), so it can run in an extension. It needs a rendered page (it checks computed style), so a page parsed from fetched HTML is not enough.
- barebrowse `src/data.js` collapses repeated same-shape siblings (rules R1–R3), which is feed-item detection, but it drops images (`SKIP` includes `img`, `image`).
- FreshRSS was tried on localhost and removed. Ideas worth keeping from it: feed autodiscovery, OPML, XPath-style scraping as a fallback when there is no feed, per-feed cookies.

## 2026-12-08: M0 run 1 and run 2 (barebrowse, copied cookies)

Source: m0/run.mjs, commits 222b705 and 347d82a.

- LinkedIn logged in both runs. Run 1: 6 posts, true time order, 1 Promoted post dropped, 0 ads leaked; no post links found; link-preview image missed. Run 2: 5 posts, 4 with real post links (urn:li:share), picture duplicates 0, 1 video poster; 1 ad leaked ("Promoted by …"), 1 repost split into an empty "reposted this" item.
- LinkedIn has a newest-first view: "Select feed view: Most recent first".
- LinkedIn image links carry an expiry about 1–2 weeks out (media.licdn.com, `e=` param).
- Reddit served the same image twice per post (preview.redd.it resized + i.redd.it original) on 13 of 27 posts; fixed by deduping on the image id.
- Reddit rejected the copied session in both runs, even with Firefox closed and the WAL empty: the stale-cookie theory was wrong.
- X: Firefox had only guest cookies for x.com (no auth_token/ct0), so no logged-in test was possible.
- Decision: move the M0 test bench into the user's own Firefox (temporary extension).

## 2026-12-08: M0 in-browser runs on the chronological views, layered feed detection

Source: m0/ext test bench in the user's Firefox, runs reddit-07-58-14, x-07-51-25, linkedin-07-51-45 (Downloads/barefeed-m0, private). Uncommitted work committed after this entry.

- Layered feed detection works on all three. Reddit and X label each post as `article` (layer "labels"). LinkedIn labels nothing; the feed is the container that grew while scrolling (3 → 5 posts), sidebars never grew and were dropped. A column check (same x and width) keeps blocks in the feed column.
- Every earlier run had been on the algorithm view (Reddit For You, X For you, LinkedIn Most relevant first), and manual switching did not stick. The bench now detects the view from the tree and switches itself: X Following tab, then its sort menu → Recent; LinkedIn "Select feed view" → Most recent first. Reddit's Following tab works, but its "Sort by" menu items are not reachable from the extension; set Sort by: New by hand once (Reddit keeps it).
- Clicking from a background script fails with "Missing activeTab permission" if the user switches tabs mid-run: run one site at a time.
- Reddit builds parts of the page in shadow DOM; ref lookups must walk open shadow roots.
- X puts no exact timestamp in the page: only "16m" / "Dec 6" link text. Reddit gives exact times. LinkedIn gives relative times ("7m •").
- Score against the pass bar (small samples, screenshots cover the top ~5 posts per site):
  - Reddit (Following, New): 28/28 in exact newest-first order, 0 ads, author/text/link/time 28/28. Pass.
  - X (Following, Recent): 8/8 in order (reposts carry the original's time), 1 "Ad" dropped, 0 leaked, author/text/link 8/8, time relative only. Pass with that caveat.
  - LinkedIn (Most recent first): 7/7 in order, 0 ads, author/text/time 7/7, post links 0/7 (author profile links only). Fails on links.
- Verdict: go. Open: LinkedIn post links, X repost time and header, larger samples (more screens), in-feed "Search jobs" promo on LinkedIn's algorithmic view.
