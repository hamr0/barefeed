# barefeed — PRD

Status: round 4, 2026-12-08. Module 0 closed: go on all three sites (one accepted deviation, see M0 result). Module 1 next.

This file is the decision portal. It changes as POCs report back. A result that flips the go/no-go or a module's assumption is a spec change here, not a footnote. Learnings go to `docs/wiki/findings.md`.

## Problem & goal

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS fixes this for sites that still publish feeds. Reddit, X and LinkedIn do not.

**Goal.** A Firefox extension you open to read everything you follow in one place: one chronological scroll of text and pictures, no ads, no recommendation algorithm, your own choice of sources. It uses your own logins in your own browser. No server, no account, no paid service.

## How it works in plain words

- **RSS first, always.** If a site has a feed (RSS, Atom, JSON Feed), barefeed uses it. That covers news (nos.nl), blogs and YouTube subscriptions (per-channel RSS).
- **Extractor only as a fallback**, for sites with no feed: Reddit, X, LinkedIn. It is mechanical, no AI: it reads the page's accessibility tree the way barebrowse does, finds the repeated post blocks, and keeps author, text, images, link and time. It drops anything marked Promoted, Sponsored, Suggested or Ad.
- **Chronological views only.** Reddit home sorted New, X Following tab. barefeed sorts everything by post time.
- **Show what the feed shows.** Long posts stay cut where the site cuts them ("Show more", "see more"). Click to read the rest on the site. No second fetch per post.
- **Images shown in full. Videos are a still image plus a link back.**
- **Storage** in the browser's built-in database (IndexedDB). Posts older than 30 days are deleted on refresh, unless starred.

## Decisions (signed off 2026-12-08)

- Firefox only. Manifest V3 extension.
- Generic extractor first, no per-site code. Small per-site hints only where module 0 measures a failure.
- How new posts arrive: try both and compare. (a) Capture as you browse: the extension reads the page when you visit it. (b) Scheduled refresh: the extension loads each followed page in a hidden tab on a slow timer (30–60 min) and reads it there. Keep whichever works, or both.
- Standard feeds are parsed with the browser's own XML and JSON parsers. No feed library unless that takes more than 100 lines.
- Reader UI: plain HTML and CSS, no UI library.
- Storage: IndexedDB. No SQLite (it would need a ~1 MB WebAssembly dependency).
- 30-day auto-prune. A star keeps a post past 30 days.
- YouTube: read your channel list once from youtube.com/feed/channels with the extractor, then follow each channel's RSS.
- New repo `barefeed`. Reuse barebrowse's page-side modules (`ax-snapshot.js`, the repeated-sibling rules in `data.js`, `prune.js`, Readability via `readable.js`, `blocklist.js`) by import, not by copy. barebrowse may need a small export of its page-side modules; that change is the user's call when M2 starts.
- Reader mode draws on top, not instead: a full-screen layer over the untouched page. The site's scripts see no change, closing the layer gives the page back. The page underneath still loads; ad and tracker requests are blocked with barebrowse's blocklist patterns to lighten it.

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

Fails on a site → that site gets per-site hints, or is dropped. Fails on all three → stop.

## Out of scope (whole build)

- Sync across devices. Phone app. Chrome or any other browser.
- Any server, self-hosting, account or paid service.
- AI of any kind (for now; see Later).
- Posting, liking, replying or any write to a site. barefeed only reads.
- Comment threads.
- Expanding cut-off posts or fetching full articles automatically. Click through instead.
- Video playback. Videos link back to the site.
- Notifications. Sharing.
- Instagram, Facebook, TikTok, Threads (not in the site list; can be added later as extractor sources).
- Generative or newspaper layouts, A2UI (see Later).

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
2. **Fix the generic misses found on the public-site run** (see findings 2026-12-08, "public sites"): table layouts where one item spans two rows; picture grids with little text per item; raw HTML leaking into text; repost wording beyond "reposted" ("Reposted by"); author picked from page text ("Please reload this page", "Sponsor @…", "View profile"); item links to questions/stories, not only authors; count lines ("Score of 1", "0 answers").
3. **Draw the layer**: plain HTML and CSS on top of the page, cards for feeds, Readability for articles, ad and tracker requests blocked with barebrowse's blocklist to lighten the page underneath.

Test set: the saved trees and page HTML of every M0 run (private, the user's Downloads; copied into the gitignored test fixtures), checked against each site's RSS where it has one.

| Group | Sites | Bar |
|---|---|---|
| Must pass (M0 bar) | Reddit, X, LinkedIn | As M0, no regressions |
| Must pass | NOS, Stack Overflow, GitHub Trending, Bluesky, Mastodon | Posts found match the visible items; author, text, link and time where the page shows them; no UI text in items |
| Must work | Hacker News, Lobsters, YouTube channel | Items found and readable (from 0 today) |
| Readability | nos.nl article, one blog article | Clean text with pictures |
| Known limit | BBC News homepage (many sections) | Use its RSS; the layer may show the largest section only |

Done when: the rewritten extractor passes the test set, and on Reddit, X, LinkedIn, nos.nl and one blog article the layer shows the content with its pictures and no ads, and closing it returns the page.

### M2 — Extension shell

The extractor runs inside the extension. Follow button on the current page (uses the site's feed if it has one, else the extractor). Both ways of getting new posts (capture as you browse, scheduled hidden-tab refresh), compared on the three sites. IndexedDB storage, 30-day prune, star. A bare list view to check what was stored.

### M3 — Feeds

RSS 0.9x/1.0/2.0, Atom and JSON Feed parsing. Feed autodiscovery on the current page. OPML import and export. YouTube channel list → per-channel RSS.

### M4 — Reader

One chronological scroll: source, author, time, text, images in full, link to the original. Filter by source, unread only, mute words, star.

### Later (not scheduled)

- Newspaper-style layout: sort the feed mechanically into sections, like a paper. A generative UI (possibly A2UI) could render it.
- AI-assisted capture for pages the mechanical extractor cannot read.

## Open questions

- ~~LinkedIn ordering~~ Answered by M0: "Most recent first" exists, but LinkedIn resets to Most relevant between sessions.
- ~~Reddit home New = subscriptions only?~~ Answered by M0: Reddit's Following tab shows joined communities only (no Join buttons on 28 posts).
- Image link expiry on X and LinkedIn (not yet measured: needs a day-old run; carry into M2).
- How the product keeps feeds on their chronological view (sites reset it) and whether it may click view controls itself (M2 answers).
- Ban risk of scheduled hidden-tab refresh on X and LinkedIn, and the safe interval (M2 answers).
- Exact shape of barebrowse's page-side export (decided when M2 starts).
