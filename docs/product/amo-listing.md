# Barefeed: the listing on addons.mozilla.org

Text to paste into the submission form. Keep it true to the code: change it when what the extension does changes.

## Name

Barefeed

## Summary (250 characters at most)

Read a page as clean posts or an article, and make your own newspaper from the pages you follow. It opens and scrolls those pages for you, with your own logins. No ads, no account, no server of ours.

## Description

Barefeed shows what you follow without the noise around it. It runs in your own Firefox, with the sites you are already signed in to.

**Read one page.** Press the Barefeed button in the address bar (or Alt+Shift+U). The page is redrawn as a plain column of posts, or as one article. Posts marked Promoted, Sponsored or Ad are left out, and so are reposts and "someone liked this" items, as far as Barefeed can recognise them. Press Esc to get the page back.

**Make a newspaper.** Follow pages with the + button, then press Generate. Barefeed takes the stories from the top of each, in turn, and lays them out as a newspaper of up to 50 pages. It is made only when you press the button, and a story printed once is not normally printed again.

**What Barefeed does by itself**

* When you follow a page, and when you make a newspaper, it opens the pages you follow by itself, in background tabs or in a window of its own, and closes them again. If you are signed in to a site, the page is opened signed in.
* It scrolls those pages, and the page you are reading, to load more posts. It may press the page's own "Load more", "Show more", "More", "Next" or "Older posts" control, or fetch the next page from the same site.
* It opens articles from those pages to print them in full.
* When you press Read and the page cannot be read well, or when you ask for it, it fetches the site's own RSS, Atom or JSON feed, without your login.
* It loads the pictures of the posts from the sites that host them. When a post you are reading links to a YouTube video and has no picture of its own, it shows YouTube's still image, loaded from i.ytimg.com.

To a site, a page Barefeed opens looks like a visit by you. It does not post, like, reply or send messages.

**What it keeps, in your browser only**

* The text of your last 7 newspapers, with their links and the addresses of their pictures. You can delete each one.
* The pages you follow.
* Counts per site name for the last 12 months (posts read, ads hidden and so on), shown on the Dashboard. You can clear them.
* A short fingerprint of each printed story, so it is not normally printed again.

**Limits**

* Some pages cannot be read. Barefeed says so instead of guessing, and you can only follow a page it has managed to read.
* A page that loads more only as you scroll can stop early, because a background tab is not drawn. A newspaper can then be shorter than you asked for.
* A newspaper is only as long as the pages you follow have new stories for. A long one takes time and memory: in our test, 50 pages from twelve public sites took about 23 minutes. After 40 minutes Barefeed stops collecting and prints what it has.
* Sites change. A page that reads well today may not tomorrow.
* Some sites block or limit automatic visits, and their terms may not allow them. Follow pages and make papers with that in mind.
* Barefeed reads the view you are on. For a newest-first feed, choose that view on the site.
* Streaming video is shown as a still image with a link.
* Desktop Firefox 148 or newer.

Free and open source (Apache 2.0): https://github.com/hamr0/barefeed

## Categories

Feeds, News & Blogging (first). Social & Communication (second).

## Homepage

https://github.com/hamr0/barefeed

## Permissions, in plain words

| Firefox asks for | Why |
|---|---|
| Access to all websites (asked the first time you follow a page, make a newspaper or open a link from one; you can take it back) | To open the pages you follow and their articles by itself, read them, and load their pictures. Reading the page in front of you does not need it. |
| The tab you use it on (`activeTab`) | To read the page when you press the button or the shortcut. |
| Running its reader in a page (`scripting`) | To do the reading. |
| Storage (`storage`) | To keep the newspapers, the followed pages and the counts in your browser. |

## Privacy

Barefeed collects nothing and sends nothing to its author or to any server of its own. It has no account, no analytics and no AI. What it keeps stays in your browser. It does talk to the sites you use it on: it loads their pages, next pages, articles, feeds and pictures (and YouTube stills), much as your browser does when you visit. Nothing is counted or followed from private windows.

## Notes for the reviewer

* No account is needed to try it. Open any public list page (a news front page, a forum), press Alt+Shift+U, then +, then Allow; then open the Dashboard from the toolbar button and press Generate.
* `dist/barefeed.js` is built from the attached source by our own small bundler (`bundle.mjs`): no minifier or transpiler. Build steps are in `BUILD.md`.
* Third-party code, unmodified, from npm as pinned in `package-lock.json`:
  * Mozilla Readability 0.6.0: https://github.com/mozilla/readability/tree/0.6.0 (its two files are wrapped in one function)
  * barebrowse 0.31.1, by the same author as this extension: https://github.com/hamr0/barebrowse/tree/v0.31.1 (three files copied as they are, and one function taken from a fourth)
* Font: Chomsky 2.3, OFL 1.1: https://github.com/ctrlcctrlv/chomsky/blob/v2.3/dist/Chomsky.otf
* The two `innerHTML` linter warnings are inside Readability. It runs on a clone of the page; what it returns is parsed into a separate document and rebuilt node by node.
* The one place page markup goes back into a page: "Load more" puts the next page of the same site's list under the reading layer, through Firefox's HTML Sanitizer (`Element.setHTML`), and takes it out again on close (`layer/run.mjs`, `followPage`). That fetch carries the site's cookies, as following the page's own "Next" link would.
* Background tabs are opened only after the user follows a page or presses Generate, never on a timer. A run can be stopped.

## Screenshots to supply (the user's own, 1280×800)

Use public pages only, signed out or with nothing personal on screen: no names, avatars or messages of yours or of people you know.

1. A public list page read as posts (the reading layer over a news front page or a public forum).
2. One article in the reading view.
3. A newspaper made from public pages only.
4. The Dashboard with two or three public pages followed.
5. Optional: the toolbar menu.

## Still to decide before submitting

The support email.
