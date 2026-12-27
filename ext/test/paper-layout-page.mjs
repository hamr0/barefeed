// Bundled into the test page of paper-layout.test.mjs: the layout and the pieces, reachable from the test's own script.
import { createLayout, SHEET, COLW, PAGE_AREA } from '../lib/paper/layout.mjs';
import { pieceEl, wordsOf } from '../lib/paper/pieces.mjs';
globalThis.paper = { createLayout, SHEET, COLW, PAGE_AREA, pieceEl, wordsOf };
