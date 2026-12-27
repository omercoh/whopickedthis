import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveShortLink } from '../netlify/functions/lib/spotify-links.mjs';

const TRACK = 'https://open.spotify.com/track/abc123?si=1';
const redirect = (to) => new Response(null, { status: 307, headers: { location: to } });

function visits(t, pages) {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    seen.push(url);
    if (!pages[url]) throw new Error(`unexpected ${url}`);
    return pages[url]();
  });
  return seen;
}

test('short links are followed to the track', async (t) => {
  visits(t, {
    'https://spotify.link/direct': () => redirect(TRACK),
    'https://spotify.link/twice': () => redirect('https://spotify.app.link/next'),
    'https://spotify.app.link/next': () => redirect('https://open.spotify.com/intl-he/track/def456'),
    'https://spotify.link/inside': () => redirect(`https://spotify.app.link/?$full_url=${encodeURIComponent(TRACK)}`),
    'https://spotify.link/page': () => new Response(`<script>location="${TRACK}"</script>`),
  });
  assert.equal(await resolveShortLink('https://spotify.link/direct'), 'abc123');
  assert.equal(await resolveShortLink('https://spotify.link/twice'), 'def456');
  assert.equal(await resolveShortLink('https://spotify.link/inside'), 'abc123');
  assert.equal(await resolveShortLink('https://spotify.link/page'), 'abc123');
});

test('short links that lead elsewhere, loop or fail give nothing, and other sites are never visited', async (t) => {
  const seen = visits(t, {
    'https://spotify.link/album': () => redirect('https://open.spotify.com/album/x'),
    'https://spotify.link/away': () => redirect('https://example.com/'),
    'https://spotify.link/loop': () => redirect('https://spotify.link/loop'),
  });
  for (const id of ['album', 'away', 'loop', 'broken']) assert.equal(await resolveShortLink(`https://spotify.link/${id}`), null, id);
  assert.ok(seen.every((u) => u.startsWith('https://spotify.link/')));
  assert.ok(seen.length < 10);
});
