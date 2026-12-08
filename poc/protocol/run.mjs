// POC: follow list (first page, <=5 sampled) -> recent posts per account via public protocol routes -> table.
// Usage: node poc/protocol/run.mjs [--mastodon user@instance]... [--bluesky handle]...
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as masto from './mastodon.mjs';
import * as bsky from './bluesky.mjs';
import { log } from './http.mjs';

const args = process.argv.slice(2);
const pick = (flag, dflt) => { const v = []; args.forEach((a, i) => { if (a === flag) v.push(args[i + 1]); }); return v.length ? v : dflt; };
const mSeeds = pick('--mastodon', ['Gargron@mastodon.social']);
const bSeeds = pick('--bluesky', ['bsky.app']);
const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(out, { recursive: true });

const rows = [];
const stat = (name, route, r) => {
  const p = r.posts;
  const n = (f) => p.filter(f).length;
  rows.push({ account: name, route, posts: p.length, time: n((x) => x.time && !Number.isNaN(+new Date(x.time))), text: n((x) => x.text), pictures: n((x) => x.pictures.length || x.video_still), reposts: n((x) => x.is_repost), link_ok: n((x) => /^https:\/\//.test(x.link || '')), err: r.error || '' });
};
const save = (name, data) => writeFileSync(out + name.replace(/[^\w.-]/g, '_') + '.json', JSON.stringify(data, null, 1));
const nap = () => new Promise((r) => setTimeout(r, 400));

for (const seed of mSeeds) {
  const f = await masto.follows(seed);
  console.log(`mastodon ${seed}: follows sampled=${f.accounts.length} more_pages=${f.next} ${f.error || ''}`);
  const [user, instance] = seed.split('@');
  const accts = [{ user, instance, handle: seed }, ...f.accounts.slice(0, 5)];
  for (const a of accts) {
    for (const [route, fn] of [['api', masto.postsApi], ['rss', masto.postsRss]]) {
      const r = await fn(a); await nap();
      stat(a.handle, route, r); save(`mastodon-${a.handle}-${route}`, r.raw);
      if (route === 'api') save(`mastodon-${a.handle}-mapped`, r.posts);
    }
  }
}
for (const seed of bSeeds) {
  const f = await bsky.follows(seed);
  console.log(`bluesky ${seed}: follows sampled=${f.accounts.length} more_pages=${f.next} ${f.error || ''}`);
  for (const a of [{ handle: seed }, ...f.accounts.slice(0, 5)]) {
    for (const [route, fn] of [['api', bsky.postsApi], ['rss', bsky.postsRss]]) {
      const r = await fn(a.handle); await nap();
      stat(a.handle, route, r); save(`bluesky-${a.handle}-${route}`, r.raw);
      if (route === 'api') save(`bluesky-${a.handle}-mapped`, r.posts);
    }
  }
}
console.table(rows);
writeFileSync(out + 'requests.json', JSON.stringify(log, null, 1));
console.log(`requests made: ${log.length}; statuses: ${[...new Set(log.map((l) => l.status))].join(',')}`);
