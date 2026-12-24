# barefeed — PRD

Status: round 8, 2026-12-24 (two products, feed first then page, newspaper by number of pages; see M2). Module 0 closed: go on all three sites (one accepted deviation, see M0 result). M1 POCs done; the flow design, quality floor, lookup table and two views came in round 6 (table and views replaced in round 8). Round 7 set the priority: the hard social sources and ad-free news first, video in scope, LinkedIn as it is, Instagram, Facebook and Threads next. Round 7b: the full judge leaves M1 (the preview's quality check is the gate), request blocking moves to M2, protocol reading to M3, articles move to Readability, and M2 gets a build-edition button with real tabs. Round 7c: articles read like Firefox Reader View, and the sensitive cover is dropped as a non-goal. Confirmed live in Firefox by the user: Reddit and X (reading, Load more, pictures once, Reddit video plays; X posts link to the post itself, which closes that open M1 item), YouTube (thumbnails, Load more on home), Al Jazeera (RSS and Arabic layout), BBC front page, Bluesky (page reading), HN, Lobsters, YC jobs. Since 7b also confirmed: articles read as one card (Wikipedia, Medium, Substack, BBC, Lever-style pages), an Amazon page, Close and Esc in all the cases (page dialog over the layer, layer left after an add-on reload, mid-load), and an Arabic article laid out right to left. Lemmy, Bluesky and Mastodon read as pages (Page · DOM) in the preview, as designed. Also confirmed since the first 7c write-up: the caption pill (the tag that starts the caption); a BBC article whose body is split by ad slots reads in full (Readability re-reads the article's gathered blocks); the Load more button no longer shows under article cards. All live checks for M1 are done. Module 1: live checks and gates (/self-review, /branch-review) done 2026-12-23; merged to m0 since; M2 is under way.

This file is the decision portal. It changes as POCs report back. A result that flips the go/no-go or a module's assumption is a spec change here, not a footnote. Learnings go to `docs/wiki/findings.md`.

## Problem & goal

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS and open protocols fix this for sites that offer them. The hard sources are social media with no RSS and no open protocol, and news without ads.

**Goal.** A Firefox extension you open to read everything you follow in one place: text, video and pictures, easy and lightweight, no ads, no recommendation algorithm, your own choice of sources. It uses your own logins in your own browser. No server, no account, no paid service.

**Two products (decided 2026-12-24, round 8).** (a) The switch view: one click on any page, no ads, focused reading. (b) The newspaper: pulled on demand or by a daily job, dated by day, kept up to 7 days, built from the sources the user marks while visiting pages.

**Priority (decided 2026-12-12).** Effort goes where no easy route exists.

| Order | What | Effort |
|---|---|---|
| Now | Reddit, X, YouTube, news outlets | Tuned, tested live |
| Now (easy) | Bluesky, Mastodon, Lemmy, any RSS site | Tried first because cheap; no tuning. The preview reads Bluesky, Mastodon and Lemmy as pages; protocol reading is M3 |
| Next | Instagram, Facebook, Threads (after Reddit) | Capture and measure first, like M0 |
| Kept | LinkedIn | Stays as it is, no regressions, no tuning |

## How it works in plain words

- **Feed first, then the page (round 8).** The order for both products: the site's feed (RSS now, ATP later), then the page (labelled, then DOM). The first that passes wins. A feed is taken with a grain of salt: empty, broken or not matching the page, it is skipped. If a site has a feed (RSS, Atom, JSON Feed), barefeed uses it. That covers news (nos.nl), blogs and YouTube subscriptions (per-channel RSS). News: the feed when there is one; the page when there is none or it is skipped (round 8), and partial coverage of a front page is accepted (2026-12-10): clean separate stories beat full count.
- **Open protocols** (round 8: ATP belongs to the feed step, later): Bluesky, Mastodon and Lemmy are public APIs, cheap to read, no tuning effort. The preview reads them as pages (M3 reads the protocol).
- **Extractor for the hard sources**, with no feed and no protocol: Reddit and X first, then Instagram, Facebook, Threads; LinkedIn as it is. It is mechanical, no AI: it reads the page's accessibility tree the way barebrowse does, finds the repeated post blocks, and keeps author, text, images, link and time. It drops anything marked Promoted, Sponsored, Suggested or Ad.
- **Chronological views only.** Reddit home sorted New, X Following tab. barefeed sorts everything by post time.
- **Show what the feed shows.** Long posts stay cut where the site cuts them ("Show more", "see more"). Click to read the rest on the site. No second fetch per post. (The newspaper prints articles in full, round 8.)
- **Posts keep their structure (2026-12-23, confirmed live on Reddit and X).** Bullets, lists, bold, links, quotes and code show in post cards, built from the same block model as articles (see Article view). Links to the post itself are drawn as plain text.
- **Firefox 148 or newer (2026-12-23).** The first version with the browser's HTML sanitizer (`Element.setHTML`), which every fetched next page goes through.
- **Images shown in full, each once.** Video: a plain file Firefox plays (mp4, webm, ogg) plays in the card, muted, no autoplay, preload none. Every video shows a still, derived from the link for known hosts when the page gives none. Reddit's own videos play from the progressive mp4 the page lists. YouTube and streaming formats (HLS, DASH) stay still plus link.
- **Sensitive content.** Sensitive or spoiler covers are a non-goal (decided 2026-12-21; NSFW posts showed no warning live on Reddit and that is fine). Posts show as the page reading finds them, no cover.
- **Plain look.** Styling beyond the plain layer waits for the newspaper layout. One exception (round 7c, 2026-12-21): the article card gets minimal reader typography, like Firefox Reader View. Post cards keep their font (sans) until the newspaper layout decides it (2026-12-21): the user is fine with the article card's serif and asked to leave post cards as they are.
- **Article view (round 7c).** An article reads like Firefox Reader View. It keeps links (http and https only), emphasis, lists, quotes, simple tables, code blocks with their line breaks and indentation (2026-12-23), and pictures with their captions in place. The card is built element by element from an allowlist, never from page HTML. The header shows site, title, author, date and reading time. Wikipedia-style pages (long readable text, a long reference list, no og:type) count as articles. Known gaps: Al Jazeera's Arabic date repeats in the subtitle line (no Arabic date reader; accepted); a picture wrapped in a link is still dropped from article cards.
- **Storage (round 8; replaces the built-in database and its 30-day prune).** One small, simple JSON in the extension's local storage, the one source of truth for what barefeed remembers. Newspaper editions are stored finished, kept up to 7 days and pruned automatically; where they are stored is open.

## Architecture: four routes, one post shape

For each source barefeed tries the routes in this order and uses the first that passes (round 8):

1. **RSS.** Detected from the page's feed links (RSS, Atom, JSON Feed). Covers news, blogs, YouTube channels.
2. **Open protocol.** Detected from the page: a Bluesky handle or a Mastodon instance. Public API, no login. The user gives only their public handle. The follow list is read publicly, then one feed per followed account is read and merged by time. Lemmy joins here (M3, not built): its public API or per-community RSS is the way in.
3. **Labelled page.** The accessibility-tree finder (site labels, growing container, same column). For pages that label their posts: Reddit, X.
4. **Unlabelled page.** The DOM-shape finder (the repeated-shape container). For pages with no labels: Hacker News, Lobsters, YouTube, Stack Overflow, GitHub.

- **Route rule between 3 and 4 (replaced in round 8: labelled first, then DOM, first that passes wins; the code still uses this rule until M2's first piece):** the tree finder wins when it keeps at least half as many items as the DOM finder's best container and its posts fill more fields (author, time, text, own link); a tie goes to the DOM finder. The two numbers (0.5 share, fill-in weights) are fitted to 12 pages and must be re-checked (see M1 test bar).
- Routes 3 and 4 always end in our own field reader and the same filters (ads, social activity, not followed, reposts, non-posts, off-column). No page-to-Markdown converter touches a whole item.
- **One post shape and one Markdown writer** for all four routes. The model is `docs/wiki/layout.md`; the golden output is the private reference folder `ext/test/fixtures/reference/2026-12-08/`.
- **Turndown only for formatting text inside a post** (it fails on whole items: UI text, shadow DOM, relative links). **Readability for article pages** (barebrowse's `readable.js`): switched in (round 7b), then the card rebuilt in the Reader View style (round 7c, see Article view). Job postings and similar single pages count as articles.

### Automatic, self-checking flow (round 6; candidates, pick and lookup table replaced in round 8)

**Replaced in round 8 (2026-12-24).** The round 6 design built several readings of a page (finders x readers), scored each with no answer key, picked field by field and kept a per-site lookup table. It was never in M1 (round 7b). Now: feed first, then the page, the first that passes wins, no scoring contest, and one small JSON of memory (see M2). The judge stays in the poc, uncalibrated; its measurements are in findings. The one hard-coded reader still does not hold (breakage survey on 21 sites, findings). Field priority, the checks, Loading more and the quality floor below still apply.

**Field priority:** text + pictures/video + link first. Author only when the page shows it. Time is not a focus now (shown content is assumed recent).

**Preview checks and single posts (the M1 gate).** The preview runs the quality check itself (`ext/lib/extract/quality.mjs`): in M1 a page reading that fails it opens on the site's feed when one exists, else stays with a warning (order replaced in round 8: the feed is tried first). It checks posts without text or link, chrome repeated across posts, and merged posts. Merged (2026-12-22) means the post's own element holds two or more separate headlines, not that its text is long; Reddit home is confirmed live as a page reading. A page that is one post or article is read as one card (`ext/lib/extract/article.mjs`).

**Loading more (preview).** The layer reads about 50 posts, then "Load 50 more":
- It scrolls the feed's own scroll box (and the window) in small steps, reading after each.
- When scrolling gives nothing, it presses the page's own "Show more" / "Load more", or fetches a same-site "More" / "Next" / rel=next page. A fetched page goes through the browser's HTML sanitizer before its items are put in the list (2026-12-23).
- Never menus, navigation, header, footer, forms or other sites.
- These are read-only actions, consistent with "never write to a site".

**Quality floor** (a reading passes only if all hold; round 8: when nothing passes, see the safe fallback in M2):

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

## Decisions (signed off 2026-12-08)

- Firefox only. Manifest V3 extension.
- Generic extractor first, no per-site code. Small per-site hints only where module 0 measures a failure.
- How new posts arrive: try three ways and compare. (a) Capture as you browse: the extension reads the page when you visit it. (b) Scheduled refresh: the extension loads each followed page in a hidden tab and reads it there. (c) A "build today's edition" button (round 7b): real tabs in a separate minimised window. **Replaced in round 8:** the newspaper is built on demand or by a daily job that opens the marked sites in tabs (see M2).
- Standard feeds are parsed with the browser's own XML and JSON parsers. No feed library unless that takes more than 100 lines.
- Reader UI: plain HTML and CSS, no UI library.
- Storage: one small JSON in the extension's local storage (round 8, replaces IndexedDB). No SQLite (it would need a ~1 MB WebAssembly dependency).
- Editions are stored finished, kept up to 7 days and pruned automatically (round 8, replaces the 30-day auto-prune and the star that kept a post past it).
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
- Expanding cut-off posts or fetching full articles automatically. Click through instead. Exception (round 8): the newspaper prints articles in full.
- Streaming video (HLS, DASH) in the card: still plus link only.
- Notifications. Sharing.
- TikTok (later, as an extractor source; no reason to move it up).
- Generative layouts, A2UI (see Later). The simple newspaper layout is in scope (round 8, M2 and M4). Styling beyond the plain layer waits for it (the article card's reader typography is the one exception, round 7c). The font of post cards is decided with the newspaper layout (2026-12-21).
- Sensitive or spoiler covers (decided 2026-12-21).
- Reading Bluesky and Mastodon through their protocol in the preview (M3). The preview reads them as pages, which works; the M1 caption says "Open protocol detected … (not read in preview)" (replaced in round 8 by the pill).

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
2. **Bring the four routes into `ext/lib` cleanly**, not copied from `poc/`. Round 7b: the gate is the preview's quality check (`ext/lib/extract/quality.mjs`: posts without text or link, chrome repeated across posts, merged posts) with RSS fallback. The full candidates judge (finders x readers) stays in the poc, uncalibrated (round 8: no scoring contest, see Architecture). Move the DOM-shape finder, its field reading and the route rule out of `poc/dom` and `poc/combined` into the extractor. Route detection for routes 1 and 2 (feed links in the page, Bluesky handle, Mastodon instance) replaces the hand-made per-site table. Generic fixes still to make (findings 2026-12-08, "public sites"): "Reposted by" and wording beyond "reposted"; raw HTML leaking into text; author picked from page text ("Please reload this page", "Sponsor @…", "View profile"); count lines ("Score of 1", "0 answers"); item links to the story or question, not only to the author; view counts ("1M") never read as time; non-post items dropped (LinkedIn "Start a post", X promo blocks). Site gaps: YouTube author from the page or channel title; Hacker News and Lobsters keep both the article link and the discussion link. Table layouts and picture grids are covered by the DOM-shape finder.
3. **Draw the layer**: plain HTML and CSS on top of the page, cards for feeds (the look in `docs/wiki/layout.md`), Readability for articles (readable.js, larger title; job postings count). No request blocking in M1: the page has loaded its ads before the click, so barebrowse's blocklist moves to M2, where it pays off when barefeed loads pages itself. In M1 the reader handles ads: promoted, sponsored and suggested posts are dropped and counted, non-posts never appear. The layer shows a small **stats strip** per page: the route used and why; posts found and kept; how many have author, time, text, picture and link; how many each filter dropped (ads, social/activity, not followed, reposts, non-posts, off-column). This is how the user and we judge extraction quality without dev tools. The strip also shows timings (per stage and total). Round 7b: the caption line says what was rendered (it exists), and a short tag starts it: RSS / Protocol / Page · labelled / Page · DOM / Article (built, confirmed live). The preview is built and in live testing. Replaced in round 8: the layer keeps only a small pill; the strip and the detailed caption go to the stats page (M2).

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

Build order (decided 2026-12-24, round 8): feed-then-page with its memory, pill and stats JSON; then marking sites; then the newspaper.

**Done.** Missing titles on the labelled route (dropped without a warning, seen on dev.to's front page) and the six bugs from the branch review (commit 133c93a, 2026-12-24).

#### First piece: feed, then page

**Goal.** One click reads any page the best way available and remembers what worked on that site.

**Decided (user, 2026-12-24):**
- **Order, in both products:** the site's feed (RSS now, ATP later), then the page (labelled, then DOM). The first that passes wins; no scoring contest.
- **A grain of salt for feeds:** an empty, broken or non-matching feed is skipped. A method that keeps failing on a site loses its place.
- **Safe fallback everywhere:** when nothing passes, the reading with the fewest problems, marked as uncertain; when nothing is usable, say so plainly.
- **Memory:** one small, lightweight JSON in the extension's local storage, one source of truth, not a big system. Per site: what works, recent failures, reading counts, later the "marked" flag.
- **On screen:** only a small pill at the top saying how the page was read (RSS, page, article).
- **Stats:** the detailed caption and stats strip leave the layer. Their numbers accumulate in the JSON and show on a "barefeed stats" page of the extension, grouped per site. What that page shows is designed later.

**Proposed (to be confirmed):**
- **Feed match:** count how many of the feed's item links appear among all links on the page, not among the posts our reader found. A wrong page reading then cannot reject a good feed (hackaday.com front page: the reader picks the slider, the latest stories are linked on the page), and a feed that is not the user's (Reddit home advertises discover.rss) should fail. The threshold is measured, not guessed.
- A page that is one article or post stays the article; the site's feed never replaces it.
- The pill switches to the other reading (feed or page): a feed is often only the newest items or summaries, without Load more.
- The feed is fetched without cookies, as now. Memory needs the browser's `storage` permission, the first thing barefeed stores. Nothing is stored from private windows; the JSON never holds post text or full addresses.

**Go/no-go (proposed):** first a throwaway test on saved pages, none of them sealed. Riskiest assumption: the link match tells the page's own feed from another feed. Go only if Reddit home and X are not replaced by a wrong feed, no page reads worse than today because of a wrongly accepted feed, and some pages clearly improve. Otherwise stop and rethink.

**Out of scope for this piece (proposed):** marking sites, the newspaper, ad and tracker blocking, protocol routes (ATP, Mastodon), the old judge, the Hackaday list-finder fix.

#### Then: marking sites

While visiting a page the user marks it as a source for the newspaper. The mark is a flag in the same JSON.

#### Then: the newspaper (reading side in M4)

**Decided (user, 2026-12-24):**
- Built on demand or by a daily job, dated by day, kept up to 7 days, from the marked sites.
- The daily job opens the marked sites in tabs, lets them load, reads them and closes them. It runs only while Firefox is open; no offline building.
- Size is one setting, the number of pages: starts at 6, up to 50; the real maximum is measured (building, storing and drawing without slowness). This replaces small / medium / large.
- A simple classic newspaper layout: articles printed as full articles; short feed posts fill small spaces, classified-ad style; what does not fit continues on the next page.
- An edition is collated once, stored finished, and only displayed after that: opening it again never reads the sites or builds the layout again. Editions are pruned automatically after 7 days.

**Proposed:** finished editions are stored apart from the small per-site JSON, so that JSON stays small; a changed number of pages applies from the next edition.

Carried from round 6, not revisited in round 8: an edition is dated by capture (not the posts' own times), holds only posts new since the last one, and shows a source that failed (with its stats) instead of skipping it.

Known risk of background tabs: pages often do not lazy-load or load more there (hidden visibility, throttled timers and IntersectionObserver); measure before relying on it.

#### Also noted for M2, not in the build order

- Network ad and tracker blocking (barebrowse blocklist), for pages barefeed loads itself.
- **Parked: articles split by ad slots whose paragraphs are bare `<div>`s** (mostly tabloids) read only in part.
- **Click-to-fix:** the user clicks one post to correct a wrong feed guess; saved per site.

### M3 — Feeds

RSS 0.9x/1.0/2.0, Atom and JSON Feed parsing. Feed autodiscovery on the current page. OPML import and export. YouTube channel list → per-channel RSS. The protocol route (Bluesky, Mastodon, and Lemmy through its public API or per-community RSS): public handle in, follow list read publicly, one feed per followed account merged by time. Reading Bluesky and Mastodon through the protocol in the preview is left here (the preview uses the page reading). Mastodon accounts with a hidden follow list use a manual list. Mastodon allows 300 calls per 5 minutes per host, so polling is batched.

### M4 — Reader and newspaper

One chronological scroll: source, author, time, text, images in full, link to the original. Filter by source, unread only, mute words, star. Round 8 replaces round 6's two views and later journal: the newspaper (see M2) is the second product, dated by day, up to 7 days back. Whether this scroll is still wanted beside it is not decided.

### Later (not scheduled)

- Newspaper extras beyond round 8's simple layout: front page, sections sorted mechanically, flip pages. A generative UI (possibly A2UI) could render it.
- AI-assisted capture for pages the mechanical extractor cannot read.

## Open questions

- ~~LinkedIn ordering~~ Answered by M0: "Most recent first" exists, but LinkedIn resets to Most relevant between sessions.
- ~~Reddit home New = subscriptions only?~~ Answered by M0: Reddit's Following tab shows joined communities only (no Join buttons on 28 posts).
- Image link expiry on X and LinkedIn (not yet measured: needs a day-old run; carry into M2).
- How the product keeps feeds on their chronological view (sites reset it) and whether it may click view controls itself (M2 answers).
- ~~Refresh interval~~ Answered: once a day (round 6, also lowers ban risk); round 8: a daily job or on demand.
- Ban risk of the daily job's tabs on X and LinkedIn, even once a day (M2 answers).
- Exact shape of barebrowse's page-side export (decided when M2 starts).
- Login, bans and rate limits on Instagram, Facebook and Threads (M1b measures).
- ~~How Reddit's HLS video could play without a library~~ Answered round 7c: Reddit's video plays from the progressive mp4 the page lists (packaged-media-json); HLS and DASH stay still plus link.
- Post cards' font (sans as now, or serif like the article card for a newspaper look): decided with the newspaper layout.
- Known gaps (round 7c, accepted): Al Jazeera's Arabic date repeats in the article subtitle line (no Arabic date reader); a picture wrapped in a link is still dropped from article cards.
- ~~Recalibrating the full judge~~ Replaced in round 8: no scoring contest.
- How well login sites read in background (hidden or minimised) tabs, measured on signed-in Reddit, X and YouTube (M2).
- What goes into the paper when there is more than fits: equal share per site, newest first, some sites first.
- What the stats page shows.
- The real maximum number of pages, where editions are stored, whether pictures are stored with the edition (links may expire within the 7 days, see the image link expiry entry above) and what that costs in space (measure).
- How the newspaper gets an article's full text when the feed or listing holds only a summary.
- AT Protocol standardisation (informational, not blocking): the IETF chartered an ATP working group on 2026-03-19, first session at IETF 126; no RFC yet. It does not cover app APIs such as Bluesky's public AppView, which route 2 uses. Watch for changes.
