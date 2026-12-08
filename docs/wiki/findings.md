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

## 2026-12-08: Reddit private RSS, render comparison, "only posts" filter

Source: m0 extension runs 08:12–08:30, curl test, user's RSS reader, scratchpad render script (not in repo).

- Reddit's private front-page RSS (listed on reddit.com/prefs/feeds) returns an Atom "Not Found" (HTTP 404) for both `/.rss` and `/new/.rss`; `.json` returns 403. The user's RSS reader (Newswire) could not add it either. Treat it as switched off: Reddit stays on the extractor.
- Render comparison on one saved Reddit page (3.8 MB HTML): whole page → Turndown = 159 KB / 5,453 words, mostly controls (menus, vote and share buttons, icons); Readability → Turndown = 243 words, one post picked as "the article"; extractor → Markdown = 12 KB / 1,385 words, 28 posts, no UI text. Decision: Markdown of the extracted posts is the clean fallback output when there is no RSS.
- Product rule (user decision): only original posts by sources the user follows. Drop social-context items (likes, comments, Followed by, reposts) and posts whose author shows a Follow/Join button. Engagement is a click on the link. Reddit Following/New had none to drop; LinkedIn Most recent had 3 of 7 network-activity posts.
- LinkedIn's view menu choice is "Most recent first"; the text fallback must allow the trailing "first". LinkedIn resets to Most relevant between sessions.

## 2026-12-08: LinkedIn post links, M0 closed

Source: m0 extension run linkedin-08-40-47 (dbg fields, page.html).

- LinkedIn's new layout puts no post id on the post or its 4 ancestors: no urn in any attribute, only author/company/search/feed hrefs. The only per-post route is the "Open control menu for post by <name>" menu ("Copy link to post", writes the clipboard).
- Post ids do appear in the 7.8 MB page, but only inside LinkedIn's embedded state blob (`reactionState-urn:li:activity:<id>`), about 5 ids for 8 posts, with nothing tying an id to a post on screen.
- Decision (user, option A): LinkedIn items link to the author's profile. M0 closed as go on all three sites with that one deviation.

## 2026-12-08: public sites without login, generic extractor (M0 code, no new rules)

Source: m0 extension runs 08:46–08:51 on nine public pages (Downloads/barefeed-m0, trees + page.html saved). No code changed for these sites.

| Site | Page | Items | Result |
|---|---|---|---|
| NOS | nos.nl/nieuws/laatste | 100 | Clean: exact time, link and picture on each |
| Stack Overflow | /questions?tab=Newest | 15 | Author and exact time right; link goes to the asker, not the question; "Score of 1 / 0 answers" in the text |
| GitHub Trending | github.com/trending | 23 | All repos found; author taken from page text ("Please reload this page", "Sponsor @…"); no time on the page |
| Bluesky | bsky.app/profile/bsky.app | 29 | Exact times and links; "Reposted by Bluesky" reposts not dropped (wording not covered); author "View profile" |
| Mastodon | mastodon.social/@Mastodon | 22 | Found via the site's feed labels; first post clean, the rest carry raw HTML (`<p>`) in the text |
| BBC News | bbc.com/news | 5 | One small section of a many-section page picked (repetition layer) |
| Hacker News | news.ycombinator.com/newest | 0 | One story spans two table rows, no labels: no block qualifies |
| Lobsters | lobste.rs/newest | 0 | 122 list items in the tree, none taken as a post; cause not yet traced |
| YouTube | youtube.com/@NASA/videos | 0 | Video grid with little text per item |

- The layers carry over: about half the sites come out usable with zero site code; most misses have specific generic causes (wording lists, raw HTML in text, link choice, minimum text length).
- Two layouts need a new generic rule: items split across table rows, and picture grids with little text.
- Busy news homepages with many sections are better served by their RSS.
- These runs plus the three social sites become the M1 test set (PRD, M1).
