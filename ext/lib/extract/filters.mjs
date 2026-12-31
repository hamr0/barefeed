// What is not a post of a followed source: ads, activity headers (likes / reposts / "Followed by"), posts of
// sources the user does not follow, and the odd block that lacks the heading all its siblings share.
// Also: which text lines are only engagement chrome. English + Dutch. Every pattern matches a WHOLE short line,
// so a sentence that merely contains the words stays.
import { walk, textOf, squash, undouble } from './tree.mjs';
import { cleanAuthor } from './fields.mjs';

// ---------- ads. A label is the whole line, or "Promoted/Sponsored by <name>". Checked on SHORT node names only. ----------
export const AD_RE = /^(?:(?:promoted|sponsored|advertisement|advertentie|gesponsord|gepromoot|suggested|voorgesteld|promotie|aanbevolen|reclame|ad)(?: for you| voor je| voor jou)?:?|(?:promoted|sponsored|gepromoot|gesponsord) (?:by|door)(?: \S.{0,60})?|gesponsorde .{1,40}|view sponsored content|who to follow|wie je kunt volgen)$/i;
export function adMarker(block) {
  let hit = null;
  walk(block, (x) => {
    if (hit || !x.name) return;
    const n = squash(x.name);
    if (n.length <= 80 && AD_RE.test(n)) hit = n.slice(0, 40);
  });
  return hit;
}

// the line an article carries where an ad is slotted into its text (article.mjs)
export const AD_BREAK_RE = /^(?:article|story) continues (?:below|after) (?:this )?(?:ad|advert|advertisement)$/i;

// ---------- activity / repost header ("X reposted this", "X likes this", "Followed by X") ----------
export const CONTEXT_RE = /^(?:(.{1,60}? )?(?:reposted(?: this)?|retweeted|reshared(?: this)?|boosted|shared this|heeft gerepost|heeft gedeeld|reposte|likes this|loves this|celebrates this|supports this|finds this (?:insightful|funny|interesting)|commented on this|replied to this|follows|heeft dit gerepost|vindt dit leuk|heeft hierop gereageerd|reageerde hierop|volgt)|(?:followed by|gevolgd door|(?:re)?posted by|reshared by|boosted by|shared by|gerepost door|gedeeld door) .{1,60})$/i;
// The kind of header: a share of someone else's post, or other activity (likes, comments, follows).
export const REPOST_RE = /\b(?:re-?posted|retweeted|reshared|boosted|shared|gerepost|gedeeld|reposte)\b/i;
export const contextKind = (line) => (REPOST_RE.test(line) ? 'repost' : 'social');
// the verbs that say only one thing; the others end ordinary sentences too ("UK economy boosted", "the schedule is as follows")
const SHARE_ONLY_RE = /\b(?:re-?posted|retweeted|reshared|gerepost|reposte)\b/i;
// Is this line a header? A heading never is (it is the post's title). A line that names the account before the verb ("<name>
// reposted") heads the post: nothing comes before it there but that name said again. The same words further down are the post's own.
// Unless the verb is a share's own word, something must also show that the words before it are an account: the line is a link
// (`linked`), or the name already stood ahead of it. before = the post's texts and headings ahead of the line.
export const headerLine = (line, inHeading, before, linked = false) => {
  const m = !inHeading && CONTEXT_RE.exec(line);
  return !!m && (!m[1] || (before.every((t) => line.includes(t)) && (linked || before.length > 0 || SHARE_ONLY_RE.test(line))));
};
const CONTEXT_PREFIX_RE = /^(?:followed by|gevolgd door):?$/i;

// -> { line, hdr, only } or null.  hdr = the highest node inside the block whose whole text is the header;
// only = the block is nothing but that header. A phrase only counts before any body-sized text, so a post that
// merely ends a sentence with "likes this" is not a header.
export function socialContext(block) {
  const leaves = [];
  // a header may be a bare link with only a name (no text child), e.g. a link "<Name> reposted"
  walk(block, (n) => { if (n.name && (n.role === 'StaticText' || n.role === 'heading' || (n.role === 'link' && !textOf(n)))) leaves.push(n); });
  const inside = (n, role) => { for (let p = n.parent; p && p !== block; p = p.parent) if (p.role === role) return true; return false; };
  let found = null;
  for (const [i, n] of leaves.entries()) {
    if (n.role === 'heading') continue;   // never a header itself; it counts as what comes before one
    const t = squash(n.name);
    if (t.length > 80) return null;
    // split form: a leaf that is only the prefix ("Followed by"), then a sibling link/text carrying the name
    if (CONTEXT_PREFIX_RE.test(t) && n.parent) {
      const sib = n.parent.children.slice(n.parent.children.indexOf(n) + 1).find((c) => (c.role === 'link' || c.role === 'StaticText') && (c.name || textOf(c)));
      const name = sib && (sib.role === 'link' ? (cleanAuthor(sib.name) || textOf(sib)) : squash(sib.name));
      if (name && name.length <= 60) {
        let hdr = n.parent;
        const own = textOf(hdr);
        while (hdr !== block && hdr.parent && hdr.parent !== block && textOf(hdr.parent) === own) hdr = hdr.parent;
        return { line: t.replace(/\s*:$/, '') + ' ' + name, hdr, only: hdr === block };
      }
    }
    if (headerLine(t, inside(n, 'heading'), leaves.slice(0, i).map((x) => squash(x.name)), n.role === 'link' || inside(n, 'link'))) { found = n; break; }
  }
  if (!found) return null;
  let hdr = found;
  while (hdr !== block && hdr.parent && textOf(hdr.parent).length <= 80 && CONTEXT_RE.test(textOf(hdr.parent))) hdr = hdr.parent;
  return { line: textOf(hdr) || squash(found.name), hdr, only: hdr === block };
}

// ---------- not followed: a Follow / Join control inside the block ----------
// Buttons or links named exactly "Follow" / "+ Follow" / "Volgen" / "Join" / "Lid worden"; buttons may also carry the
// target ("Follow @name"). "Following", "Unfollow" and "Follow-up" never match (the target form needs a space after the verb).
const NOT_FOLLOWED_EXACT_RE = /^(?:\+\s*)?(?:follow|volgen)$|^(?:join|lid worden)$/i;
const NOT_FOLLOWED_TARGET_RE = /^(?:\+\s*)?(?:follow|volgen) \S.{0,80}$/i;
// Is this control one? name = a button's or link's words, asked by both finders (tree nodes, page-read facts).
export const isFollowControl = (name, button) => { const t = undouble(squash(name)); return NOT_FOLLOWED_EXACT_RE.test(t) || (button && NOT_FOLLOWED_TARGET_RE.test(t)); };
export function notFollowed(block) {
  let hit = false;
  walk(block, (n) => {
    if (hit || (n.role !== 'button' && n.role !== 'link')) return;
    let t = squash(n.name);
    if (!t && n.role === 'button') walk(n, (x) => { if (!t && x.role === 'StaticText' && x.name.trim()) t = squash(x.name); });
    if (isFollowControl(t, n.role === 'button')) hit = true;
  });
  return hit;
}

// ---------- engagement lines ----------
const CNT = '\\d[\\d.,]*\\s*[kKMm]?';
const COUNTER_WORDS = 'reactions?|likes?|comments?|reposts?|shares?|views?|bookmarks?|upvotes?|downvotes?|votes?|points?|replies|reply|quotes?|retweets?|impressions?|reacties?|opmerkingen|weergaven|keer bekeken|vind-ik-leuks?|keer gedeeld';
const COUNTER_RE = new RegExp(`^${CNT}\\s+(?:${COUNTER_WORDS})$`, 'i'), WORD_RE = new RegExp(`^(?:${COUNTER_WORDS})$`, 'i'), NUMBER_RE = new RegExp(`^${CNT}$`);
// a number and a counter word, nothing else: asked of a whole line too, as pages set the two in elements of their own
export const isCounter = (t) => COUNTER_RE.test(t);
// a counter word on a line of its own behind a bare number: the number is a line the filters take, and the word would stay
export const isLeftWord = (t, before) => WORD_RE.test(t) && NUMBER_RE.test(before);
export const ENGAGEMENT_RE = [
  COUNTER_RE,
  /^and \d[\d.,]* (?:others?|more)(?: connections?)?(?: like this| liked this)?$/i,
  /^.{1,60} (?:and|en) \d[\d.,]* (?:others?|anderen|andere)$/i,
  /^(?:upvote|downvote|more coverage|reply|share|save|bookmark|like|comment|repost|send|follow|join|more|…\s*more|\.{3}\s*more|see more|show more|see less|show less|see translation|show translation|translate|nsfw|promoted|verified account|reageer|reageren|delen|opslaan|versturen|verstuur|volgen|lid worden|meer|meer weergeven|toon meer|vertaling bekijken|vertaling weergeven|vertalen|geverifieerd account)$/i,
  // what a video shows over or under its picture: its badges, its age as a broadcast, the player's sound control
  /^(?:CC|chapters|\d+ chapters)$/,
  /^(?:streamed|premiered) (?:\d+\s?(?:s|m|h|d|w|mo|y)|(?:an?|\d+) (?:second|minute|hour|day|week|month|year)s?) ago$/i,
  /^volume \d{1,3}%$/i,
  /^(?:translated from|vertaald uit) .{1,30}$/i,
  // count and label lines of listings: "Score of 1", "0 answers", "219 stars today", "reputation score 11", "asked", "Built by"
  /^(?:score of -?\d+|\d[\d.,]*\s*(?:answers?|votes?|stars?(?: today)?|forks?)|reputation score [\d.,]+[kKmM]?|asked|answered|modified|edited|built by|pinned|sponsor(?: @\S+)?|please reload this page\.?|view profile|view .{1,40} profile)$/i,
  /^\d{1,2}:\d{2}(?::\d{2})?(?:\s*\/\s*\d{1,2}:\d{2}(?::\d{2})?)?$/,
  /^[•·]\s*(?:1st|2nd|3rd\+?|following|volgend)$/i,
  /^(?:visible to anyone(?: on or off linkedin)?|zichtbaar voor iedereen(?: op of buiten linkedin)?)$/i,
];
export const isEngagement = (t) => ENGAGEMENT_RE.some((re) => re.test(t));

// ---------- odd one out: when most posts start with the same heading, posts lacking it (in-feed promos) are not posts ----------
// posts carry `heading`. -> { pool, dropped } (dropped = the odd ones)
export function oddOneOut(pool) {
  const counts = new Map();
  for (const p of pool) if (p.heading) counts.set(p.heading, (counts.get(p.heading) || 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 3 || top[1] < 0.6 * pool.length) return { pool, dropped: [] };
  return { pool: pool.filter((p) => p.heading === top[0]), dropped: pool.filter((p) => p.heading !== top[0]) };
}
