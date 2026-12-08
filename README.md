```
   ╭─────────────────────────────────────╮
   │  barefeed                           │
   │  follow ──→ strip ──→ one scroll    │
   ╰──╮──────────────────────────────────╯
      ╰── your feeds, without the algorithm
```

<p align="center">
  <img src="https://img.shields.io/badge/status-module%201-2a4f8c" alt="status: module 1">
  <img src="https://img.shields.io/badge/browser-Firefox-2a4f8c" alt="browser: Firefox">
  <img src="https://img.shields.io/badge/license-Apache%202.0-2a4f8c" alt="license: Apache 2.0">
</p>

**One place to read everything you follow. Chronological, no ads, no recommendation algorithm. A Firefox extension, using your own logins in your own browser.**

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS fixed that for sites that still publish feeds. Reddit, X and LinkedIn don't.

barefeed uses RSS wherever it exists. Where it doesn't, it reads the page you are logged in to the way [barebrowse](https://github.com/hamr0/barebrowse) does: mechanically, through the page's accessibility tree, keeping the posts and dropping everything marked Promoted, Sponsored or Ad. No AI, no server, no account, nothing to pay for.

## Status

Early. There is nothing to install yet.

Module 0, the extractor test, passed on all three sites, logged in, on their chronological views:

- **Reddit** (Following, New): every post captured in exact time order, with author, text, link and time. No ads.
- **X** (Following, Recent): posts in time order with links; ads and reposts dropped. X shows only relative times ("16m", "Dec 6").
- **LinkedIn** (Most recent first): posts in time order, no ads. Items link to the author, not the post: LinkedIn keeps no post link on the post.

Only original posts by people you follow are kept: no "likes this", no reposts, no counts or buttons. The same code, with no site-specific changes, also read about half of nine public sites cleanly (news, Stack Overflow, GitHub, Bluesky, Mastodon). Details in [findings](docs/wiki/findings.md).

Module 1, Read this page, is next.

## How it works

- **RSS first, always.** News, blogs and YouTube subscriptions come in through their feeds (RSS, Atom, JSON Feed).
- **Extractor as the fallback.** For sites with no feed, barefeed finds the repeated post blocks on the page and keeps author, text, pictures, link and time.
- **Your chronological view.** Reddit sorted New, X Following, LinkedIn Most recent first. Everything is sorted by post time.
- **Show what the feed shows.** Long posts stay cut where the site cuts them; click through to read the rest. Videos are a picture and a link back.
- **Stays in your browser.** Posts are stored locally and deleted after 30 days, unless starred.

## What's planned

| Module | What it does |
|---|---|
| M0 Extractor test | Can one generic, mechanical extractor turn logged-in Reddit, X and LinkedIn into clean posts with no ads? The go/no-go |
| M1 Read this page | Click on any page and it is redrawn cleanly in a layer on top: articles as text with pictures, feeds as cards |
| M2 Extension shell | Follow button, refresh while you browse or on a slow timer, local storage, 30-day prune, star |
| M3 Feeds | RSS, Atom, JSON Feed, feed discovery, OPML import and export, YouTube channels |
| M4 Reader | One chronological scroll of text and pictures, filter by source, unread only, mute words |

## What it will not do

- Post, like, reply or write anything to a site. It only reads.
- Use AI, a server, an account or a paid service.
- Sync across devices, run on a phone, or run in Chrome.
- Play video, expand cut-off posts, or show comment threads.

## bare suite

- **Hands** · [barebrowse](https://github.com/hamr0/barebrowse) · [baremobile](https://github.com/hamr0/baremobile) · [beeperbox](https://github.com/hamr0/beeperbox)
- **Rails** · [bareagent](https://github.com/hamr0/bareagent) · [bareguard](https://github.com/hamr0/bareguard) · [barebox](https://github.com/hamr0/barebox) · [litectx](https://github.com/hamr0/litectx)
- **Apps** · [fwdloop](https://github.com/hamr0/fwdloop) · [bareloop](https://github.com/hamr0/bareloop) · **barefeed**

Built on [barebrowse](https://github.com/hamr0/barebrowse)'s page reading. → [The whole suite](https://github.com/hamr0)

## Docs

- **[PRD](docs/product/prd.md)** — the decision portal: goal, go/no-go, out of scope, modules, open questions. It changes as each module reports back.
- **[Findings](docs/wiki/findings.md)** — dated learnings from each run.

## License

Apache License, Version 2.0 — see [LICENSE](LICENSE).
