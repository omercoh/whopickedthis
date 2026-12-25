import test from 'node:test';
import assert from 'node:assert/strict';
import * as spotify from '../netlify/functions/lib/spotify-playlist.mjs';

// Pins the requests to the endpoints Spotify documents today. The older ones
// (/users/{id}/playlists, /playlists/{id}/tracks and /followers) were removed.
test('playlist calls use the current Spotify endpoints', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([opts.method, url.replace('https://api.spotify.com/v1', ''), opts.body && JSON.parse(opts.body)]);
    const created = url.endsWith('/me/playlists');
    return new Response(created ? '{"id":"pl1","external_urls":{"spotify":"https://open.spotify.com/playlist/pl1"}}' : '');
  });
  assert.deepEqual(await spotify.createPlaylist('t', 'Name'), { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' });
  await spotify.addTracks('t', 'pl1', ['spotify:track:a']);
  await spotify.replaceTracks('t', 'pl1', ['spotify:track:b']);
  await spotify.renamePlaylist('t', 'pl1', 'New');
  await spotify.unfollowPlaylist('t', 'pl1');

  assert.deepEqual(calls.map(([method, path]) => `${method} ${path}`), [
    'POST /me/playlists',
    'POST /playlists/pl1/items',
    'PUT /playlists/pl1/items',
    'PUT /playlists/pl1',
    'DELETE /me/library?uris=spotify%3Aplaylist%3Apl1',
  ]);
  assert.equal(calls[0][2].public, true); // players must be able to open the link
  assert.deepEqual(calls[1][2], { uris: ['spotify:track:a'] });
  assert.deepEqual(calls[2][2], { uris: ['spotify:track:b'] });
});

test('a refused Spotify call reports its status', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{"error":{"status":403}}', { status: 403 }));
  await assert.rejects(spotify.createPlaylist('t', 'Name'), (err) => err.spotifyStatus === 403);
});
