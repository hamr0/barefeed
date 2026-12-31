// The finished newspapers (storage.local), and the only code that writes them. bg.js makes the one instance.
//   "papers"    { v: 1, vol, made: { "2026-12": n }, kept: [{ vol, date, pages, posts, articles }] }
//   "paper:<n>" { v: 1, paper }     the paper as it was composed, plus its vol and date; picture addresses, no files
//   "printed"   { v: 1, keys }      what was printed before: short hashes, oldest first
// A save is one set() call, which Firefox runs as one transaction: all of it is stored, or none.
import { monthOf, oldestMonth } from '../months.mjs';

export const KEPT = 7;                         // how many papers are kept: the newest ones, however old
export const PRINTED_MAX = 100000;             // about 1.6 MB; past it the oldest are forgotten and could be printed again
const VERSION = 1, INDEX = 'papers', PRINTED = 'printed';
const paperKey = (vol) => `paper:${vol}`;

// What a story is known by: its own addresses, its words, or (short, with no address) its author, words and picture. A post that
// matches any one of them was printed. An #anchor is part of the address (the entries of a changelog or a live blog), except
// the ones that lead to a page's comments or its top. With an address, the words are all of them: a weekly post can open the same
// way every time. With none, only the first 120: further down stand the age and the counts, which change from reading to reading.
const SAME_PAGE = /^#(comments?|replies|respond|disqus_thread|top)$/i;
export function namesOf({ link, link_kind, discussion, text, author, images, videos }) {
  const names = [];
  // its own page: the link that is the post's, and the page of its conversation, which is the post's own where the link is one
  // it carries. A link said to be the author's is a person's page, which every post of theirs would share.
  const urls = [link_kind === 'post' && link, discussion].map((u) => u && URL.parse(u)).filter(Boolean);
  for (const url of urls) {
    for (const k of Array.from(url.searchParams, ([name]) => name)) if (/^(utm_|ref$|at_|cmpid|fbclid|smid)/i.test(k)) url.searchParams.delete(k);
    const anchor = SAME_PAGE.test(url.hash) ? '' : url.hash;
    names.push(`link ${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}${url.search}${anchor}`);
  }
  const words = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const known = urls.length ? words : words.slice(0, 120);
  const picture = images?.[0] || videos?.[0]?.poster || '';
  if (words.length >= 25) names.push(`words ${known}`);
  else if (!urls.length && (words || picture)) names.push(`short ${author || ''} ${words} ${picture}`);
  return names;
}
async function hash(name) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  return Array.from(new Uint8Array(sum, 0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}
const hashesOf = (story) => Promise.all(namesOf(story).map(hash));

const count = (n) => Number.isInteger(n) && n >= 0;

// -> run(job): jobs run one at a time, in the order asked; a failed one does not stop the next
export function oneAtATime() {
  let tail = Promise.resolve();
  return (job) => { const run = tail.then(job); tail = run.catch(() => {}); return run; };
}

// area = storage.local; now() = the time as a Date.
export function createPapers(area, now = () => new Date()) {
  const inTurn = oneAtATime();   // one write at a time, so two saves cannot take the same Vol.

  // what is stored under a key, or `empty`; data this version does not know is left alone, by failing here
  async function read(key, empty) {
    const got = (await area.get(key))[key];
    if (got === undefined) return empty;
    if (got?.v !== VERSION) throw new Error('The stored newspapers are from a newer version of barefeed. Nothing was changed.');
    return got;
  }
  const index = () => read(INDEX, { v: VERSION, vol: 0, made: {}, kept: [] });
  const printedKeys = async () => (await read(PRINTED, { v: VERSION, keys: [] })).keys;

  // Removes the files of the papers the stored index no longer lists. Only ever after that index was stored, so a listed paper
  // always has its file. A failure leaves files that are never shown, and the next save or delete takes them.
  const sweep = ({ vol, kept }) => {
    const listed = new Set(kept.map((e) => e.vol));
    return area.remove(Array.from({ length: vol }, (_, i) => i + 1).filter((n) => !listed.has(n)).map(paperKey)).catch((e) => console.warn('barefeed: old newspapers not removed', e));
  };

  // paper = a composed newspaper { pages, posts, articles, ... }; stories = the posts printed in it, as the readers give them.
  const save = (paper, stories) => inTurn(async () => {
    if (!paper?.pages?.length || !count(paper.posts) || !count(paper.articles) || !Array.isArray(stories)) throw new Error('This is not a finished newspaper.');
    const data = await index(), printed = await printedKeys();
    const added = new Set((await Promise.all(stories.map(hashesOf))).flat());
    const at = now(), vol = data.vol + 1, date = at.toISOString();
    const made = { ...data.made, [monthOf(at)]: (data.made[monthOf(at)] || 0) + 1 };
    for (const month of Object.keys(made)) if (month < oldestMonth(at)) delete made[month];
    const entry = { vol, date, pages: paper.pages.length, posts: paper.posts, articles: paper.articles };
    const kept = [...data.kept, entry].slice(-KEPT);
    try {
      await area.set({
        [INDEX]: { v: VERSION, vol, made, kept },
        [PRINTED]: { v: VERSION, keys: [...printed.filter((k) => !added.has(k)), ...added].slice(-PRINTED_MAX) },
        [paperKey(vol)]: { v: VERSION, paper: { ...paper, vol, date } },
      });
    } catch (cause) {
      throw new Error('The newspaper was not saved: the browser could not store it.', { cause });
    }
    await sweep({ vol, kept });
    return { vol, date };
  });

  // the Vol. the next paper will get
  const nextVol = async () => (await index()).vol + 1;

  // newest first
  const list = async () => (await index()).kept.slice(-KEPT).reverse();

  async function get(vol) {
    if (!(await list()).some((e) => e.vol === vol)) return null;
    return (await read(paperKey(vol), null))?.paper ?? null;
  }

  // for each story, whether an earlier paper printed it
  async function printed(stories) {
    const known = new Set(await printedKeys());
    return Promise.all(stories.map(async (s) => (await hashesOf(s)).some((k) => known.has(k))));
  }

  // the Dashboard's Delete: the paper goes; its Vol. is not used again, and its stories stay printed
  const remove = (vol) => inTurn(async () => {
    const data = await index();
    const kept = data.kept.filter((e) => e.vol !== vol);
    if (kept.length === data.kept.length) return;
    await area.set({ [INDEX]: { ...data, kept } });
    await sweep({ vol: data.vol, kept });
  });

  // the Dashboard's Clear: the volumes made per month, nothing else
  const clearCounts = () => inTurn(async () => {
    const data = await index();
    if (Object.keys(data.made).length) await area.set({ [INDEX]: { ...data, made: {} } });
  });

  return { save, list, get, printed, nextVol, remove, clearCounts };
}
