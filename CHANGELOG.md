# Changelog

Notable changes to barefeed, newest first.

## [1.0.0] - 2026-12-29

First full release. Barefeed now does two things: it reads the page you are on as clean posts or an article, and it makes a newspaper from the pages you follow. It is packaged as a real add-on for Firefox 148 or newer, under its own permanent ID.

### Added

#### Reading a page

- A Read button in the address bar that reads the page in one click.
- The site's name as a heading above the posts.
- A page that is one post shows that post alone, whole, and never its comments.

#### Following pages

- A + button in the reading bar follows the page. Barefeed first opens the page by itself, in a background tab or briefly in a window of its own, and adds it only when it reads well; otherwise it says why. Firefox asks once for access to all sites, and you can take it back.

#### The newspaper

- A newspaper made from the pages you follow, only when you press Generate: 1 to 50 pages (6 to start with), in a classic layout, with a progress bar and Stop. You can close the Dashboard while it is being made.
- Stories are taken in turn from the top of each followed page, and a story already printed is not normally printed again. Articles run in full, long posts are cut short, and a page that could not be read is named in the paper and on the Dashboard.
- Turn the pages with the buttons or arrow keys, or switch to black and white. A post opens its original; an article, or a link in a post, opens in Barefeed's clean view.
- The last 7 newspapers are kept, and each can be opened or deleted.

#### The Dashboard

- One page with your latest paper, the pages you follow (with Unfollow) and monthly counts per site: posts and articles read, ads hidden, how pages were read and where reading failed. Counts are kept for 12 months, hold only site names and numbers, and can be cleared.

#### Look and packaging

- An icon: a blackletter "b" seal.

### Changed

- The add-on is now called Barefeed (it was "barefeed preview").
- The toolbar button now opens a small menu (Read this page, Newspaper, Dashboard) instead of reading the page at once.
- The keyboard shortcut is now Alt+Shift+U (was Alt+Shift+B, which Firefox uses for its Bookmarks menu).
- The reading bar has a new newspaper-style look. A small label says how the page was read and warns when the reading is in doubt; press it for the details that used to be always on screen.
- Barefeed now keeps data in your browser: the pages you follow, your last 7 newspapers, a short fingerprint of each printed story and the monthly counts. Nothing is sent to any server of ours, and nothing is counted or followed from private windows.

### Fixed

#### Reading a page

- Post titles that are links are no longer missing (for example on dev.to's front page).
- Cards link to the story itself more often, not to a category, author, comments or share page.
- An author is shown only when the page marks one. A headline is no longer taken for the author, and cards no longer say "Unknown".
- Several stories run together in one card on news front pages are now split apart.
- A news front in a narrow window is no longer taken for one article, and DEV articles with embedded files or short bullet-point articles are no longer taken for a list of posts.
- Headlines or sentences ending in words such as "boosted" or "follows" are no longer taken for reposts and dropped.
- Stray counters, time lines and empty "More" rows are left out of posts more reliably.
- Picture addresses that contain commas are no longer broken.
- Code in articles keeps the line breaks the page shows, without line numbers mixed in.
- A page with loose text inside a list no longer makes reading fail.
- Pages with many picture or video posts are no longer judged unreadable just because those posts have no text.

#### Loading more, feeds and checks

- "Load more" no longer gets stuck when the next posts are all reposts or ads, or when the next page never answers, and it no longer presses a post's own "Show more" button.
- Closing the reading while a next page is still loading no longer adds its items to the site's page, and closing puts the page's scroll positions back.
- Embed links and other data links are no longer mistaken for a feed, and an empty feed leaves the page reading in place.
- Feeds and next pages that are not UTF-8 show accented letters correctly.

#### Closing and keyboard

- Esc and Close work while the page is still being read, and on more pages that open their own dialogs or frames over the reading.
- Space scrolls the reading and no longer presses Close, and screen readers announce the reading as "barefeed".

### Known issues

- Some pages cannot be read, or are read wrongly; a few news front modules still come out as one card.
- On some pages Close or Esc can still fail, and on heavy pages it can take a few seconds.
- A page that loads more only as you scroll can stop early in a background tab, so a newspaper can be shorter than you asked for.
- A long newspaper takes many minutes to make. After 40 minutes Barefeed stops collecting and prints what it has.
- Some sites block or limit automatic visits, and their terms may not allow them.
- A story whose address or wording changes can, in some cases, be printed twice.
- Barefeed reads the view you are on: for a newest-first feed, choose that view on the site first. LinkedIn posts link to the author, not the post.
- Streaming video is shown as a still picture with a link.
- Firefox hides the address bar button in narrow windows (600 px or less); use the toolbar button or the shortcut.

## [0.1.0] - 2026-12-23

First release: a preview that reads the page you are on and shows just the posts or the article in a clean layer. It is loaded temporarily in Firefox 148 or newer; there is no store package.

### Added

#### Reading a page

- Toolbar button (or Alt+Shift+B) that draws a one-column layer over the current tab. Esc, Close or a second click removes it. Nothing is stored and nothing is sent to any server of ours.
- Post lists are found both on pages that label their posts and on pages that do not, including news pages split into sections.
- Ads, reposts, social activity ("likes", "commented on"), posts with a Follow or Join button and short label-only cards are dropped.
- A single article, blog post or job posting is shown as one reader-style card, read with Mozilla Readability.

#### Cards

- Posts and articles keep their structure: paragraphs, lists, bold, links, quotes and code. Articles also keep headings, tables and captioned pictures. Page HTML is never inserted into the layer.
- Author, time, pictures and links to the original and the discussion, where the page gives them.
- A plain video file (mp4, webm, ogg) plays in the card, muted and only when you press play. Streaming video stays a still picture with a link. A card that links to a YouTube video and has no picture shows that video's still.
- Right-to-left text reads right-to-left inside its card.

#### Loading more

- Posts load until about 50 are in, by scrolling the page underneath; "Load 50 more" fetches the next batch.
- When scrolling brings nothing new, the page's own "Show more" or "Next" control is used. A next page from the same site is passed through the browser's HTML sanitizer before it is added.

#### Feeds and checks

- "Use this site's feed" redraws from the page's RSS, Atom or JSON feed.
- A self-check on the page reading: when it fails, the site's feed is shown instead, or a warning or a "Can't read this page cleanly" panel when there is no usable feed.
- A caption saying what was drawn (feed, page or article), and a stats strip with what was kept, what was dropped and how long it took.

### Known issues

These are planned for the next module.

- On some pages, such as dev.to's front page, post titles are missing from the cards.
- Pictures whose address contains commas (common with image services such as Substack's) can be broken in post cards.
- If you close the layer while a next page is still loading, its items can still be added to the site's own page. If the page never answers, "Load more" stays on "Loading...".
- Short lines ending in words such as "boosted" or "follows" (for example a headline) can be taken for a repost notice, and the post is left out.
- A post's own "Show more" button can be taken for the list's next-page control and pressed when the layer opens.
- A link meant for embedding can be mistaken for a feed, giving "Can't read this page cleanly"; "Show page reading anyway" brings the posts back.
- Feeds that are not UTF-8 show wrong characters in place of accented letters.
