# barefeed — PRD

Status: round 7c, 2026-12-21. Module 0 closed: go on all three sites (one accepted deviation, see M0 result). M1 POCs done; the flow design, quality floor, lookup table and two views came in round 6. Round 7 set the priority: the hard social sources and ad-free news first, video in scope, LinkedIn as it is, Instagram, Facebook and Threads next. Round 7b: the full judge leaves M1 (the preview's quality check is the gate), request blocking moves to M2, protocol reading to M3, articles move to Readability, and M2 gets a build-edition button with real tabs. Round 7c: articles read like Firefox Reader View, and the sensitive cover is dropped as a non-goal. Confirmed live in Firefox by the user: Reddit and X (reading, Load more, pictures once, Reddit video plays; X posts link to the post itself, which closes that open M1 item), YouTube (thumbnails, Load more on home), Al Jazeera (RSS and Arabic layout), BBC front page, Bluesky (page reading), HN, Lobsters, YC jobs. Since 7b also confirmed: articles read as one card (Wikipedia, Medium, Substack, BBC, Lever-style pages), an Amazon page, Close and Esc in all the cases (page dialog over the layer, layer left after an add-on reload, mid-load), and an Arabic article laid out right to left. Lemmy, Bluesky and Mastodon read as pages (Page · DOM) in the preview, as designed. Also confirmed since the first 7c write-up: the caption pill (the tag that starts the caption); a BBC article whose body is split by ad slots reads in full (Readability re-reads the article's gathered blocks); the Load more button no longer shows under article cards. All live checks for M1 are done. Module 1: live checks and gates (/self-review, /branch-review) done 2026-12-23; the merge to m0 is next.

This file is the decision portal. It changes as POCs report back. A result that flips the go/no-go or a module's assumption is a spec change here, not a footnote. Learnings go to `docs/wiki/findings.md`.

## Problem & goal

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS and open protocols fix this for sites that offer them. The hard sources are social media with no RSS and no open protocol, and news without ads.

**Goal.** A Firefox extension you open to read everything you follow in one place: text, video and pictures, easy and lightweight, no ads, no recommendation algorithm, your own choice of sources. It uses your own logins in your own browser. No server, no account, no paid service.

**Priority (decided 2026-12-12).** Effort goes where no easy route exists.

| Order | What | Effort |
|---|---|---|
| Now | Reddit, X, YouTube, news outlets | Tuned, tested live |
| Now (easy) | Bluesky, Mastodon, Lemmy, any RSS site | Tried first because cheap; no tuning. The preview reads Bluesky, Mastodon and Lemmy as pages; protocol reading is M3 |
| Next | Instagram, Facebook, Threads (after Reddit) | Capture and measure first, like M0 |
| Kept | LinkedIn | Stays as it is, no regressions, no tuning |

## How it works in plain words

- **RSS first, always.** If a site has a feed (RSS, Atom, JSON Feed), barefeed uses it. That covers news (nos.nl), blogs and YouTube subscriptions (per-channel RSS). News: the feed when there is one; the page only when there is none, and partial coverage of a front page is accepted (2026-12-10): clean separate stories beat full count.
- **Open protocols next**: Bluesky, Mastodon and Lemmy are public APIs, cheap to read, no tuning effort. The preview reads them as pages (M3 reads the protocol).
- **Extractor for the hard sources**, with no feed and no protocol: Reddit and X first, then Instagram, Facebook, Threads; LinkedIn as it is. It is mechanical, no AI: it reads the page's accessibility tree the way barebrowse does, finds the repeated post blocks, and keeps author, text, images, link and time. It drops anything marked Promoted, Sponsored, Suggested or Ad.
- **Chronological views only.** Reddit home sorted New, X Following tab. barefeed sorts everything by post time.
- **Show what the feed shows.** Long posts stay cut where the site cuts them ("Show more", "see more"). Click to read the rest on the site. No second fetch per post.
- **Posts keep their structure (2026-12-23, confirmed live on Reddit and X).** Bullets, lists, bold, links, quotes and code show in post cards, built from the same block model as articles (see Article view). Links to the post itself are drawn as plain text.
- **Firefox 148 or newer (2026-12-23).** The first version with the browser's HTML sanitizer (`Element.setHTML`), which every fetched next page goes through.
- **Images shown in full, each once.** Video: a plain file Firefox plays (mp4, webm, ogg) plays in the card, muted, no autoplay, preload none. Every video shows a still, derived from the link for known hosts when the page gives none. Reddit's own videos play from the progressive mp4 the page lists. YouTube and streaming formats (HLS, DASH) stay still plus link.
- **Sensitive content.** Sensitive or spoiler covers are a non-goal (decided 2026-12-21; NSFW posts showed no warning live on Reddit and that is fine). Posts show as the page reading finds them, no cover.
- **Plain look.** Styling beyond the plain layer waits for the newspaper layout. One exception (round 7c, 2026-12-21): the article card gets minimal reader typography, like Firefox Reader View. Post cards keep their font (sans) until the newspaper layout decides it (2026-12-21): the user is fine with the article card's serif and asked to leave post cards as they are.
- **Article view (round 7c).** An article reads like Firefox Reader View. It keeps links (http and https only), emphasis, lists, quotes, simple tables, code blocks with their line breaks and indentation (2026-12-23), and pictures with their captions in place. The card is built element by element from an allowlist, never from page HTML. The header shows site, title, author, date and reading time. Wikipedia-style pages (long readable text, a long reference list, no og:type) count as articles. Known gaps: Al Jazeera's Arabic date repeats in the subtitle line (no Arabic date reader; accepted); a picture wrapped in a link is still dropped from article cards.
- **Storage** in the browser's built-in database (IndexedDB). Posts older than 30 days are deleted on refresh, unless starred.

## Architecture: four routes, one post shape

For each source barefeed tries the routes in this order and uses the first that fits:

1. **RSS.** Detected from the page's feed links (RSS, Atom, JSON Feed). Covers news, blogs, YouTube channels.
2. **Open protocol.** Detected from the page: a Bluesky handle or a Mastodon instance. Public API, no login. The user gives only their public handle. The follow list is read publicly, then one feed per followed account is read and merged by time. Lemmy joins here (M3, not built): its public API or per-community RSS is the way in.
3. **Labelled page.** The accessibility-tree finder (site labels, growing container, same column). For pages that label their posts: Reddit, X.
4. **Unlabelled page.** The DOM-shape finder (the repeated-shape container). For pages with no labels: Hacker News, Lobsters, YouTube, Stack Overflow, GitHub.

- **Route rule between 3 and 4:** the tree finder wins when it keeps at least half as many items as the DOM finder's best container and its posts fill more fields (author, time, text, own link); a tie goes to the DOM finder. The two numbers (0.5 share, fill-in weights) are fitted to 12 pages and must be re-checked (see M1 test bar).
- Routes 3 and 4 always end in our own field reader and the same filters (ads, social activity, not followed, reposts, non-posts, off-column). No page-to-Markdown converter touches a whole item.
- **One post shape and one Markdown writer** for all four routes. The model is `docs/wiki/layout.md`; the golden output is the private reference folder `ext/test/fixtures/reference/2026-12-08/`.
- **Turndown only for formatting text inside a post** (it fails on whole items: UI text, shadow DOM, relative links). **Readability for article pages** (barebrowse's `readable.js`): switched in (round 7b), then the card rebuilt in the Reader View style (round 7c, see Article view). Job postings and similar single pages count as articles.

### Automatic, self-checking flow (signed off 2026-12-08, round 6; later: M2 or after)

**Round 7b: this flow is not in M1.** Breadth was the old goal; the target sites (Reddit, X, YouTube) now come first. The candidates judge stays in the poc, uncalibrated. M1's gate is the preview's quality check (below) with RSS fallback. The design is kept for later.

One hard-coded reader does not hold: the breakage survey on 21 sites found failures of every kind (findings, last section). Instead the extension builds several readings of a page and picks the best, without an answer key.

1. **Candidates** = finders (tree, DOM shape, repeated controls) x readers (current field reader, comparison reader that decides roles by comparing all posts of a page).
2. **Self-check score** per candidate, no answer key: chrome text repeated across posts; titles present and distinct; own link unique per post; real media; author looks like a person and varies; post count against the repeated-controls count (an independent reference); post size spread. The site's own feed is an optional runtime check when the page advertises one.
3. **Field-by-field pick:** text, link, media and author may each come from a different candidate.
4. **Gate** on the quality floor (below).
5. **Fallback**, in order: the site's feed; Readability for single articles; an honest "can't read this page cleanly" with the stats. Recorded failures (per-site history) are part of the decision.

**Field priority:** text + pictures/video + link first. Author only when the page shows it. Time is not a focus now (shown content is assumed recent).

**Preview checks and single posts (the M1 gate).** The preview runs the quality check itself (`ext/lib/extract/quality.mjs`): a page reading that fails it opens on the site's feed when one exists, else stays with a warning. It checks posts without text or link, chrome repeated across posts, and merged posts. Merged (2026-12-22) means the post's own element holds two or more separate headlines, not that its text is long; Reddit home is confirmed live as a page reading. A page that is one post or article is read as one card (`ext/lib/extract/article.mjs`).

**Loading more (preview).** The layer reads about 50 posts, then "Load 50 more":
- It scrolls the feed's own scroll box (and the window) in small steps, reading after each.
- When scrolling gives nothing, it presses the page's own "Show more" / "Load more", or fetches a same-site "More" / "Next" / rel=next page. A fetched page goes through the browser's HTML sanitizer before its items are put in the list (2026-12-23).
- Never menus, navigation, header, footer, forms or other sites.
- These are read-only actions, consistent with "never write to a site".

**Quality floor** (a page is published only if all hold):

| Measure | Floor |
|---|---|
| Text or title present, no chrome | ≥ 90% of posts; chrome in ≤ 5% |
| Real pictures/video | ≥ 90% of the posts that show media |
| Own absolute link | ≥ 90% of posts |
| Post count | within ±20% of the repeated-controls count, when controls exist |
| Recall against the site's feed | ≥ 70%, when it has one |
| Author | only when shown; never a category or label |
| Pictures | each picture once: no blurred backdrop, no hidden zoom copy, size variants keep the largest |
| Label-only posts | none ("Topic: War", "Analysis by ..."): a card of only a label is not a post (dropped by the non-post rule) |

**Per-site lookup table.** Key = domain + path pattern. Value = winning method, its scores, failure history. The next visit uses it directly (no search: first visit slower, later ones fast) and still measures. If the score drops below the floor the preference is released, the full selection reruns, and the winner becomes the new default. Real storage is M2.

**Calibration (later).** If the judge returns, it must first be shown to pick what the feed truth says is best, calibrated on the target sites only (Reddit, X, YouTube). Status: not calibrated (findings).

**Two views of the same posts.** (1) The page reader (M1): click on any page. (2) The daily paper (M2 to M4): a ledger, one edition per day, dated by capture (not the posts' own times), holding only posts new since the last edition. Built at a fixed daily time, plus a "build today's edition now" button. A source that fails that day is shown with its stats, never skipped silently. Each source is refreshed once a day with its stored method. Editions are kept by date (30-day prune). Later: a dated journal to flip back 7 days; newspaper layout (front page, sections, flip pages) over the stored posts.

## Decisions (signed off 2026-12-08)

- Firefox only. Manifest V3 extension.
- Generic extractor first, no per-site code. Small per-site hints only where module 0 measures a failure.
- How new posts arrive: try three ways and compare. (a) Capture as you browse: the extension reads the page when you visit it. (b) Scheduled refresh: the extension loads each followed page in a hidden tab and reads it there. (c) A "build today's edition" button (round 7b, see M2): real tabs in a separate minimised window. Keep whichever works, or several. Plain fetch stays for RSS and protocol sources. Round 6: the refresh runs once a day per source with its stored method (not every 30–60 min), see the daily paper.
- Standard feeds are parsed with the browser's own XML and JSON parsers. No feed library unless that takes more than 100 lines.
- Reader UI: plain HTML and CSS, no UI library.
- Storage: IndexedDB. No SQLite (it would need a ~1 MB WebAssembly dependency).
- 30-day auto-prune. A star keeps a post past 30 days.
- YouTube: read your channel list once from youtube.com/feed/channels with the extractor, then follow each channel's RSS.
- New repo `barefeed`. Reuse barebrowse's page-side modules (`ax-snapshot.js`, the repeated-sibling rules in `data.js`, `prune.js`, Readability via `readable.js`, `blocklist.js`) by import, not by copy. barebrowse may need a small export of its page-side modules; that change is the user's call when M2 starts.
- Reader mode draws on top, not instead: a full-screen layer over the untouched page. The site's scripts see no change, closing the layer gives the page back. The page underneath still loads untouched; the M1 layer blocks no requests (blocking moves to M2, see M1 step 3).

## Go / no-go

**Can one generic, mechanical extractor turn the user's logged-in Reddit, X and LinkedIn feeds into clean, chronological items with no ads?**

Pass bar, per site, on real logged-in pages:

| Measure | Bar |
|---|---|
| Visible posts captured, in true time order | ≥ 90% |
| Promoted / Suggested / ad posts in the output | 0 |
| Author, text, link and time correct | ≥ 90% of captured posts |
| Image captured, when the post has one | ≥ 80% |

Answer key: a screenshot of the same page, labelled by the main session and spot-checked by the user.

Fails on a site → that site gets per-site hints, or is dropped. Fails on all three → stop. This question was answered by M0 (go).

## Out of scope (whole build)

- Sync across devices. Phone app. Chrome or any other browser.
- Any server, self-hosting, account or paid service.
- AI of any kind (for now; see Later).
- Posting, liking, replying or any write to a site. barefeed only reads.
- Comment threads.
- Expanding cut-off posts or fetching full articles automatically. Click through instead.
- Streaming video (HLS, DASH) in the card: still plus link only.
- Notifications. Sharing.
- TikTok (later, as an extractor source; no reason to move it up).
- Generative or newspaper layouts, A2UI (see Later). Styling beyond the plain layer waits for them (the article card's reader typography is the one exception, round 7c). The font of post cards is decided with the newspaper layout (2026-12-21).
- Sensitive or spoiler covers (decided 2026-12-21).
- Reading Bluesky and Mastodon through their protocol in the preview (M3). The preview reads them as pages, which works; the caption says "Open protocol detected … (not read in preview)".

## Modules

One at a time. Each works alone, then connects to what is built, before the next starts. Never ship a POC.

### M0 — Extractor test (the go/no-go)

A barebrowse script, not an extension, run against the user's logged-in Firefox. Sites: Reddit (home, New), X (Following), LinkedIn (feed). Output: items as JSON (author, text, images, link, time, source) plus a score against the pass bar.

Test bench changed 2026-12-08: copying logins into a separate browser failed for Reddit (session rejected) and X (no login cookies on disk), so M0 runs in a temporary extension inside the user's own Firefox. Spec change, signed off.

Also answers, as facts:
- Does LinkedIn offer a newest-first feed? If not, we see only what LinkedIn picks (minus promoted/suggested), re-sorted by time.
- Is Reddit home sorted New limited to the user's subscriptions?
- Do X and LinkedIn image links still load a day later (signed links may expire)? If often broken, images get saved locally (a later spec change).

**Result (2026-12-08): go.** Scored on the chronological views, details in findings.

| Site | View | Result |
|---|---|---|
| Reddit | Following, Sort by New | Pass. 28/28 in exact time order, 0 ads, author/text/link/time 28/28. |
| X | Following, sort Recent | Pass. 13 posts in order, ads and reposts dropped, links 13/13. Times only as X shows them ("16m", "Dec 6"); X puts no exact time in the page. |
| LinkedIn | Most recent first | Pass except post links. **Accepted deviation:** LinkedIn items link to the author's profile, not the post. Post ids exist only in LinkedIn's embedded page state, not tied to the posts; reading it would be per-site code. Revisit in M2 if a direct link matters in daily use. |

Decided along the way (signed off by the user 2026-12-08):
- **Feed detection is layered:** the site's own labels (`feed`/`article` roles) first, else the container that grows while scrolling, then a same-column check. Sidebars and landmark regions are never the feed.
- **Only original posts by sources the user follows.** Dropped: ads, "likes this / commented / Followed by" activity, reposts, posts whose author shows a Follow or Join button. Kept per post: author, time, text, pictures, video still, link. Engagement (likes, comments, saves) is a click on the link.
- **Output is clean Markdown** of the extracted posts (Turndown-style) when there is no RSS. Whole-page conversion and Readability were compared on a real feed page and rejected for feeds: the first keeps every control, the second keeps one post.
- **Reddit private RSS is off** (the prefs page still lists it; it returns Not Found). Reddit stays on the extractor.
- **Chronological views need a click:** X Following + Recent, LinkedIn Most recent first (resets between sessions), Reddit Following + New. The M0 bench clicks these itself; how the product handles it is an M2 question.

### M1 — Read this page

Click the extension on any page and it redraws the page cleanly in a full-screen layer on top. Article pages: Readability text with pictures in frames, late-loading pictures filled in. List and feed pages: the extractor, one card per post (author, time, text, pictures, link), the same clean Markdown-style output decided in M0. Nothing stored, nothing scheduled. Closing the layer returns the untouched page.

Plan, in order (signed off 2026-12-08):
1. **Rewrite the extractor cleanly**, not copy the M0 POC. One small module built on barebrowse's page-side tree code (`ax-snapshot`, `prune`), with the M0 rules: layered feed finder (site labels → growing container → same column), ad / activity / repost / not-followed filters, Markdown-style output. Designed to learn the feed container once and read only new posts (M2 needs this), not to re-read the whole page per screen.
2. **Bring the four routes into `ext/lib` cleanly**, not copied from `poc/`. Round 7b: the gate is the preview's quality check (`ext/lib/extract/quality.mjs`: posts without text or link, chrome repeated across posts, merged posts) with RSS fallback. The full candidates judge (finders x readers) stays in the poc, uncalibrated, and is later (see Architecture). Move the DOM-shape finder, its field reading and the route rule out of `poc/dom` and `poc/combined` into the extractor. Route detection for routes 1 and 2 (feed links in the page, Bluesky handle, Mastodon instance) replaces the hand-made per-site table. Generic fixes still to make (findings 2026-12-08, "public sites"): "Reposted by" and wording beyond "reposted"; raw HTML leaking into text; author picked from page text ("Please reload this page", "Sponsor @…", "View profile"); count lines ("Score of 1", "0 answers"); item links to the story or question, not only to the author; view counts ("1M") never read as time; non-post items dropped (LinkedIn "Start a post", X promo blocks). Site gaps: YouTube author from the page or channel title; Hacker News and Lobsters keep both the article link and the discussion link. Table layouts and picture grids are covered by the DOM-shape finder.
3. **Draw the layer**: plain HTML and CSS on top of the page, cards for feeds (the look in `docs/wiki/layout.md`), Readability for articles (readable.js, larger title; job postings count). No request blocking in M1: the page has loaded its ads before the click, so barebrowse's blocklist moves to M2, where it pays off when barefeed loads pages itself. In M1 the reader handles ads: promoted, sponsored and suggested posts are dropped and counted, non-posts never appear. The layer shows a small **stats strip** per page: the route used and why; posts found and kept; how many have author, time, text, picture and link; how many each filter dropped (ads, social/activity, not followed, reposts, non-posts, off-column). This is how the user and we judge extraction quality without dev tools. The strip also shows timings (per stage and total). Round 7b: the caption line says what was rendered (it exists), and a short tag starts it: RSS / Protocol / Page · labelled / Page · DOM / Article (built, confirmed live). The preview is built and in live testing.

Test bar for step 2, three parts:
- **Golden reference.** The rewritten extractor reproduces the accepted combined output (`ext/test/fixtures/reference/2026-12-08/`, gitignored, private) from the saved trees and page HTML of every M0 run, checked against each site's RSS where it has one.
- **Held-out set.** About 5 public sites nobody tuned on, for example a Discourse forum, a WordPress blog index, dev.to, a Lemmy community, a news listing page. The 0.5 share and the fill-in weights are re-checked here, not only on the 12 saved pages. A threshold that only works on the 12 is a bug.
- **Live pages.** Runs on live Reddit, X and YouTube (signed in, real Firefox).

Round 7 (2026-12-12) regroups the bar by priority. The 21-site breakage survey, the held-out sets and the sealed set are now regression guards, not tuning targets; ABC Australia (`abcau`) and Medium (`medium`), both on the sealed survey list, no longer count as unseen: the first was used in development by mistake, and Medium's saved page was read during development. Tuning effort goes to live signed-in runs on the target sites, with the user as final judge in real Firefox. XenForo's forum index going from 75 to 101 entries is accepted.

| Group | Sites | Bar |
|---|---|---|
| Must pass | Reddit and X (signed in, live Firefox) | M0 bar plus media: pictures once, video still or player |
| Must work | YouTube (home, subscriptions, watch page), news outlets (feed first; front pages read as separate stories, partial OK) | Items readable, media present |
| Easy routes, regression only | Bluesky, Mastodon, Lemmy, any RSS site | As now |
| Kept, not tuned | LinkedIn, HN, Lobsters, Stack Overflow, GitHub, NOS | No regressions |
| Next targets (capture and measure first) | Instagram, Facebook, Threads | Module-0-style test before any build |
| Readability | nos.nl article, one blog article | Clean text with pictures |

BBC front page: confirmed live (separate stories, partial accepted).

Done when: the rewritten extractor passes the golden reference, the held-out set and the live runs, and on signed-in Reddit, X, YouTube, a news outlet and one blog article the layer shows the content with its pictures (each once), video as still or player, and no ads; LinkedIn does not regress; closing the layer returns the page.

### M1b — Next social targets

Instagram, Facebook, Threads, in that order after Reddit. Each starts with an M0-style capture and measure (signed in, live Firefox, the M0 bar); nothing is built until it says go. Not started.

### M2 — Extension shell

The extractor runs inside the extension. Follow button on the current page (uses the site's feed if it has one, else the extractor). Ways of getting new posts, compared on the target sites: (a) capture as you browse, (b) scheduled hidden-tab refresh, (c) a "build today's edition" button that opens each hard source in real tabs in a separate minimised window, reads them and closes them. (c) is user-started, visible, loads like a normal signed-in visit and runs once a day. Plain fetch stays for RSS and protocol sources. Known risk of hidden tabs: pages often do not lazy-load or load more when hidden (visibility hidden, throttled timers and IntersectionObserver); that is why the visible or minimised variant is measured. Network ad and tracker blocking (barebrowse blocklist) lands here, for pages barefeed loads itself. IndexedDB storage, 30-day prune, star. Round 6: the refresh is once a day per source with its stored method; the daily edition (ledger: one per day, dated by capture, only posts new since the last edition, built at a fixed time plus a "build today's edition now" button, failing sources shown with their stats) is stored by date. A bare list view to check what was stored; it shows the same stats as the M1 layer (route, found/kept, fields present, dropped per filter), per source over time.
- **Missing titles on the labelled route (first task of M2, decided 2026-12-23).** Post text there is collected from the tree's text leaves only, and a title that is just a link in a heading arrives with no leaf, so it is dropped without a warning (seen on dev.to's front page).
- **Parked for M2: articles split by ad slots whose paragraphs are bare `<div>`s** (mostly tabloids) read only in part.
- **Per-site memory of the winning route**, with automatic fallback to the next route when the current one returns 0 posts, stale dates or duplicates. Round 6: this is the lookup table (domain + path pattern -> method, scores, failure history) stored in IndexedDB; below the quality floor the preference is released and the full selection reruns. **Next after the missing titles (agreed order, 2026-12-23):** the ladder with this memory, over RSS, labelled page and DOM. Every method is measured by the same check and the best passing one is stored. A feed only counts if it carries the same posts as the page (Reddit's home advertises discover.rss, which is not necessarily the user's home feed). ATP and Mastodon join the same ladder in M3.
- **Click-to-fix:** the user clicks one post to correct a wrong feed guess; saved per site.

### M3 — Feeds

RSS 0.9x/1.0/2.0, Atom and JSON Feed parsing. Feed autodiscovery on the current page. OPML import and export. YouTube channel list → per-channel RSS. The protocol route (Bluesky, Mastodon, and Lemmy through its public API or per-community RSS): public handle in, follow list read publicly, one feed per followed account merged by time. Reading Bluesky and Mastodon through the protocol in the preview is left here (the preview uses the page reading). Mastodon accounts with a hidden follow list use a manual list. Mastodon allows 300 calls per 5 minutes per host, so polling is batched.

### M4 — Reader

One chronological scroll: source, author, time, text, images in full, link to the original. Filter by source, unread only, mute words, star. Round 6: two views over the stored posts, a scroll view and the paper view (the daily edition: one per day, by capture date). Later: a dated journal to flip back 7 days.

### Later (not scheduled)

- Newspaper-style layout (front page, sections, flip pages) over the stored posts: sort the feed mechanically into sections, like a paper. A generative UI (possibly A2UI) could render it.
- AI-assisted capture for pages the mechanical extractor cannot read.

## Open questions

- ~~LinkedIn ordering~~ Answered by M0: "Most recent first" exists, but LinkedIn resets to Most relevant between sessions.
- ~~Reddit home New = subscriptions only?~~ Answered by M0: Reddit's Following tab shows joined communities only (no Join buttons on 28 posts).
- Image link expiry on X and LinkedIn (not yet measured: needs a day-old run; carry into M2).
- How the product keeps feeds on their chronological view (sites reset it) and whether it may click view controls itself (M2 answers).
- ~~Refresh interval~~ Answered round 6: once a day per source (also lowers ban risk).
- Ban risk of a hidden-tab refresh on X and LinkedIn, even once a day (M2 answers).
- Exact shape of barebrowse's page-side export (decided when M2 starts).
- Login, bans and rate limits on Instagram, Facebook and Threads (M1b measures).
- ~~How Reddit's HLS video could play without a library~~ Answered round 7c: Reddit's video plays from the progressive mp4 the page lists (packaged-media-json); HLS and DASH stay still plus link.
- Post cards' font (sans as now, or serif like the article card for a newspaper look): decided with the newspaper layout.
- Known gaps (round 7c, accepted): Al Jazeera's Arabic date repeats in the article subtitle line (no Arabic date reader); a picture wrapped in a link is still dropped from article cards.
- If the full judge returns, recalibrate it on the target sites only (Reddit, X, YouTube); later.
- Which sites load properly in a hidden or minimised tab, measured on signed-in Reddit, X and YouTube (M2).
- AT Protocol standardisation (informational, not blocking): the IETF chartered an ATP working group on 2026-03-19, first session at IETF 126; no RFC yet. It does not cover app APIs such as Bluesky's public AppView, which route 2 uses. Watch for changes.
