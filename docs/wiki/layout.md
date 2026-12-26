# Post layout

The reference model for every post barefeed shows, whatever route produced it (RSS, open protocol, labelled page, unlabelled page). One post shape, one Markdown writer, one card look. Accepted by the user on 2026-12-08 from the combined POC run (findings 2026-12-08, "combined four routes").

Code today: `ext/lib/extract/markdown.mjs` (the writer), `ext/lib/extract/normalize.mjs` (shape helpers), `poc/combined/render.mjs` (the card look). The four routes live in `ext/lib/extract/` (routes 3 and 4) and `ext/lib/routes/` (routes 1 and 2). The full set of output, including the user's own feeds, is private and lives in the gitignored golden folder `ext/test/fixtures/reference/2026-12-08/` (`feed.md`, `feed.html`, `stats.json`). The extractor rewrite (PRD, M1 step 2) is compared against that folder. This page shows public examples only.

## The post shape

| Field | Meaning |
|---|---|
| `source` | The site or feed the post came from (`bluesky`, `nos`, `youtube`). |
| `route` | How it was read: 1 RSS, 2 open protocol, 3 labelled page, 4 unlabelled page. Kept for the stats, not shown on the card. |
| `author` | Who wrote it, as a person reads it: display name, not a handle or a "View profile" label. Empty when the page does not say; the writer then prints "Unknown". |
| `time` | ISO 8601, UTC, when the page or API gives an exact time. |
| `time_text` | Only when the page has nothing but a relative time ("4d ago", "1h"): the text as shown, plus an approximate ISO value for sorting. Shown when `time` is empty. |
| `text` | The post's own words. One line per paragraph. No UI text (Like, Reply, Show more, counts, "Score of 1"). |
| `images` | Absolute https URLs of the post's pictures. No duplicates, no avatars, no icons. |
| `videos` | A still image plus the link to play it on the site (`{poster, link, src?}`). `src` is a plain mp4, webm or ogg file, which the card plays (muted, no autoplay, nothing loads before play); streaming formats are never played. |
| `blocks` | Optional, page routes and articles: the text with its structure (paragraphs, lists, bold, links, quotes, code). `text` is derived from it; the card draws `blocks` when present. |
| `link` | Absolute https URL to read the rest or go to the source. |
| `link_kind` | `post` (the post itself), `article` (the page the post points to), `author` (the author's profile, when the site gives no post link). |
| `discussion` | Optional. Absolute https URL of the site's own page for the conversation about the post, when `link` goes elsewhere (Hacker News `item?id=`, Lobsters `/s/`). Not set when `link` is already on the site (Stack Overflow, YouTube). |
| `is_repost` | True when the item is someone else's post shared by a followed account. Dropped by default. |

## The Markdown format

`toMarkdown` writes one block per post, blocks separated by a line with `---`:

```
## author · time

text

pictures

[Original](link)
```

- Header: `## author · time`. Time is `YYYY-MM-DD HH:MM UTC` when exact, else the relative text as the page shows it. A missing author prints `Unknown`. A missing time leaves the header as the author only.
- Text: each line is its own paragraph. A line that starts with a Markdown character (`#`, `>`, `-`, `1.`) is escaped so it stays text.
- Pictures: one per line, `![](url)`. A video still is `[![video](still)](link)`, written before the other pictures.
- Link: `[Original](url)` for `post` and `article` links, `[Author](url)` for `author` links. Only http and https URLs are written; characters that would break a Markdown link are escaped.
- Discussion: `[Discussion](url)` as the last line, only when the post has a `discussion` link.
- A part that is empty is left out, never written as an empty mark.

## The card look (feed.html)

Each post is drawn from its Markdown inside a white card on a light grey page:

- Header line: author and time, small, grey, bold. It is the `##` line, not a page heading.
- The product's card leaves the author out when the page gives none (and draws no header line without a time either); the Markdown prints `Unknown`.
- Text below it in normal size, long words wrapped.
- Pictures under the text, one per line, at most 320 px wide, rounded corners, height follows the picture.
- Link last, in link blue.
- The POC shows one column per site with a stats table on top. The product draws one chronological column.

## Rules the output must meet

1. No UI text in any field: no buttons, menu items, counts or "Show more".
2. No empty image marks: a picture without a URL is not written.
3. Every link is absolute and http or https. Relative links are resolved against the page's own address.
4. Times are times. A bare "1M", "87K" or "12m" next to a video or post is a view count or a number, never a time. Relative times are accepted only in words ("2 hours ago", "3d ago").
5. Reposts are dropped by default. Ads, "likes this / commented" activity and authors the user does not follow are dropped too.
6. An item with no author, no time and no link is page furniture ("Start a post", "New posts"), not a post. Dropped.

## Examples (public content)

Hacker News (route 4, link is the article, discussion is the item page):

```
## example_user · 2026-12-08 07:44 UTC

UK's struggling Thames Water confident on latest emergency funding

[Original](https://live.euronext.com/en/financial-news/uks-struggling-thames-water-confident-latest-emergency-funding)

[Discussion](https://news.ycombinator.com/item?id=10000000)
```

Lobsters (route 4):

```
## ex-ex-ex- · 2026-12-08 02:17 UTC

Playing Whack-a-Mole with Syslinux

[Original](https://sigma-star.at/blog/2026/12/playing-whack-a-mole-with-syslinux/)
```

YouTube, NASA channel videos page (route 4; the page gives only a relative time, the author is missing):

```
## Unknown · 4d ago

The Europa Concept (Full Documentary)

![](https://i.ytimg.com/vi/Lbnb_HZP9io/hq720.jpg)

[Original](https://www.youtube.com/watch?v=Lbnb_HZP9io)
```

Bluesky (route 2; name, handle, text and addresses invented):

```
## Sample S · 2026-12-08 07:42 UTC

#Examplebenchtuesday Sampleton. 🚶

![](https://cdn.bsky.app/img/feed_fullsize/plain/did:plc:exampleexampleexampleexa/bafkreiexampleexampleexampleexampleexampleexampleexampleexam)

[Original](https://bsky.app/profile/samplesam.example.com/post/3nexample0000)
```

Mastodon (route 2, a video as a still that links to the post; name, handle, text and addresses invented):

```
## Sample Person · 2026-12-08 11:48 UTC

Ok I’ve had a go at testing it, and yep. Def looks like an invented example (sample) sentence turned UP two notches

[![video](https://files.example.social/media_attachments/files/100/000/000/000/000/000/small/0000000000000000.png)](https://example.social/@SamplePerson/100000000000000000)

[Original](https://example.social/@SamplePerson/100000000000000000)
```

NOS, RSS (route 1, text shortened here):

```
## NOS Nieuws · 2026-12-08 12:17 UTC

Politie doorzoekt opnieuw woning Jan G. op eerste dag rechtszaak Overasselt

De politie doet opnieuw onderzoek in de woning van Jan G. ...
```

Reddit, X and LinkedIn examples are not shown: those feeds are the user's own. See the golden folder.

## Known gaps

See `docs/wiki/findings.md`, "Known gaps of the card output (2026-12-08 run)".
