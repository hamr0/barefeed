# Building Barefeed from this source

## What you need

- Node 22.23.4 with npm 10.9.9 (https://nodejs.org/). Node 24.14.0 with npm 11.9.0 gives the same files. Any OS; made on Linux x86_64.
- Network access to the npm registry, for `npm ci`.

## Build

```
cd ext
npm ci
node build.mjs     # writes ext/vendor/ and ext/dist/barefeed.js
node pack.mjs      # the same build, then, in dist/ at the root: firefox/, chrome/ and barefeed-<version>-firefox.zip, ...-chrome.zip and ...-source.zip
```

## The folders and zips

`dist/firefox/` and `dist/chrome/` are what each browser loads, unpacked; `barefeed-<version>-firefox.zip` and `...-chrome.zip` are those folders, deterministic like the source zip.

`node pack.mjs` replaces both folders and all the zips of the same version on every run, without asking. Put no files of your own in the folders, and raise the version in
`ext/manifest.json` before a release, or the new zips take the released zips' names with different code.

`dist/chrome/` holds the files of the extension zip, unchanged, plus `paper/press.html` and `paper/press.js` (the offscreen page the newspaper is made in), except
`manifest.json`, which `pack.mjs` derives from `ext/manifest.json`. Chrome 148 or newer. Load the folder
in `chrome://extensions` (Developer mode, "Load unpacked"). Chrome has no address bar button: a page is read from the toolbar button's popup or with Alt+Shift+U.

To try it without `npm ci`: `node pack.mjs chrome` writes only `dist/chrome/` (or, with a path after `chrome`, that folder), with barebrowse found as `node build.mjs` finds it, and without the third-party licence texts.

## What the build does

No minifier, transpiler or template engine. `build.mjs` copies three files of barebrowse into `vendor/`, takes one function from a fourth, puts Mozilla Readability in one
function there, and `bundle.mjs` (our own, about 60 lines) joins `layer/run.mjs` and everything it imports into one script,
`dist/barefeed.js`, the one the extension injects into a page. Every other file in the extension is shipped exactly as it is in `ext/`.

`dist/` and `vendor/` come out byte for byte the same from any folder.

## Third party

Pinned with checksums in `ext/package-lock.json`, from the public npm registry. Used only to build; `npm ci` also installs their own
dependencies (`ws`, `wearehere`), of which nothing goes into the extension.

| What | Version | Source |
|---|---|---|
| Mozilla Readability | 0.6.0 | https://github.com/mozilla/readability/tree/0.6.0 |
| barebrowse | 0.31.1 | https://github.com/hamr0/barebrowse/tree/v0.31.1 |

In the extension as a file: the Chomsky 2.3 font, unmodified from https://github.com/ctrlcctrlv/chomsky/blob/v2.3/dist/Chomsky.otf

The licences are listed in `NOTICE`.

The two warnings of Mozilla's linter (`UNSAFE_VAR_ASSIGNMENT`, innerHTML) are inside the unmodified Readability in `dist/barefeed.js`.
They work on a clone of the page; what Readability returns is parsed into a separate, inert document and rebuilt node by node,
never inserted as HTML (see `lib/extract/article.mjs`).
