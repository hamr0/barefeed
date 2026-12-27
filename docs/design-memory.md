# Design memory

## Icon

- A blackletter "b" seal: a pale disc with a dark ring, two thin inner rings and a dark letter. The 16 px drawing is simpler, with one ring.
- The letter comes from the Chomsky font (OFL), turned into a path, so no font ships for it.
- Chosen by the user on 2026-12-26, out of five.
- Colours: pale disc `#e9e5d8`; ring and letter `#1f2933`.
- Known weak spot: on dark toolbars the dark ring disappears and the pale disc remains.
- The same icon is to be used for the Chrome extension later.
- Files: `ext/icons/` (PNG at 16, 32, 48, 96 and 128 px; sources `icon.svg` and `icon-16.svg`).

## Reading bar

- The bar over a page being read, and its details panel, look like the add-on's own pages: cream paper, black ink, Times, a double rule under it, square ink-outlined buttons.
- "Barefeed" in blackletter at the left is a drawn path (`ext/layer/wordmark.mjs`, from the Chomsky font), because another site's rules can refuse a font and the font file is not opened to websites.
- Under 600 px the name shrinks to the "b".
- A warning is told by shape, not colour: a double rule and a "!" mark.
- Cream on dark sites too.
- The colours are written again in `ext/layer/draw.mjs`, since the bar cannot link `ui.css`; a test holds the two equal.
