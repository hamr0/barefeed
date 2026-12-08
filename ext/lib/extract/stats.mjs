// Stats of one run, for tests and for the layer's stats strip. One function; every route calls it.
//   route: { id: 1 | 2 | 3 | 4, name, reason }   found = items before any filter   posts = kept
//   dropped = counts per filter; missing ones are 0.
import { hasTime, hasPic } from './normalize.mjs';

export const ROUTE_NAMES = { 1: 'rss', 2: 'protocol', 3: 'tree', 4: 'dom' };
export const DROPPED_KEYS = ['ads', 'social', 'notfollowed', 'repost', 'nonpost', 'offcolumn', 'unlabelled'];

export function buildStats({ route, found, posts, dropped = {} }) {
  const d = Object.fromEntries(DROPPED_KEYS.map((k) => [k, dropped[k] || 0]));
  return {
    route: { id: route.id, name: route.name || ROUTE_NAMES[route.id], reason: route.reason || '' },
    found, kept: posts.length,
    has: { author: posts.filter((p) => p.author).length, time: posts.filter(hasTime).length, text: posts.filter((p) => p.text).length, picture: posts.filter(hasPic).length, link: posts.filter((p) => p.link).length },
    dropped: d,
  };
}
