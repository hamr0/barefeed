# barefeed — PRD

Status: round 3, signed off 2026-12-08. Module 0 in progress (in-browser test bench).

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

### M1 — Read this page

Click the extension on any page and it redraws the page cleanly in a full-screen layer on top. Article pages: Readability text with pictures in frames, late-loading pictures filled in. List and feed pages: the M0 extractor, one card per post. Nothing stored, nothing scheduled. It is also the visual check of the M0 extractor on any site.

Done when: on Reddit, X, LinkedIn, nos.nl and one blog article, the layer shows the content with its pictures and no ads, and closing it returns the page.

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

- LinkedIn ordering (M0 answers).
- Reddit home New = subscriptions only? (M0 answers).
- Image link expiry on X and LinkedIn (M0 answers).
- Ban risk of scheduled hidden-tab refresh on X and LinkedIn, and the safe interval (M2 answers).
- Exact shape of barebrowse's page-side export (decided when M2 starts).
