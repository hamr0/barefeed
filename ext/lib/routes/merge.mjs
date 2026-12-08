// Posts of several accounts / feeds -> one list, newest first; posts without a time go last. Reposts are dropped by default
// and counted (the stats show how many).  -> { posts, reposts }
export function mergeByTime(lists, { keepReposts = false } = {}) {
  const all = lists.flat();
  const posts = keepReposts ? all : all.filter((p) => !p.is_repost);
  posts.sort((a, b) => (b.time ? +new Date(b.time) : -Infinity) - (a.time ? +new Date(a.time) : -Infinity));
  return { posts, reposts: all.length - posts.length };
}
