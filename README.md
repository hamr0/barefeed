```
   ╭─────────────────────────────────────╮
   │  barefeed                           │
   │  follow ──→ strip ──→ one scroll    │
   ╰──╮──────────────────────────────────╯
      ╰── your feeds, without the algorithm
```

<p align="center">
  <img src="https://img.shields.io/badge/status-work%20in%20progress-2a4f8c" alt="status: work in progress">
  <img src="https://img.shields.io/badge/browser-Firefox-2a4f8c" alt="browser: Firefox">
  <img src="https://img.shields.io/badge/license-Apache%202.0-2a4f8c" alt="license: Apache 2.0">
</p>

**One place to read everything you follow. Chronological, no ads, no recommendation algorithm. A Firefox extension, using your own logins in your own browser.**

Reading what you follow means visiting each site and taking its algorithm, its ads and its noise. RSS fixed that for sites that still publish feeds. Reddit, X and LinkedIn don't.

barefeed reads the page you are logged in to the way [barebrowse](https://github.com/hamr0/barebrowse) does: mechanically, through the page's accessibility tree, keeping the posts and dropping everything marked Promoted, Sponsored or Ad. The site's feed is the backup when a page cannot be read. No AI, no server, no account, nothing to pay for.

## Status

**Work in progress.** It is not on addons.mozilla.org yet. The extension can be loaded temporarily in Firefox 148 or newer: see [ext/README-preview.md](ext/README-preview.md). A Chrome version is being built: it loads unpacked in Chrome 148 or newer, see [BUILD.md](BUILD.md). In your browser it stores the pages you follow, a few counts and your last 7 newspapers.

Module 0, the extractor test, passed on Reddit, X and LinkedIn, logged in, on their chronological views. LinkedIn items link to the author, not the post.

Only original posts by people you follow are kept: no "likes this", no reposts, no counts or buttons. Results are in [findings](docs/wiki/findings.md).

## How it works

- **Two products.** A switch view: one click cleans up the page or article you are on. A newspaper: made only when you press Generate, from the pages you follow.
- **The page first.** barefeed finds the repeated post blocks on the page and keeps author, text, pictures, link and time.
- **The feed as backup.** A site's feed (RSS, Atom, JSON Feed) is used when its page cannot be read.
- **Your chronological view.** Reddit sorted New, X Following, LinkedIn Most recent first. Posts show in the order the page gives them; the newspaper takes stories from your websites in turn.
- **Show what the feed shows.** Long posts stay cut where the site cuts them; click through to read the rest. The newspaper prints articles in full. Posts keep their lists, bold, links, quotes and code. A plain video file (mp4, webm, ogg) plays in the card; streaming video stays a picture and a link back.
- **Stays in your browser.** What barefeed remembers is kept in the extension's local storage, the last 7 newspapers included.

## What it will not do

- Post, like, reply or write anything to a site. It only reads.
- Use AI, a server, an account or a paid service.
- Sync across devices or run on a phone.
- Play streaming video (HLS, DASH), expand cut-off posts, or show comment threads.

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
