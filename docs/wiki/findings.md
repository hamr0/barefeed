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
- AT Protocol standardisation (noted in the PRD's open questions, not part of the curl run): the IETF chartered an ATP working group on 2026-03-19, first session at IETF 126; no RFC yet. It does not cover app APIs such as Bluesky's public AppView, which route 2 uses.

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

Source: m0/ext (deleted in 97d92f2, in git history) test bench in the user's Firefox, runs reddit-07-58-14, x-07-51-25, linkedin-07-51-45 (Downloads/barefeed-m0, private). Uncommitted work committed after this entry.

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
- Figures recorded in the PRD at M0 close: X (Following, Recent) 13 posts in order, ads and reposts dropped, links 13/13 (the run above had 8).
- Reddit home: the Following tab shows joined communities only (no Join buttons on 28 posts).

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
- Generic fixes listed for M1 step 2 from this run: "Reposted by" and wording beyond "reposted"; raw HTML leaking into text; author picked from page text ("Please reload this page", "Sponsor @…", "View profile"); count lines ("Score of 1", "0 answers"); item links to the story or question, not only to the author; view counts ("1M") never read as time; non-post items dropped (LinkedIn "Start a post", X promo blocks).
- Site gaps listed at the same time: YouTube author from the page or channel title; Hacker News and Lobsters keep both the article link and the discussion link. Table layouts and picture grids are covered by the DOM-shape finder.

## 2026-12-08 — M1 POCs: DOM-shape finder, open protocols, combined four routes

Source: poc/dom (c8b12bc), poc/protocol (797ad83), poc/combined (aa07fbf). Run on the 12 saved pages (ext/test/fixtures, private) and live public APIs. Output is gitignored; the user's accepted run is kept in `ext/test/fixtures/reference/2026-12-08/`. Layout model: `docs/wiki/layout.md`.

### DOM-shape finder (poc/dom, c8b12bc)

Finds the feed from the page's DOM alone: the container whose children repeat in shape, scored by item count and by how many items carry a link, time and picture. No accessibility tree, no site labels. Run on the saved page.html of each site (headless Chromium, scripts removed). "Tree" is the accessibility-tree finder from M0/M1.

| Site | DOM finder | Tree finder | Right? |
|---|---|---|---|
| NOS | 100 items, link/time/picture on all | 100 | Yes, same |
| Stack Overflow | 15, all fields | 15 | Yes, same |
| Reddit | 28 | 28 | Yes, same |
| Bluesky | 29, no times | 29 | Yes, times need the page's relative text |
| GitHub Trending | 23 | 23 | Yes, no times on the page |
| Hacker News | 30 (one story = two table rows, grouped) | 0 | Yes, tree finder had nothing |
| Lobsters | 25 | 0 | Yes, tree finder had nothing |
| YouTube | 30 (grid) | 0 | Yes, tree finder had nothing |
| X | 8 | 13 | Boundaries right, fewer posts than tree |
| LinkedIn | 8, layout "unknown", no times | 8 | Boundaries right, fields weak |
| Mastodon | 4 (a `dl` list) | 22 | No: picked a small side list |
| BBC News | 5 (one section) | 5 | No: a many-section page has no single feed; use the RSS |

- Why Mastodon fails: the finder's best container is a 4-item definition list (a side panel), not the 22 posts, which the tree finder reads through the site's own labels. Likely cause: post blocks differ in shape (pictures, cards, boosts), so no run of identical siblings scores higher. Not traced. Route 2 (public API) is the answer there.
- Why BBC fails: the homepage is many sections of 5 items; any one is as good as another. The right route is RSS.
- The finder fixed the three sites the tree finder could not read (HN, Lobsters, YouTube).

### Open protocols (poc/protocol, 797ad83)

Public endpoints, no login, no cookies, generic User-Agent, 12 accounts sampled per network.

- Bluesky: `public.api.bsky.app/xrpc/app.bsky.graph.getFollows` (follow list) and `app.bsky.feed.getAuthorFeed?filter=posts_no_replies` (posts). CORS open (`access-control-allow-origin: *`). The user gives only their public handle.
- Mastodon: `/api/v1/accounts/lookup`, `/api/v1/accounts/:id/following`, `/api/v1/accounts/:id/statuses` on the account's own instance. No token for public accounts.
- Follow lists are public on both. On Mastodon a user may hide theirs (list comes back empty while `following_count` is above 0): that case needs a manual list.
- Reposts are flagged: Bluesky `reason` of type reasonRepost, Mastodon `reblog`. Flagged items kept in the data and dropped by default. In the combined run 109 of 349 Bluesky and 83 of 214 Mastodon items were reposts.
- Rate limits: Bluesky sent no rate-limit headers in this sample. Mastodon sends `x-ratelimit-limit: 300` per 5 minutes per host. One call per followed account means a long follow list must be batched.
- Bluesky profile RSS (`bsky.app/profile/<handle>/rss`) is poor: about 6 items, no pictures, no per-item author, no reposts. Mastodon `@user.rss` is usable but has no boosts and no per-item author. Use the APIs.
- Post shape from the APIs is clean: exact ISO time, plain text, pictures, absolute post link, repost flag.

### Turndown on single items

Checked on items from the saved pages. Result: bad as a whole-item converter. It keeps UI text (buttons, counts, menus), Reddit builds parts of its posts in shadow DOM so it sees nothing there, and links come out relative. Decision: our own field reader fills the post shape; Turndown only formats the text inside a post (bold, lists, links), and Readability stays for article pages.

### Combined run (poc/combined, aa07fbf)

One run over the 12 saved pages plus Bluesky, Mastodon samples and the NOS and BBC RSS, all into one post shape and one Markdown. Columns: found = items before filters, posts = kept, the fields are counts of kept posts that have them, dropped by filter = ads, social/activity, not followed, repost, non-post, off-column (only non-zero shown).

| Site | Route | Found | Posts | Author | Time | Text | Pic | Link | Dropped by filter |
|---|---|---|---|---|---|---|---|---|---|
| Reddit | 3 tree | 28 | 28 | 28 | 28 | 28 | 19 | 28 | 0 |
| X | 3 tree | 18 | 13 | 4 | 13 | 13 | 3 | 4 | 5 (ads 2, social 3) |
| LinkedIn | 3 tree | 14 | 7 | 2 | 7 | 7 | 2 | 2 | 7 (social 3, not followed 3, non-post 1) |
| Hacker News | 4 dom | 30 | 30 | 30 | 30 | 29 | 0 | 30 | 0 |
| Lobsters | 4 dom | 25 | 25 | 25 | 25 | 25 | 0 | 25 | 0 |
| YouTube | 4 dom | 30 | 30 | 0 | 30 | 30 | 30 | 30 | 0 |
| Stack Overflow | 4 dom | 15 | 15 | 15 | 15 | 15 | 0 | 15 | 0 |
| GitHub Trending | 4 dom | 23 | 23 | 0 | 0 | 23 | 0 | 23 | 0 |
| Bluesky | 2 protocol | 349 | 240 | 240 | 240 | 219 | 170 | 240 | 109 (reposts) |
| Bluesky, route 3 compare | 3 tree | 29 | 29 | 29 | 29 | 29 | 10 | 29 | 0 |
| Mastodon | 2 protocol | 214 | 131 | 131 | 131 | 131 | 54 | 131 | 83 (reposts) |
| Mastodon, route 3 compare | 3 tree | 21 | 1 | 1 | 1 | 1 | 1 | 1 | 20 (non-post 20, off-column 1) |
| NOS | 1 rss | 20 | 20 | 20 | 20 | 20 | 20 | 20 | 0 |
| BBC | 1 rss | 33 | 33 | 33 | 33 | 33 | 33 | 33 | 0 |

- X and LinkedIn: author and link are low (4 of 13, 2 of 7) because the saved pages no longer hold earlier posts and their author/link elements. Live-page runs settle whether this is the saved page or the reader.
- On X, at least one promo post still shows in the kept list of the reference run; the ad filter missed it. To check on the held-out and live runs.
- Route 3 on Mastodon keeps 1 post of 21: route 2 beats it by far.

### Route rule

Between route 3 (tree) and route 4 (DOM): the tree finder wins when it keeps at least half as many items as the DOM finder's best container (TREE_SHARE 0.5) and its posts add up to a higher fill-in score. Fill-in per post: author 1, time 1, text 1, own post link 1 (0.3 for a distinct profile link, 0 for a link shared by several posts). A tie goes to the DOM finder. Result on the 12 pages: tree on Reddit, X, LinkedIn; DOM on HN, Lobsters, YouTube, Stack Overflow, GitHub. Stack Overflow and GitHub had a tree result too (15 and 23) but the fill-in score did not beat the DOM one (49.5 vs 60, 46 vs 46).

### What is general and what is fitted

General (no site knowledge):
- Both finders (tree and DOM-shape).
- The field reader (pictures, still frames, exact time, link, author from profile-shaped links).
- The filters (ads, social activity, not followed, reposts, off-column).
- The non-post rule (no author, no time, no link means page furniture).
- The route rule's shape (tree vs DOM by share and fill-in).

Fitted to the 12 saved pages, to be re-checked on pages nobody tuned on:
- TREE_SHARE 0.5.
- Fill-in weights 1 / 0.3 / 0.
- A tie goes to the DOM finder.
- Additions to the route 4 UI word list (Hide, Flag, Past, Discuss, "Score of", "stars today" and so on).

Hard-coded in the POC (to become detection in M1):
- Which sites use route 1 and route 2 (a per-site table).
- Each site's origin, used to resolve relative links.

### Known gaps of the card output (2026-12-08 run)

Gaps not already given in the tables above (moved from `docs/wiki/layout.md`).

- YouTube: time is relative ("4d ago"). The author is now the channel name from the page (a profile page's `og:title`). Collaboration credits ("and NASA Johnson") stay as a text line.
- GitHub Trending: the page shows no author and no time; the repo name is the title.
- Hacker News, Lobsters: fixed in M1 step 2, `link` is the article and `discussion` the item page.
- LinkedIn: items link to the author's profile (M0 deviation), and most items in the saved page have no link at all.
- X, LinkedIn (saved pages): the feeds remove earlier posts from the page as you scroll, so the saved HTML no longer holds their links. Settled only by live-page runs.
- X: time is relative ("1h", "Dec 6").

## 2026-12-08 — Breakage survey, comparison reader, automatic flow

Source: ext/test/survey scripts (85ffe66), page harness fix (1b401e4), poc/compare (dad5017), poc/flow (5389dec). Outputs are gitignored: `ext/test/out-survey/catalogue.md`, `poc/compare/out/summary.md`, `poc/flow/out/calibration.md` and `simulation.md`. Field priority for all scoring (decided by the user): text + pictures/video + link first, author only if the page shows it, time not a focus.

### Breakage survey (85ffe66)

- **Corpus:** public list and feed pages none of the earlier work was tuned on, with reserves that replace blocked sites (bot walls, error pages; judged from the response only, never from extractor output). Captured pages are split by a seeded shuffle (seed 20261208) into 21 DEV sites (measured, tuned on) and 11 SEALED sites (untouched until the final run). Each DEV site's own advertised RSS is the teacher: recall, title, text, link, author, picture checked against it.
- **Failure catalogue** on the DEV run with the old pipeline (sites = of 21; posts = hit / posts on those sites):

| Kind | Failure | Sites | Posts |
|---|---|---|---|
| Text/title | UI text in the post (counters, labels, "Updated") | 10 | 164/208 |
| Text/title | Title missing from the text | 8 | 98/126 |
| Text/title | Text incomplete against the feed body | 6 | 24/120 |
| Text/title | Inline link words dropped or split | 7 | 30/171 |
| Pictures/video | Same picture twice (size variants), icon kept | 4 | 22/94 |
| Pictures/video | No picture on a page where most posts have one | 4 | 12/99 |
| Pictures/video | Lazy-load placeholder kept | 2 | 6/63 |
| Pictures/video | A picture, but not the post's | 2 | 27/31 |
| Pictures/video | Video file (.gifv) in the picture slot; videos[] empty on all 21 pages | 1 | 1/15 |
| Link | Differs from the feed link (often only slug or host variants) | 6 | 37/118 |
| Link | Not the post (tag, category, listing) | 2 | 28/59 |
| Link | Missing | 1 | 16/20 |
| Author | Wrong (category, domain, link words) | 8 | 102/116 |
| Author | A label or UI word, not a person | 6 | 80/158 |
| Structure | Merged items or a whole section as one post | 6 | 19/142 |
| Structure | Wrong container (page wrapper, category rows) | 2 | 54 |
| Structure | One item holds several stories | 3 | ~25 |
| Structure | List incomplete against the feed (visible items matched under 70%) | 4 | lwn 6/15, tagesschau 37/71, npr 7/10, tildes 23/33 |

  Structure rows below "merged" were judged by reading the Markdown, not by a detector.
- **Metadata coverage** (what pages declare about their posts): author per item is declared almost nowhere (no site covers 80% of items by JSON-LD or by markup inside article/h-entry roots). Time and headings are declared more often: 7 sites have a time in markup covering at least 80% of items, 10 a title. JSON-LD was useful on 1 of 21 sites (Tumblr, an ItemList with 15 posts); on the other pages it was absent or described the page, not the posts. Microformats (h-entry) only on Tumblr. 223 of 490 kept posts carried any time.
- **Repeated labels:** the same short text repeated across items is a good sign of page chrome ("Full Story" x14 on LWN, "Open in app" x15 on Tumblr, "Skip next section", "Player: video", vote and comment counts). A value that repeats across posts is a field of the page, not of the post. Same idea for the author slot: "PEPs", "Python Help" repeat over many items, so they are categories. This is the base of the self-check in the automatic flow.
- **Route rule:** forcing route 3 or 4 on the 21 sites showed the rule picks the better-recalling one on most pages, but both are poor where the real problem is the container (jvns, xenforo) or an incomplete list (tagesschau).

### Tumblr non-determinism (1b401e4)

The same saved Tumblr page gave 1, 8 and 3 pictures in different runs. Cause: the test harness read the page while the HTML was still parsing, while its remote lazy pictures were still loading. An unloaded `<img>` shows as one line of alt text (700x24 px), which the field reader's size test drops as an icon; how many had arrived varied. Fix in `ext/test/page.mjs`: read on the window `load` event. 5 runs of the DEV page now identical (25 pictures); the golden run did not change; `ext/lib` untouched. Lesson: a harness that reads early makes the reader look flaky.

### Comparison reader (dad5017)

A reader that decides each role by comparing all posts of a page (what repeats is chrome; a link shared by posts is not the post; a value that repeats is a category; profile-shaped links give authors; a repeated shape one level lower splits merged items). Uses the repeated-controls count as a confidence signal. Same items as the current pipeline; the RSS is the teacher. Run on the 21 DEV sites and on the golden pages.

Quality floor per site, before (current pipeline) to after (comparison reader):

| Check | Pass before | Pass after |
|---|---|---|
| text | 11 | 16 (of 21) |
| media | 15 | 19 |
| link | 20 | 21 |
| count (where controls exist, 13 sites) | 10 | 10 |
| recall (where a feed exists, 14 sites) | 10 | 11 |
| author | 13 | 17 |

Sites with no failing check: 6 of 21 before, 9 of 21 after.

Failure kinds, posts hit over the 21 sites:
- **Fixed** (after at most 10% of before): video file in the picture slot.
- **Partly** (at most 70%): author label 80 to 26; author wrong 102 to 14; title missing 98 to 36; link not the post 28 to 3; link missing 16 to 4; text incomplete 24 to 11; picture not the post's 27 to 7; inline words 30 to 19; no picture on a picture page 12 to 8.
- **Not fixed:** UI text leak 164 to 118 (tagesschau 45, tildes 50, dw 11 still fail); merged or huge 19 to 31 (jvns 12, slashdot 7); picture variants 22 to 17 and placeholders 6 to 16 (all tagesschau, where splitting added 18 items); link differs 37 to 32.
- **New failures:** author missing on 97 posts (npr, pythondisc, rclone, substack, tildes): the reader now refuses a category and finds no person. Lemmy lost 15 pictures that the old reader had (cause not yet looked at).

**Golden regressions** (the accepted private reference, first posts of each page): Reddit author became the subreddit; Stack Overflow and Lobsters kept chrome with varying numbers ("1 answer", "3 comments" are not identical, so the repeat test misses them); X and LinkedIn link became the profile link. In the flow scoring Reddit, X and LinkedIn drop from 1.00 to 0.70, 0.40 and 0.20.

**Honest note on the 7 rules:** the comparison rules were adjusted after looking at the DEV failures, so DEV numbers are partly fitted. 32 thresholds are listed in `poc/compare/out/summary.md` (chrome share 0.6, floor 0.9 and 0.05, and so on). Only the SEALED run can say what is real.

Later (round 7): ABC Australia (`abcau`) and Medium (`medium`), both on the sealed list, no longer count as unseen. The first was used in development by mistake; Medium's saved page was read during development.

### Automatic flow (5389dec)

- **Built:** candidates = finders (tree T, DOM shape D, repeated controls C) x readers (current, comparison), 5 per page; a self-check judge with no answer key (chrome, title, link, media, author, count against the repeated controls, shape); a field-by-field pick; a gate on the quality floor; fallbacks (feed, then cannot-read); a lookup simulation. On the 21 DEV sites plus 8 golden pages: publish 20, feed 6, cannot-read 3.
- **Calibration** (judge pick against the true score; true = recall x mean field rates against the feed, or the golden reference). With the feed signal off (independent of the teacher), 22 sites that have a truth:

| Judge | Exact best | Within 0.05 | Mean regret | Max regret |
|---|---|---|---|---|
| Self-check, feed off | 7/22 | 11/22 | 0.24 | 1.00 |
| Self-check, feed on (not independent: the feed is the teacher) | 7/14 | 11/14 | 0.08 | 0.47 |

  Fixed choices on the same sites: current pipeline 0.09, comparison+DOM 0.11, current+DOM 0.14, mean of candidates 0.20. So the judge is worse than doing nothing clever (0.24 against 0.09) without the feed signal.
- **Per-check agreement** (how often a check ranks a pair of candidates like the truth, pairs that differ by 0.1 or more): chrome 87% (31 pairs), author 70%, count 67%, link 61%, title 60%, shape 60%, media 12% (17 pairs). Total 66% (76 pairs).
- **Diagnosed causes:** (1) media check scores 12%: it rewards a candidate with few or no media posts, and favoured the wrong pick on 6 misses (Lemmy, Reddit, X, LinkedIn, tagesschau, YouTube). (2) The repeated-controls candidate (C) scores 1.00 on many pages because it is clean but small or partial (overreacted: 10 of 59, true 0.17; Hacker News true 0.00; npr; tagesschau), so the count check, which should protect against that, favoured it on 5 misses. (3) Picks fail most on the golden login pages (mean regret 0.33; X, LinkedIn, Hacker News near 0.6 to 1.0). Field-by-field pick beat the whole-candidate pick on 4 sites, worse on 0, same on 18 (mean +0.03; substack +0.19).
- **Lookup simulation** (29 pages; 5 candidates per full search): first visit stores 20 and falls back on 9 (nothing publishable, nothing stored); second visit on the same page reuses 20; candidate runs on those 20 pages fall from 100 to 32. Broken variant (headings stripped, tree finder off): 13 reused, 1 released and re-decided (substack, 7 candidates run), 0 fallback; the release rule works. Another site's page under the same key (7 swaps): 3 reused wrongly (npr, flarum and rclone keys given a Hacker News, GitHub and Stack Overflow page, because the stored method still scored above the floor), 3 released, 1 fell back. A key that is too wide, or a floor that is too weak, accepts a wrong page.
- **Golden regressions:** Reddit, X, LinkedIn and Hacker News are worse than the current pipeline (see above). Lobsters, YouTube, Stack Overflow and GitHub equal it (Lobsters ends as cannot-read).
- **Status:** the judge is not trustworthy yet; fixes are under way (media check, protection against small clean candidates). The flow must pass calibration before the one run on the 11 SEALED sites. Decisions on the flow, the floor, the lookup table and the daily paper are in the PRD, round 6.

### Sectioned front pages: unite / split on fresh pages (2026-12-10)

Six public front pages not used before (nothing logged in, no cookies), split before any reading: **tuning** apnews, cbc, smh; **held back** abc, lemonde, verge. "Stories visible" is an upper bound counted by script (distinct same-site links with a headline-sized text outside nav/header/footer), not counted by eye; it includes repeated and secondary links.

| Page (set) | Route | Posts | Stories visible (approx, upper bound) | Merged/warning | Reading |
|---|---|---|---|---|---|
| apnews (tune) | 4 DOM | 30 | ~177 | none | 30 separate stories with own links, all from the "latest" list; hero and section blocks unread |
| cbc (tune) | 4 DOM | 22 | ~46 | none | 22 clean stories, one list of united sections |
| smh (tune) | 4 DOM | 24 | ~90 | none | 24 cards; 1 label card ("Analysis / Australian cricket"), a few cards still hold 2-3 stories (sizes 425, 290, 262) |
| abc (held back) | 3 tree | 24 | ~76 | none | wrong: "Topic: War", "Analysis by ..." labels as posts (tree finder, not unite/split) |
| lemonde (held back) | 4 DOM | 6 | ~43 | none | 6 real stories, the rest of the page unread |
| verge (held back) | 3 tree | 19 | ~53 | none | a river of short posts, many link out; reads cleanly |

Held-back results were run once, after the final change, and not tuned on. Two of three are fine or acceptable; abc is a failure of the tree route (labels), which unite/split do not touch.

**What the first-guess constants did.** UNITE_SHARE 0.5, UNIT_TEXT 20, SPLIT_SHARE 0.1 and SPLIT_SIZE 2 were left as they are. apnews and cbc read cleanly with them. Two causes of defects were found on smh and the saved Guardian page (36 posts, "merged 17%"), both in how split looks at an item, not in the constants:
- The "far longer than typical" reference was the median item. On a page whose items are sections of 2 to 10 stories the median item is already a section, so no section counted as far longer and none was cut (Guardian: 17 cards still held several stories). The reference is now the lower quartile (a single card). Guardian: 36 posts with warning to 51 posts, no warning; each card is one story except about 6 that carry a second link (a kicker, a comment link or a photo block).
- A unit's size was the sum of the text of its elements that share a link target, so a topic or byline link repeated three times ("Test cricket" x3) counted as headline-sized and became a "story" (smh: 3 of 19 posts). It is now the longest single piece of text.

A median-sized gate of 1 or 0 gave more cards on Guardian and smh (51-54, 39-45) but also changed Hackaday (inline citations became posts), Tagesschau (39 to 68), XenForo (75 to 133) and Tumblr (27 to 15); the quartile with factor 2 kept those at their old counts except as listed next.

**Effect over 34 saved pages that read** (the preview fixtures, held-out, survey DEV, four golden pages; YouTube fixture and DW give no output in this harness with the old and the new code alike): 31 identical, Guardian better, Jvns 199 to 190 (a different window of the same archive list; the reader reads at most 200 groups), XenForo 75 to 101 (the forum index now yields more sub-forum and thread entries; it was already a mix of forums, members and threads, so this is not obviously better or worse). Golden: same routes and counts; only the route reason's "DOM top" count for Reddit changed (38 to 41). `regress.mjs`: no differences.

**Flaky test.** `node --test ext/test/*.test.mjs` failed 1 of 138 once and could not be made to fail again in 40 runs (12 layer-only, 12 full, 15 under 16 busy processes, 10 after the fixes). Cause found by inspection and reproduced by a direct probe: `layer.test.mjs` runs `node ext/build.mjs` when it is loaded, and the build removed `ext/vendor/` and `ext/dist/` and wrote them again, while other test files run in parallel and read `vendor/` (tree.test.mjs imports prune.js and aria.js when the test runs). A probe importing `vendor/prune.js` in a loop during repeated builds failed 13 of 10072 imports before the change and 0 of 10341 after. The build now replaces each file in one step (write beside, rename over) and never removes the folders; a test builds repeatedly and asserts no file is ever missing or empty (6793 missing reads on the old build, 0 on the new). Which of the 138 tests failed that one time was not recorded, so that it was this race is likely, not proven. Separately, the last two tests that waited for a scroll event (frames are needed in headless) now use the timer-polled page like the others; this was a precaution and never failed in the runs here.

## Same picture twice in a card (2026-12-12)

- Cause, fresh logged-out captures (r/pics, r/popular, r/SideProject): a link-post card holds the shown picture (a backdrop copy and the main one, same path, collapsed by the old key) and a hidden zoom/lightbox copy (`display:none`) of the original on another host (`external-preview.redd.it/...Dxz3G...` and `i.imgur.com/<id>.jpeg`). A key made from the address cannot match two hosts, so both were kept. The single post page read (article.mjs) never ran the picture dedupe at all, so a blurred backdrop and the picture itself (same path, other query) both showed.
- Not a regression of rounds 2 and 3: the reader's picture code is unchanged since the page-side reader commit, and 012bbf9 and the current tree give the same cards on the three captures. A logged-in feed could not be tested live.
- Fix: the page-side reader skips blurred pictures and pictures that are not rendered while the card has a rendered one; the post page runs the same `splitPictures`; `dedupeImages` keeps the largest variant (no width asked, else the widest). Real galleries (distinct ids) are untouched. Side effect: a carousel that hides its inactive slides with `display:none` shows only the rendered slide.
- Survey "pictures-variants" row: 4 sites (arstechnica, dw, tagesschau, ted), 25 of 108 posts before; 2 sites (tagesschau, ted), 6 of 63 after, and both are icon matches, not variants.

## 2026-12-12 — Preview in real Firefox (rounds 1–4)

Source: the user's live runs of the preview extension in Firefox, and commits 012bbf9, dfaad9f, c3684c7, 33eb58c, 9d13b88, 6fc7aa1 (stash barefeed-m1-preview-rounds, ext/README-preview.md). The sectioned-pages and same-picture entries above hold the details for those two fixes; they are not repeated here.

### What the user tested live

| Site | Result |
|---|---|
| Lobsters, Hacker News | Clean |
| YC jobs | Clean, better than Firefox's own reader, which keeps one block on list pages |
| Al Jazeera | Clean, via RSS |
| Reddit post page | Works |
| dev.to | Switched to its RSS and looked cleaner. The cause of the switch was not reproduced |

Round 1 problems: YouTube thumbnails missing; Lobsters video stills missing; "Load 50 more" did nothing on BBC, LinkedIn and YC jobs; BBC read as merged section blocks; repeated pictures on Reddit.

### Causes found

| Problem | Cause |
|---|---|
| Load more found nothing on tied pages (HN, Lobsters, plain lists) | The layer's own cards were learned as the page's list on the second read. Fix: the layer is hidden while reading |
| Load more on YC jobs ("More", rel=next) | Real pagination needs the page's own control, pressed or fetched (same site only) |
| YouTube thumbnails missing | Lazy thumbnails have no src until near the screen. Fix: a still derived from the video link, as a declared URL scheme (one small host table) |
| Pictures at `/null` | A missing image address resolved to the page's own URL. Fix: an img without an address is no picture |
| dev.to featured card lost | It sits beside the list, not in it. Fix: siblings that look like the items are read too |
| Reddit post page read as its sidebar | No single-post reader. Fix: article.mjs reads one post as one card |
| BBC as 5 merged blocks | Sections are separate grid containers, and slots hold several stories. Fix: unite and split (20 cards) |
| Repeated pictures on Reddit | A hidden zoom copy on another host plus a blurred backdrop |
| One flaky test in 138 | A build race: the build removed vendor/ and dist/ while parallel test files read them. Likely, not proven |

### Not yet verified live

LinkedIn Load more; the Lobsters next-page fetch (the headless harness blocks it); BBC Load more; the signed-in Reddit feed after the picture fix; and all of rounds 2 to 4 in real Firefox. They passed in headless tests only. The preview was first run in Firefox in round 1. Later: see "2026-12-23: M1 live checks in real Firefox".

### What this means for the new priority (Reddit, Instagram, Facebook, Threads)

- Media identity matters most. One picture appears as a blurred backdrop, a hidden zoom copy on another host and size variants. Dedupe by identity, keep the largest, read only what is rendered.
- Lazy media has no address until near the screen. Wait for it, or derive the still from the link.
- Social feeds are virtualised inner scrollers: old items leave the page. Scroll the feed's own box in small steps and read after each step.
- "More" is the page's own control: press the button, or fetch the same-site next page. Never menus or other sites.
- These sites are signed in and change their markup. Live runs in real Firefox show more than saved-page breadth, so the saved sets become regression guards.
- General rules held up across sites (unite/split, dedupe, hide-while-reading, own-control pagination); no per-site code was added. Keep it that way, and add a per-site hint only where a live measure shows a failure.

### X home timeline: read as one article, so it never loaded more (round 8)

- Evidence: the saved X home page (a labelled feed of `<article>` rows in absolutely positioned `<li>`s inside one tall `<ul>`, window scroll) opens with 4 posts after ads and reposts are dropped, next to a long service notice. The single-article reader (article.mjs) climbs from the first `<h1>`, counts every `<li>` as a text line, finds 3148 characters against 991 read, and 3148 >= 3 x 991 made the page "one article": no auto-load to 50, no "Load 50 more" button. Borderline by 175 characters, so it flips with what the page shows at that moment.
- Present since 012bbf9 (the commit that added the single-article reader); checked against 012bbf9, dfaad9f, 33eb58c and HEAD.
- Not the cause, measured on a synthetic window-scrolled virtualised timeline (painting browser): hiding the layer during a read (page height and scroll unchanged, the layer is position:fixed), the step scroll (window moved 24764 px in the first auto-load), restoring the scroll after lazy pictures, and the 2b8fb27 container change. The same list loaded 51, 102, 153 posts at 012bbf9, dfaad9f, c3684c7, 33eb58c and HEAD. Rows recycled in place (same node, new text) would starve the reader (6 posts, then 0), but a real X capture shows no node ever changes content across 9 screens, so X does not do that.
- Fix: a block holding three or more `<article>` elements is a feed, never one article (article.mjs `maxArticles`).
- Open, not changed: the "more" control finder can pick a sidebar "Show more" link ("Who to follow") when a round finds nothing new; it fetches that page once and puts nothing into the list. Default settle (900 ms per round, 20 s cap) took 14.6 s for 48 posts on a trivial synthetic page; a heavier real page may stop at the cap before 50.

### Article pages: the list readers won, so the article was lost (round 9)

- Fresh captures (2026-12-20), run through the real layer: nos.nl, BBC News, dev.to, Ars Technica and a WordPress post showed the page's paragraphs or related teasers as cards (4, 6, 10, 16, 4 cards), no article; Al Jazeera, Guardian and Medium were already read as one article. A Lever job posting (no `<h1>`, text in plain `<div>`s) showed "Nothing could be read from this page".
- Cause, measured per page: `readArticle` found the text on all of them (3000 to 12000 characters), then `articleBeats` rejected it. Three gates compared the article with the list reading, and the list reading of an article is the article itself: its paragraphs read as posts (devto 10 and Ars 16 posts against `maxPosts` 8; text equal to the article so the 3x ratio failed) or related teasers with times (nos link share 0.22 against 0.2, BBC ratio). The 0befd1c rule (3 or more `<article>`) did not fire on these captures. Lever failed one step earlier: no `<h1>`.
- Fix: Mozilla Readability (vendored from barebrowse like the tree reader) finds the text. A page is an article when Readability finds a long readable text (1500 characters, 4 paragraphs, `isProbablyReaderable`) and the page says article (`og:type`, or the text sits in one `<article>`), whatever the list readers found; or when the page says nothing and the list reading is small next to the text (the old rule, kept for Reddit post pages and plain blogs), with the 3-`<article>` feed guard kept on that path. A text that is mostly links, or whose cleaned content holds 3 or more `<article>` elements, is never an article.
- Measured on the 104 saved pages (not the sealed set): the article pages above plus one Blogger post became articles; no other page changed caption or card count. Not run: apnews and a few others (the headless harness times out on them with the old build too).
- Readability drops pictures that sit above the chosen text (Reddit post media), so pictures standing before the first paragraph are read by the usual picture rules when Readability found none of its own. The line beside the title (byline, place, team) and the page's own button (Apply) come from the block that holds the title.

## 2026-12-23: M1 live checks in real Firefox

Source: the user's live runs of the preview (recorded in the PRD status, round 9).

- **Reading:** Reddit and X (reading, Load more, pictures once, Reddit video plays). X posts link to the post itself, which closed that open M1 item.
- **Also confirmed:** YouTube (thumbnails, Load more on home), Al Jazeera (RSS and Arabic layout), BBC front page (separate stories, partial accepted), Bluesky (page reading), HN, Lobsters, YC jobs.
- **Since round 7b:** articles read as one card (Wikipedia, Medium, Substack, BBC, Lever-style pages), an Amazon page, Close and Esc in all the cases (page dialog over the layer, layer left after an add-on reload, mid-load), and an Arabic article laid out right to left.
- Lemmy, Bluesky and Mastodon read as pages (Page · DOM) in the preview, as designed.
- **Since the first round 7c write-up:** the caption pill (the tag that starts the caption); a BBC article whose body is split by ad slots reads in full (Readability re-reads the article's gathered blocks); the Load more button no longer shows under article cards.
- Posts keeping their structure (lists, bold, links, quotes, code) is confirmed on Reddit and X. Reddit home is confirmed as a page reading (the merged-post check passes it). NSFW posts showed no warning on Reddit, and that is fine (covers are a non-goal).
- All live checks for M1 are done. Gates (/self-review, /branch-review) done the same day; M1 merged to m0 after.
- Lesson: text shape alone cannot tell a long post from merged posts; structure can.
- Reddit video plays from the progressive mp4 the page lists (`packaged-media-json`), so no library is needed; its HLS/DASH streams stay still plus link.
- Gaps left and accepted (round 7c): Al Jazeera's Arabic date repeats in the article subtitle line (no Arabic date reader); a picture wrapped in a link is still dropped from article cards.

## 2026-12-23: branch review before the M1 merge

Found by reproduction on synthetic pages and saved public pages; none blocks M1, all are open.

- **Picture addresses with commas are cut.** `srcset` is split on every comma, so image CDNs that put commas in the address (Substack, Cloudinary) give broken pictures in post cards and above articles: 24 of 24 on the saved Substack page. Commas are legal inside a srcset address.
- **The next-page fetch outlives the layer.** It has no abort and no time limit: closing during the fetch leaves the fetched items in the page, and a fetch that never answers leaves "Load more" stuck.
- **Header patterns match ordinary headlines.** A short line ending in "follows", "boosted" or "shared this" is read as activity and the post is dropped.
- **A JSON link is not a feed.** An oEmbed link counts as one, and an empty feed replaces the page reading.
- **Load more can press a button inside the last post** ("Show more" on the post itself).
- **Feeds are decoded as UTF-8 only.**

Later: all six are fixed in commit 133c93a (next entry but one).

## 2026-12-24: feed first by link match, no-go

**Question and rule.** Can the links on a page tell whether an advertised feed is that page's own feed? Rule, written before any score was seen: count the feed items whose own address is among all links on the page (open shadow roots included, addresses normalised), not among the posts our reader found.

| Pairs | Right feeds rejected | Wrong feeds accepted |
|---|---|---|
| Saved pages, share ≥ 7% and count ≥ 2 (threshold set from these) | 0 of 14 | 0 of 755 unrelated |
| Live, same threshold | 5 of 13 | 11 of 24 |

- **Wrong feeds pass** because pages link the site's own wider feed items in sidebars and lists: section, tag, author and archive pages accepted the site-wide feed, and single articles accepted it too.
- **Right feeds fail** because BBC and NOS feeds use other addresses than their pages (0 matches), and dev.to's pages are ranked while its feed is newest first.
- A stricter 80% share let through no wrong feed among those the page advertises first. It would also reject two of the eight right advertised feeds (dev.to front, a YouTube channel), was chosen after looking, and is untested on fresh pages.
- **What the right feed costs and gains.** NPR: 24 posts to 10, and no pictures. The Verge front: 21 to 10. Hackaday front: 5 slider items to the 7 latest stories.
- **Reddit home is not settled:** its advertised feed matched 0 of 21 on saved pages, but the feed was fetched later than the pages were saved, and live Reddit showed a bot check. X advertises no feed.
- The detector takes the first advertised feed, while the section's own feed is sometimes listed second.

**Verdict: no-go as the first step.** The page is read first; the feed stays the backup.

## 2026-12-24: review bugs fixed, and what was still wrong

Source: commit 133c93a, its test run, the user's live Firefox check, session notes.

- Fixed: missing titles on the labelled route (dropped without a warning, seen on dev.to's front page) and the six bugs from the branch review above.
- Tests: 216, 215 pass, 0 fail, 1 skipped. Regression run: no differences.
- Live check passed, except hackaday.com, which was already wrong before.
- Still wrong afterwards:
  - rich.mjs `tidyUp` crashes on the saved lemonde page.
  - "reactions" / "comments" lines keep live dev.to at 11% chrome against the 10% floor, so it opens on its feed.
  - A card without an author link takes the title as author.
  - The hackaday.com front page slider is taken as the list.
  - The next page is decoded as UTF-8 only (unverified).

## 2026-12-25: tab test (go/no-go for the newspaper), first runs

Source: poc/tabs (deleted in 97d92f2, in git history) (commit 72c87b9), scripts and results in the private stash (.claude/stash/tabtest-files/).

**Question.** Can sites, Reddit and X with the user's login included, be loaded and read in tabs the user is not looking at, then closed?

**Ways.** A: a front tab. B: a background tab. C: at first a minimised window of its own (old), then a visible window of its own per site, at most 3 at once (new). Each read takes a first reading, then asks for about 5 more posts by scrolling.

**Pass marks, set before the run:**

- Reddit and X: at least one non-front way gives at least 80% of the posts the front tab gives.
- The other six sites (npr, theverge, bbc, hackaday, dev.to, YouTube): at least five reach 80%.
- Articles: at least two of three opened come through as full text.
- All tabs it opened are closed, none of the user's touched.
- If Reddit or X fails, stop and talk before building the newspaper.

### Run 1: virtual screen, old minimised way

Public, no login, Firefox 162.0 in a virtual KWin, 302 s, 21 tabs opened and 21 closed.

| Site | A front | B background | C minimised |
|---|---|---|---|
| npr | 21 | 0, not done at 60 s | 0, not done at 60 s |
| theverge | 26 | 26, not done at 60 s | 26 in 80 s |
| bbc | 7 | 7 | 7 |
| hackaday/blog | 7 | 7 | 7 |
| dev.to (feed, check failed) | 12 | 12 | 12 |

- Articles from background tabs: bbc 3 of 3, dev.to 3 of 3. npr, theverge and hackaday gave no article links; the link filter was changed after this run.
- **Cause found:** Firefox slows timers in hidden tabs. A 25 ms wait took up to 15 s on heavy pages, and the reader has many short waits.
- A minimised window did not always stay minimised on the virtual KWin, and minimising is unreliable on KDE Wayland (the user's desktop). Way C was changed to a visible own window.
- Shows: hidden tabs can be too slow on heavy public pages. Does not show: anything about logged-in sites, or about the new way C.

### Run 2: virtual screen, own windows

Public, no login, Firefox 162.0.2, 434 s, 30 tabs opened and 30 closed. "Own link" is the share of posts whose link is the story's own.

| Site | A front | B background | C own window |
|---|---|---|---|
| npr | 38, check failed, load timed out | tab could not be read | 37, check failed, load timed out |
| theverge | 26 (own link 19%) | 0, not done at 60 s | 6 (own link 6 of 6), load timed out |
| bbc | 7 | 7, load timed out | 7 |
| hackaday/blog | 7 (own link 0%) | 7 (0%) | 7 (0%) |
| dev.to (feed, check failed) | 12 | 12 | 12 |

- Articles in own windows: 12 of 15 full text. npr 3/3, bbc 3/3, dev.to 3/3, theverge 3/3 (1676 to 2116 characters; two of the three loads timed out), hackaday 0/3 (each link opened a 7-post listing).
- The Verge went wrong in its own window: 6 of the front tab's 26. Only 19% of those 26 had their own story link, against all 6 in the window. Cause found later: window width (see "Follow-up: causes found, fixes and a rerun (2026-12-25)" below).
- Shows: on public pages an own window is visible and keeps full-speed timers. Does not show: that it gives the same posts as a front tab (npr failed the check both ways, theverge differed).

### Covered window, with its minimised control

Local test page whose list grows on scroll, virtual KWin. A maximised window was put over the add-on's own window; the compositor's stacking order showed it on top. The control minimised that window instead.

| Case | Way | Visibility | 25 ms timer | Added by scroll | Total |
|---|---|---|---|---|---|
| covered | A front | visible | 29 ms | 8 | 26.2 s |
| covered | B background | hidden | 1000 ms | 4 | 37.5 s |
| covered | C own window | visible | 26 ms | 8 | 25.9 s |
| minimised | A front | visible | 26 ms | 8 | 26 s |
| minimised | B background | hidden | 1013 ms | 4 | 37.7 s |
| minimised | C own window | hidden | 1000 ms | 4 | 34 s |

- A covered window stays visible and at full speed. A minimised one drops to background speed.
- Proven on a virtual KWin only, not on the user's desktop.
- The add-on's own proof on local pages also passed, headless and on the virtual screen: lazy list added A 8, B 0, C 8; a hanging page cut off; login page flagged; no press reached the server; 24 tabs opened and 24 closed, at most 3 at once; afterwards only the tabs from before.

### Run 3: live, the user's own Firefox, logged in

Firefox 162.0.2, add-on 72c87b9, 535 s, at most 3 tabs open, 39 opened and 39 closed, finished. Counts and timings only. "n.f." means not finished after 60 s.

| Site | A front | B background | C own window |
|---|---|---|---|
| Reddit | 0, hidden, n.f. | 27, n.f. (scrolling) | 8 (5 added by scroll) |
| X | 12 (7 added) | 4 (0 added), n.f. | 12, text 92%, check failed (8 added) |
| YouTube | could not read the tab | 0, check failed, n.f. | could not read the tab |
| npr | 24, hidden | 24 | 24 |
| theverge | 41 | 41, turned visible mid-read | 1, read as a single article |
| bbc | 7 | 7, turned visible mid-read | 7 |
| hackaday | 7 | 7 | 7 |
| dev.to | 19 | 19 | 19 |

- npr and hackaday posts had no own story link (0%) in any way. Fixed later (see the follow-up below).
- The front tab read of X went by the tree finder (route 3), the own-window read by the DOM finder (route 4).
- **X:** 12 of 12 posts in its own window, but the reader's own quality check failed on that read. Cause unknown.
- **Reddit:** no valid front number, because its front tab was hidden. The own window gave 8; the background tab gave 27 but had not finished. The test asked for only about 5 more posts by scrolling, so 8 is not a limit.
- **YouTube:** not read in front or in its own window, failing step unknown; background gave 0. The test now names the failed step (see the follow-up below).
- **The Verge:** wrong in its own window again (1 of 41). Cause found later: window width (see the follow-up below).
- **npr:** its front tab was hidden too, so its 24 is not a front number.
- **theverge and bbc background:** the tabs turned visible during the read, so these are not purely hidden reads.

Articles, all in own windows (characters):

| Site | Full text | Note |
|---|---|---|
| theverge | 3/3 (7024, 12735, 1297) | links taken from the background reading |
| bbc | 3/3 (6767, 16729, 5410) | |
| dev.to | 3/3 (3803, 6708, 4620) | |
| hackaday | 0/3 | opened 7-post listings: link choice |
| npr | 0/3 | opened listings of 10, 22 and 21: link choice |

- 9 of 15, under the two-in-three mark. npr and hackaday failed on link choice (links the reader did not file as the post's own), not on the way of opening. The link rule was fixed later (see the follow-up below).

**Verdict after this run: neither pass nor no-go.** Fixes and a short rerun followed (final verdict under "Run 4" below). Some causes were found since: see the follow-up below. Others stay unknown.

### Follow-up: causes found, fixes and a rerun (2026-12-25)

Source: scripts and results in the private stash (.claude/stash/tabtest-files/fourth/), the uncommitted changes in ext and poc/tabs (deleted in 97d92f2, in git history).

**Causes found.**

- **The Verge: window width.** One load per width in an own window, each read twice 25 s apart. At 1600 px: 27 posts. At 1100 px: 1 post, read as a single article (the two finders had 3 and 5 items). Waiting did not change it. Way C now copies the front window's size.
- **Still open:** the reader itself misreads this front page at about 1100 px, so a half-screen window would hit it. Why the finder ranks 6-item blocks above a 42-item one there is unknown.
- **NPR and Hackaday story links.** The labelled route had no rule for a headline's link, so dated addresses fell back to a category link.
- **First script call.** The test's 5 s cap failed on a page that was busy for 12 s. It is 20 s now. This is not shown to be YouTube's cause.

**Reader fix.**

- When the page marks no permalink, the reader now takes the link of the post's first headline.
- It does so after the route is chosen. Doing it before flipped routes and failed 2 tests.
- Post links went from 0% to 100% on npr and hackaday.
- Regression, golden, held-out and survey console output is unchanged. On tildes, links matching its own feed went from 18 to 33 of 33.
- Confirmed live by the user on 2026-12-26.
- Watch for: a post without a permalink taking the link of a link card's heading, and a heading that links to a site's front page.

**Test changes.**

- It names the failed step and the failed quality check.
- It marks hidden front reads and repeats them.
- It asks every way for 25 posts.
- It works out a ladder pick: B, then A, then C. A rung passes if it finished, the check is ok, it has at least 5 posts and it is not a single article.

**Final public run.** Virtual screen, no login, Firefox 162.0.2, 302 s, 30 tabs opened and 30 closed. Posts per way:

| Site | A front | B background | C own window | Ladder picks |
|---|---|---|---|---|
| npr | 24 | 24 (time cap) | 24 | B |
| theverge | 27 | 27 | 27 | B |
| bbc | 7 | 7 | 7 | B |
| hackaday/blog | 7 | 7 | 7 | B |
| dev.to (feed, check failed) | 12 | 12 | 12 | none |

- Articles: 13 of 15. Two NPR articles did not load within 20 s. Cause unknown.
- The machine was under heavy load, so the timings of this run are unreliable.
- **dev.to:** the page check fails on 42% repeated chrome, although its feed gave 12 posts each way. The ladder picks none. It needs a rule for this.
- NPR in the background ended on the time cap but had all 24 posts.

**Tests.** 218 tests: 217 pass, 0 fail, 1 skipped. Add-on proof: 35 pass headless, 26 pass on the virtual screen.

**Next:** the user's live rerun on Reddit, X and YouTube (Run 4 below).

### Run 4: live rerun, Reddit, X and YouTube

The user's own Firefox 162.0.2, logged in, with the follow-up fixes, 106 s, at most 3 tabs open, 9 opened and 9 closed, finished. Each way asked for 25 posts. Counts and timings only. Source: live2-user-firefox.md in the private stash.

Each cell: posts (percent of the front count), pictures, total seconds.

| Site | A front | B background | C own window | Ladder picks |
|---|---|---|---|---|
| Reddit | 28, 54%, 14.3 s | 28 (100%), 46%, 20 s | 28 (100%), 50%, 15 s | B |
| X | 13, 92%, 11.9 s | 13 (100%), 38%, 49.8 s | 13 (100%), 85%, 16.9 s | B |
| YouTube | 100, 100%, 10.7 s | 0, check failed (no posts found), 19.4 s | 100 (100%), 100%, 19.7 s | A |

**Verdict: go**, with the caveats below. Against the pass marks:

- **Reddit and X: pass.** Background and own window each gave 100% of the front count (28 of 28, 13 of 13).
- **Other six sites: pass.** All six reach 100% of the front count in their own window. Only YouTube was measured live with the fixed test. The five public sites were on the virtual screen. dev.to's posts came from its feed, after its page check failed.
- **Articles: pass, on the virtual screen.** 13 of 15 after the fix. Live it was 9 of 15 before the fix, and articles were not rerun live.
- **Tabs: pass.** 9 opened, 9 closed.

What the counts hide:

- **X pictures in a hidden tab.** It gave all 13 posts, but only 38% had pictures, against 92% in front and 85% in its own window. Reddit differed little (46%, 54%, 50%). Likely pictures load late in hidden tabs; not checked. The ladder's rule does not look at pictures, so it picked the hidden tab for X.
- **YouTube in a hidden tab** gave no posts, against 100 in front and in its own window. Cause unknown.
- **X stopped at 13** of the 25 asked for in every way ("nothing more"). Whether X had no more to show or the reader stopped early is unknown. Added 2026-12-26: Load more had a fault at the time that stopped it on dropped posts (see "2026-12-26: Load more stuck on dropped posts"). It is the likely reason, not proven: the tab test was not rerun.
- **Live run 1's failures** (YouTube unreadable in front and in its own window, X's quality check failing in its own window) did not come back. The cause of X's failure was never seen, so it is not proven fixed.
- **The Verge** in the last public run had no pictures in any way, and 63% of its posts had their own story link. That run read it by route 3 (27 posts). In live run 1, the front and background reads (route 4, 41 posts) had 100% own story links and 37% with pictures. Cause unknown. On 2026-12-26 the user, asked whether The Verge shows pictures, said "all worked" (the user's word, not measured). Why the virtual screen had none is still unknown.

## 2026-12-26: Load more stuck on dropped posts

**Symptom, live on X (Following).** It opened with 7 posts, filled itself to 15, then said "+0 posts, nothing new in 3 tries". The tab test's X runs stopped at 13 in the same way (likely the same fault, not proven).

**Cause.**

- Every round went back to the last kept post and moved 0.6 of a screen on.
- A round whose new items were all dropped (reposts, ads) counted as idle.
- So a long enough dropped run was never passed.

**Evidence, on a local X-like page.**

- No dropped run: it loaded 51, then 102.
- 6 dropped in a row, with 600 px kept rendered beyond the screen: it stayed at 15. After the fix: 52, then 103.
- A run of 30 also passes.
- With 1500 px rendered beyond the screen, a run of 3 did not stick, even before the fix.

**Fix** (commit ec57494), on both the labelled and the DOM route:

- A step never moves the page back.
- A round that read any new item counts as progress.

**Tests.** 5 new ones, failing before and passing after. Full suite: 223 tests, 222 pass, 0 fail, 1 skipped. Confirmed live by the user on 2026-12-26, asked about X and Reddit.

**Known limits, not fixed.**

- (a) A page may keep already read dropped items on the page well past the point where it asks for more. Then the load can still end early. A second press carries on.
- (b) On the DOM route, dropped cards with other markup than kept ones can take over the learned shape. Kept cards beside them are then read late or missed (seen in a probe).
- (c) Closing may not put an inner scroll box back exactly, because its position is noted after the first move (from reading the code, not tested).
- (d) The dropped counts in the strip update only when a kept post arrives. Fixed in 9f1bd9c.

## 2026-12-26: pill, JSON and stats built

**Built** (commit 9f1bd9c): a small pill instead of the technical strip (pressing it shows the details), one small JSON of counts per site and month, and a "barefeed stats" page with a Clear button. The site's name shows as a plain heading above the posts (45814bd, 02394c0).

**Live.** Confirmed by the user on 2026-12-26.

**Tests at commit 02394c0.** ext layer: 111 pass. Other ext: 136 pass, 1 skipped. Regress: no differences. m0: 38 pass, 1 skipped. poc/flow: 19 pass.

**Known limits.**

- "Posts read" counts the posts loaded (about 50 load by themselves), and the same page opened again counts again.
- Ad counts can be slightly off when a site redraws or removes ads.
- The site name is the page's own `og:site_name` when it gives one. Only without it is the name taken from the address, and only then can it look odd (news.ycombinator.com gives Ycombinator).

## 2026-12-26: mark test (permission for +, time for 20 pages)

Source: a throwaway test add-on. Its copy, scripts and the live result are in the private stash (.claude/stash/marktest-files/). `poc/mark/` is deleted.

**Question.** Can + bring up Firefox's permission question from the overlay, and how long do 5, 10 and 20 pages take?

### Permission

Proven in headless Firefox and on a virtual screen, with real clicks, on a plain page and a strict CSP page:

- Asking from the overlay through the background is refused ("may only be called from a user input handler").
- An add-on frame inside the overlay has no `browser.permissions`.
- The add-on's own page with an Allow button works, and a tab the add-on opens afterwards can be read.

Live, in the user's Firefox, the frame (button 2) gave the same error. Access to the site was there after the user had accepted a Firefox question from the add-on.

So following a page takes + and then Allow.

### Time for 20 pages

**Pass marks, set before the run:** at least 18 of 20 pages read; every opened tab closed; 20 pages within 300 s.

**Result,** live in Firefox 162.0.2, logged in, three pages at a time. Tabs opened 25, closed 25; own windows opened 5, closed 5; the front window lost focus once and got it back; the front tab was never taken.

| Pages | Time |
|---|---|
| 5 | 57.3 s |
| 10 | 98 s |
| 20 | 188.9 s |

| Site | Way that worked | Posts | With pictures | Seconds | Why |
|---|---|---|---|---|---|
| reddit.com #1 | hidden tab | 45 | 44% | 29.4 | |
| x.com | hidden tab | 11 | 0% | 39 | |
| youtube.com | own window | 44 | 100% | 31.1 | hidden tab: no posts found |
| npr.org | hidden tab | 22 | 95% | 66.8 | |
| theverge.com | hidden tab | 40 | 30% | 12.1 | |
| bbc.com | hidden tab | 18 | 67% | 19.4 | |
| theguardian.com | hidden tab | 46 | 67% | 14.1 | |
| aljazeera.com | hidden tab | 7 | 14% | 19.1 | |
| apnews.com | hidden tab | 113 | 27% | 23.4 | |
| dw.com | failed | 2 | 0% | 22.4 | both ways: under 5 posts |
| arstechnica.com | hidden tab | 20 | 100% | 16.2 | |
| hackaday.com | hidden tab | 7 | 86% | 12.7 | |
| dev.to | hidden tab | 20 | 5% | 28.5 | |
| jvns.ca | hidden tab | 188 | 0% | 8.7 | |
| reddit.com #2 (r/linux) | hidden tab | 27 | 70% | 22.2 | |
| news.ycombinator.com | hidden tab | 30 | 0% | 7.6 | |
| lobste.rs | hidden tab | 25 | 0% | 7 | |
| lemmy.world (c/technology) | failed | 0 | - | 26 | both ways: no posts found |
| bsky.app | own window | 35 | 43% | 62.4 | hidden tab: 100% of the posts have no link |
| mastodon.social | own window | 10 | 30% | 35.9 | hidden tab: under 5 posts |

18 of 20 read (pass), every tab closed (pass), 188.9 s (pass). **Verdict: go.**

**What the counts hide.**

- X gave 0% pictures in the hidden tab (tab test: 38% hidden, 85% own window). The ladder must notice missing pictures and use an own window there.
- YouTube, Bluesky and Mastodon needed their own window.
- dw.com (2 posts) and the Lemmy community (0 posts) failed both ways. Cause unknown, not looked at.
- Al Jazeera gave only 7.
- It measures front pages only. Opening articles for the newspaper comes on top.
- One run, one time of day. The three-at-a-time pass was the only one run live.

## 2026-12-26: author guessing removed

Source: saved pages only, headless Chromium with the network off. Confirmed live by the user on 2026-12-26, commit 8b6db1f.

**Fault.** With no author mark, the reader took the first short link in a card as the author. On the saved pages, 95 of 673 authors were the text of a link in the post's own heading, on 7 pages. Headlines, section labels and categories showed as authors, and a headline that became the author was gone from the text.

**New rule.** An author comes from an explicit mark (author attribute, rel=author, itemprop=author), from a link to a person's own page (`/u/`, `/user/`, `/@name` and the like), or from a bare `/name` link with proof: the card shows `@name`, or the link reads exactly like its address and the card links to pages under it. A `/c/` page counts only when its picture links there too and no person link exists. No author is fine; a wrong one is not.

Also changed: a lone short headline gives the post its link; counter lines ("88 reactions") are dropped even when the page sets the number and the word apart; a short "Word: Title" row that shows a date is a topic, not a label; a row with a link and nothing to show is no post; time lines are dropped on the DOM route too; a crash on lists with loose content is fixed.

**Result.** Headline authors 95 to 0. Authors on the six social sites unchanged. Posts 1425 to 1438, posts with an own link 1294 to 1356.

| Page | Posts / authors / own links, before | After |
|---|---|---|
| Ars Technica | 36 / 7 / 36 | 36 / 0 / 36 |
| NPR | 26 / 25 / 24 | 26 / 0 / 24 |
| Tildes | 50 / 50 / 46 | 50 / 18 / 50 |
| Slashdot | 13 / 13 / 13 | 13 / 13 / 13 (domains replaced by the submitter) |
| PeerTube | 25 / 25 / 25 | 25 / 24 / 25 |
| Rclone forum | 30 / 30 / 30 | 30 / 0 / 30 |
| Python forum | 30 / 30 / 30 | 30 / 0 / 30 |
| Discourse | 30 / 30 / 30 | 30 / 0 / 30 |
| jvns | 38 / 38 / 0 | 42 / 0 / 42 |
| TED | 22 / 22 / 22 | 24 / 0 / 24 |
| Verge (sectioned) | 27 / 19 / 7 | 27 / 0 / 7 |
| AP (sectioned) | 9 / 6 / 4 | 8 / 0 / 8 |
| WordPress | 4 / 4 / 2 | 4 / 0 / 4 |
| Le Monde | crash | 8 / 0 / 8 |

Counts are from the page reading alone, without the article view.

**Why some pages changed route.** The tree reader used to score points for false authors and their links. Without them the DOM reader wins more often (jvns, TED, WordPress, AP).

**Known limits.**

- AP: with the page reading alone, merged sections became single headlines and fewer posts have a time. In the add-on the page went from nothing read to 8 posts with a "merged" warning.
- WordPress: the DOM reader picks a side list, one line per post. Neither version reads the main list.
- Le Monde: no crash, but the page reading is 8 section links, and the add-on reads it as one article.
- PeerTube: one card showed a placeholder letter as author; now none, although the channel name is there.
- A bare `/name` author with no `@name` shown is missed.
- On a card with no byline, a profile link in the body text could be taken as the author.
- A lone short section heading could become the post link.
- A Hacker News story whose title is shorter than its domain link is read with empty text (older fault).

**Lemmy.** The community in the mark test shows a robot check page first. The reader sees no posts there. The page clears after some waiting, confirmed by the user in their own Firefox. Not handled yet.

**DW.** The address in the mark test, `/en/top-stories`, is a 404 page. The right one is `/en/top-stories/s-9097`. There part of the posts look merged. Not looked at.

## 2026-12-26: following pages live, and one approval for all sites

**Live.** The user confirmed that following pages works in their own Firefox (commit 12a1672). No per-site detail was given.

**Change (user's decision).** Firefox's approval is asked once, for all sites, instead of once per site. The check on every follow stays.

**Real headless Firefox, local made-up pages, throwaway profiles** (copies of .claude/stash/follow-files/, adapted):

- The first + asks once, for all sites: "Access your data for all websites". Then Added.
- A + on another site shows no button, asks nothing, and is Added.
- The permission stays after unfollowing everything, after a failed check, after the barefeed tab is closed and after the add-on is reloaded midway.
- A one-site permission from the old code still works after the update, with no question. A new site asks once.
- The same main script fails 7 checks on the old code.

Confirmed live by the user on 2026-12-26 (commit d437576).

## 2026-12-26: Bluesky refused by the check behind +

**Seen.** The user got "Not added. The reading was not good enough: posts missing text." for https://bsky.app/.

**Cause, proven signed out** (real headless Firefox): the feed holds posts that are a picture and nothing else. The reader read them correctly. The quality floor counted each as a post with no text: 3 of 24 posts, so 87.5% had text against a floor of 90%. **Signed in it is inferred, not checked.**

**Second fault, on profile pages.** The check read as soon as the page reported it was loaded, before the list had filled in. It read the side list instead (10 items with no link) and never read again, because it had found posts. A profile that reads well in front (60 posts) was refused with "posts missing links".

**Fix 1** (`ext/lib/extract/quality.mjs`): a post has content when it has a text or a picture/video; at least 90% must have content, and at least half must have a text. The second rule keeps catching a reader that misses the text and finds only the thumbnails.

**Fix 2** (`ext/lib/follow/check.mjs`): the check reads again, within the same waits as before, while the reading is not good enough, not only while it has no posts. Lost pictures still go straight to the own window.

**Results.** Real headless Firefox with the built add-on, signed out:

| Page | Result | Time |
|---|---|---|
| bsky.app | + on, Added, hidden tab | 17.5 s |
| Bluesky profile of a news organisation | + on, Added, hidden tab | 25.6 s |
| Bluesky profile behind a sign-in gate | + off; the check says Not added, "posts missing links" | 71.4 s |

Saved pages (network off): 69 read with the old and the new quality rule, no verdict changes; 50 pass under both. One more saved page gave no output.

A local page that shows a side list first and the real list 8 s later: Added in the hidden tab (13.9 s); the old code refuses it.

**Limits.**

- A page where the reader misses the text of up to half the posts, and finds their pictures, now passes.
- A feed where more than half the posts are picture-only is still refused.
- A page that is really bad now takes the full wait before Not added: about a minute.
- A single article opened by the check is also read again until the wait ends.
- Pressing the barefeed button before a slow page has drawn its posts still says "barefeed could not read this page" (seen on Bluesky home in headless Firefox on a busy machine: posts appeared after about 13 s). Close and press again.

Confirmed live by the user on 2026-12-26 (commit fffc9c6), no per-page detail given.

## 2026-12-26: sample newspaper (poc/paper)

**Question (go/no-go).** Can mechanical rules place stories of any length without holes or lost text? **Go.** The user approved the look on 2026-12-27.

**Limits, set beforehand.** Blank at most 10% on every page but the last; page height at most 2.1 screens; compose at most 5 s.

**Results.** Four story sets and a 3-page limit all pass in headless Firefox and Chromium. Blank at most 5.4% before the last page in Firefox; the last page is 11 to 60% blank. Height 1.99 screens. Compose 0.3 to 1.6 s in Firefox in the last run.

**Faults found.**
- About 40 posts and a few articles filled only about 3 pages; 6 pages took 49 posts and 16 articles.
- Posts run out around page 4.
- Firefox and Chromium break lines differently, so an edition must be composed in the browser that shows it.

**Not verified.** Browser zoom, touch, real stories (all were invented).

## 2026-12-27: storing newspapers built (ext/lib/paper/store.mjs)

**Choice.** `storage.local`, not IndexedDB: one `set()` of paper, list and printed stories is one transaction (Firefox 162, `ExtensionStorageIDB.set` aborts on the first failed put), no new permission, same fake in tests as the counts. Raw IndexedDB was faster but the difference does not matter next to a build of minutes.

**Measured** (headless Firefox 162, fresh profile, invented text, medians of 5; machine under load). 6 pages (65 stories): 133 kB as JSON, save 38 ms, list 1 ms, read 3 ms. 50 pages (541 stories): 1.11 MB, save 228 ms, read 32 ms. With the printed list full (100,000 hashes): save 529 ms and 698 ms, lookup of one paper's stories 118 to 138 ms. Raw IndexedDB put/read: 2/3 ms and 16/15 ms.

**Not measured.** Picture files (only addresses are stored). The real `storage.local` limit. Chrome.

## 2026-12-27: test paper from real pages (newspaper go/no-go step 1)

**Question (go/no-go).** Can the followed pages, read by barefeed itself, fill a paper that looks like the approved sample? **Go.** The user's verdict: "looks great".

**The user's run, signed in** (live Firefox, a throwaway generator): 206.6 s, 6 pages, 109 posts, 5 articles, 30 tabs, blank share per page 1.4 / 0 / 1.1 / 3.1 / 0.7 / 10.2 %, no source failed. Posts by source: X 30, two Reddit pages 33 and 5, dev.to 19, Bluesky 42, Hacker News 30, Lemmy 40.

**Found.** 11 of 18 dev.to articles were over the test's 7,500 character limit (the built newspaper prints articles in full). The 5 "posts" were comments, most likely from a followed single Reddit post; that led to the fix that a single post's page shows the post, never its comments.

## 2026-12-27: the newspaper built (ext/lib/paper, ext/paper)

**Measured** in headless Firefox 162 with a fresh profile. Invented sites unless said; the machine is shared, so times vary.

| Run | Result |
|---|---|
| 6 pages, 5 followed pages (one blank) | 92 to 124 s; 6 pages, 126 posts, 6 articles; no page over 1.8 % blank; at most 3 of barefeed's tabs |
| Dashboard closed, slow sites | 211 s, background running at all 20 samples, 12 of 12 pages |
| Add-on reloaded midway | no tab left, nothing half stored, said as not finished |
| 50 pages asked, 6 followed pages | 158 s; 42 pages, 483 posts, 37 articles, 0.59 MB as JSON; a page turn 10 to 21 ms; longest wait without the bar moving 24 s; worst page 19.9 % blank |
| Public, signed out: BBC, Hacker News, Bluesky, Ars Technica | 118 s; 6 pages, 100 posts, 4 articles; blank 1 / 0.5 / 2.8 / 0.3 / 1.6 / 9.9 %; no source failed |
| Public, signed out: NPR, Mastodon explore, The Guardian, DEV | 158 s; 4 of 6 pages, 34 posts, 1 article; blank 7.5 / 23.1 / 12.2 / 40.9 %; NPR ("posts merged together") and Mastodon (1 post) failed |

**The background survives** a run: a background page stops after about 30 s without events, also with only `storage.local` writes; `runtime.getPlatformInfo()` every 10 s keeps it.

**Layout in the background page** measures as a visible page does: 600 paragraphs and headlines, no difference at normal and HiDPI scale, at most 0.02 px in all at 1.25 and 1.33 zoom.

**Found and open.**
- **A feed that loads as it is scrolled stops early in a hidden tab**, which is not drawn. The same invented feed: hidden tab 30 to 70 posts, then "nothing new"; front tab 30 to 200 in 5 s. This is why 50 pages came out as 42: every such feed stopped at 90 posts. It limits how far a second paper of the day can go. Loading further down in a window would take the focus; not done.
- **Few, tall posts leave holes** when nothing else is to be had. Holes that more stories can fill are closed (see "a page is tried before it is kept" below).
- DEV's posts loaded further down come as one block of several cards' dates and tags; The Guardian's front reads as whole sections. Both are the page reader's.
- Discussion links by the post's age (the DOM route): on 64 saved pages, 1559 posts, one link added (a post's permalink), none removed or changed.

## 2026-12-27: list or article on news pages (ledger: narrow window, slider, topic page, grouped sections)

Causes, measured (saved pages at 1600, 1100 and 800 px; synthetic pages):

- Narrow window (The Verge): below about 1200 px the long stream sits in a closed tab (`display: none`). The list readers see only what shows (6 top stories), Readability reads hidden text too (6812 of its 11443 characters were in the closed tab), so the "page says nothing" test took the short list next to the long "text" and called the page one article. The finder's scores had no part in it.
- Slider: a candidate's area counted slides outside the slider's frame.
- Topic page (Medium, saved copy): not the same cause. It holds no story previews, only topic descriptions and "Couldn't load stories" notices, with no links. Left as it is.
- Grouped sections (tagesschau): not the same cause. Its items are whole teaser groups and `split()` only opens items at least twice the lower-quartile length. Left as it is.

Rules changed:

- `articleBeats`, "page says nothing" branch: the text is weighed by the paragraphs the page shows (only those found solely under `display: none` are left out). The `og:type` / one-`<article>` branch and what the article card holds are unchanged.
- Finder score: was all items x area of all items; now items in view sideways x their visible area (cut at the page's left edge and at ancestors that clip or scroll their width; an item counts when at least half of what would fit shows). Height is not cut.

Effect on 80 saved pages at three widths (sealed set not opened): changed readings are The Verge at 1100 and 800 px (article to a list of 5 posts) and the saved Blogger capture, which is a browser error page (article to "Can't read this page cleanly"; 170 of its 527 characters show). No other page changed kind, count, merged count, check or post order. No saved page holds the slider case, so it rests on synthetic pages; the live Hackaday front page also keeps its real list in an `<aside>`, which the finder skips, so this change alone does not fix that page.

## 2026-12-27: reading faults closed before publishing (ledger 3, 7, 9, 10, 14, 22, 24, 26)

- **Firefox content scripts refuse `subarray()` and `slice()` on a byte view of fetched data** ("Permission denied to access property constructor"). Chromium allows both. The feed decoder that came in after 0.1.0 (133c93a, fixed before 1.0.0) used `subarray()`, so a feed whose headers named no charset could not be read in Firefox. Fetched bytes are now read through a view made with an explicit length; a guard test rules `subarray` out. Probed in headless Firefox 162 and working: attribute names, assigned slot nodes, DOM lists and collections, `searchParams` walked directly, headers, mutation records, `setHTML` options, abort signals, JSON arrays.
- **A post's own link**: this site (and its subdomains) first; another site's post-like address only when it is the headline, or, with no headline, stands on its own line. The first version of the rule treated a subdomain as another site and sent 10 Slashdot links to their comments.
- **The route rule counts a labelled post's headline link as its link.** Without it, removing a wrong outside link could leave a labelled feed counted as empty while the other finder read nothing. No post changed on 71 saved pages.
- **Activity headers**: "boosted", "follows", "likes this" after a name count only when the line is a link or the name stood before it; every named header on the saved social pages is one. An unlinked one-piece "Name likes this" would now be kept as a post.
- **Weak single card (ledger 1): no warning added.** On 16 saved single cards no paragraph appears three times or more, except 3% of one large page; "mostly short pieces" does not separate (a saved Reddit post has 37%). The only page showing the fault is in the sealed set, so no sign could be shown to catch it.
- **Saved pages** (71, sealed sites left out): 29 posts changed by the eight fixes, all judged right: 25 titles that were missing from the text, 4 project cards linking the project instead of its owner.
- **Left**: in post cards a newline between two coloured words becomes a space, and one element per line makes one box per line; plain-link titles under 20 characters or of one word are still missed; on the labelled route a card with no post link still links its author.

## 2026-12-27: a page is tried before it is kept (ext/lib/paper)

The runner gathered stories until their total area looked like a page, then set it whatever hole resulted. Now `layout.page()` sets a trial and keeps it only when it falls short by at most 2 % of the sheet (blank, plus the posts it lacked where articles took more than their share), or when 12 more stories have not made the best trial better by 0.5 %. Otherwise it answers "give more". `enough()`, `stock()` and their area rules are gone. A trial changes nothing that the next one reads.

**The end of a paper.** When nothing more is coming, the last pages that would be over 10 % blank are left off and their stories stay unprinted for the next paper; never the first page, nor one an article runs on into. Only trailing pages: a page over 10 % with good pages after it stays, so that a paper is still only shorter when there is no more.

**What bounds the cost.** A page takes at most 17 stories past its last improvement (12, plus the rest of a batch of 6). A story already read costs no load. Reading further down a followed page stays at 4 steps per page per paper, and an article is opened only while the pages left have room for it.

**Measured** with the real runner and layout over invented followed pages (headless Chromium, two seeds; blank is per page, before -> after).

| Stories | Blank before | Blank after |
|---|---|---|
| Mixed or short posts | 0 to 0.8 % | 0 to 1.4 % |
| Tall posts, small ones further down | up to 21.5 % | up to 1.4 % |
| Posts, articles and tall posts | up to 23.7 % | up to 1.4 % |
| Two sources of articles only | up to 19.1 % | up to 8.8 % |
| One long article and posts | up to 14.8 % (last page) | up to 1.9 % |
| One source tall posts, one with only 12 small | up to 25.1 % | up to 12.5 % |
| Tall posts only | up to 29 % | up to 29 % |

**Real headless Firefox** (before -> after).

| Run | Blank per page | Time |
|---|---|---|
| `full`, 6 pages, invented sites | 0.4 0.3 1.8 0 1.7 1 -> 0.8 0.7 1.8 0 2.5 1.5 | 103 -> 95 s |
| `big`, 50 pages asked (run before the end rule) | 43 pages, worst 22.2 % -> 42 pages, worst 19.9 % | 222 -> 201 s |
| Public BBC, Hacker News, Bluesky, Ars Technica (run before the end rule) | 1 0.5 2.8 0.3 1.6 9.9 -> 0 0.8 1.7 0.7 1.1 1.9 | 118 -> 191 s |
| Public NPR, Mastodon, The Guardian, DEV | 4 pages, up to 40.9 % -> 6 pages, 0.5 1.6 1.2 1.4 1.5 0.8 | 158 -> 376 s |

`big` runs out of posts near page 23 (the feeds stop early in a hidden tab), so its holes are on pages of articles alone, old and new alike. The public "before" runs were earlier in the day and the sites gave different amounts, so the public times do not compare. Layout time over 50 invented pages: 1.4 to 2.9 s before, 1.6 to 3.0 s after (218 trials instead of 50), on a loaded machine.

2 % and 12 were chosen by measuring: taking any page under 10 % left pages at 6 to 10 % where about 1 % could be had, and a patience of 6 left pages at 11 and 25 % that 12 fills.

**Tried and dropped:** accepting 10 % blank whenever the next story needed a page load. It saved about 5 % of loads (synthetic reads further down 89 -> 84, article tabs 123 -> 118; `full` 20 -> 14 and 25 -> 24; `big` 19 -> 18) and left visible holes (up to 9.3 % invented, 7.6 % public).

**What becomes of an article tab** (`full`, 25 tabs; public DEV run, 21): printed 14 and 7; the page read as a list, not one article, 0 and 10; read and still waiting when the paper ended 5 and 1; longer than the paper or the pages left 2 and 3; a probe whose story never came up (second and third paper of the day) 4 and 0. Left as it is: no rule in the runner can tell these before opening without losing printed articles. The list readings are the page reader's.

**Still open.**
- Stories that do not fit still leave holes on pages before the end once nothing else is to be had.
- Where a page cannot be made good, up to about 12 stories a page are taken and wait for later pages; at the paper's end they are unprinted and stay for the next one.

## 2026-12-27: articles read as a bare post or as a list (DEV)

Measured signed out in headless Firefox at 1600 px: 12 DEV articles and 6 Guardian pages from their front pages. DEV: 4 read as an article, 6 as a "post" of 80 to 140 characters, 2 as a list. The Guardian: 5 of 5 articles read as articles (the sixth page was a section front, rightly a list). The newspaper counts only an article, so a bare post is not printed either.

Causes:

- Bare post (6): `readThread` gave up Readability's article when any one paragraph of it was found inside any reply's text. A word, or a list item or line of 1 to 22 characters, of the article's own is in some reply of a long thread. The post card it fell back to was the box around the page's link to itself.
- List (1): embedded files are `<article>` elements inside the article; 18 of them tripped "3 or more `<article>` is a feed".
- List (1): a declared article of 1253 characters is under the 1500 that "long" asks, and its own bullet points read as 13 posts. The saved copy of this page reads as an article even before the change, so only the live run and the synthetic test show it.

Rules changed:

- A paragraph shorter than `REPLY_MIN` (30) is no sign of a reply, as a shorter marked element already is no comment.
- The feed guard counts `<article>` elements that are not inside another one.
- A page that says article both ways (`og:type` and the text in one `<article>`) needs `minShort` (500) characters, not `minChars`.

Guard: all saved development pages (sealed set not opened) plus the 18 pages above, 117 pages at 1600 and 1100 px. The only changed readings are 7 of the DEV pages (6 post to article, 1 list of 18 to article); no other page changed kind, count, text length or check.

Left: a reply that quotes a sentence of 30 characters or more of the article still sends a thread with comment marks to the post card (not seen on these pages).

## 2026-12-28: what makes two posts the same story (ext/lib/paper/store.mjs)

A post matches an earlier one by its address or by its words. An `#anchor` is part of the address (the entries of a changelog or live blog), except `#comment(s)`, `#replies`, `#respond`, `#disqus_thread` and `#top`. With an address, all the words count; with none, only the first 120 letters and digits, because further down stand ages and counts (9 of 15 saved Stack Overflow posts with no address of their own). Still wrong: identical full text (or, with no address, an identical start) makes two stories one; one story at two addresses with differently cut excerpts, or with and without an address, or at another anchor with other words, is printed twice.

## 2026-12-28: several stories in one card on news fronts

- **Cause.** The DOM-shape finder's `split()` only looked at items at least twice as long as a typical one, only when at least 10% of the list looked compound, and cut at "one link target" boxes. Packages of stories on a front (a featured area, a teaser group) are often no longer than that, or too rare to pass the share. The check counts stories by their headlines, so it saw merged cards that the finder never tried to cut.
- **Rule.** An item with two or more headlines that link to different addresses is cut at the highest boxes holding one of them each, with no length or share test. It stays whole where a headline lies bare beside other things, in it or in a box below (a running text), where it is an `<article>` with a headline of its own, or where only one box holds a headline of the highest rank. A post with words of its own beside the stories it shows stays whole too. The length guess stays for items without such headlines. Finder and check now take "headline" from one definition (`page-fields.mjs`).
- **Saved pages** (42 without the sealed and held-out sets; 2 give no output before and after): 36 identical. Merged cards before and after: SMH 6 of 23 to 0 of 49, tagesschau 8 of 39 to 0 of 60, XenForo index 2 of 101 to 0 of 76 (one card per forum). NPR's front, saved signed out: 5 of 39 to 1 of 51. An AP figure given here before (7 of 8 to 1 of 80) could not be reproduced: the saved AP front reads as 30 cards, none merged, at 1280 and 1600 px, both just before the rule and with it.
- **Live, signed out.** NPR: 53 cards, 1 merged, in headless Chromium and Firefox (old code the same day: 39 cards, 5 merged, check passed at 13% of a 15% limit, so the refusal depends on the day's page). tagesschau and Ars Technica: 20 cards, none merged.
- **Still wrong.** A module whose section name is a bare linked heading above its stories stays one card (NPR, one card). Where the same story shows twice on a page (a headline list, then a teaser with text), the first is kept, so tagesschau loses two teaser texts it showed inside merged cards. Tiles with headings under 20 characters beside cut stories are not shown (tagesschau's programme list).
- **Not fixed: a section heading or a crosspost counted as a second story.** A bare unlinked heading under a linked title looks the same as an unlinked second headline, and a crosspost's linked title the same as a related story in the card. No general rule by structure was found; an `<article>` around a post already excuses its section headings.

## 2026-12-28: counter words, time lines with notes, short project names (ext/lib/extract)

- **A counter's label** is told by its number: a line, and now also a link outside running text (see below), whose whole visible text is a number and a counter word goes as a whole, even when a button-like link sets the two on lines of their own. A counter word with no number beside it stays (not known to be a label). The word list did not grow.
- **A time line** may end in "ago by <one name>", a reading time ("min lezen", "leestijd", "read more"), a star or an edit note ("(edited)", "- updated"). Any other words after it make it a sentence and it stays.
- **A project name of one to three letters** was too short to count as a title, so the card linked the owner. A link that reads exactly as its address, under the chosen bare name, now takes the link (narrowed below).
- Saved development pages (sealed and held-out not opened; 41 of 43 read, two time out or give nothing before and after): 13 lone "comments" lines gone from the saved DEV preview, two "upvotes comments" lines lost their second word on a saved Reddit page, no other line or link changed. No saved page holds the new time forms; they rest on invented text. Live signed-out Codeberg explore page: 19 of 20 cards link the project.
- Still wrong: a card with no heading can take a longer link written in its description (1 of 20 on live Codeberg); the labelled route's one-line-per-leaf fallback still keeps "reactions" and "comments"; DEV was not loaded live (it is on the held-out list).

## 2026-12-28: two wrong messages and three risks of the newspaper, before the first release

**Fixed.** (1) Generate in a private window said a paper might already be printing; the Dashboard now says that none is made from a private window, and no longer stores the chosen page count there. (2) A post of many short lines passes `POST_MAX` and was still taller than any column: it was never placed, and alone it gave "an earlier paper has printed everything". The layout now takes lines off its end until it fits a column it can be placed in (see below), ends it in "…" and keeps its link line. (3) With storage failing, the Dashboard stayed on "Printing" for good (seen on a real full disk), or showed nothing, and a failed Delete was silent. The Dashboard now asks the runner for its state instead of reading the stored copy, `start()` answers only once the run is told, and Delete says when it could not be stored.

**Four faults in the above, fixed** (invented pages and stories).

- **Link under a story.** A bare one-segment address is taken for a place, and a link under it preferred, only when its links read as that address. A headline with `/…/comments` or `/…/print` under it stays the link. Still wrong: an owner shown by a display name keeps the card's link; a one-word title that is its own address can lose to a link named `amp` or `print`.
- **Link previews.** A cut that would leave out words of the post's own (outside links, in a paragraph or 20 characters or more, in a part with no heading) is not made, and no cut is guessed for that card. Still wrong: a shorter line in no paragraph is lost; a section label or intro with no heading beside a package keeps it merged; a post with previews that have no heading elements still depends on the length guess. SMH, tagesschau, XenForo, NPR and Codeberg saved pages: same cards, links and text as before.
- **Counters in a sentence.** A counter link is part of its line when the line has other words: in a paragraph, quote, list item or heading any, elsewhere 20 characters or more.
- **Tall posts.** In a paper of two or more pages a post is cut only past a later page's column (1304 px). Where nothing can go on the first page and no more is coming, it is cut to that column (1146 px). Still so: a tall post alone on a last page that is mostly blank is left off with that page and waits for a later paper.

**Firefox killed midway** (Developer Edition 163 with the unsigned add-on installed for good, a throwaway profile with session restore on, `kill -9`, three runs; release Firefox refuses an unsigned install). barefeed's background tab and own window come back with their mute and its reason; the start-up sweep closed them in all three, left the user's tabs (one muted by hand) and the run read as interrupted; a new Generate finished. With the sweep switched off both came back, so the run can fail. Not covered: a kill between opening a tab and muting it, and a session so large that tabs are restored after the background has started.

**Storage full** (throwaway profile on a small tmpfs of its own, filled to the last byte). Nothing stored before was lost or half written, + said it could not be saved, and with room again Generate and Delete worked. Unfollow and Clear still fail without a word (what they would remove stays on screen).

**50 pages** (headless Firefox 162; the machine is shared).

| Run | Result |
|---|---|
| 16 invented followed pages, everything already in the page | 50 of 50 pages in 2.6 min; 899 posts, 38 articles; memory of all Firefox processes 1.2 GB before, 1.8 GB peak; paper 0.73 MB as JSON; opens in 0.6 s, page turn 47 ms |
| 12 public sites, signed out | 50 of 50 pages in 22.5 min; 807 posts, 31 articles; memory 1.2 GB before, 3.6 GB peak; paper 0.78 MB as JSON; opens in 0.4 s, page turn 87 ms; worst page 33 % blank; DW and LWN not read, Mastodon and Phoronix not further down |

Seven kept papers of this size are about 5.5 MB as JSON (11 MB was the whole extension storage folder on disk after the public run, 2.3 MB after the invented one). "Up to 50" holds as a ceiling when the followed pages have enough new stories; it is not a promise for a few pages or a second paper the same day.

## 2026-12-29 — Close and Esc getting stuck

Five causes, all reproduced with real keys and clicks in headless Firefox on saved or invented pages. (1) The reading ran as long unbroken stretches, so a key or click waited for them (seconds on the saved development pages). (2) Closing had two owners: a page that stopped the Esc key press left the browser to hide the dialog while the run went on reading and scrolling. (3) A page that stopped the click killed the Close button. (4) A frame of another site that took the keyboard was often not noticed. (5) A page dialog inside a shadow root covered Close unnoticed. **Design now:** one `close()`, reached from the button, Esc, a second press and the dialog's own `close` event; Close is also a `method="dialog"` submit; `scheduler.yield()` between the steps of the first read and of each Load more round; one function keeps the layer on top and the keyboard in it while the tab is in front, run when a page dialog opens and twice a second; where it puts the keyboard itself, that is the dialog, never a button (it replaced the `toggle` and window `blur` listeners; the timer alone failed against a page that re-opens its own dialog). **What can still go wrong:** the longest single step still blocks (Readability, the tree reader, one read in a Load more round); the page can change between steps; a page that cancels and stops the click together kills the Close button (Esc still works), and one that cancels and stops the Esc press at once kills Esc (Close still works); a dialog inside a shadow root that re-opens every 300 ms leaves Close clicks dead (Esc works); with text selected in the layer, a frame that takes the keyboard keeps it, so the first Esc does nothing (a click on Close works); a frame's theft is put right within half a second, not at once.

**Checked.** Keyboard tests with real keys: in the old code Space closed the layer after it took the top again over a page dialog, and did not scroll the layer after Load more or after a frame's theft; with the keyboard on the dialog all four new tests pass. Delay from press to gone, old against new, saved pages, headless Firefox 162, one browser at a time, 5 Esc and 5 clicks per page, ms, median (worst): reddit Esc 120 (425) to 113 (203), click 130 (431) to 131 (136); youtube Esc 39 (575) to 60 (210), click 50 (474) to 64 (140); tagesschau Esc 863 (1513) to 41 (427), click 833 (1728) to 151 (1302); apnews Esc 1651 (2278) to 283 (534), click 1542 (2526) to 241 (1081); smh Esc 673 (1375) to 107 (777), click 634 (1719) to 272 (1158). Every press closed the layer in both. The longest single unbroken step is unchanged (up to about 3.1 s on apnews), so an unlucky press can still wait for it. Full suite: 499 tests, 496 pass, 3 skipped (saved samples missing), 0 fail.

**Corrected the same day.** Until this fix the plain opening still put the keyboard on Close, so Space or Enter pressed right after opening closed the layer, and the four tests above did not cover it. It now opens on the dialog, by an explicit focus: headless Chromium ignores `autofocus` on the dialog itself. The dialog is named "barefeed" for screen readers (not tried with one).

**Counter links in a sentence, measured.** The rule that keeps a counter link beside other words (rich.mjs, `running`) changes no card on the saved pages: 53 pages with cards, 1,932 cards, old against new, 0 differ; sealed and held-out pages left out. On invented lines it also keeps a count beside a meta line ("Posted under Local News 42 comments"). Seven simple rules tried on 11 invented lines (words on both sides, words after, at least 2, 3, 4 or 5 words, 20 characters) each got at least 2 wrong, so none was chosen; it waits for a real case. Limits: mostly list pages, one saved run per signed-in site, headless Chromium, no Load more.

## 2026-12-29: Chrome trial (go/no-go, not the port)

Source: poc/chrome-tabs (branch `chrome`, uncommitted); scripts, logs and results in ~/.cache/barefeed-work/chrome-trial/.

**Questions.** Q1: do a background tab and a window of its own give as many posts as a front tab in Chrome, read by the real reader? Q2: can a long newspaper run finish with no barefeed page open, with the run in an offscreen document and the service worker doing tabs and scripts?

**Pass marks, fixed before the runs.** Q1: two public runs; in each, at least 4 of 5 sites reach 80% of the front count, and at least 4 of 5 sites give full text on at least 2 of 3 articles; background tab and own window judged apart. Q2: (a) a run of 12 minutes or more with idle gaps over 60 s finishes with every step logged; (b) the real layout composes a page in the offscreen document; (c) see whether the run goes on when the service worker is stopped.

**Method.** Chromium 159.0.8154.112 (Fedora), headed, on a virtual KWin screen, fresh temporary profile, extension loaded with `--load-extension`, driven over the DevTools protocol. Five public sites signed out; everything else on invented local pages. Q1 opener adapted from the Firefox tab test; own window as ext/lib/follow/check.mjs opens it (front window size, focus given back). Q2 ran the real check.mjs, run.mjs, story, choose, layout and store code, with a stand-in for `browser` that asks the service worker. The timed runs ran at normal priority on a shared machine (load about 1 at the start of the first). Another session used about 4.5 cores around 22:42-22:46, so timings of the two repeated-stop runs and the first reader check are disturbed; they were not rerun, as no pass mark rests on their timing. The last two short background checks ran at nice -n 19.

**Q1 results** (front / background / own window; articles background, window):

| Site | Run 1 | Run 2 | Articles, each run |
|---|---|---|---|
| npr | 54 / 54 / 54 | 54 / 54 / 54 | 3/3, 3/3 |
| theverge | 27 / 27 / 27 | 27 / 27 / 27 | 2/3, 2/3 |
| bbc | 7 / 7 / 7 | 7 / 7 / 7 | 2/3, 2/3 |
| hackaday | 7 / 7 / 7 | 7 / 7 / 7 | 2/3, 2/3 |
| dev.to | 46 / 46 / 46 | 31 / 30 / 45 | 3/3, 3/3 |

- **Pass, background tab and own window**, on these public pages: 5 of 5 sites in both runs. 45 tabs opened and 45 closed each run.
- A 25 ms wait took about 1000 ms in every background tab; in front tabs and own windows usually 25 ms (up to some hundreds on a heavy page with 3 windows open). A background read took about 24-36 s, a visible one about 5-25 s.
- In a background tab nothing is drawn and the on-screen watcher never fires. On a local list that loads more only when its end comes on screen, the background tab got 12 posts, a visible page 26 or 40. The public pages did not need that kind of loading, so **this pass says little about endless feeds**.
- The failed articles were the same addresses' results in both ways and both runs, so the way of opening is not the cause. What those links lead to was not inspected.

**Q2 results. Pass: (a), (b), (c) with a condition.**

- (a) 14 minutes, ten 75 s idle gaps (each measured at 75 s), then a whole newspaper (6 pages, 52 posts, 5 articles) from invented pages; no barefeed page open. Chrome stopped the idle worker and woke it again: 10 restarts. No request was lost; every step was logged.
- (b) The real layout composed in the offscreen document: nameplate font loaded, 2 pages, 61 pieces, none with zero height, the same numbers as in an ordinary tab. The offscreen document reported "visible" and its 25 ms waits took 25 ms.
- (c) Worker stopped by the test. 7 stops, no retry: 2 requests lost, one page load failed and was taken the other way, the paper finished. 7 stops with retry: no request happened to be in flight, so this showed nothing about retry. Added afterwards, a stop every 0.4 s: without retry 87 stops, 30 lost requests, the run failed and left 3 tabs open; with retry 124 stops, 47 lost and resent, the paper finished but 2 tabs were left open. **The run goes on if lost requests are sent again; a port also needs to find and close its leftover tabs.**

**Facts for a port** (measured in Chromium 159; oldest version with all of them: unknown, not readable from local data):

- `browser` namespace, returning a promise from a message listener, Element.setHTML, URL.parse, AbortSignal.any, OffscreenCanvas: all there.
- `pageAction` is not there. ext/bg.js calls `browser.pageAction.onClicked` at the top level, so its background does not start; with the two pageAction lines removed (in a copy) it starts and answers.
- `background.scripts`: the unchanged folder loads with no reported error but no background runs. It needs `background.service_worker` (type module).
- barefeed.js on three local pages (list, list with a next page, article): no errors; the layer opened, Load more and the fetched next page worked.
- The newspaper needs a DOM, so it cannot run in the service worker. Functions cannot travel in a message, so check.mjs's four in-tab functions must be reachable by name in the worker (or the checker must live there).
- The follow check would accept a background tab that gives fewer posts than a visible page, as long as it passes the floor.

**Not shown.** Reddit, X and YouTube (only the user may run them, signed in; they decide too). Windows or macOS, where a covered window may count as hidden. A minimised window. The user's own desktop. Other Chrome versions or Google Chrome. Runs of hours, sleep, low memory, discarded tabs, no browser window at all. The popup, Dashboard, paper page and follow page were not tried.

### The user's own runs, signed in (Chromium 159, real desktop, 2026-12-29)

- Two runs by hand: the "public" list once (484 s, 47 tabs opened, 47 closed) and the "mine" list once (113 s, 10 opened, 10 closed). The planned second run of "mine" was not done.

**Mine**, posts, 25 asked for:

| Site | Front | Background tab | Own window |
|---|---|---|---|
| Reddit | 28 | 3 | 28 |
| X | 5 | 4 | 27 |
| YouTube | 0 | 0 | 41 |

- Reddit's background tab and own window gave 11% and 100% of its front count.
- The front counts of X and YouTube are not a fair yardstick: in those two front reads the page said "visible" but was not drawn (no animation frame, on-screen watcher did not fire); an earlier X front read was hidden part way (8 posts). Why they were not drawn is not known. So "at least 80% of front" is met by Reddit's own window, and cannot be judged properly for X and YouTube. What can be said: the own window reached the 25 posts asked for on all three, and was drawn in all three.
- The background tab failed on all three (3, 4 and 0 posts). It was hidden, not drawn, and its 25 ms waits took about 1000 ms.

**Public**, posts; articles in full were the same for background tab and own window:

| Site | Front | Background tab | Own window | Articles |
|---|---|---|---|---|
| npr | 56 (not valid: hidden) | 56 | 56 | 3/3 |
| theverge | 29 | 27 | 27 | 2/3 |
| bbc | 7 | 7 | 7 | 1/3 |
| hackaday | 7 | 7 | 7 | 2/3 |
| dev.to | 46 | 46 | 46 | 3/3 |

- The other session's tests were using the processor during part of this time.

**Reading of it: go, with the own window for feeds that load as you scroll.** Consequence for the port: the check's floor is 4 posts (`FLOOR.minPosts`, ext/lib/extract/quality.mjs), so a background tab with 3 posts would be refused by it, but X's 4 would pass that floor although 25 were asked for. So in Chrome a tab that was not drawn and came up short of what was asked must be read again in an own window.

## 2026-12-29: Chrome port, part 1 (reading a page)

- **Lowest version: Chrome 148.** It is the first with the `browser` namespace and with a promise returned from a `runtime.onMessage` listener (developer.chrome.com/docs/extensions/develop/concepts/browser-namespace; browser-compat-data 8.1.14, `webextensions.api.runtime.onMessage.return_promise`: 148, without the restriction on extensions with a DevTools page from 152). A one-line `browser` alias would not lower it, because of the listener. The rest the reader and background use is older (browser-compat-data): `Element.setHTML` and `Sanitizer` 146, `scheduler.yield` 129, `URL.parse` 126, `checkVisibility` `opacityProperty` 121, `AbortSignal.any` 116. Only 159 has been run.
- Chrome's copy of the extension is `dist/chrome/`, written by `pack.mjs`; only its manifest differs.
- **Driving it in tests:** headless Chromium 159 loads the folder with the DevTools `Extensions.loadUnpacked` and presses the toolbar button with `Extensions.triggerAction` (over `--remote-debugging-pipe`, with `--enable-unsafe-extension-debugging`), which grants activeTab as a click does. A key sent over DevTools does not reliably reach a command there: it did once after a popup had been opened on the tab and did not without one; why is not known. The test fires the command's event in the background instead, so a real Alt+Shift+U press is checked by hand.

## 2026-12-30: Chrome port, part 2 (following pages and the Dashboard)

- **The window rule.** In Chrome the check asks the hidden tab, and then the window, for 25 posts (`WANTS[0]`). A good reading that came up short in a tab that got no animation frame is read in a window too, and followed as `window` when the tab had under 80% of the window's posts; if the window reading fails, the tab's stands. "Not drawn" is measured in the page (`requestAnimationFrame` during the reading).
- **Firefox is left out by an option** (`rereadUndrawn`, set in `bg.js` where there is no `pageAction`). In headless Firefox 162 a hidden tab did get a frame and its on-screen watcher fired, but the desktop finding of 2026-12-28 is that a feed stops early in a hidden tab, so headless is no proof either way.
- **Cost, headless Chromium 159, local page of 8 posts:** the hidden-tab stage took 5.3 s asking for 25 against 0.8 s for the whole check asking for 4; with the window the check took 8.9 s. A list that grows as it should took 7.3 s. A real desktop's hidden tab has slower timers, so expect more there; each load of further posts is capped at 15 s.
- **Checked in headless Chromium 159:** the address `+` sends is the tab's also after `pushState`, with `activeTab` only; the Dashboard is opened once and brought to the front; a 65 s check finished with no debugger on the background; with the background stopped midway the Follow page says barefeed was restarted, and the check's tab stays until the next event starts the background, then is closed; our muted tabs carry our id; a private window stored nothing and offered no `+`. Focus going back after an own window cannot be judged headless (every window reports focused).
- **Headless Firefox, against the released 1.0.0:** three invented lists (8, 40, and one that grows on screen) were followed as `tab` by both.

## 2026-12-30: Chrome port, part 3 (the newspaper) and the store zip

- **How it is made.** The runner, the layout and the picture look (`lib/paper/`, unchanged but for `isWhole` moving to `story.mjs`) run in an offscreen document (`paper/press.html`). The background keeps the checker, the store, `storage`, `windows`, `permissions` and the note on a followed page, and answers one table of names to that page only (`lib/paper/press.mjs`). Reason given to Chrome: `BLOBS` (no listed reason is about measuring text). `runtime.getContexts` tells whether the document is there; `offscreen.hasDocument` needs Chrome 150.
- **A stopped background.** A request with no answer is sent again, up to 6 times, 0.5 s apart; a save only while the next Vol. has not moved. In the test that stops the background during visits and after the save, 5 stops left 3 requests unanswered, and one paper was stored. While the document exists a starting background sweeps nothing and marks nothing; after a run it sweeps once (not while a check behind `+` runs) and closes the document.
- **Long run, headless Chromium 159**, slow local pages, no barefeed page open and no debugger on the background: 892 s, finished, 10 of 34 pages (11 articles, 109 posts). The browser's target list showed the background's worker going twice in the first minute and never after; why is not known. The followed page read all 70 headlines; why the paper stopped at 10 pages is below.
- **Why that paper had 10 pages** (the real layout and runner, the same invented stories): 30 pages were set; the posts ran out on page 9, the pages after held articles alone, all of one length, each 16 to 19% blank, and `finish()` left off the whole tail back to page 10, which an article runs on into: 40 articles unprinted, left for the next paper. The last page was level (1.5%) but had been judged thin before it was levelled, which starts the cascade. Mixed article lengths (1.8k to 16k characters), same sources: 28 pages, nothing left out, because the last page was not thin. So it is all or nothing on the last pages. Invented mostly-news readers (three pages of 30 headlines, mixed lengths, six orders): at the default 6 pages, 3 orders came out at 4, 2 and 3 pages with 6, 21 and 8 stories left out; with a 25-post feed beside two news pages all six were full; at 12 and 20 pages the shortfall was almost all stories running out. The paper then says barefeed "could not get more", which is not so when stories were left out. In a throwaway copy with the limit at 25% blank instead of 10%, the 10-page case set 39 of 50 with nothing left out and the three 6-page cases set 6, 5 and 6; pages with such holes then stay, against the decision that trailing pages over 10% blank are left off. `layout.mjs`, `pieces.mjs`, `choose.mjs`, `store.mjs` and `paper.css` are those of 1.0.0 and `run.mjs` and `story.mjs` differ only in a message and where `isWhole` lives, so Firefox 1.0.0 does the same.
- **Same paper both ways:** the offscreen document and the direct path gave identical pages and stories (Chromium); headless Firefox gave an identical paper from the work copy and from the released 1.0.0.
- **Storage quota.** Chrome's `storage.local` holds 10 MB (10,485,760 bytes; developer.chrome.com/docs/extensions/reference/api/storage). Bytes as Chrome counts them: a full printed list (100,000 hashes) 1.9 MB; a 50-page paper 0.65 to 0.76 MB with articles, 1.04 MB of short posts with pictures, 1.80 MB of very short posts without. Seven of the last and the printed list are 13.8 MiB, so Chrome's manifest asks for `unlimitedStorage`. No warning is listed for it or for `offscreen` (developer.chrome.com/docs/extensions/reference/permissions-list).

## 2026-12-30: long papers, the short-paper line, pack, a hanging test

All on invented local pages; Chromium 159 and Firefox, both headless.

- **A list that showed 50 or more posts at once was never read further down, in both browsers.** The paper asked for 25, then 50; a page already past 50 loads nothing for that, and "nothing more" ended it. Six pages asked, window way, first batch 49: 6 pages; 50: 1 page. Now each step asks for more than the last reading gave.
- **Chrome's hidden tab does not grow.** A further reading there that brings nothing new is taken once in a window (`rereadUndrawn`, as the check's). One followed page, first batch 30: 1 page before, 6 after. Windows with four such pages: 8 for a 6-page paper, 12 for 12 pages, 16 for 30. A page with no more posts costs 1 window in each run that asks it for more.
- **Headless Firefox, first batch 60, 6 pages asked:** followed as `tab`, 1 page and 60 posts in 4.5 and 5.9 s before, 2 pages and 120 in 16.8 and 18.4 s after. Its hidden tab grew once and no further. Followed as `window`: 1 page in 2.7 s before, 3 pages and 192 posts in 11.9 s after.
- **One page gives at most 200 posts when it is read while it scrolls** (`opts.max || 200` in `lib/extract/shape.mjs`: the first 200 items on the page are looked at). Invented page growing to 600: 200; with the number raised to 1000 in a copy: 420 asked for 400. Not changed. A 50-page paper needs about 1,500 short posts, so at least eight such pages.
- **The short-paper line.** Three invented news pages, 6 asked: 3 pages, 8 stories held back, and the line said barefeed "could not get more". It now names the held stories. A second Generate on the same pages printed 2 of the 8 and held 6 again, so the line promises no next paper.
- **`pack.mjs chrome .`, `../ext` or any copy of the source emptied that folder.** A folder counts as pack's own only with a service worker in its manifest as well as the name.
- **The background test that hung under load** had a DevTools call pending on the printing page as it closed; DevTools answers no such call. The test now rejects the calls of a detached session. In about 3,200 product requests with about 390 stops of the background, every `sendMessage` settled.

## 2026-12-30: left-behind counter words and ages; paper lines said twice

Two reading faults, reproduced on saved pages and fixed by structure. (1) A counter set as two pieces lost its number to the line filters and kept its word ("votes" on 50 of 50 tildes cards); an age in whole words ("16 hours ago") stayed in the text although the card head shows the exact time (43 of those cards). Now a counter word goes when it stands alone right after a bare number (never in running text, headings or code, nor in a list item that says more), "votes" joined the one counter-word list, and a written age alone in its element goes only where the post has an exact time. (2) The newspaper printed a post's link host and author name as body lines; a short line equal to either is now left out, unless nothing else of the post would be left. Saved pages before and after (51 with cards, 1,477 cards; sealed, held-out and held-back sets not opened): the layer changed only on tildes (50 cards, lines removed, none added); the paper changed 56 stories (lemmy.world 13, tildes 43). On tildes the paper's existing trailing-label rule now also reaches the source's name and "Article" / "Video" under a headline, which "votes" had shielded. Word-then-number order shows on no card, so nothing was built for it. Still open: two "upvotes" lines on the saved Reddit page (no number before them); lemmy.world and Slashdot lines holding a domain where the paper has no link line. dev.to was not opened (held-out), so its "reactions" / "comments" lines are unchecked.

## Page furniture left in the newspaper (after 0534caf)

Two 12-page papers still carried furniture. Rules, by structure or by the words of the kind of furniture:

- **At the reading** (view and paper): video badges `CC`, `chapters`, `N chapters` (case as shown), "Streamed/Premiered … ago", "Volume N%", "More coverage" joined the engagement list; an article's "Article continues below this ad" lines are left out (filters.mjs, article.mjs).
- **In the paper** (story.mjs): a lone `upvotes`/`downvotes` line (at the reading it would differ from the saved Reddit baseline in `regress.mjs`, which is the user's to change); in an article, a whole paragraph that is a picture credit ("Image source, …", "Name/Agency", "Agency via Getty Images", "Two Words/XYZ", several with ";"), a newsletter ask, a date-changed line, or "More on … from …:" in the second half; a carried link written out over lines of its own ("https://", pieces, "…"); in a post with a link, its own long (60+) paragraph said twice; a story that is only its address's own name (`r/…`) or a short line leading to `/hub|topic|tag|category|section/<name>`.

Measured. Saved list pages (58, 1,932 cards; sealed, held-out, held-back not opened): 10 cards changed, no route or count change; 24 lines gone from cards and paper stories together, all furniture, 4 community-name stories no longer printed. Saved article pages (5): one line gone ("EPA/Shutterstock"). The two papers' stored stories (410): 20 ad-slot lines, 35 credit/closing lines, 30 address lines in 8 stories, 22 badge/counter lines, 1 repeated paragraph, 5 stories no longer printed. No real text lost. The address rule was run on stored lines taken to be links (stored blocks keep none); no saved page holds that X form, so it rests on that and on invented text.

Left open:
- Bare short lines leading to an article address (apnews, 7 in one paper) are real stories under a short link text, not labels: kept.
- "How to reach <name>": one case, and dropping the heading alone would orphan the contact line.
- A credit that is a sentence ("Clockwise from top left: … Diptych by NPR.") or a single agency word beside a slash form the rule does not name.
- The on-screen view still shows the written-out address over lines and the article's credits (credits there belong to the pictures).

## A route that flipped on a few rows, and one post printed again (2026-12-30)

A newspaper read a timeline's pages with the DOM finder: no authors, profile or card links, posts of the paper before printed again.

- **Cause.** The route rule compared the posts the tree finder *kept* (adverts and reposts gone) with *all* items in the DOM finder's best container. In a hidden tab few rows are loaded: 2 posts, 2 reposts and 1 advert give 2 < 0.5 x 5, the DOM finder wins, and Load more keeps the choice. Reproduced through the real reader on an invented timeline in headless Firefox and Chromium. **Fix:** the tree finder's share counts every row it saw, the dropped ones too (not those outside the feed's column, which are no rows of that container). This was not enough: see the next section.
- **DOM-read links.** Where a row's words name only its writer (the age "3h" is too short to be a title), the DOM finder gave the writer's page as the post's link, kind `post`, and lost the post's address. An address of one part that another of the row's links lies two parts or more under, or that the row shows as "@name", is now a place: the link becomes the address on the post's age when that lies under a place the row links to, else it is kind `author`. On the saved timeline page this also brought back one post that two posts sharing a writer's page had merged away.
- **Same post, either way of reading.** The newspaper knows a post by its link and by its `discussion` address. On a link list that adds the item's own page beside the article; either one matching means printed. A discussion address that several posts of one read give (an archive behind each date) is left out. Writer's pages stored as printed by an earlier version are never compared with anything now.
- **Cross-posts.** Within one paper, the same writer, the same outside link and the same headline or words on one site print once, and the copy's names are recorded with it. None of 208 Reddit stories in six saved papers had been given a headline, so a headline is the paper's title or else a first line the post's own address is spelled from: true for all three cross-post pairs in those papers, for 188 of 208 Reddit stories and for no numbered address.
- **Saved pages** (45; sealed, held-out and held-back sets not opened; 4 give nothing before and after): no chosen route, post, link or author changed. Only the unused DOM reading of the saved timeline differs.
- **Open** (the DOM finder's missing author and the sum of fill-ins: fixed, next section). A weekly post can still print twice. Posts already stored by a card link or a writer's page are not known by their status address, so a few of them can print once more in the next paper. Cross-posts whose addresses are numbers and whose words differ (Lemmy) print twice. The hidden-tab read itself and the live pages were not opened.

## The two finders compared on the same rows, one way to name a post (2026-12-30)

The first paper made with the build above still read a timeline with the DOM finder (no authors, the writer's name as a headline, card sets printed as posts, written-out addresses in pieces), and a link list's posts came out in another shape and 20 printed ones were printed again.

- **Timeline cause.** The DOM finder never dropped rows with a Follow or Join button, so it kept promoted rows the tree finder dropped, and the rule compared sums of the fill-in: the finder that filtered less won on count. Reproduced through the real reader on an invented timeline: 197 of 300 mixes of rows wrong before.
- **Link list cause, only partly known.** Reproduced: a tree post was known by its own page alone and a DOM post by its outside link (plus its own page where the comments link says "comments"), 75 of 80 mixes. **Not reproduced:** the paper's 20 link posts with no words and no own page. The live page that gave them answers a headless browser with a robot check, which was not worked around; another server of the same software and a saved page read normally.
- **Fix.** Both finders take writer and addresses from one function (`rowFields`, dom-post.mjs), with the page reader's own link and author first: a post is its own page unless the row names another site's link ahead of it (a link list's title), and that list's post carries its own page as `discussion`. The DOM finder applies the Follow/Join rule from the same code. The finders are compared only on the rows both read (same own page or link); a tie goes to the DOM finder unless it missed most of the tree finder's posts, or the page labels its posts and names a writer on each. Rows only the DOM finder kept that say neither who nor when, among rows that all name a writer, do not count against the tree finder's coverage. A link that writes its address out is kept whole, so the paper's existing rule removes it.
- **Under 4 rows** the DOM finder calls nothing a list, so the tree finder's posts stand; both name them alike.
- **Saved pages** (45 in the script, sealed and held-out not opened): no route changed. LinkedIn: one company post with a Follow button gone; its "Start a post" box now shows (with one row fewer, the odd-one-out rule no longer has the four dated posts it needs). Tumblr: 27 to 23, the four were the same post twice; several links that pointed into the text now point at the post. Bluesky: two posts link to themselves, not their card. Mastodon: four profile links written out in full where "https://" stood alone. A code forge's repository list now names the owner (20). A saved post page: the writer without "u/".
- **A line that is a web address, or the writer's name, is no text of a post** (`textLines`, quality.mjs; the address pattern is the DOM finder's, now in filters.mjs): the self-check and the route's text point both use it. The paper's odd link posts fit a reading taken before the headlines, whose only words were the site's name and so passed as text; that is inferred from the stored stories, not seen. On an invented list in headless Firefox whose headlines come 3 s late, the hidden tab was accepted at once before and is now read until they are there; with the headlines there it is accepted at the first reading.
- **Tried live, not reproduced:** the same community on lemmy.ml and on another server, hidden and front tab, at load and seconds later, with the installed build and this one: every reading that found rows found their headlines. Two servers answered with a robot check and were left alone.
- **Same story either way.** On a list whose headline opens its own page, the DOM finder dropped the link that names the outside site, so the paper's story carried nothing, and the tree finder took an icon's screen-reader words for text and so could carry the post's page on another server. Now the DOM finder keeps a link to another site named by that site where the post's link is its own page, and the tree finder drops a drawing's words. Headline, address, carried link and writer are equal for both finders on the saved link-list page and on lemmy.ml. Still different there: the tree story keeps a "language, age" line (it reads no time there) and has no picture where the DOM finder takes one from the row's narrow-screen copy.
- **Open.** A later Load more still reads with the finder the first screen chose. The tree finder's post with no address of its own on the page reader's side keeps the writer's page, as before. The live pages of the two failing sites were not opened.

## 2026-12-30: consent panels and menus inside articles

Cause (live npr.org and apnews.com article pages, signed out): not Readability, whose own reading held none of it, but the gather step for a body cut by ad slots. It weighed Readability's text against the page's whole text, counting hidden boxes, a closed consent panel and everything outside `<main>`; when the story was under 60% of that, the box chosen was `<body>` and all of it was read as the article. The panel's text is put in the page late, so some loads show the fault and others do not. It does not depend on the tab being hidden.

Fix (`article.mjs`): the copy that is read loses dialogs, boxes fixed on the screen and hidden boxes set outside the flow (closed menus), except one holding a title, article or `<main>`, or a fixed box showing most of the paragraphs. Other hidden boxes stay (tabs, "read more") but are not counted as the page's text, and the page's text is its `<main>` when the first paragraph is in one.

Not covered: a first paragraph in no `<main>` on a page whose visible text outside the story outweighs it still gathers it all; a shown fixed banner with no dialog role and more paragraph text than the rest of the page is kept; the bare `<div>` split stays parked. "Brand Affiliate" lines are Reddit post labels, another cause, untouched. Saved pages (sealed, held-out, held-back and dev.to not opened): consent walls, skip links and player clocks gone; the PeerTube front, a list read as an article before and after, now shows its filter panel without the duration and view lines. On 4 live AP pages 4 to 6 gallery slide captions each are no longer read: Readability drops them itself, and only the whole-page gather had brought them in.

## 2026-12-30: a followed page that loads fewer posts, and a paper that does not say so

Headless Firefox 162, invented local pages; the rehearsal events of `up-gate2` and `up-0534caf`.

- **A refused next page was silent** (also in v1.0.0). `followPage` returned null on an HTTP refusal, so loading ended as "nothing new" and the paper said nothing: a list answering 503 or 429 on its third page gave a 1-page paper of 12 asked with an empty note. Now the refusal is recorded, the reading carries why it ended short (`cut`: refused or unreachable next page, time cap, a failure while loading), and a source that then gives no more is named in the note. That the rehearsal's Hacker News stop was a refusal is inferred, not recorded.
- **The script kill does not cut a reading short.** Firefox ends a long content script only when its window is being torn down, or when someone picks Stop in its slow-script bar. With the limit at 1 s, a 6 s loop finished in an open tab and was killed ("Script terminated by timeout") when the tab was closed at 3 s; `finally` did not run. So the logged lines come after a tab is given up on, not before.
- **Bluesky 30 against 119-200 is which way the run took.** A hidden tab reads about 30 and loads no more. When the first hidden reading came back bad (10 posts, "posts missing links") the run moved that page to a window and got 119-199; when it came back good, it stayed in the tab at 30. Nothing tells the layer that the page had more, so this is still not named.
- **`rereadUndrawn` alone would do nothing in Firefox:** a hidden tab there does get a frame (at about 1 s and 5 s), so `drawn` is true. Measured with the flag on and the `drawn` condition removed, 12 pages asked: a list that grows when drawn, 1 page before, 4 after, 3 windows; a list that simply ends, 1 window for nothing. Not changed.
- **Longest stretches without a pause, 200 posts, quiet (4 busy processes):** Readability 320 ms (740), fields 210 (470), tree snapshot 170 (310), list finding 80 (170), drawing 29 (65). Every Load more step reads the whole page again: list finding 26 to 59 ms and the snapshot 65 to 115 ms (57 to 310 busy) from 30 to 200 posts. No pauses added: far under Firefox's 5 s, and no stretch cut a reading.
- **Live, one run of two pages (Bluesky profile, Hacker News):** Hacker News answered 429 once on a next page, on a reading that had still grown (122 to 153) and later reached 197, so nothing was named. Bluesky stopped at 30 in its hidden tab again, unnamed; paper 2 was 1 page of 12.

## A day page taken for every post's own page, and two posts merged on a headline (2026-12-31)

Three ways a paper could lose real stories, all found by a review on invented pages; no followed page is known to have hit them.

- **Cause, lists with a day or archive page.** Rows each link to another site and every date leads to one page of the site. With the date before the story link, `rowFields` took that page as every post's own link (6 rows, 1 post). With the date after it, the page became every post's `discussion`, which the paper treats as the post's own id (6 posts, 1 printable). The guard for the second covered only the DOM finder, one read at a time.
- **Fix.** One rule for both finders (`sharedPages`, `lib/extract/dom-post.mjs`), in place of that guard: an address that different posts of a list give as their own page is nobody's. The post keeps its next best address, the outside link it carries, and has no discussion. Only rows of one reading are held against each other, and two are different posts only on something both say and say differently: the link to another site, or the first 120 letters and digits. A missing link, missing words or a picture is no evidence. The condemned addresses are kept for as long as the list is read, Load more included.
- **What lemmy.ca showed.** A first version also held a row against what earlier readings had said of its address. Unit tests, the full suite and the saved pages were green; only the real page showed it: real papers lost post addresses and printed posts twice. While lemmy.ca swaps in its next page, the finder sees no list there and reads barefeed's own cards as one (the layer is hidden with `display: none`, which does not stop the finder looking into it). A card has no words for the reader and the outside link first, so it counted as another post, and every real address on screen was condemned (448 of 448 condemnations in one probe came from such a card; none from the loop inside one reading).
- **Cause, copies.** `copyNames` took the same writer and headline, or the same few words, as one post, with no link to show it.
- **Fix.** With no link to another site, two posts of one writer are copies only when their whole text is the same and long (25 letters and digits), or short with the same picture. Over a shared outside link the rule is as before. A cross-post whose two places differ in their text now prints twice.
- **Not covered.** A day page with a single post in one reading and another single post in a later one stays both posts': they keep it, and a paper prints one of them. A post already handed out before its day page turned out to be shared keeps that address too. Rows of one reading that share a day page and carry one and the same outside link, or the same words, count as one post. The tree finder holds posts against each other within one container only (labelled containers count as one).
- **The finder read barefeed's own layer (older than this rule, fixed).** With the list gone for a moment, the whole-page search walked into the layer's shadow root and took its cards for the list. On lemmy.ca, one instrumented run each: the build before the day-page rule picked the layer in 13 of 146 readings and added 571 cards to the reading view as new posts, a build with the rule in 2 of 172 and added 261 (the counts differ from run to run). No card reached a paper as an extra story. `findShape` now never looks into the layer. The layer's marks are written out in `shape.mjs`, which is sent into the page as text; a layer test fails when they part from `draw.mjs`.
- **What the search takes instead.** With the layer skipped, a reading during that empty moment took any other list on the page (a side box), learned it and stayed on it; the finder before this did the same in the invented page. A list that stood beside the learned one when it was learned is now never taken in its place: that reading finds nothing and the next looks at the learned address again. On lemmy.ca the three empty moments seen in one run found no other list at all. **Not covered:** a box that appears, or reaches the four entries a list needs, only after the list was learned; one whose place in the page moved since; and one beyond the five best lists of the first reading.
- **Measured on the real page with the fix.** lemmy.ca, one instrumented Firefox run: the layer picked in 0 of 108 readings, 779 posts added by Load more, none without text, no address condemned. Two papers each side by side with the build before: no post address twice, none under another address.
- **Seen in passing, older, open.** Firefox sometimes stops barefeed's script for running too long ("Script terminated by timeout"), and loading ends there: one lemmy.ca paper came out at 2 of 12 pages with no reason stored. The warning also stands in earlier builds' runs, at other lines.

