import test from 'node:test';
import assert from 'node:assert/strict';
import { videoStill } from '../lib/extract/video-still.mjs';

const still = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
test('videoStill: the public still of a YouTube video from its link, every spelling of the link', () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?feature=x&v=dQw4w9WgXcQ&t=5', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://www.youtube.com/live/dQw4w9WgXcQ?si=a', 'https://youtu.be/dQw4w9WgXcQ?t=3',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ']) assert.equal(videoStill(u), still('dQw4w9WgXcQ'), u);
});
test('videoStill: nothing for what has no fixed address (Vimeo, other hosts, channel and search pages, malformed ids, non-web schemes)', () => {
  for (const u of ['https://vimeo.com/123456789', 'https://example.org/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/@channel', 'https://www.youtube.com/results?search_query=x', 'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ/../../x', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'not a url', '', null, undefined]) assert.equal(videoStill(u), null, String(u));
});
