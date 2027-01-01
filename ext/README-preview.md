# Barefeed (Firefox): how it works

The reader in detail. It reads the page you are on and draws just the posts over it. What is stored stays in this browser: a small set of counts (see The Dashboard), the list of pages you follow (see Following pages) and the last 7 newspapers (see The newspaper). Nothing is sent to any server of ours. The requests it makes: the page's own advertised feed (when you press "Use this site's feed", or by itself when the page reading fails the self-check), the next page of a list on the same site (Load more, see below), the pictures and video stills the cards show, when you follow a page one visit by barefeed to that page to check it, when you press Generate, the followed pages, their articles and their pictures, and, when you open an article or a link from a newspaper, that page.

## Build

```
node ext/build.mjs
```

Needs barebrowse: `npm ci` in `ext/` (the version pinned in `package.json`), its source next to this repo (`../barebrowse/src`), or `BAREBROWSE_SRC=<path>`. It writes `ext/vendor/` and `ext/dist/barefeed.js`, the one script the extension injects. `node ext/pack.mjs` (after `npm ci`) makes the folders each browser loads, `dist/firefox/` and `dist/chrome/`, and their zips in `dist/` (see `BUILD.md`).

## Load in Firefox

Needs Firefox 148 or newer: a fetched next page goes through the browser's HTML sanitizer (`Element.setHTML`).

1. Open `about:debugging#/runtime/this-firefox`.
2. "Load Temporary Add-on...", pick `dist/firefox/manifest.json`.
3. The barefeed button is put on the toolbar; the Read button appears in the address bar on web pages.

A temporary add-on disappears when Firefox restarts; load it again. Run `node ext/pack.mjs` again and press "Reload" on the add-on's card after any code change.

In Chrome 148 or newer: open `chrome://extensions`, turn on Developer mode, press "Load unpacked" and pick `dist/chrome` (without `npm ci`, `node ext/pack.mjs chrome` writes only that folder). Chrome has no address bar button: read a page from the toolbar menu or with Alt+Shift+U.

Updating and moving: press "Reload", do not press "Remove". Reload keeps your followed pages, newspapers and counts. In Firefox, loading the add-on from another folder over the old one keeps them too, but if you press Remove first and then load it, they are gone. In Chrome the add-on's id comes from its folder, so loading it from another folder makes a new add-on that starts empty. The old one keeps its data while it stays installed.

## Use

1. Open a page and press **Read**: the barefeed button in the address bar, or Alt+Shift+U. Firefox may ask for no permission; it only touches the tab you used it on. A second press closes the reading. On a page it cannot read, the toolbar button shows "N/A" and both buttons say why in their tooltip. Firefox hides the address bar button in windows 600 px wide or narrower; the popup and the shortcut stay.
   The **b** button on the toolbar opens a small menu: **Read this page** (greyed out where the page cannot be read), **Newspaper** (opens the latest paper; with none yet, the Dashboard) and **Dashboard**, with the version at the foot.
2. The layer covers the page: a small bar on top (the pill, loading progress, + to follow the page, Dashboard, Close), one column below headed by the site's name in plain text (the page's `og:site_name` without a trailing note in brackets, else the main part of its domain: example.co.uk gives "Example"), then the cards (author, time, text with its lists, bold, links, quotes and code, pictures up to 320 px wide, video, Original / Discussion links). A plain video file (mp4, webm, ogg) plays in the card, muted, nothing loading before you press play; streaming video (HLS, DASH) stays a still with a link.
3. Esc, the Close button, or pressing Read again removes the layer, also while a page is still being read (the press takes effect between the reading's steps, so it can wait a few seconds on a heavy page). The layer opens with the keyboard on itself and not on a button, so Space scrolls; it stays on top and keeps the keyboard when the page opens a dialog of its own or a frame takes the keys (some pages can still defeat Close or Esc; findings, "2026-12-29 — Close and Esc getting stuck"). Reading changes nothing on the site; loading more scrolls the page underneath and may press its "Show more" control (see below), and the scroll position is put back on close.
4. Posts keep loading by themselves until about 50 are in (the strip shows "loading... 23/50"). Each round scrolls the page underneath one step (the feed's own scroll box if it has one, and the window), waits, and adds only the posts it has not shown yet. It stops at 50, after 3 rounds in a row with nothing new, or after about 20 seconds, and says which in the strip (behind the pill). Then "Load 50 more" (bottom of the column) does the same for the next 50. Steps are small and each is read at once, so lists that remove their old items from the page while you scroll (LinkedIn, long news pages) are still read.
5. If the site advertises a feed, "Use this site's feed" appears in the bar and redraws from that feed. "Read the page again" goes back.
6. A page that fails the self-check (see below) and advertises a feed opens on that feed, with a pill marked as a warning; "Read the page again" (or "Show page reading anyway" in the details) shows the page reading. Without a feed the page reading stays, with a pill marked as a warning.
7. If nothing passes, you get a "Can't read this page cleanly" panel instead of an empty layer, and the pill says "Nothing could be read".
8. A page that is one post or article (a news story, a blog post, a job posting, a Reddit post page) is read as one card by Mozilla Readability (the engine of Firefox Reader View, vendored from barebrowse by `node ext/build.mjs`): the title, the line beside it (byline, place, team), the main text with its headings, the pictures in place, a video still or player, the page's own button (Apply), and the link to the original. Readability's HTML is never inserted: its text, headings, links, emphasis, lists, quotes, tables, code blocks (line breaks and indentation kept) and picture addresses are rebuilt as plain nodes. A page counts as an article when Readability finds a long readable text and the page says article (og:type, or the text sits in one `<article>`), or when it says nothing and the list reading is small next to the text. A related-stories list, comments or a sidebar no longer win; a feed of long posts stays a feed.

## Following pages

1. Read a page, then press **+** in the bar. It is off, with the reason as its tooltip and in the details, when the page was not read well enough (or only its feed was). It is not there on a single article or in a private window, and it is off on the page of a single post.
2. A barefeed tab opens. The first time, press **Allow**: the browser asks once, for all sites. barefeed only opens pages you follow or are adding. After that there is no button and the check starts at once.
3. barefeed opens the page by itself in a hidden tab, reads it and closes it. A reading that is not good enough (no posts, a failed self-check, fewer than 4 posts, one article) is taken again for a while, about 15 seconds in the hidden tab, because the page may still be filling in. When that does not work, or far fewer pictures show than you just saw, it tries a window of its own (read again for about 45 seconds), which gets the focus for a moment and hands it back. Chrome does not draw a hidden tab, so a list that loads only when its end is on screen stops early there: in Chrome, a page read well but with fewer than 25 posts in a tab that was not drawn is read in the window too, and followed that way when the tab had under 80% of the window's posts. This can take a minute or more. Closing the barefeed tab stops it.
4. **Added** or **Not added** with the reason. "Following" in the bar or a link on that screen opens the Dashboard, which lists the followed pages with Unfollow on each. The tab closes by itself after the page was added, and stays open with the reason when it was not.

- Kept in `storage.local` under `follows`: per page its address (without `#...`, the query kept), the site's name, when it was added, which way worked (`tab` or `window`) and, while the last newspaper run could not read it, the date and reason. Only `bg.js` writes it. Clear counts on the Dashboard leaves it alone.
- The permission for all sites stays: after Unfollow, after a failed or stopped check, and after a reload. You can take it back in Firefox's add-on settings; + then asks again.
- A permission for one site that you gave by hand is left as it is. Following still asks for all sites.
- Tabs left over by an earlier run (the add-on was reloaded midway) are closed at the next start. barefeed knows them by the mute it puts on them, so a tab of yours is never closed.

To test the approval (use pages on sites you have not allowed before):

1. Press Reload on the add-on's card, then follow a page. Press **Allow**: Firefox asks about all websites. Say no once: nothing is added and the button stays. Press it again and say yes: **Added**.
2. Follow a page on another site: no button, no question, **Added**.
3. Unfollow everything, then follow one again: no question.

## The newspaper

1. Follow a few pages, open the Dashboard, pick the number of pages (1 to 50, starts at 6) and press **Generate**. The browser asks for the permission for all sites if it is not there.
2. barefeed opens the followed pages by itself (at most 3 tabs at once, muted, closed again), opens each article for its full text, sets the pages and stores the paper. The Dashboard shows a bar; you can close it and come back. **Stop** closes what was opened and stores nothing. A run that the browser or a reload of the add-on cut short is said to have not finished.
3. **Open newspaper** shows it: flip with the buttons or the arrow keys, black and white, and the last 7 newspapers. The Dashboard links the earlier ones under the latest paper, and each can be deleted there (asked first; its Vol. is not used again, and its stories stay printed). A post opens its original; an article, or the link a post carries, opens in barefeed's article view.
4. Every press makes a new paper, and a story printed once is not normally printed again (a story whose address and words both change can be); a page whose top is used up is read further down (barefeed asks for up to 400 posts; a page read while it scrolls gives at most 200). A paper that comes out shorter says why: barefeed could not get more from the followed pages, or some stories would not fill a page. In Firefox a feed that loads as you scroll may stop early in the hidden tab; in Chrome, whose hidden tab is not drawn, it is then read in a window of its own. A page that failed, or that could not be read further down (a refused next page, too little time), is named at the foot of the last page.

- Stories are taken in turn from the top of each followed page. A followed page whose stories are headlines on its own site, the first two of which read as long articles, is a page of articles. Articles take about half a page or less, posts the rest, and an article runs on over as many pages as it needs. One that does not fit in the pages left waits for the next paper; one longer than the whole paper is printed as its headline and link.
- A post over 700 characters is cut with "…".
- Some lines of page furniture are left out of the paper: a picture's credit, a newsletter ask, an article's closing date and "More on …" lines, a link written out as its address, a short line that only repeats the link's site or the author. The rules go by the words and shape of the line, so some still get through.
- After 40 minutes barefeed stops collecting and sets the paper with what it has.
- While a paper is made the background script keeps itself awake (Firefox would stop it after 30 seconds).
- In Chrome, whose background has no document to set pages in, the run is in an offscreen document (`paper/press.html`); tabs, storage and the followed pages stay with the background, which answers a short list of requests (`lib/paper/press.mjs`). Chrome may stop the background during a run: a request that gets no answer is sent again.
- Code: `lib/paper/` (story.mjs what a post becomes, choose.mjs which story next, layout.mjs and pieces.mjs the pages, run.mjs the run, store.mjs the store), `paper/` the page, `dashboard/paper.js` the panel.

## The pill

By default only the pill says how the page was read: **Page**, **RSS**, **Article** or **Post** (a single post, shown without its comments). It is marked as a warning (a "!" and a double rule), with a short reason, when the reading is in doubt ("Page · posts merged together", "RSS · page could not be read well", "Page · site feed didn't load", "Nothing could be read"). Press it to show or hide the details, the caption and stats strip below: paste those when something goes wrong. The bar shows "loading… 23/50" while posts load, and "no more posts found" after a press of "Load 50 more" that brought nothing.

## The Dashboard

"Dashboard" in the popup or in the bar (or the add-on's Options) opens one page in the newspaper's look. Across the top: the version, the month (earlier months can be picked once there are any), and the month's totals: volumes generated (newspapers made that month), posts read, articles read, ads hidden, sites. Above them, the latest paper: Open, Generate, the number of pages and Delete, and below it links to the earlier papers, each with its own Delete. Then two columns, one on a narrow screen: the pages you follow, with Unfollow, and a line on one the last newspaper run could not read (the date and the reason; it goes once a run reads the page); and, for each site with something hidden (and at least 10 posts and hidden items), the share of posts, ads, and reposts and suggestions, then how often each site was read, from what, and whether readings failed. "Clear counts" removes the counts after asking, volumes generated included, never the followed pages, the newspapers or the Vol. number.

**Stored newspapers** (`lib/paper/store.mjs`, run by `bg.js`). The 7 newest papers are kept in `storage.local`, however old; the next one saved takes the place of the oldest. It holds picture addresses, not pictures. So that no story is printed twice, a short hash of each printed story's address and words is kept, at most 100,000.

- Kept in `storage.local` under the one key `stats`: a version number and, per month and per site (host without "www."), numbers only. Never post text, titles, names, addresses or paths. Nothing from private windows. Months older than 12 are dropped. Only the background script (`bg.js`) writes it.
- A reading is one press of the button. "Load more" adds to the same reading. Switching between page and feed view adds nothing.
- Failed: nothing usable was read, or the self-check failed and no feed replaced the page reading. Drops of a page reading that the feed replaced are not counted.
- The counts stay over an add-on "Reload" and over a Firefox restart (measured in a throwaway profile, Firefox 162). Pressing "Remove" on the add-on and loading it again loses them (see Load in Firefox).

## The caption

The first line of the details says what was drawn and from where. It starts with a small bold pill saying what was rendered, then the text:

| Pill | Rendered |
|---|---|
| RSS | the site's feed (also while the quality floor shows the feed) |
| Protocol | reserved for a protocol route that is actually read; none is yet, so it never shows |
| Page · labelled | route 3, the tree finder |
| Page · DOM | route 4, repeated blocks |
| Article | Readability: one article, also a single post that reads as one |
| Post | a single post, its comments left out |

A detected-but-unread protocol keeps its note in the text and the pill shows what was really drawn (for example Page · DOM). A warning on a page reading keeps the page pill. "Nothing could be read" and "Reading the page..." get no pill.

- "Read from this site's RSS feed": the site's own feed.
- "Read from the page — labelled feed (tree finder)": route 3, a page that labels its posts.
- "Read from the page — repeated blocks (DOM shape)": route 4, found from the page's repeated blocks.
- "Article (Readability)": one article or post page, read by Readability (no "Load more").
- "One post; its comments are not shown": the page of a single post (no "Load more").
- "Open protocol detected: Bluesky (not read as a protocol)": the page is on an open protocol (Bluesky, Mastodon); barefeed does not use the protocol and shows the page reading, said in front of the caption.
- "This page is many sections (...); showing its RSS feed. [Show page reading anyway]": the page reading failed the self-check and the feed took over.
- "...Warning: this reading may be unreliable (...)": the page reading failed the self-check and there is no feed to fall back to.

Sectioned pages (a news front page: several sections, each a grid of cards): same-shaped containers are read as one list, and a card that is several story cards (each its own block with its own link and a headline) is cut into them (ext/lib/extract/shape.mjs `unite`, `split`).

The self-check (ext/lib/extract/quality.mjs) looks at the posts only: 90% have a text or a picture/video, at least half have a text, 90% have their own link, not mostly chrome lines repeated across posts, not several posts merged into one (a post's own element holding two or more separate headlines, on more than 15% of posts).

## The stats strip

Part of the details behind the pill.

- route: 3 = labelled page (accessibility tree), 4 = unlabelled page (DOM shape), 1 = the site's feed. "why" is the route rule's reason.
- found: items seen before any filter. kept: posts drawn.
- author / text / picture / link / time: how many kept posts have that field.
- dropped: per filter. ads, social (likes/commented activity), repost, notfollowed, nonpost (no author, time or link), offcolumn, unlabelled.
- site: whether the page advertises a feed or an open protocol (Bluesky, Mastodon; barefeed does not use protocols yet).
- timings in ms: injection (click to script running), finding the feed (reading what the page advertises), reading posts (the extractor), drawing (building the cards). Use them to judge loading speed.

## Known limits

- Time is not a focus: relative times ("3 hours ago") are shown as the page gives them.
- X and LinkedIn: set the chronological view by hand first (X "Following", LinkedIn "Recent"). barefeed reads the view you are on and does not switch it.
- Pictures are fetched by the browser from the site's own servers, like on the page. The one exception: a card whose link is a YouTube video (watch, shorts, embed, live, youtu.be) and that has no picture of its own shows YouTube's published still for that video (i.ytimg.com/vi/<id>/hqdefault.jpg), so that request goes to YouTube. The table of such hosts is ext/lib/extract/video-still.mjs; Vimeo and others publish no fixed still address and are not in it. On a video page, cards that link back to that same video (its comments) get neither still nor video box.
- Load more waits about a second per round, longer on each round that brings nothing (a slow page is not an empty page); a slow site may still need another press of "Load 50 more".
- A list that grows by adding a new container after the last one (a result list that appends a section per batch) is read as one list: later reads also look at containers that stand where the learned one stands (same tag, same tag chain).
- When scrolling brings nothing, Load more looks for the page's own "Show more" / "Load more" / "More" / "Next" control after the last post (or a rel=next link). A button is pressed; a link to another page of the same site is fetched and its items are put at the end of the list under the layer (taken out again when the layer closes), page after page, each page once. Menus, navigation, form buttons and links to other sites are never used. A page that blocks the fetch is said in the note. The strip note says how often the control was used.
- While Load more reads, the layer is taken off the screen for the length of the read, so the readers never mistake the layer's own cards for the page's list.
- A picture the page loads only when it nears the screen is brought into view once (and the scroll put back) so the page loads it; a video card with no still shows a plain video box with its link.
- Pages Firefox blocks for extensions (about:, addons.mozilla.org) show an "N/A" badge on the toolbar button.
- Automated tests run on saved and invented pages in headless Chromium, and in headless Firefox for the keyboard and closing tests; behaviour with the installed extension on live sites is checked by hand (all M1 live checks passed, 2026-12-23).
- The newspaper prints a post once, not a news item once: two people's posts about one article can both be printed, but not where the article's address is each post's own link (a link list such as Hacker News). The same text of 25 or more letters and digits is printed once, whoever posted it and whatever its pictures. The same writer's post in two places is also printed once per paper, on real evidence only: the same link to another site with the same headline or words, or else the same whole text (a short one with the same picture). A headline alone, such as a weekly thread's, is none.

## Pages to try

Hacker News, Lobsters, a Lemmy community (lemmy.world), a Discourse forum, Reddit home (logged in), X Following, LinkedIn feed, a news site (BBC, NOS), dev.to.
