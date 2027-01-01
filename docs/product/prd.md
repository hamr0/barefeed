# barefeed — PRD

Status: 2026-12-30. Module 0 closed: go on all three sites (one accepted deviation, see M0 result). Module 1 closed: live checks and gates done 2026-12-23, merged to m0 (findings, "2026-12-23: M1 live checks in real Firefox"). M2: the tab test was a go, with caveats (findings, "2026-12-25: tab test (go/no-go for the newspaper), first runs"); following pages and the newspaper are built and live-checked by the user. The first public version, 1.0.0, is released and submitted to Firefox Add-ons (see First public version). Now: the Chrome version (findings, "Chrome port", parts 1 to 3).

This file is the decision portal. It changes as POCs report back. A result that flips the go/no-go or a module's assumption is a spec change here, not a footnote. Results and learnings go to `docs/wiki/findings.md`, named below by section.

## Problem & goal

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS and open protocols fix this for sites that offer them. The hard sources are social media with no RSS and no open protocol, and news without ads.

**Goal.** A Firefox extension you open to read everything you follow in one place: text, video and pictures, easy and lightweight, no ads, no recommendation algorithm, your own choice of sources. It uses your own logins in your own browser. No server, no account, no paid service.

**Two products (decided 2026-12-24, round 8).** (a) The switch view: one click on any page, no ads, focused reading. (b) The newspaper: made only when the user presses Generate (round 13), dated, the last 7 newspapers kept, built from the pages the user chooses by marking them while visiting (a page by its address, round 12); no guessing. The switch view cleans up the page or article the user is on. Both read the page itself (round 9).

**Priority (decided 2026-12-12).** Effort goes where no easy route exists.

| Order | What | Effort |
|---|---|---|
| Now | Reddit, X, YouTube, news outlets | Tuned, tested live |
| Now (easy) | Bluesky, Mastodon, Lemmy, any RSS site | Cheap; no tuning. The preview reads Bluesky, Mastodon and Lemmy as pages; protocol reading is M3 |
| Next | Instagram, Facebook, Threads (after Reddit) | Capture and measure first, like M0 |
| Kept | LinkedIn | Stays as it is, no regressions, no tuning |

## How it works in plain words

- **The page first, the feed as backup (round 9).** Both products read the page itself. The site's feed (RSS, Atom, JSON Feed) is used when a page cannot be read, as M1 does now. News: partial coverage of a front page is accepted (2026-12-10): clean separate stories beat full count.
- **Open protocols** (protocol reading, ATP included, is M3): Bluesky, Mastodon and Lemmy are public APIs, cheap to read, no tuning effort. The preview reads them as pages (M3 reads the protocol).
- **Extractor for the hard sources**, with no feed and no protocol: Reddit and X first, then Instagram, Facebook, Threads; LinkedIn as it is. It is mechanical, no AI: it reads the page's accessibility tree the way barebrowse does, finds the repeated post blocks, and keeps author, text, images, link and time. It drops anything marked Promoted, Sponsored, Suggested or Ad.
- **Chronological views only.** Reddit home sorted New, X Following tab. barefeed shows posts in the order the page gives them (the newspaper picks stories from the followed pages in turn, rounds 9 and 12).
- **Show what the feed shows.** Long posts stay cut where the site cuts them ("Show more", "see more"). Click to read the rest on the site. No second fetch per post. (The newspaper prints articles in full, round 8.)
- **Posts keep their structure (2026-12-23).** Bullets, lists, bold, links, quotes and code show in post cards, built from the same block model as articles (see Article view). Links to the post itself are drawn as plain text.
- **Firefox 148 or newer (2026-12-23).** The first version with the browser's HTML sanitizer (`Element.setHTML`), which every fetched next page goes through.
- **Images shown in full, each once.** Video: a plain file Firefox plays (mp4, webm, ogg) plays in the card, muted, no autoplay, preload none. Every video shows a still, derived from the link for known hosts when the page gives none. Reddit's own videos play from the progressive mp4 the page lists. YouTube and streaming formats (HLS, DASH) stay still plus link.
- **Sensitive content.** Sensitive or spoiler covers are a non-goal (decided 2026-12-21). Posts show as the page reading finds them, no cover.
- **Plain look.** Styling beyond the plain layer waits for the newspaper layout. One exception (round 7c, 2026-12-21): the article card gets minimal reader typography, like Firefox Reader View. Post cards keep their font (sans) until the newspaper layout decides it (2026-12-21): the user is fine with the article card's serif and asked to leave post cards as they are.
- **Article view (round 7c).** An article reads like Firefox Reader View. It keeps links (http and https only), emphasis, lists, quotes, simple tables, code blocks with their line breaks and indentation (2026-12-23), and pictures with their captions in place. The card is built element by element from an allowlist, never from page HTML. The header shows site, title, author, date and reading time. Wikipedia-style pages (long readable text, a long reference list, no og:type) count as articles. Two gaps are accepted (see Open questions).
- **Storage (round 8; replaces the built-in database and its 30-day prune).** One small, simple JSON in the extension's local storage, the one source of truth for what barefeed remembers. The newspapers are stored finished in the extension's local storage, apart from the counts: the last 7, with picture addresses, not pictures.

## Architecture: four routes, one post shape

The numbers name the routes; since round 9 they are not an order. The page (routes 3 and 4) is read first; route 1 is the backup when the page cannot be read; route 2 is not used until M3.

1. **RSS.** Detected from the page's feed links (RSS, Atom, JSON Feed). Covers news, blogs, YouTube channels.
2. **Open protocol.** Detected from the page: a Bluesky handle or a Mastodon instance. Public API, no login. The user gives only their public handle. The follow list is read publicly, then one feed per followed account is read and merged by time. Lemmy joins here (M3, not built): its public API or per-community RSS is the way in.
3. **Labelled page.** The accessibility-tree finder (site labels, growing container, same column). For pages that label their posts: Reddit, X.
4. **Unlabelled page.** The DOM-shape finder (the repeated-shape container). For pages with no labels: Hacker News, Lobsters, YouTube, Stack Overflow, GitHub.

- **Route rule between 3 and 4 (stays until something shows it should change; round 8's "labelled, then DOM, first that passes wins" went with that round's order and was not built):** the tree finder wins when it keeps at least half as many items as the DOM finder's best container and its posts fill more fields (author, time, text, own link); a tie goes to the DOM finder. The two numbers (0.5 share, fill-in weights) are fitted to saved pages and must be re-checked (see M1 test bar; findings, "Route rule").
- Routes 3 and 4 always end in our own field reader and the same filters (ads, social activity, not followed, reposts, non-posts, off-column). No page-to-Markdown converter touches a whole item.
- **One post shape and one Markdown writer** for all four routes. The model is `docs/wiki/layout.md`; the golden output is the private reference folder `ext/test/fixtures/reference/2026-12-08/`.
- **Turndown only for formatting text inside a post** (it fails on whole items, findings, "Turndown on single items"). **Readability for article pages** (barebrowse's `readable.js`): switched in (round 7b), then the card rebuilt in the Reader View style (round 7c, see Article view). Job postings and similar single pages count as articles.

### Automatic, self-checking flow (round 6; candidates, pick and lookup table replaced in round 8)

**Replaced in round 8 (2026-12-24).** The round 6 design built several readings of a page (finders x readers), scored each with no answer key, picked field by field and kept a per-site lookup table. It was never in M1 (round 7b). Now (round 9): the page is read, the feed is the backup, no scoring contest, and one small JSON of memory (see M2). The judge stays in the poc, uncalibrated; the one hard-coded reader still does not hold (findings, "2026-12-08 — Breakage survey, comparison reader, automatic flow"). Field priority, the checks, Loading more and the quality floor below still apply.

**Field priority:** text + pictures/video + link first. Author only when the page shows it. Time is not a focus now (shown content is assumed recent).

**Preview checks and single posts (the M1 gate).** The preview runs the quality check itself (`ext/lib/extract/quality.mjs`): in M1 a page reading that fails it opens on the site's feed when one exists, else stays with a warning. It checks posts without text or link, chrome repeated across posts, and merged posts. Merged (2026-12-22) means the post's own element holds two or more separate headlines, not that its text is long. A page that is one post or article is read as one card (`ext/lib/extract/article.mjs`).

**Loading more (preview).** The layer reads about 50 posts, then "Load 50 more":
- It scrolls the feed's own scroll box (and the window) in small steps, reading after each.
- When scrolling gives nothing, it presses the page's own "Show more" / "Load more", or fetches a same-site "More" / "Next" / rel=next page. A fetched page goes through the browser's HTML sanitizer before its items are put in the list (2026-12-23).
- Never menus, navigation, header, footer, forms or other sites.
- These are read-only actions, consistent with "never write to a site".

**Quality floor** (a reading passes only if all hold; round 8: when nothing passes, see the safe fallback in M2):

| Measure | Floor |
|---|---|
| Text, title or picture/video present, no chrome | ≥ 90% of posts, and text or title in ≥ 50%; chrome in ≤ 5% |
| Real pictures/video | ≥ 90% of the posts that show media |
| Own absolute link | ≥ 90% of posts |
| Post count | within ±20% of the repeated-controls count, when controls exist |
| Recall against the site's feed | ≥ 70%, when it has one |
| Author | only when shown; never a category or label |
| Pictures | each picture once: no blurred backdrop, no hidden zoom copy, size variants keep the largest |
| Label-only posts | none ("Topic: War", "Analysis by ..."): a card of only a label is not a post (dropped by the non-post rule) |

## Decisions (signed off 2026-12-08)

- Firefox first, then Chrome. Manifest V3 extension.
- Generic extractor first, no per-site code. Small per-site hints only where module 0 measures a failure.
- How new posts arrive: try three ways and compare. (a) Capture as you browse: the extension reads the page when you visit it. (b) Scheduled refresh: the extension loads each followed page in a hidden tab and reads it there. (c) A "build today's edition" button (round 7b): real tabs in a separate minimised window. **Replaced in rounds 8 and 13:** the newspaper is built only on demand, opening the followed pages in tabs (see M2).
- Standard feeds are parsed with the browser's own XML and JSON parsers. No feed library unless that takes more than 100 lines.
- Reader UI: plain HTML and CSS, no UI library.
- Storage: one small JSON in the extension's local storage (round 8, replaces IndexedDB). No SQLite (it would need a ~1 MB WebAssembly dependency).
- Editions are stored finished and the last 7 are kept, however old; the next one takes the place of the oldest (replaces the 30-day auto-prune and the star that kept a post past it).
- YouTube: read your channel list once from youtube.com/feed/channels with the extractor, then follow each channel's RSS (M3; not revisited since round 9 made the page come first and the newspaper's sources the user's own choice).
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

- Sync across devices. Phone app. Any browser but Firefox and, after it, Chrome (see First public version).
- Any server, self-hosting, account or paid service.
- AI of any kind (for now; see Later).
- Posting, liking, replying or any write to a site. barefeed only reads.
- Comment threads.
- Expanding cut-off posts or fetching full articles automatically. Click through instead. Exception (round 8): the newspaper prints articles in full.
- Streaming video (HLS, DASH) in the card: still plus link only.
- Notifications. Sharing.
- TikTok (later, as an extractor source; no reason to move it up).
- Generative layouts, A2UI (see Later). The newspaper layout is in scope (M2 and M4; its look is set by round 13). Styling beyond the plain layer waits for it (the article card's reader typography is the one exception, round 7c). The font of post cards is decided with the newspaper layout (2026-12-21).
- Sensitive or spoiler covers (decided 2026-12-21).
- Reading Bluesky and Mastodon through their protocol in the preview (M3). The preview reads them as pages, which works; the M1 caption says "Open protocol detected … (not read in preview)" (replaced in round 8 by the pill).

## Modules

One at a time. Each works alone, then connects to what is built, before the next starts. Never ship a POC.

### M0 — Extractor test (the go/no-go)

A barebrowse script, not an extension, run against the user's logged-in Firefox. Sites: Reddit (home, New), X (Following), LinkedIn (feed). Output: items as JSON (author, text, images, link, time, source) plus a score against the pass bar.

Test bench changed 2026-12-08: copying logins into a separate browser failed for Reddit and X (findings, "2026-12-08: M0 run 1 and run 2 (barebrowse, copied cookies)"), so M0 runs in a temporary extension inside the user's own Firefox. Spec change, signed off.

Also answers, as facts:
- Does LinkedIn offer a newest-first feed? If not, we see only what LinkedIn picks (minus promoted/suggested), re-sorted by time.
- Is Reddit home sorted New limited to the user's subscriptions?
- Do X and LinkedIn image links still load a day later (signed links may expire)? If often broken, images get saved locally (a later spec change).

**Result (2026-12-08): go.** Scored on the chronological views (findings, "2026-12-08: M0 in-browser runs on the chronological views, layered feed detection").

| Site | View | Result |
|---|---|---|
| Reddit | Following, Sort by New | Pass. |
| X | Following, sort Recent | Pass. Times only as X shows them; X puts no exact time in the page. |
| LinkedIn | Most recent first | Pass except post links. **Accepted deviation:** LinkedIn items link to the author's profile, not the post; reading post ids would be per-site code (findings, "2026-12-08: LinkedIn post links, M0 closed"). Revisit in M2 if a direct link matters in daily use. |

Decided along the way (signed off by the user 2026-12-08):
- **Feed detection is layered:** the site's own labels (`feed`/`article` roles) first, else the container that grows while scrolling, then a same-column check. Sidebars and landmark regions are never the feed.
- **Only original posts by sources the user follows.** Dropped: ads, "likes this / commented / Followed by" activity, reposts, posts whose author shows a Follow or Join button. Kept per post: author, time, text, pictures, video still, link. Engagement (likes, comments, saves) is a click on the link.
- **Output is clean Markdown** of the extracted posts (Turndown-style) when there is no RSS. Whole-page conversion and Readability were rejected for feeds (findings, "2026-12-08: Reddit private RSS, render comparison, "only posts" filter").
- **Reddit private RSS is off** (same findings section). Reddit stays on the extractor.
- **Chronological views need a click:** X Following + Recent, LinkedIn Most recent first (resets between sessions), Reddit Following + New. The M0 bench clicks these itself; how the product handles it is an M2 question.

### M1 — Read this page

Click the extension on any page and it redraws the page cleanly in a full-screen layer on top. Article pages: Readability text with pictures in frames, late-loading pictures filled in. List and feed pages: the extractor, one card per post (author, time, text, pictures, link), the same clean Markdown-style output decided in M0. Nothing stored, nothing scheduled. Closing the layer returns the untouched page.

Plan, in order (signed off 2026-12-08):
1. **Rewrite the extractor cleanly**, not copy the M0 POC. One small module built on barebrowse's page-side tree code (`ax-snapshot`, `prune`), with the M0 rules: layered feed finder (site labels → growing container → same column), ad / activity / repost / not-followed filters, Markdown-style output. Designed to learn the feed container once and read only new posts (M2 needs this), not to re-read the whole page per screen.
2. **Bring the four routes into `ext/lib` cleanly**, not copied from `poc/`. Round 7b: the gate is the preview's quality check (`ext/lib/extract/quality.mjs`: posts without text or link, chrome repeated across posts, merged posts) with RSS fallback. The full candidates judge (finders x readers) stays in the poc, uncalibrated (round 8: no scoring contest, see Architecture). Move the DOM-shape finder, its field reading and the route rule out of `poc/dom` and `poc/combined` into the extractor. Route detection for routes 1 and 2 (feed links in the page, Bluesky handle, Mastodon instance) replaces the hand-made per-site table. The generic fixes and site gaps to close are listed in findings, "2026-12-08: public sites without login, generic extractor (M0 code, no new rules)".
3. **Draw the layer**: plain HTML and CSS on top of the page, cards for feeds (the look in `docs/wiki/layout.md`), Readability for articles (readable.js, larger title; job postings count). No request blocking in M1: the page has loaded its ads before the click, so barebrowse's blocklist moves to M2, where it pays off when barefeed loads pages itself. In M1 the reader handles ads: promoted, sponsored and suggested posts are dropped and counted, non-posts never appear. The layer shows a small **stats strip** per page: the route used and why; posts found and kept; how many have author, time, text, picture and link; how many each filter dropped (ads, social/activity, not followed, reposts, non-posts, off-column). This is how the user and we judge extraction quality without dev tools. The strip also shows timings (per stage and total). Round 7b: the caption line says what was rendered (it exists), and a short tag starts it: RSS / Protocol / Page · labelled / Page · DOM / Article. Replaced in round 8: the layer keeps only a small pill; the strip and the detailed caption leave the layer (M2): their counts feed the stats page, and pressing the pill shows the details (round 11).

Test bar for step 2, three parts:
- **Golden reference.** The rewritten extractor reproduces the accepted combined output (`ext/test/fixtures/reference/2026-12-08/`, gitignored, private) from the saved trees and page HTML of every M0 run, checked against each site's RSS where it has one.
- **Held-out set.** About 5 public sites nobody tuned on, for example a Discourse forum, a WordPress blog index, dev.to, a Lemmy community, a news listing page. The 0.5 share and the fill-in weights are re-checked here, not only on the 12 saved pages. A threshold that only works on the 12 is a bug.
- **Live pages.** Runs on live Reddit, X and YouTube (signed in, real Firefox).

Round 7 (2026-12-12) regroups the bar by priority. The 21-site breakage survey, the held-out sets and the sealed set are now regression guards, not tuning targets; ABC Australia (`abcau`) and Medium (`medium`), both on the sealed survey list, no longer count as unseen (findings, "2026-12-08 — Breakage survey, comparison reader, automatic flow"). Tuning effort goes to live signed-in runs on the target sites, with the user as final judge in real Firefox. The XenForo forum index change is accepted (findings, "Sectioned front pages: unite / split on fresh pages (2026-12-10)").

| Group | Sites | Bar |
|---|---|---|
| Must pass | Reddit and X (signed in, live Firefox) | M0 bar plus media: pictures once, video still or player |
| Must work | YouTube (home, subscriptions, watch page), news outlets (page first, feed as backup; front pages read as separate stories, partial OK) | Items readable, media present |
| Easy routes, regression only | Bluesky, Mastodon, Lemmy, any RSS site | As now |
| Kept, not tuned | LinkedIn, HN, Lobsters, Stack Overflow, GitHub, NOS | No regressions |
| Next targets (capture and measure first) | Instagram, Facebook, Threads | Module-0-style test before any build |
| Readability | nos.nl article, one blog article | Clean text with pictures |

Done when: the rewritten extractor passes the golden reference, the held-out set and the live runs, and on signed-in Reddit, X, YouTube, a news outlet and one blog article the layer shows the content with its pictures (each once), video as still or player, and no ads; LinkedIn does not regress; closing the layer returns the page.

### M1b — Next social targets

Instagram, Facebook, Threads, in that order after Reddit. Each starts with an M0-style capture and measure (signed in, live Firefox, the M0 bar); nothing is built until it says go. Not started.

### M2 — Extension shell

Build order (round 9, 2026-12-25): the tab test; then the pill, JSON and stats; then marking sites (pages, round 12); then the newspaper.

**Done.** Missing titles on the labelled route and the six bugs from the branch review (commit 133c93a; findings, "2026-12-24: review bugs fixed, and what was still wrong").

**Reading order (user, round 9).** The switch view is on demand: it cleans up the page or article the user is on. It and the newspaper read the page itself; the site's feed is the backup when a page cannot be read, as M1 does now.

Round 8's "feed before page" order was tested on 2026-12-24 (matching a feed to a page by its links): no-go (findings, "2026-12-24: feed first by link match, no-go").

#### First: tab test (go/no-go for the newspaper)

A throwaway test, run by the user in real Firefox. Riskiest assumption: sites, including Reddit and X with the user's login, can be loaded and read in tabs the user is not looking at, then closed. Pages there often do not lazy-load or load more (hidden visibility, throttled timers and IntersectionObserver). No go: stop and rethink the newspaper.

**Where it stands (2026-12-25):** go, with caveats. The user's live rerun passed on Reddit and X. The other six sites and the articles rest partly on virtual-screen runs. Pass marks (set before the first run), results and caveats: findings, "2026-12-25: tab test (go/no-go for the newspaper), first runs".

**Direction (user, round 10, 2026-12-25; not a settled design).** The newspaper may read each site by a ladder: a hidden background tab, then a new tab in front, then a new window of its own. It remembers per site which one worked, in the same small JSON that holds the stats. The mark test (2026-12-26): YouTube, Bluesky and Mastodon needed an own window, and X's pictures were missing in a hidden tab.

#### Then: pill, JSON and stats

**Done.** Confirmed live by the user on 2026-12-26 (commit 9f1bd9c), with the site name as a heading above the posts (45814bd, 02394c0).

**Decided (user, round 8; stats and pill updated in round 11):**
- **On screen:** only a small pill at the top saying how the page was read (RSS, page, article, or a single post without its comments).
- **Memory:** one small, lightweight JSON in the extension's local storage, one source of truth, not a big system. Per site: what works, recent failures, reading counts. The follow list is stored apart from the counts (round 12, see marking sites). A method that keeps failing on a site loses its place.
- **Safe fallback everywhere:** when nothing passes, the reading with the fewest problems, marked as uncertain; when nothing is usable, say so plainly. An empty or broken feed is skipped.
- **Stats:** the detailed caption and stats strip leave the layer. Their counts add up in the JSON and show on a "barefeed stats" page of the extension.

**Decided (user, round 11, 2026-12-26).** The stats page is built.
- **Only what matters to users,** not too much noise:
  - most used websites (by barefeed readings, not other browsing);
  - posts read and articles read;
  - how pages are read (page, DOM, site feed; ATP once it is built);
  - failures;
  - ads hidden;
  - what each feed is made of (posts, ads, reposts and suggestions);
  - later, the days a newspaper was made (added with the newspaper).
- **Counts, not a fixed page:** the JSON holds the counts, so what the page shows can be changed later.
- **Words:** ads are "hidden", not "blocked": the page has already loaded them. The share is called "posts", not "people you follow": on an algorithm view the reader cannot tell who is followed.
- **Pill:** small. Amber with a short reason when the reading is uncertain. Pressing it shows the technical details, which are hidden otherwise (orchestrator's choice, to keep them for troubleshooting).
- **Stored:** site names and counts per month, for 12 months. No post text, names or page addresses (the one exception is the address of a followed page, which is not part of the stats, round 12). Nothing from private windows. A Clear button, for the stats only.
- **Permission:** memory needs the browser's `storage` permission (agreed). It is the first thing barefeed stores.
- **Left out:** tips on who to unfollow, because they would mean storing people's names.

#### Then: marking sites

**Done.** Confirmed live by the user on 2026-12-26 (commits 12a1672, d437576, fffc9c6).

**Decided (user, round 12, 2026-12-26):**
- **What is marked is a page, by its address** (a landing page, a section, one subreddit), not the whole site.
- **A + in the overlay bar adds the page.** It is available only once barefeed has read that page, so nothing is added untested. barefeed refuses a page it cannot read. Do not overpromise.
- **A list of what the user follows,** with Unfollow at any point.
- **20 pages is the suggested number.** More is allowed, with a note that it gets slower. The capture time is measured in batches first.
- **Clear wipes the stats only,** never what is followed.

**Proposed by the orchestrator, accepted by the user ("go", round 12):**
- No adding by typed address in the first version. No Reset button: unfollow one by one.
- + is off, with a reason, when the reading is uncertain. It is not offered on single articles or in private windows.
- Pressing + also makes barefeed open and read the page by itself once, the way the newspaper will, and refuses if that fails (YouTube read fine in front and gave nothing in a hidden tab). In Chrome (2026-12-30), where a hidden tab is not drawn, a page read well there but short of the 25 posts a paper first asks for is read in a window too, and `window` is kept when the tab gave under 80% of it (findings, "2026-12-30: Chrome port, part 2").
- The Following list is its own extension page.
- Marks are stored apart from the monthly counts, so Clear cannot remove them. Following a page means storing its address: the one exception to "no page addresses", which stays true for the stats.
- Known limit: X's "For you" and "Following" share one address, so barefeed gets whichever X opens.
- First a small throwaway test: can + bring up Firefox's permission question from the overlay, and how long do 5, 10 and 20 pages take. If + cannot, it opens a small barefeed page with an Allow button.

**Answered by the mark test (2026-12-26;** findings, "2026-12-26: mark test (permission for +, time for 20 pages)"):
- + cannot ask from the overlay. barefeed's own page with an Allow button is needed: following a page takes +, then Allow.
- 20 pages took 189 s, three at a time.
- The suggested number stays 20.

Following a page also needs Firefox's permission for its site: `activeTab` does not cover tabs barefeed opens itself.

**Decided (user, 2026-12-26): approval once, for all sites.** It replaces asking site by site. Firefox asks the first time a page is followed, and not again. barefeed only opens pages the user follows or is adding.

The check on every follow stays. A page that reads fine in front of the user can fail when barefeed opens it unattended.

#### Then: the newspaper

**Done.** Built and confirmed live by the user on 2026-12-28 (commits dc3dfd1, 9a60cef, 09b1966, 6f9b865).

**Decided (user, rounds 8 and 9):**
- Made from the pages the user follows (round 12); no guessing. When it is built and how long it is kept: see round 13.
- On fetch, barefeed opens the followed pages in tabs, reads the stories, opens each article it needs for the full text, closes every tab it opened, and stops when the chosen number of pages is filled or the pages have nothing more (round 13). It runs only while the browser is open; no offline building.
- **In Chrome (2026-12-30)** the same runner and layout run in an offscreen document, since the background there is a service worker with no document; everything that needs the extension's APIs stays in the background. The Chrome manifest adds `offscreen` and `unlimitedStorage` (findings, "2026-12-30: Chrome port, part 3"). A followed list that brings nothing new further down in a hidden tab that was not drawn is read once in a window, and in a window for the rest of the run when that brings more (2026-12-30).
- Which stories get in: go round the followed pages in turn, taking the next story from the top of each, until the pages are full.
- Size is one setting, the number of pages: starts at 6, up to 50. Measured 2026-12-28: 50 pages are made, stored and drawn without slowness when the followed pages have enough; from public sites it took 22.5 minutes (findings, "2026-12-28: two wrong messages and three risks of the newspaper").
- Articles are printed as full articles; what does not fit continues on the next page. The look is round 13's (it replaces the simple layout with posts classified-ad style).
- An edition is collated once, stored finished, and only displayed after that: opening it again never reads the sites or builds the layout again. Older editions are pruned automatically.

Tabs are opened at most three at a time. Finished editions are stored apart from the small per-site JSON, so that JSON stays small; a changed number of pages applies from the next edition.

Carried from round 6, not revisited since: an edition is dated by capture (not the posts' own times) and shows a source that failed (with its stats) instead of skipping it. (Its "only new posts" is restated in round 13.)

**Decided (user, round 13, 2026-12-26 and 27):**
- **On demand only:** a Generate button in the extension. No timer and no daily job (simpler, no CPU use in the background).
- Every press makes a new paper. The last 7 newspapers are kept. The Vol. number counts every paper generated.
- **On the Dashboard:** the latest paper on one line (Open, Generate, pages, Delete), and under it a line of the earlier papers, each with its own Delete. Delete asks first; the Vol. is not used again and the stories stay printed.
- **A followed page that could not be read** in the last run says so in the followed list, with the date and reason, until a run reads it.
- A paper never repeats a story from an earlier paper; when in doubt whether two posts are the same story, a rare repeat is preferred to losing a story for good. When the new stories do not fill the chosen pages, barefeed loads more from the followed pages. The paper is shorter when they give no more, when the time runs out, or when its last pages cannot be filled and are left off; in the last case it says how many stories would not fill a page (2026-12-30).
- **A post is unique by its own id and writer (user, 2026-12-30):** the same news posted by different people is not brought together. Social media repeats itself by nature; out of focus, a known limit. One exception, kept as the code has it (user, 2026-12-31): the same text of 25 or more letters and digits, posted twice (by two people, or by one with two pictures), is printed once, the first only. As the code stands, two posts whose own link is the same article's address (a link list) are also printed once.
- **On screen:** one upright page at a time, about two screens tall, seen whole with one scroll. A flip button with a simple page-turn animation. Responsive.
- **Look:** a traditional newspaper in Times Roman, an article in the middle with posts around and above it, a source pill on each story. Colour pictures, and a button that turns the paper black and white.
- The sample in `poc/paper/` is the look to match (approved 2026-12-27), with its blackletter "Barefeed" logo and the two boxes beside it.
- **Line under the logo:** Vol. | weekday and date | pages | posts | articles | View last 7 newspapers.
- **Links:** a post opens its original (Reddit, X); an article link opens in barefeed's article view, not on the website.

#### Also noted for M2, not in the build order

- Network ad and tracker blocking (barebrowse blocklist), for pages barefeed loads itself.
- **Parked: articles split by ad slots whose paragraphs are bare `<div>`s** (mostly tabloids) read only in part.
- **Click-to-fix:** the user clicks one post to correct a wrong feed guess; saved per site.

### First public version (decided 2026-12-28)

- **Order:** Firefox Add-ons first, then Chrome. Instagram and the other next targets may be looked at alongside, not before this is closed.
- **Name:** "Barefeed" (hints, titles and messages inside the extension say "barefeed"; the masthead keeps the capital). Version 1.0.0, id `barefeed@hamr0.github.io`. The store page links the GitHub repository; categories Feeds, News & Blogging, then Social & Communication. Public listing, Firefox desktop first, not Android. Minimum Firefox stays 148. No data collected (`data_collection_permissions`: none).
- **No pop-up window** for feeds that stop loading in a hidden tab: they may stop early, and the listing says so.
- **Saved papers keep picture addresses only**, not picture files. A picture that is gone later leaves an ornament.
- The listing text is `docs/product/amo-listing.md`; the source package is built as `BUILD.md` says. Only the user creates the Mozilla account, picks the support email and submits.

### M3 — Feeds

RSS 0.9x/1.0/2.0, Atom and JSON Feed parsing. Feed autodiscovery on the current page. OPML import and export. YouTube channel list → per-channel RSS. The protocol route (Bluesky, Mastodon, and Lemmy through its public API or per-community RSS): public handle in, follow list read publicly, one feed per followed account merged by time. Reading Bluesky and Mastodon through the protocol in the preview is left here (the preview uses the page reading). Mastodon accounts with a hidden follow list use a manual list. Polling is batched because of Mastodon's rate limit (findings, "Open protocols (poc/protocol, 797ad83)").

### M4 — Reader and newspaper

One chronological scroll: source, author, time, text, images in full, link to the original. Filter by source, unread only, mute words, star. Round 8 replaces round 6's two views and later journal: the newspaper (see M2) is the second product, with the last 7 newspapers to look back on. Whether this scroll is still wanted beside it is not decided.

### Later (not scheduled)

- Newspaper extras beyond round 13's layout: front page, sections sorted mechanically (flip pages moved into scope in round 13). A generative UI (possibly A2UI) could render it.
- AI-assisted capture for pages the mechanical extractor cannot read.
- Bringing together the same news posted by different people in one paper, for example by comparing the words two posts share (Jaccard similarity).

## Open questions

- ~~LinkedIn ordering~~ Answered by M0: "Most recent first" exists, but the site resets it (findings, "2026-12-08: Reddit private RSS, render comparison, "only posts" filter").
- ~~Reddit home New = subscriptions only?~~ Answered by M0: yes, on the Following tab (findings, "2026-12-08: M0 in-browser runs on the chronological views, layered feed detection").
- Image link expiry on X and LinkedIn (not yet measured: needs a day-old run; carry into M2).
- How the product keeps feeds on their chronological view (sites reset it) and whether it may click view controls itself (M2 answers).
- ~~Refresh interval~~ Answered: once a day (round 6, also lowers ban risk); round 8: a daily job or on demand; round 13: on demand only.
- Ban risk on X and LinkedIn of the tabs each Generate opens, pressed as often as the user likes (M2 answers).
- Exact shape of barebrowse's page-side export (decided when M2 starts).
- Login, bans and rate limits on Instagram, Facebook and Threads (M1b measures).
- ~~How Reddit's HLS video could play without a library~~ Answered round 7c: Reddit's video plays from the progressive mp4 the page lists (findings, "2026-12-23: M1 live checks in real Firefox"); HLS and DASH stay still plus link.
- Post cards' font (sans as now, or serif like the article card): the newspaper is in Times Roman (round 13); the switch view's cards are still open.
- Known gaps (round 7c, accepted): the Al Jazeera Arabic date and pictures wrapped in a link, in article cards (findings, "2026-12-23: M1 live checks in real Firefox").
- ~~Recalibrating the full judge~~ Replaced in round 8: no scoring contest.
- ~~How well login sites read in tabs the user is not looking at~~ Answered by M2's tab test: Reddit and X gave the front tab's post count in a background tab and in an own window; X had far fewer pictures in the background, and YouTube gave no posts there (findings, "2026-12-25: tab test (go/no-go for the newspaper), first runs").
- How the ladder notices missing pictures in a hidden tab (X): its rule does not look at pictures (same findings section).
- How the ladder knows a rung failed without a front tab to compare with: not finished, too few posts, quality check failed, a front page read as one article (round 10).
- What the ladder does when no rung passes but the site's feed works (dev.to; findings, "2026-12-25: tab test (go/no-go for the newspaper), first runs").
- A front page can be misread in a narrow window, which limits the window size the newspaper can use (same findings section).
- ~~What goes into the paper when there is more than fits~~ Answered round 9 (pages, not websites, since round 12): the followed pages in turn, the next story from the top of each, until the pages are full.
- ~~What the stats page shows~~ Answered round 11: see M2, pill, JSON and stats.
- ~~Whether + can bring up Firefox's permission question from the overlay, and how long capturing 5, 10 and 20 pages takes~~ Answered by the mark test (2026-12-26): it cannot, so +, then Allow on barefeed's own page; 20 pages took 189 s at three at a time; the suggested number stays 20.
- ~~The real maximum number of newspaper pages (measure)~~ Answered 2026-12-28: 50 pages hold (see M2, the newspaper).
- How long a Generate takes when many articles are opened (measure).
- A cap on how much is loaded from the followed pages to fill a paper.
- ~~How the newspaper gets an article's full text when the listing holds only a summary~~ Answered round 9: it opens each article it needs in a tab.
- AT Protocol standardisation (informational, not blocking): it does not cover the app APIs route 2 uses; watch for changes (findings, "2026-12-08: facts checked before the PRD").
