// Route 2: saved samples of the public Bluesky / Mastodon APIs (poc/protocol/out/*-mapped.json) -> common post shape.
// Accounts are merged into one timeline, newest first, as a followed feed would be.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../protocol/out/', import.meta.url));

export function protocolPosts(source) {
  const files = fs.readdirSync(DIR).filter((f) => f.startsWith(source + '-') && f.endsWith('-mapped.json')).sort();
  const posts = files.flatMap((f) => JSON.parse(fs.readFileSync(DIR + f, 'utf8')));
  posts.sort((a, b) => +new Date(b.time) - +new Date(a.time));
  return {
    posts: posts.map((p) => ({
      source, author: p.author, time: p.time, time_text: null, text: p.text,
      images: p.pictures || [], videos: p.video_still ? [{ poster: p.video_still, link: p.link }] : [],
      link: p.link, link_kind: 'post', is_repost: !!p.is_repost,
    })),
  };
}
