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
