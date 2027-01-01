# Barefeed

<p align="center">
  <img src="https://img.shields.io/github/v/tag/hamr0/barefeed?label=version&color=2a4f8c" alt="version">
  <img src="https://img.shields.io/badge/browser-Firefox%20%7C%20Chrome-2a4f8c" alt="browser: Firefox and Chrome">
  <img src="https://img.shields.io/badge/license-Apache--2.0-2a4f8c" alt="license: Apache-2.0">
</p>

> The content, without the crap.

You open a page to read something, and first you get the cookie box, the pop-up, the video that follows you down and the ads between every paragraph. You open your feed to see what people posted, and an hour later you are still scrolling.

Barefeed does a few simple things well. It **strips a page to its bones**, it **shows your feed as just the posts**, and it **prints you a newspaper** of everything you follow, when you ask for one.

It lives in your toolbar. Everything happens in your own browser, with your own logins.

<p align="center">
  <img src="store-assets/newspaper.png" alt="A Barefeed newspaper: a front page with short posts around one long article" width="720">
</p>

## What it does for you

- **Reads any page, down to the bones.** One click, and what remains is text, pictures and links. The ads, pop-ups, sign-up boxes and autoplaying video are out of your way. If the article's text is in the page behind all that, you can read it.
- **Shows social media as posts.** Reddit, X, YouTube, Bluesky and others become one plain column of posts: no ads, no reposts, no "someone liked this".
- **Prints your newspaper.** Want to put a limit on the scrolling? Follow the pages you care about, press Generate, and get a real paper: up to 50 pages, articles in full, and then it ends. It is printed only when you ask, and your last 7 papers are kept.

<p align="center">
  <img src="store-assets/posts.png" alt="A forum page read by Barefeed: one plain column of posts" width="720">
</p>

## An honest take on what it can and can't do

- **It doesn't change your algorithm.** The site still decides what is in your feed. Barefeed delivers it without the crap. For newest first, pick that view on the site.
- **It can't read what isn't there.** If a site sends only the first lines of an article, those lines are what you get.
- **Some pages don't work.** Barefeed tells you when it can't read a page. An ad can slip through now and then.
- **A newspaper can come out short.** It is as long as the pages you follow have new stories for, and a long one takes a while to print.
- **Some sites don't like automatic visits.** To print a paper, Barefeed opens the pages you follow by itself. Some sites block or limit that, and their terms may not allow it.
- **It only reads.** It never posts, likes or replies for you.

## Your privacy, concretely

- **No accounts.** Nothing to sign up for.
- **No cloud.** Your papers, the pages you follow and your counts stay in your browser.
- **No AI.** Nothing is sent anywhere to be analysed.
- **No telemetry.** We don't even know you installed it.

Remove the extension and all of it goes too.

## Install

You need Firefox 148 or Chrome 148, or newer. Barefeed is waiting for review in both stores. Until it is there, install it by hand:

### Chrome
1. Download `barefeed-2.0.0-chrome.zip` from the [latest release](https://github.com/hamr0/barefeed/releases/latest) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick that folder.
4. Click the Barefeed icon in your toolbar, then **Read this page**. That's it.

### Firefox
1. Download `barefeed-2.0.0-firefox.zip` from the [latest release](https://github.com/hamr0/barefeed/releases/latest) and unzip it.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on** and pick `manifest.json` in that folder.
4. Click the Barefeed icon, then **Read this page**. That's it. Firefox forgets a temporary add-on when it closes, so load it again next time.

Alt+Shift+U reads the page too, and Esc brings the original back.

## License

Open source, Apache-2.0. Article reading uses Mozilla's Readability; full credit in [NOTICE](./NOTICE). To build it yourself, see [BUILD.md](./BUILD.md).

Issues and feedback: [github.com/hamr0/barefeed/issues](https://github.com/hamr0/barefeed/issues).
