# barefeed preview (Firefox)

A preview to try the reader yourself. It reads the page you are on and draws just the posts over it. Nothing is stored, nothing is sent anywhere. The only network request it can make is the page's own advertised feed, and only when you press "Use this site's feed".

## Build

```
node ext/build.mjs
```

Needs the barebrowse source next to this repo (`../barebrowse/src`) or `BAREBROWSE_SRC=<path>`. It writes `ext/vendor/` and `ext/dist/barefeed.js`, the one script the extension injects. No npm install.

## Load in Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. "Load Temporary Add-on...", pick `ext/manifest.json`.
3. Optional: pin the "barefeed preview" button to the toolbar.

A temporary add-on disappears when Firefox restarts; load it again. Rebuild and press "Reload" on the add-on's card after any code change.

## Use

1. Open a page, click the barefeed button (or press Alt+Shift+B). Firefox may ask for no permission; it only touches the tab you clicked.
2. The layer covers the page: a stats strip on top, one column of cards below (author, time, text, pictures up to 320 px wide, "video" still with a link, Original / Discussion links).
3. Esc, the Close button, or clicking the barefeed button again removes the layer. The page underneath is untouched.
4. "Load more" (bottom of the column) scrolls the page underneath, waits briefly and adds only the posts it has not shown yet, with the count and time in the strip.
5. If the site advertises a feed, "Use this site's feed" appears in the strip and redraws from that feed. "Read the page again" goes back. Page reading is the default so you see the extractor itself.
6. If nothing passes, you get a "Can't read this page cleanly" panel with the same stats instead of an empty layer.

## The stats strip

- route: 3 = labelled page (accessibility tree), 4 = unlabelled page (DOM shape), 1 = the site's feed. "why" is the route rule's reason.
- found: items seen before any filter. kept: posts drawn.
- author / text / picture / link / time: how many kept posts have that field.
- dropped: per filter. ads, social (likes/commented activity), repost, notfollowed, nonpost (no author, time or link), offcolumn, unlabelled.
- site: whether the page advertises a feed or an open protocol (Bluesky, Mastodon; the preview does not use protocols).
- timings in ms: injection (click to script running), finding the feed (reading what the page advertises), reading posts (the extractor), drawing (building the cards). Use them to judge loading speed.

## Known limits

- Time is not a focus: relative times ("3 hours ago") are shown as the page gives them.
- X and LinkedIn: set the chronological view by hand first (X "Following", LinkedIn "Recent"). The preview reads the view you are on and does not switch it.
- Pictures are fetched by the browser from the site's own servers, like on the page.
- Load more waits about a second per try (up to three); slow sites may need a second press.
- Pages Firefox blocks for extensions (about:, addons.mozilla.org) show an "N/A" badge.
- The preview was tested on saved pages in Chromium; this is its first run in Firefox.

## Pages to try

Hacker News, Lobsters, a Lemmy community (lemmy.world), a Discourse forum, Reddit home (logged in), X Following, LinkedIn feed, a news site (BBC, NOS), dev.to.
