# Changelog

Notable changes to barefeed, newest first.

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
