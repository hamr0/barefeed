// Which story comes next: round the followed pages, the next story from the top of each that no paper has printed. A page whose
// top is used up is read again, further down, until it brings nothing new. No DOM and no browser: reading and the record of
// printed stories are given in.
//   createChooser({ follows, read, printed }) -> { start(progress), next(), sources }
//     follows = [{ url, name, way }]; read(source, want) -> { reason, posts, cut? }, cut = why the loading ended short; printed(posts) -> [true if printed before]
//     next() -> { source, post, copies }, or null when no followed page has more. copies = the same post found in another place,
//     left out of this paper; to be recorded as printed with it
import { namesOf } from './store.mjs';
import { webUrl, toStory, siteOf } from './story.mjs';
import { flat } from '../extract/normalize.mjs';

export const WANTS = [25, 50, 100, 200, 400];   // posts a followed page is read down to, one step further each time it runs dry
export const AT_ONCE = 3;

// One writer putting one thing in two places of a site (a cross-post): the same author and, over the same outside link, the same
// headline or the same words, as the paper would print them. A headline is the paper's title, or else a first line that the
// post's own address is spelled from (/a1/my_tide_clock). With no outside link a headline says nothing (a weekly thread), and
// neither do a few words ("Good morning"): only the same whole words, long ones or with the same picture. For this paper only.
function copyNames(post, host) {
  const { by, title = '', blocks, open, pics } = toStory(post, { id: '', source: '', pageHost: host });
  if (!by) return [];
  const lines = blocks.map((b) => flat(b.text)), own = webUrl(post.discussion || (post.link_kind === 'post' && post.link));
  const slug = own ? flat(new URL(own).pathname.replace(/\/+$/, '').split('/').pop()) : '';
  const about = JSON.stringify([siteOf(host), by, open]), words = flat(title) + lines.join('');
  const head = open ? flat(title) || (slug.length >= 12 && lines[0]?.startsWith(slug) ? lines[0] : '') : '';
  const names = head ? [`head ${about} ${head}`] : [];
  if (words && (open || words.length >= 25 || pics[0])) names.push(`words ${about} ${words} ${!head && words.length < 25 ? pics[0] || '' : ''}`);
  return names;
}

// at most n jobs at a time; every job has ended when this returns or throws
export async function pool(items, n, job) {
  const queue = items.map((x, i) => [x, i]), out = [];
  const ends = await Promise.allSettled(Array.from({ length: n }, async () => { for (let q; (q = queue.shift());) out[q[1]] = await job(q[0]); }));
  const failed = ends.find((e) => e.status === 'rejected');
  if (failed) throw failed.reason;
  return out;
}

export function createChooser({ follows, read, printed }) {
  const sources = follows.filter((f) => webUrl(f.url)).map((f) => ({
    url: f.url, host: new URL(f.url).hostname, name: String(f.name || new URL(f.url).hostname), way: f.way === 'window' ? 'window' : 'tab',
    queue: [], sample: [], step: 0, had: 0, done: false, failure: '',
  }));
  const taken = new Set();   // every story seen in this run, from any page
  const placed = new Map();   // copy name -> the copies of the queued post it names
  let at = 0;

  async function more(s) {
    const r = await read(s, WANTS[s.step]);
    const posts = r.posts || [];
    if (r.reason && !posts.length) {
      s.done = true;
      s.failure = s.had ? `It could not be read further down. ${r.reason}` : r.reason;
      return;
    }
    if (!s.step) s.sample = posts;   // the top of the page as it reads now, printed before or not
    const before = await printed(posts);
    posts.forEach((post, i) => {
      const names = namesOf(post);
      if (!names.length || names.some((n) => taken.has(n))) return;
      for (const n of names) taken.add(n);
      if (before[i]) return;
      const same = copyNames(post, s.host), held = same.map((n) => placed.get(n)).find(Boolean);
      if (held) { held.push(post); return; }
      const copies = [];
      for (const n of same) placed.set(n, copies);
      s.queue.push({ post, copies });
    });
    // the next step asks for more than came back: a step a page already meets would load nothing further
    do s.step++; while (WANTS[s.step] <= posts.length);
    if (posts.length <= s.had || s.step >= WANTS.length) s.done = true;   // no further down, or far enough
    s.had = Math.max(s.had, posts.length);
    if (s.done && r.cut) s.failure = `It could not be read further down. ${r.cut}`;   // no more for now, but not the page's end
  }
  const dry = () => sources.filter((s) => !s.queue.length && !s.done);

  return {
    sources,
    // every followed page read once; progress(read, of) after each
    async start(progress = () => {}) {
      let read = 0;
      await pool(sources, AT_ONCE, async (s) => { await more(s); progress(++read, sources.length, s); });
    },
    async next() {
      for (let tried = 0; tried < sources.length;) {
        const s = sources[at];
        if (!s.queue.length && !s.done) { await pool(dry(), AT_ONCE, more); continue; }
        at = (at + 1) % sources.length;
        if (s.queue.length) return { source: s, ...s.queue.shift() };
        tried++;
      }
      return null;
    },
  };
}
