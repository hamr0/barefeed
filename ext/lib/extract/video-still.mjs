// The still picture of a video, from its link alone, for the hosts that publish a fixed address for it. A declared URL scheme
// (YouTube's i.ytimg.com/vi/<id>/hqdefault.jpg), not a page reading: used when a card has a video link and no picture of its own.
// Hosts with no such public address (Vimeo, ...) are simply not in the table: their cards keep the plain video box.
const YT_ID = /^[\w-]{11}$/;
const youtube = (u) => {
  const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
  const id = u.pathname === '/watch' ? u.searchParams.get('v') : m && m[1];
  return id && YT_ID.test(id) ? id : null;
};
const youtuBe = (u) => { const id = u.pathname.slice(1).split('/')[0]; return YT_ID.test(id) ? id : null; };
const YT_STILL = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

export const VIDEO_HOSTS = [
  { hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com'], id: youtube, still: YT_STILL },
  { hosts: ['youtu.be'], id: youtuBe, still: YT_STILL },
];

export function videoStill(link) {
  let u;
  try { u = new URL(String(link)); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = VIDEO_HOSTS.find((h) => h.hosts.includes(u.hostname.toLowerCase()));
  const id = host && host.id(u);
  return id ? host.still(id) : null;
}
