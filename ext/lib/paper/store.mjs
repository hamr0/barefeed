// The finished newspapers (storage.local), and the only code that writes them. bg.js makes the one instance.
//   "papers"    { v: 1, vol, made: { "2026-12": n }, kept: [{ vol, date, pages, posts, articles }] }
//   "paper:<n>" { v: 1, paper }     the paper as it was composed, plus its vol and date; picture addresses, no files
//   "printed"   { v: 1, keys }      what was printed before: short hashes, oldest first
// A save is one set() call, which Firefox runs as one transaction: all of it is stored, or none.
import { monthOf, oldestMonth } from '../months.mjs';

export const KEPT_MS = 7 * 24 * 3600 * 1000;   // how long a paper is kept: 7 times 24 hours from when it was saved
export const PRINTED_MAX = 100000;             // about 1.6 MB; past it the oldest are forgotten and could be printed again
const VERSION = 1, INDEX = 'papers', PRINTED = 'printed';
const paperKey = (vol) => `paper:${vol}`;

// What a story is known by: its own address, its words, or (short, with no address) its author, words and picture.
export function namesOf({ link, link_kind, text, author, images, videos }) {
  const names = [];
  const url = link_kind === 'post' && URL.parse(link || '');
  if (url) {
    for (const k of Array.from(url.searchParams, ([name]) => name)) if (/^(utm_|ref$|at_|cmpid|fbclid|smid)/i.test(k)) url.searchParams.delete(k);
    const route = /^#[!/]/.test(url.hash) ? url.hash : '';   // a page that routes by #: the path is there
    names.push(`link ${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}${url.search}${route}`);
  }
  const words = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 120);
  const picture = images?.[0] || videos?.[0]?.poster || '';
  if (words.length >= 25) names.push(`words ${words}`);
  else if (!url && (words || picture)) names.push(`short ${author || ''} ${words} ${picture}`);
  return names;
}
async function hash(name) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return Array.from(new Uint8Array(sum, 0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
const hashesOf = (story) => Promise.all(namesOf(story).map(hash));

const count = (n) => Number.isInteger(n) && n >= 0;

// area = storage.local; now() = the time as a Date.
export function createPapers(area, now = () => new Date()) {
  // one write at a time, so two saves cannot take the same Vol.; a failed one does not stop the next
  let tail = Promise.resolve();
  const inTurn = (job) => { const run = tail.then(job); tail = run.catch(() => {}); return run; };

  // what is stored under a key, or `empty`; data this version does not know is left alone, by failing here
  async function read(key, empty) {
    const got = (await area.get(key))[key];
    if (got === undefined) return empty;
    if (got?.v !== VERSION) throw new Error('The stored newspapers are from a newer version of barefeed. Nothing was changed.');
    return got;
  }
  const index = () => read(INDEX, { v: VERSION, vol: 0, made: {}, kept: [] });
  const printedKeys = async () => (await read(PRINTED, { v: VERSION, keys: [] })).keys;
  const fresh = (entry) => now() - Date.parse(entry.date) < KEPT_MS;

  // Removes the papers that are too old and gives the index without them, for the caller to store. The files go first: if the
  // index is not stored after it, they are still listed there as old, never shown, and dropped next time. Removing also works
  // when storage is full.
  async function dropOld(data) {
    const old = data.kept.filter((e) => !fresh(e));
    if (old.length) await area.remove(old.map((e) => paperKey(e.vol)));
    return { ...data, kept: data.kept.filter((e) => !old.includes(e)) };
  }

  // paper = a composed newspaper { pages, posts, articles, ... }; stories = the posts printed in it, as the readers give them.
  const save = (paper, stories) => inTurn(async () => {
    if (!paper?.pages?.length || !count(paper.posts) || !count(paper.articles) || !Array.isArray(stories)) throw new Error('This is not a finished newspaper.');
    const before = await index(), printed = await printedKeys();
    const added = new Set((await Promise.all(stories.map(hashesOf))).flat());
    const data = await dropOld(before);
    const at = now(), vol = data.vol + 1, date = at.toISOString();
    const made = { ...data.made, [monthOf(at)]: (data.made[monthOf(at)] || 0) + 1 };
    for (const month of Object.keys(made)) if (month < oldestMonth(at)) delete made[month];
    const entry = { vol, date, pages: paper.pages.length, posts: paper.posts, articles: paper.articles };
    try {
      await area.set({
        [INDEX]: { v: VERSION, vol, made, kept: [...data.kept, entry] },
        [PRINTED]: { v: VERSION, keys: [...printed.filter((k) => !added.has(k)), ...added].slice(-PRINTED_MAX) },
        [paperKey(vol)]: { v: VERSION, paper: { ...paper, vol, date } },
      });
    } catch (cause) {
      throw new Error('The newspaper was not saved: the browser could not store it.', { cause });
    }
    return { vol, date };
  });

  // the Vol. the next paper will get
  const nextVol = async () => (await index()).vol + 1;

  // newest first
  const list = async () => (await index()).kept.filter(fresh).reverse();

  async function get(vol) {
    if (!(await list()).some((e) => e.vol === vol)) return null;
    return (await read(paperKey(vol), null))?.paper ?? null;
  }

  // for each story, whether an earlier paper printed it
  async function printed(stories) {
    const known = new Set(await printedKeys());
    return Promise.all(stories.map(async (s) => (await hashesOf(s)).some((k) => known.has(k))));
  }

  const prune = () => inTurn(async () => {
    const data = await index();
    if (data.kept.every(fresh)) return;
    await area.set({ [INDEX]: await dropOld(data) });
  });

  // the Dashboard's Clear: the volumes made per month, nothing else
  const clearCounts = () => inTurn(async () => {
    const data = await index();
    if (Object.keys(data.made).length) await area.set({ [INDEX]: { ...data, made: {} } });
  });

  return { save, list, get, printed, nextVol, prune, clearCounts };
}
