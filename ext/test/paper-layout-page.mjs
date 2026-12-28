// Bundled into the test page of paper-layout.test.mjs: the runner, the layout and the pieces, reachable from the test's own script.
import { createLayout, SHEET, COLW, PAGE_AREA } from '../lib/paper/layout.mjs';
import { pieceEl, wordsOf } from '../lib/paper/pieces.mjs';
import { createRunner } from '../lib/paper/run.mjs';
import { createPapers } from '../lib/paper/store.mjs';
globalThis.paper = { createLayout, createRunner, createPapers, SHEET, COLW, PAGE_AREA, pieceEl, wordsOf };
