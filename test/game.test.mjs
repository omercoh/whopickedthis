import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../netlify/functions/lib/game.mjs';
import { SpotifyNotConfiguredError } from '../netlify/functions/lib/spotify-search.mjs';
import { memoryStore } from './memory-store.mjs';
import { visualPieces } from '../netlify/functions/lib/pdf.mjs';

const SECRET = 'hostcode';
const SP = (id) => `https://open.spotify.com/track/${id}`;
const YT = (id) => `https://www.youtube.com/watch?v=${id}`;

const stubMeta = async () => ({ title: 'Test Song', artist: 'Test Artist', image: 'https://img.example/cover.jpg' });
const stubSearch = async () => [];
const ORIGIN = 'https://example.test';

function fakeSpotifyApi(overrides = {}) {
  return {
    buildAuthorizeUrl: (redirectUri, state) => `https://accounts.spotify.com/authorize?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
    exchangeCodeForTokens: async (code) => ({ accessToken: `access-${code}`, refreshToken: `refresh-${code}`, expiresIn: 3600 }),
    refreshAccessToken: async (refreshToken) => ({ accessToken: `access-from-${refreshToken}`, expiresIn: 3600, refreshToken: null }),
    getCurrentUser: async () => ({ id: 'user1', displayName: 'Test User' }),
    createPlaylist: async () => ({ id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' }),
    addTracks: async () => {},
    replaceTracks: async () => {},
    renamePlaylist: async () => {},
    unfollowPlaylist: async () => {},
    extractTrackId: (url) => String(url ?? '').match(/\/track\/([a-zA-Z0-9]+)/)?.[1] ?? null,
    resolveShortLink: async (url) => (url.endsWith('/dead') ? null : `from${new URL(url).pathname.slice(1)}`),
    ...overrides,
  };
}

function fakeMailer({ configured = true, fail = false } = {}) {
  const sent = [];
  return {
    sent,
    isConfigured: () => configured,
    sendGame: async (game, pdf, lang) => {
      if (fail) throw new Error('mail is down');
      sent.push({ game, pdf, lang });
    },
  };
}

// The tests below are about one game and look at its data directly, so here
// `store` is that game's own space. This is a site whose only game it is.
function siteWith(store) {
  const inGame = (key) => key.replace(/^games\/test\//, '');
  return {
    get: async (key, options) => (key === 'games/test/info' ? { code: 'test' } : store.get(inGame(key), options)),
    setJSON: (key, value) => store.setJSON(inGame(key), value),
    delete: (key) => store.delete(inGame(key)),
    async list({ prefix }) {
      const space = prefix.slice(0, prefix.length - inGame(prefix).length);
      return { blobs: (await store.list({ prefix: inGame(prefix) })).blobs.map(({ key }) => ({ key: space + key })) };
    },
  };
}
const SITE = /^\/(admin\/)?(spotify|playlists)/;

function client(store, fetchMeta = stubMeta, searchTracks = stubSearch, spotifyApi, origin = ORIGIN, mailer = fakeMailer({ configured: false })) {
  const root = siteWith(store);
  const call = (method, path, body, adminCode, query) =>
    handle({ method, path: (SITE.test(path) ? '/api' : '/api/g/test') + path, body, adminCode, adminSecret: SECRET, fetchMeta, searchTracks, spotifyApi, origin, query, mailer }, root);
  return {
    call,
    post: (p, b) => call('POST', p, b),
    get: (p, query) => call('GET', p, undefined, undefined, query),
    admin: (method, p, b, query) => call(method, '/admin' + p, b, SECRET, query),
  };
}

async function seededGame() {
  const c = client(memoryStore());
  // Register all 4 up front (host side, no songs yet) so that self-joining a
  // song below doesn't auto-start the game as soon as MIN_PLAYERS is hit -
  // only the last of the 4 to add a song should trigger that.
  for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
    assert.equal((await c.admin('POST', '/entry', { name })).status, 200);
  }
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')], ['Dee', SP('d')]]) {
    assert.equal((await c.post('/join', { name, url })).status, 200);
  }
  return c;
}

// Same 4 players, but added by the host: unlike /join, this never auto-starts,
// so the game stays in 'setup' for tests that need to exercise that phase.
async function seededGameViaAdmin() {
  const c = client(memoryStore());
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')], ['Dee', SP('d')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  return c;
}

// The host's overview as a flat list of songs with who picked them.
const songsIn = (o) => o.players.flatMap((p) => p.songs.map((s) => ({ ...s, name: p.name }))).sort((a, b) => a.n - b.n);

// Build a complete set of guesses for `name`; `pick(song, correctOwner, others)` decides each answer.
async function answers(c, name, mode) {
  const me = (await c.post('/login', { name })).data;
  const truth = songsIn((await c.admin('GET', '/overview')).data);
  const ownerOf = Object.fromEntries(truth.map((e) => [e.id, e.name]));
  const songs = me.songs.filter((s) => s.id !== me.mySongIds[0]);
  const guesses = {};
  if (mode === 'right') {
    songs.forEach((s) => (guesses[s.id] = ownerOf[s.id]));
  } else {
    // shift every answer to the "next" owner, so nothing is right
    const owners = songs.map((s) => ownerOf[s.id]);
    songs.forEach((s, i) => (guesses[s.id] = owners[(i + 1) % owners.length]));
  }
  return guesses;
}

test('default language: the host sets it, everyone gets it, and it outlives the game', async () => {
  const c = client(memoryStore());
  const now = async () => [(await c.get('/status')).data.defaultLang, (await c.admin('GET', '/overview')).data.defaultLang];
  assert.deepEqual(await now(), ['he', 'he']);
  assert.equal((await c.admin('POST', '/default-language', { lang: 'en' })).status, 200);
  assert.deepEqual(await now(), ['en', 'en']);
  assert.equal((await c.admin('POST', '/default-language', { lang: 'fr' })).status, 400);
  assert.equal((await c.call('POST', '/admin/default-language', { lang: 'he' }, 'wrong')).status, 401);
  await c.admin('POST', '/new-game', {});
  assert.deepEqual(await now(), ['en', 'en']);
});

test('the playlist, email and PDF follow the default language', async () => {
  for (const [lang, playlist, title] of [['he', /^של מי של מי\? — ערב$/, 'של מי של מי? ערב'], ['en', /^Who's who's\? — ערב$/, 'Who\'s who\'s? ערב']]) {
    const store = memoryStore();
    await connectSpotify(store);
    const mailer = fakeMailer();
    const created = [];
    const spotifyApi = fakeSpotifyApi({ createPlaylist: async (_, name, description) => { created.push([name, description]); return { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' }; } });
    const c = client(store, stubMeta, stubSearch, spotifyApi, ORIGIN, mailer);
    for (const n of ['Ana', 'Ben', 'Cy']) await c.admin('POST', '/entry', { name: n, url: SP(n) });
    if (lang === 'en') await c.admin('POST', '/default-language', { lang });
    await c.admin('POST', '/game-name', { name: 'ערב' });
    await c.admin('POST', '/status', { status: 'live' });
    await c.admin('POST', '/status', { status: 'finished' });
    assert.match(created[0][0], playlist);
    assert.equal(/[א-ת]/.test(created[0][1]), lang === 'he');
    assert.equal(mailer.sent[0].lang, lang);
    // pdfkit stores a non-Latin title as UTF-16 with a byte order mark
    const utf16 = Buffer.from(`\ufeff${title}`, 'utf16le').swap16();
    assert.ok(mailer.sent[0].pdf.includes(utf16.subarray(2, 12)), lang);
  }
});

const overview = async (c) => (await c.admin('GET', '/overview')).data;

test('several songs per player: any order of the same names is right', async () => {
  const store = memoryStore();
  const c = client(store);
  for (const count of [0, 6, 1.5, '2', null]) assert.equal((await c.admin('POST', '/songs-per-player', { count })).status, 400);
  assert.equal((await c.admin('POST', '/songs-per-player', { count: 2 })).status, 200);
  await c.admin('POST', '/default-language', { lang: 'en' });
  assert.equal((await overview(c)).songsPerPlayer, 2); // the two settings don't overwrite each other
  for (const name of ['Ana', 'Ben', 'Omer']) await c.admin('POST', '/entry', { name });

  assert.equal((await c.post('/join', { name: 'Ana', urls: [SP('a1'), SP('a2'), SP('a3')] })).status, 400);
  await c.post('/join', { name: 'Ana', urls: [SP('a1'), ''] });
  assert.equal((await c.post('/login', { name: 'Ana' })).data.mySongs.length, 1);
  await c.post('/join', { name: 'Ben', urls: [SP('b1'), SP('b2')] });
  await c.post('/join', { name: 'Omer', urls: [SP('o1'), SP('o2')] });
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).status, 400); // Ana has one of two
  await c.post('/join', { name: 'Ana', urls: [SP('a1'), SP('a2')] });
  assert.equal((await c.get('/status')).data.status, 'live'); // that was the last missing song

  const me = (await c.post('/login', { name: 'Ana' })).data;
  assert.equal(me.mySongIds.length, 2);
  const theirs = songsIn(await overview(c)).filter((s) => s.name !== 'Ana');
  const guess = (names) => Object.fromEntries(theirs.map((s, i) => [s.id, names[i]]));
  assert.equal((await c.post('/submit', { name: 'Ana', guesses: guess(['Omer', 'Omer', 'Omer', 'Ben']) })).status, 400);
  // the order of a player's stored songs has no effect on the score
  const omer = await store.get('entries/omer', { type: 'json' });
  await store.setJSON('entries/omer', { ...omer, songs: [...omer.songs].reverse() });
  assert.equal((await c.post('/submit', { name: 'Ana', guesses: guess(theirs.map((s) => s.name)) })).status, 200);
  const [row] = (await overview(c)).submissions;
  assert.deepEqual([row.score, row.total], [4, 4]);

  assert.equal((await c.admin('POST', '/songs-per-player', { count: 1 })).status, 409); // not mid-game

  // swapping one of two songs: blank keeps the other
  assert.equal((await c.admin('POST', '/entry/song', { name: 'Ben', urls: ['', SP('new')] })).status, 200);
  assert.deepEqual((await overview(c)).players.find((p) => p.name === 'Ben').songs.map((s) => s.url), [SP('b1'), SP('new')]);
  await c.admin('POST', '/status', { status: 'finished' });
  assert.equal((await archive(c))[0].songs.length, 6);
  assert.equal((await c.post('/login', { name: 'Ana' })).data.score, 4);
});

test('lowering the number of songs drops the extra ones only when told to', async () => {
  const c = client(memoryStore());
  await c.admin('POST', '/songs-per-player', { count: 3 });
  await c.post('/join', { name: 'Ana', urls: [SP('1'), SP('2'), SP('3')] });
  assert.equal((await c.admin('POST', '/songs-per-player', { count: 1 })).status, 409);
  assert.equal((await overview(c)).players[0].songs.length, 3);
  assert.equal((await c.admin('POST', '/songs-per-player', { count: 1, dropExtra: true })).status, 200);
  assert.deepEqual((await overview(c)).players[0].songs.map((s) => s.url), [SP('1')]);
});

test('someone who joined by themselves never starts the game by adding their missing songs', async () => {
  const c = client(memoryStore());
  await c.admin('POST', '/songs-per-player', { count: 2 });
  await c.post('/join', { name: 'Ana', urls: [SP('a1')] });
  for (const n of ['Ben', 'Cy']) await c.post('/join', { name: n, urls: [SP(n + 1), SP(n + 2)] });
  await c.post('/join', { name: 'Ana', urls: [SP('a1'), SP('a2')] });
  assert.equal((await c.get('/status')).data.status, 'setup');
});

test('a song can be in the game only once', async () => {
  const store = memoryStore();
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi());
  await c.post('/join', { name: 'Ana', url: SP('x') });
  // the same song through another form of its link; the message doesn't say who has it
  for (const res of [await c.post('/join', { name: 'Ben', url: `${SP('x')}?si=1` }), await c.admin('POST', '/entry', { name: 'Ben', url: SP('x') })]) {
    assert.equal(res.status, 409);
    assert.match(res.data.error, /^השיר הזה כבר נבחר/);
    assert.doesNotMatch(res.data.error, /Ana/);
  }
  assert.equal((await c.post('/join', { name: 'Ana', url: SP('x') })).status, 200); // saving your own again
  assert.equal((await c.post('/join', { name: 'Ben', url: SP('y') })).status, 200);
  await c.admin('POST', '/songs-per-player', { count: 2 });
  assert.equal((await c.post('/join', { name: 'Ben', urls: [SP('y'), SP('y')] })).status, 400);
  assert.match((await c.post('/join', { name: 'Ben', urls: ['', SP('x')] })).data.error, /^שיר 2 כבר נבחר/);
  assert.equal((await c.post('/join', { name: 'Ben', urls: [SP('z'), SP('y')] })).status, 200); // reordering is fine

  // saved at the same moment: caught before the quiz starts
  await c.admin('POST', '/songs-per-player', { count: 1, dropExtra: true });
  await c.post('/join', { name: 'Cy', url: SP('c') });
  const cy = await store.get('entries/cy', { type: 'json' });
  await store.setJSON('entries/cy', { ...cy, songs: [{ ...cy.songs[0], url: SP('x') }] });
  const start = await c.admin('POST', '/status', { status: 'live' });
  assert.equal(start.status, 409);
  assert.match(start.data.error, /Ana.*Cy|Cy.*Ana/);
  await c.post('/join', { name: 'Cy', url: SP('c') });
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).status, 200);
  assert.equal((await c.admin('POST', '/entry/song', { name: 'Cy', url: SP('x') })).status, 409);
});

test('the playlist name follows the default language until the game ends, unless the host renamed it', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  const c = await liveGame({ store, spotifyApi: fakeSpotifyApi() });
  await c.admin('POST', '/game-name', { name: 'Party' });
  const name = async () => (await store.get('playlists/pl1', { type: 'json' })).name;
  const lang = (l) => c.admin('POST', '/default-language', { lang: l });
  await lang('en');
  assert.equal(await name(), "Who's who's? — Party");
  await lang('he');
  assert.equal(await name(), 'של מי של מי? — Party');

  // named before the game itself was renamed: refreshing updates it
  const old = (n) => store.get('playlists/pl1', { type: 'json' }).then((p) => store.setJSON('playlists/pl1', { ...p, name: n }));
  await old('Who picked this? — Party');
  await c.admin('POST', '/game-playlist', {});
  assert.equal(await name(), 'של מי של מי? — Party');

  // a past game keeps the language it was played in
  await c.admin('POST', '/status', { status: 'finished' });
  await lang('en');
  assert.equal(await name(), 'של מי של מי? — Party');
  await old('מי בחר את זה — Party');
  await c.admin('POST', '/games/playlist', { id: (await archive(c))[0].id });
  assert.equal(await name(), 'של מי של מי? — Party');

  await c.admin('POST', '/status', { status: 'live' });
  await c.admin('POST', '/playlists/rename', { id: 'pl1', name: 'של מי של מי? — mine' });
  await lang('he');
  await lang('en');
  assert.equal(await name(), 'של מי של מי? — mine');
});

test('join validates names and links', async () => {
  const c = client(memoryStore());
  assert.equal((await c.post('/join', { name: '', url: SP('x') })).status, 400);
  assert.equal((await c.post('/join', { name: 'Ana', url: 'https://example.com/song' })).status, 400);
  assert.equal((await c.post('/join', { name: 'Ana', url: 'https://evilspotify.com/track/1' })).status, 400);
  assert.equal((await c.post('/join', { name: 'Ana', url: 'nope' })).status, 400);
  assert.equal((await c.post('/join', { name: 'Ana', url: SP('ok') })).status, 200);
});

// Games from before YouTube links were dropped can still hold them.
async function oldYoutubeSong(store, name, url) {
  const key = 'entries/' + encodeURIComponent(name.toLowerCase());
  const { songs: [song], ...player } = await store.get(key, { type: 'json' });
  await store.setJSON(key, { ...player, songs: [{ ...song, url, platform: 'youtube' }] });
}

test('only links to a song on Spotify are accepted, and are stored in one form', async () => {
  const c = client(memoryStore(), stubMeta, stubSearch, fakeSpotifyApi());
  const saved = async () => (await c.admin('GET', '/overview')).data.players[0].songs[0].url;
  for (const url of [YT('b'), 'https://youtu.be/abc', 'https://open.spotify.com/album/x', 'https://open.spotify.com/playlist/x', 'https://spotify.link/dead']) {
    assert.equal((await c.post('/join', { name: 'Ana', url })).status, 400, url);
    assert.equal((await c.admin('POST', '/entry', { name: 'Ana', url })).status, 400, url);
  }
  for (const [url, id] of [['https://open.spotify.com/intl-he/track/abc?si=1', 'abc'], ['https://spotify.link/xyz', 'fromxyz'], ['https://spoti.fi/q', 'fromq']]) {
    assert.equal((await c.post('/join', { name: 'Ana', url })).status, 200, url);
    assert.equal(await saved(), SP(id));
  }
});

test('a song saved from YouTube earlier survives an unrelated edit', async () => {
  const store = memoryStore();
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi());
  await c.admin('POST', '/entry', { name: 'Ana', url: SP('a') });
  await oldYoutubeSong(store, 'Ana', YT('old'));
  assert.equal((await c.admin('POST', '/entry', { name: 'Anna', oldName: 'Ana', url: YT('old') })).status, 200);
  assert.equal((await c.admin('GET', '/overview')).data.players[0].songs[0].url, YT('old'));
  assert.equal((await c.admin('POST', '/entry', { name: 'Anna', oldName: 'Anna', url: YT('new') })).status, 400);
});

test('game playlist: short links saved earlier are followed to their song', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  let added;
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi({ addTracks: async (_, id, uris) => { added = uris; } }));
  for (const n of ['Ana', 'Ben', 'Cy']) await c.admin('POST', '/entry', { name: n, url: SP(n) });
  // the way a player was stored when everyone had exactly one song
  await store.setJSON('entries/ana', { name: 'Ana', songId: 'aa', url: 'https://spotify.link/old', platform: 'spotify', title: null, artist: null, image: null, createdAt: 1 });
  await c.admin('POST', '/status', { status: 'live' });
  assert.deepEqual([...added].sort(), ['spotify:track:Ben', 'spotify:track:Cy', 'spotify:track:fromold']);
});

test('song metadata is fetched on join and reused when the link is unchanged', async () => {
  let calls = 0;
  const fetchMeta = async () => { calls += 1; return { title: 'Song', artist: 'Artist', image: 'https://img.example/a.jpg' }; };
  const c = client(memoryStore(), fetchMeta);
  await c.post('/join', { name: 'Ana', url: SP('1') });
  assert.equal(calls, 1);
  let o = (await c.admin('GET', '/overview')).data;
  assert.deepEqual([o.players[0].songs[0].title, o.players[0].songs[0].artist], ['Song', 'Artist']);
  assert.equal(o.players[0].songs[0].image, 'https://img.example/a.jpg');

  // same link again -> no re-fetch, metadata kept
  await c.post('/join', { name: 'Ana', url: SP('1') });
  assert.equal(calls, 1);

  // new link -> re-fetched
  await c.post('/join', { name: 'Ana', url: SP('2') });
  assert.equal(calls, 2);

  // metadata lookup failure doesn't block joining
  const c2 = client(memoryStore(), async () => null);
  assert.equal((await c2.post('/join', { name: 'Ben', url: SP('x') })).status, 200);
  o = (await c2.admin('GET', '/overview')).data;
  assert.deepEqual([o.players[0].songs[0].title, o.players[0].songs[0].artist], [null, null]);

  // a failed lookup is retried on the next join/edit, even with the same link
  let attempt = 0;
  const flaky = async () => (++attempt === 1 ? null : { title: 'Song', artist: 'Artist' });
  const c3 = client(memoryStore(), flaky);
  await c3.post('/join', { name: 'Cy', url: SP('y') });
  o = (await c3.admin('GET', '/overview')).data;
  assert.deepEqual([o.players[0].songs[0].title, o.players[0].songs[0].artist], [null, null]);
  await c3.post('/join', { name: 'Cy', url: SP('y') });
  assert.equal(attempt, 2);
  o = (await c3.admin('GET', '/overview')).data;
  assert.deepEqual([o.players[0].songs[0].title, o.players[0].songs[0].artist], ['Song', 'Artist']);
});

test('names are unique case-insensitively; rejoining updates the song', async () => {
  const c = client(memoryStore());
  await c.post('/join', { name: 'Ana', url: SP('1') });
  await c.post('/join', { name: ' ana ', url: SP('2') });
  const o = await c.admin('GET', '/overview');
  assert.equal(o.data.players.length, 1);
  assert.equal(o.data.players[0].name, 'Ana');
  assert.match(o.data.players[0].songs[0].url, /track\/2/);
});

test('invisible bidi marks in a name (common on foreign-locale keyboards) do not block login', async () => {
  const c = client(memoryStore());
  await c.admin('POST', '/entry', { name: 'אודי', url: SP('1') });
  // A phone with a non-Hebrew locale can silently insert a right-to-left
  // mark while typing; the name still looks identical on screen.
  const login = await c.post('/login', { name: 'אודי‏' });
  assert.equal(login.status, 200);
  assert.equal(login.data.name, 'אודי');
});

test('admin routes need the host code', async () => {
  const c = client(memoryStore());
  assert.equal((await c.call('GET', '/admin/overview', null, 'wrong')).status, 401);
  assert.equal((await c.call('GET', '/admin/overview', null, undefined)).status, 401);
  const noSecret = await handle({ method: 'GET', path: '/api/admin/overview', adminCode: 'x' }, memoryStore());
  assert.equal(noSecret.status, 500);
});

test('cannot start with fewer than 3 players', async () => {
  const c = client(memoryStore());
  await c.post('/join', { name: 'Ana', url: SP('1') });
  await c.post('/join', { name: 'Ben', url: SP('2') });
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).status, 400);
});

test('host can add a player without a song link; they add it later, or the host does', async () => {
  const c = client(memoryStore());
  await c.post('/join', { name: 'Ana', url: SP('1') });
  await c.post('/join', { name: 'Ben', url: SP('2') });
  assert.equal((await c.admin('POST', '/entry', { name: 'Cy' })).status, 200); // no url at all

  let o = (await c.admin('GET', '/overview')).data;
  const cy = o.players.find((e) => e.name === 'Cy');
  assert.deepEqual(cy.songs, []);

  // enough players, but Cy still has no song -> can't start
  assert.equal(o.players.length, 3);
  let live = await c.admin('POST', '/status', { status: 'live' });
  assert.equal(live.status, 400);

  // Cy logs in themselves and sees they still need to add a song
  const cyLogin = (await c.post('/login', { name: 'Cy' })).data;
  assert.deepEqual(cyLogin, {
    status: 'setup', name: 'Cy', registered: true, songsPerPlayer: 1, mySongs: [], url: null, title: null, artist: null, image: null,
    players: ['Ana', 'Ben', 'Cy'], gameName: null,
  });

  // Cy adds their own song, the last one needed -> the game auto-starts
  assert.equal((await c.post('/join', { name: 'Cy', url: SP('3') })).status, 200);
  assert.equal((await c.get('/status')).data.status, 'live');
  await c.admin('POST', '/status', { status: 'finished' });
  await c.admin('POST', '/status', { status: 'setup' });
  for (const name of ['Ana', 'Ben', 'Cy']) await c.admin('POST', '/entry', { oldName: name, name, url: SP(name) });

  // alternatively, the host could have added the link for a player who never comes back
  assert.equal((await c.admin('POST', '/entry', { name: 'Dee' })).status, 200);
  live = await c.admin('POST', '/status', { status: 'live' });
  assert.equal(live.status, 400);
  assert.equal((await c.admin('POST', '/entry', { oldName: 'Dee', name: 'Dee', url: SP('4') })).status, 200);
  live = await c.admin('POST', '/status', { status: 'live' });
  assert.equal(live.status, 200);
});

test('auto-start: only a player finishing their own first song, via /join, starts the game', async () => {
  const c = client(memoryStore());
  await c.post('/join', { name: 'Ana', url: SP('1') });
  await c.post('/join', { name: 'Ben', url: SP('2') });
  assert.equal((await c.get('/status')).data.status, 'setup'); // still short of MIN_PLAYERS

  // admin completing the last song must NOT auto-start (player page only)
  assert.equal((await c.admin('POST', '/entry', { name: 'Cy' })).status, 200);
  assert.equal((await c.admin('POST', '/entry', { oldName: 'Cy', name: 'Cy', url: SP('3') })).status, 200);
  assert.equal((await c.get('/status')).data.status, 'setup');

  // a player re-saving their OWN existing song is not "their first song" -> no auto-start
  await c.post('/join', { name: 'Ana', url: SP('1-updated') });
  assert.equal((await c.get('/status')).data.status, 'setup');

  // add a 4th, songless player so the game isn't already complete
  assert.equal((await c.admin('POST', '/entry', { name: 'Dee' })).status, 200);
  await c.post('/join', { name: 'Ana', url: SP('1-updated-again') }); // still just an edit, not their first
  assert.equal((await c.get('/status')).data.status, 'setup');

  // Dee adding their first song is the last one needed -> auto-starts
  assert.equal((await c.post('/join', { name: 'Dee', url: SP('4') })).status, 200);
  assert.equal((await c.get('/status')).data.status, 'live');
});

test('auto-finish: the game ends the moment every player has submitted', async () => {
  const c = await seededGame(); // already live: seeding the 4th song auto-starts it
  assert.equal((await c.get('/status')).data.status, 'live');

  await c.post('/submit', { name: 'Ana', guesses: await answers(c, 'Ana', 'right') });
  assert.equal((await c.get('/status')).data.status, 'live');
  await c.post('/submit', { name: 'Ben', guesses: await answers(c, 'Ben', 'right') });
  assert.equal((await c.get('/status')).data.status, 'live');
  await c.post('/submit', { name: 'Cy', guesses: await answers(c, 'Cy', 'right') });
  assert.equal((await c.get('/status')).data.status, 'live');
  await c.post('/submit', { name: 'Dee', guesses: await answers(c, 'Dee', 'right') }); // the last one
  assert.equal((await c.get('/status')).data.status, 'finished');
});

test('players never see who picked what while the quiz is live', async () => {
  const c = await seededGame(); // auto-started once Dee (the 4th) joined
  const r = await c.post('/login', { name: 'Ana' });
  assert.equal(r.data.status, 'live');
  assert.equal(r.data.songs.length, 4);
  assert.deepEqual(r.data.players, ['Ben', 'Cy', 'Dee']);
  assert.deepEqual(Object.keys(r.data.songs[0]).sort(), ['artist', 'id', 'image', 'n', 'platform', 'title', 'url']);
  assert.equal((await c.post('/login', { name: 'Zed' })).status, 404);
});

test('full flow: submit, scoring, results only after finish', async () => {
  const c = await seededGame(); // auto-started once Dee (the 4th) joined

  const anaGuesses = await answers(c, 'Ana', 'right');
  assert.equal((await c.post('/submit', { name: 'Ana', guesses: anaGuesses })).status, 200);
  assert.equal((await c.post('/submit', { name: 'Ana', guesses: anaGuesses })).status, 409); // no double submit
  // while live: no score leaked
  assert.deepEqual((await c.post('/login', { name: 'Ana' })).data, { status: 'live', name: 'Ana', submitted: true, playlist: null, gameName: null });

  const benGuesses = await answers(c, 'Ben', 'wrong');
  assert.equal((await c.post('/submit', { name: 'Ben', guesses: benGuesses })).status, 200);

  const ov = (await c.admin('GET', '/overview')).data;
  assert.equal(ov.submissions.length, 2);

  assert.equal((await c.admin('POST', '/status', { status: 'finished' })).status, 200);
  const rAna = (await c.post('/login', { name: 'Ana' })).data;
  assert.equal(rAna.status, 'finished');
  assert.equal(rAna.score, 3);
  assert.equal(rAna.total, 3);
  assert.ok(rAna.review.every((r) => r.own || r.correct === true));
  assert.equal(rAna.review.filter((r) => r.own).length, 1);

  // everyone sees the same full leaderboard, not just their own score
  const expectedLeaderboard = [
    { name: 'Ana', submitted: true, score: 3, total: 3 },
    { name: 'Ben', submitted: true, score: 0, total: 3 },
    { name: 'Cy', submitted: false, score: null, total: null },
    { name: 'Dee', submitted: false, score: null, total: null },
  ];
  assert.deepEqual(rAna.leaderboard, expectedLeaderboard);

  const rBen = (await c.post('/login', { name: 'Ben' })).data;
  assert.equal(rBen.total, 3);
  assert.equal(rBen.score, 0);
  assert.ok(rBen.review.filter((r) => !r.own).every((r) => r.correct === false && r.answer));
  assert.deepEqual(rBen.leaderboard, expectedLeaderboard);

  const rCy = (await c.post('/login', { name: 'Cy' })).data;
  assert.deepEqual(rCy, { status: 'finished', name: 'Cy', submitted: false, leaderboard: expectedLeaderboard, playlist: null, gameName: null });

  assert.equal((await c.post('/submit', { name: 'Cy', guesses: {} })).status, 409);
  assert.equal((await c.post('/join', { name: 'Late', url: SP('z') })).status, 409);
});

test('submit validation: incomplete, duplicate, self, unknown names', async () => {
  const c = await seededGame(); // auto-started once Dee (the 4th) joined
  const me = (await c.post('/login', { name: 'Ana' })).data;
  const ids = me.songs.filter((s) => s.id !== me.mySongIds[0]).map((s) => s.id);
  const bad = async (guesses) => (await c.post('/submit', { name: 'Ana', guesses })).status;
  assert.equal(await bad({}), 400);
  assert.equal(await bad({ [ids[0]]: 'Ben', [ids[1]]: 'Ben', [ids[2]]: 'Cy' }), 400); // duplicate
  assert.equal(await bad({ [ids[0]]: 'Ana', [ids[1]]: 'Ben', [ids[2]]: 'Cy' }), 400); // self
  assert.equal(await bad({ [ids[0]]: 'Zed', [ids[1]]: 'Ben', [ids[2]]: 'Cy' }), 400); // unknown
  assert.equal(await bad({ [ids[0]]: 'ben', [ids[1]]: 'cy', [ids[2]]: 'dee' }), 200); // case-insensitive ok
});

test('host can edit/rename/delete in setup only, and reset a submission while live', async () => {
  const c = await seededGameViaAdmin();
  assert.equal((await c.admin('POST', '/entry', { oldName: 'Dee', name: 'Deedee', url: SP('new') })).status, 200);
  assert.equal((await c.admin('POST', '/entry', { name: 'ana', url: SP('z') })).status, 409);
  assert.equal((await c.admin('POST', '/entry/delete', { name: 'Deedee' })).status, 200);
  assert.equal((await c.admin('POST', '/entry', { name: 'Eve', url: SP('e') })).status, 200);
  const o = (await c.admin('GET', '/overview')).data;
  assert.deepEqual(o.players.map((e) => e.name).sort(), ['Ana', 'Ben', 'Cy', 'Eve']);

  await c.admin('POST', '/status', { status: 'live' });
  assert.equal((await c.admin('POST', '/entry', { name: 'Zed', url: SP('z') })).status, 409);
  await c.post('/submit', { name: 'Ana', guesses: await answers(c, 'Ana', 'right') });
  assert.equal((await c.admin('GET', '/overview')).data.submissions.length, 1);
  await c.admin('POST', '/reset-guess', { name: 'Ana' });
  assert.equal((await c.admin('GET', '/overview')).data.submissions.length, 0);
});

test('reopening sign-up keeps players, songs, name and playlist, and clears only answers', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  let created = 0;
  let down = false;
  const replaced = [];
  const c = await liveGame({ store, spotifyApi: fakeSpotifyApi({
    createPlaylist: async () => { created += 1; return { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' }; },
    replaceTracks: async (_, id, uris) => { if (down) throw new Error('down'); replaced.push([id, uris.length]); },
  }) });
  await c.admin('POST', '/game-name', { name: 'ערב' });
  await c.post('/submit', { name: 'Ana', guesses: await answers(c, 'Ana', 'right') });
  const before = songsIn(await overview(c));
  const reopen = () => c.admin('POST', '/status', { status: 'setup', keepSongs: true });
  assert.equal((await reopen()).status, 200);
  assert.equal((await reopen()).status, 409); // already open

  let o = await overview(c);
  assert.deepEqual([o.status, o.gameName, o.submissions.length], ['setup', 'ערב', 0]);
  assert.deepEqual(songsIn(o), before);
  assert.equal((await c.post('/join', { name: 'Late', url: SP('late') })).status, 200);
  assert.equal((await c.get('/status')).data.status, 'setup');

  await c.admin('POST', '/status', { status: 'live' });
  assert.equal(created, 1); // the same playlist, now with the new song (Ben's is from YouTube)
  assert.deepEqual(replaced, [['pl1', 3]]);
  assert.equal((await overview(c)).playlist.url, 'https://open.spotify.com/playlist/pl1');

  // Spotify trouble doesn't stop the start or lose the playlist
  down = true;
  await reopen();
  await c.admin('POST', '/status', { status: 'live' });
  o = await overview(c);
  assert.deepEqual([o.status, !!o.playlist], ['live', true]);

  // a finished game is never cleared by this
  await c.admin('POST', '/status', { status: 'finished' });
  assert.equal((await reopen()).status, 409);
  assert.equal(songsIn(await overview(c)).length, 4);
});

test('back to setup clears answers and songs but keeps players; new game wipes everything', async () => {
  const c = await seededGame(); // auto-started once Dee (the 4th) joined
  await c.post('/submit', { name: 'Ana', guesses: await answers(c, 'Ana', 'right') });
  await c.admin('POST', '/status', { status: 'setup' });
  let o = (await c.admin('GET', '/overview')).data;
  assert.equal(o.status, 'setup');
  assert.equal(o.submissions.length, 0);
  assert.deepEqual(o.players.map((e) => e.name).sort(), ['Ana', 'Ben', 'Cy', 'Dee']);
  assert.ok(o.players.every((p) => p.songs.length === 0));
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).status, 400); // songs needed again
  for (const [i, name] of ['Ana', 'Ben', 'Cy', 'Dee'].entries()) {
    assert.equal((await c.get('/status')).data.status, 'setup');
    await c.post('/join', { name, url: SP(`round2x${i}`) });
  }
  assert.equal((await c.get('/status')).data.status, 'live'); // the last new song starts the next round
  await c.admin('POST', '/new-game', {});
  o = (await c.admin('GET', '/overview')).data;
  assert.equal(o.players.length, 0);
  assert.equal((await c.get('/status')).data.status, 'setup');
});

test('song search: skips short queries, returns results, and surfaces config/lookup errors', async () => {
  let calls = 0;
  const counting = async () => { calls += 1; return []; };
  const c1 = client(memoryStore(), stubMeta, counting);
  assert.deepEqual((await c1.get('/search-songs', { q: 'a' })).data, { results: [] });
  assert.deepEqual((await c1.get('/search-songs', {})).data, { results: [] });
  assert.equal(calls, 0); // too short to bother searching

  const found = [{ url: SP('x'), title: 'Song', artist: 'Artist', image: null }];
  const c2 = client(memoryStore(), stubMeta, async (q) => {
    assert.equal(q, 'daft punk');
    return found;
  });
  assert.deepEqual((await c2.get('/search-songs', { q: 'daft punk' })).data, { results: found });

  const c3 = client(memoryStore(), stubMeta, async () => { throw new SpotifyNotConfiguredError('nope'); });
  const r3 = await c3.get('/search-songs', { q: 'abc' });
  assert.equal(r3.status, 500);
  assert.match(r3.data.error, /SPOTIFY_CLIENT_ID/);

  const c4 = client(memoryStore(), stubMeta, async () => { throw new Error('boom'); });
  const r4 = await c4.get('/search-songs', { q: 'abc' });
  assert.equal(r4.status, 502);
});

async function connectSpotify(store) {
  await store.setJSON('spotify-auth', { refreshToken: 'seed-refresh', userId: 'user1', displayName: 'Test User', connectedAt: Date.now() });
}

test('game playlist: created on start when connected, skipping YouTube songs', async () => {
  const calls = { createPlaylist: [], addTracks: [] };
  const spotifyApi = fakeSpotifyApi({
    createPlaylist: async (accessToken, name) => {
      calls.createPlaylist.push({ accessToken, name });
      return { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' };
    },
    addTracks: async (accessToken, playlistId, uris) => { calls.addTracks.push({ accessToken, playlistId, uris }); },
  });
  const store = memoryStore();
  await connectSpotify(store);
  const c = client(store, stubMeta, stubSearch, spotifyApi);
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  await oldYoutubeSong(store, 'Ben', YT('b'));
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).data.status, 'live');

  assert.equal(calls.createPlaylist.length, 1);
  assert.equal(calls.addTracks.length, 1);
  // entries are ordered by a random songId, not insertion order, so compare as a set
  assert.deepEqual([...calls.addTracks[0].uris].sort(), ['spotify:track:a', 'spotify:track:c']); // Ben's YouTube link is skipped

  const login = (await c.post('/login', { name: 'Ana' })).data;
  assert.equal(login.playlist.url, 'https://open.spotify.com/playlist/pl1');
  assert.ok(login.playlist.name.length > 0);

  const history = (await c.admin('GET', '/playlists')).data.playlists;
  assert.equal(history.length, 1);
  assert.equal(history[0].id, 'pl1');
  assert.equal(history[0].trackCount, 2);
});

test('game playlist: skipped gracefully when not connected, all-YouTube, or Spotify errors - never blocks starting', async () => {
  // not connected at all
  let c = client(memoryStore());
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).data.status, 'live');
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist, null);

  // connected, but every song is YouTube -> nothing to add, so no playlist
  let store = memoryStore();
  await connectSpotify(store);
  c = client(store, stubMeta, stubSearch, fakeSpotifyApi());
  for (const name of ['Ana', 'Ben', 'Cy']) {
    assert.equal((await c.admin('POST', '/entry', { name, url: SP(name) })).status, 200);
    await oldYoutubeSong(store, name, YT(name));
  }
  assert.equal((await c.admin('POST', '/status', { status: 'live' })).data.status, 'live');
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist, null);

  // connected, has Spotify songs, but the Spotify API call fails - game still starts fine
  store = memoryStore();
  await connectSpotify(store);
  const failingApi = fakeSpotifyApi({ createPlaylist: async () => { throw new Error('spotify is down'); } });
  c = client(store, stubMeta, stubSearch, failingApi);
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  const live = await c.admin('POST', '/status', { status: 'live' });
  assert.equal(live.status, 200);
  assert.equal(live.data.status, 'live');
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist, null);
});

test('game playlist: the host can create it while the quiz is running', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  let failure = Object.assign(new Error('refused'), { spotifyStatus: 403 });
  let created = 0;
  const replaced = [];
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi({
    createPlaylist: async () => { if (failure) throw failure; created++; return { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' }; },
    replaceTracks: async (_, id, uris) => { replaced.push([id, uris.length]); },
  }));
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')]]) await c.admin('POST', '/entry', { name, url });
  assert.equal((await c.admin('POST', '/game-playlist')).status, 409); // not started yet
  await c.admin('POST', '/status', { status: 'live' });
  await c.post('/submit', { name: 'Ana', guesses: {} });
  const before = await store.get('meta', { type: 'json' });
  assert.equal((await c.admin('GET', '/overview')).data.playlist, null);

  const refused = await c.admin('POST', '/game-playlist');
  assert.equal(refused.status, 502);
  assert.match(refused.data.error, /403/);
  assert.deepEqual(await store.get('meta', { type: 'json' }), before);

  failure = null;
  assert.equal((await c.admin('POST', '/game-playlist')).status, 200);
  assert.deepEqual(await store.get('meta', { type: 'json' }), { ...before, playlistId: 'pl1' });
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist.url, 'https://open.spotify.com/playlist/pl1');
  assert.ok((await c.admin('GET', '/overview')).data.playlist);

  assert.equal((await c.admin('POST', '/game-playlist')).status, 200); // again: updates the same one
  assert.equal(created, 1);
  assert.deepEqual(replaced, [['pl1', 3]]);

  await store.delete('spotify-auth');
  assert.equal((await c.admin('POST', '/game-playlist')).status, 409);
  assert.equal((await c.call('POST', '/admin/game-playlist', {}, 'wrong')).status, 401);
});

test('game playlist: the link survives finish/reopen, and is cleared (but kept in history) on reset', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi());
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['Cy', SP('c')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  await c.admin('POST', '/status', { status: 'live' });
  const playlistUrl = (await c.post('/login', { name: 'Ana' })).data.playlist.url;
  assert.ok(playlistUrl);

  await c.admin('POST', '/status', { status: 'finished' });
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist.url, playlistUrl);

  await c.admin('POST', '/status', { status: 'live' }); // reopen
  assert.equal((await c.post('/login', { name: 'Ana' })).data.playlist.url, playlistUrl);

  await c.admin('POST', '/status', { status: 'setup' });
  assert.equal((await c.admin('GET', '/overview')).data.status, 'setup');
  assert.equal((await c.admin('GET', '/playlists')).data.playlists.length, 1); // stays in history
});

test('spotify connect flow: authorize redirect needs the admin code, callback checks single-use state', async () => {
  const store = memoryStore();
  const c = client(store, stubMeta, stubSearch, fakeSpotifyApi());

  assert.equal((await c.get('/spotify/connect', { code: 'wrong' })).status, 401);

  let r = await c.get('/spotify/connect', { code: SECRET });
  assert.equal(r.status, 302);
  assert.match(r.redirect, /^https:\/\/accounts\.spotify\.com\/authorize\?/);
  assert.match(r.redirect, new RegExp(encodeURIComponent(`${ORIGIN}/api/spotify/callback`)));
  const mismatchedState = 'not-the-real-state';

  let cb = await c.get('/spotify/callback', { code: 'auth-code', state: mismatchedState });
  assert.equal(cb.status, 302);
  assert.match(cb.redirect, /spotify=error/);
  assert.equal(await store.get('spotify-auth', { type: 'json' }), null);

  r = await c.get('/spotify/connect', { code: SECRET }); // the failed callback consumed the old state
  const state = new URL(r.redirect).searchParams.get('state');

  cb = await c.get('/spotify/callback', { code: 'auth-code', state });
  assert.equal(cb.status, 302);
  assert.match(cb.redirect, /spotify=connected/);
  assert.deepEqual((await c.admin('GET', '/spotify/status')).data, { connected: true, displayName: 'Test User' });

  cb = await c.get('/spotify/callback', { code: 'auth-code', state }); // single-use: replay fails
  assert.match(cb.redirect, /spotify=error/);

  assert.equal((await c.admin('POST', '/spotify/disconnect')).status, 200);
  assert.deepEqual((await c.admin('GET', '/spotify/status')).data, { connected: false, displayName: null });
});

test('admin playlist history: rename and delete update Spotify (best-effort) and our own record', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  await store.setJSON('playlists/pl1', { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1', name: 'Old Name', createdAt: 1, trackCount: 2 });

  const renamed = [];
  const unfollowed = [];
  const spotifyApi = fakeSpotifyApi({
    renamePlaylist: async (token, id, name) => renamed.push({ token, id, name }),
    unfollowPlaylist: async (token, id) => unfollowed.push({ token, id }),
  });
  const c = client(store, stubMeta, stubSearch, spotifyApi);

  assert.equal((await c.admin('POST', '/playlists/rename', { id: 'pl1', name: 'New Name' })).status, 200);
  assert.equal(renamed.length, 1);
  assert.equal(renamed[0].name, 'New Name');
  assert.equal((await c.admin('GET', '/playlists')).data.playlists[0].name, 'New Name');

  assert.equal((await c.admin('POST', '/playlists/rename', { id: 'missing', name: 'X' })).status, 404);
  assert.equal((await c.admin('POST', '/playlists/rename', { id: 'pl1', name: '' })).status, 400);

  assert.equal((await c.admin('POST', '/playlists/delete', { id: 'pl1' })).status, 200);
  assert.equal(unfollowed.length, 1);
  assert.equal((await c.admin('GET', '/playlists')).data.playlists.length, 0);
  assert.equal((await c.admin('POST', '/playlists/delete', { id: 'pl1' })).status, 200); // unknown id: harmless
});

test('admin playlist rename/delete still succeed locally even if the Spotify API call fails', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  await store.setJSON('playlists/pl1', { id: 'pl1', url: 'x', name: 'Old', createdAt: 1, trackCount: 1 });
  const spotifyApi = fakeSpotifyApi({
    renamePlaylist: async () => { throw new Error('down'); },
    unfollowPlaylist: async () => { throw new Error('down'); },
  });
  const c = client(store, stubMeta, stubSearch, spotifyApi);
  assert.equal((await c.admin('POST', '/playlists/rename', { id: 'pl1', name: 'New' })).status, 200);
  assert.equal((await c.admin('GET', '/playlists')).data.playlists[0].name, 'New');
  assert.equal((await c.admin('POST', '/playlists/delete', { id: 'pl1' })).status, 200);
  assert.equal((await c.admin('GET', '/playlists')).data.playlists.length, 0);
});

async function liveGame({ store = memoryStore(), mailer, spotifyApi } = {}) {
  const c = client(store, stubMeta, stubSearch, spotifyApi, ORIGIN, mailer);
  for (const [name, url] of [['Ana', SP('a')], ['Ben', SP('b')], ['נועה', SP('c')]]) {
    assert.equal((await c.admin('POST', '/entry', { name, url })).status, 200);
  }
  await oldYoutubeSong(store, 'Ben', YT('b'));
  await c.admin('POST', '/status', { status: 'live' });
  return c;
}
const archive = async (c) => (await c.admin('GET', '/games')).data.games;

test('archive: a finished game is saved without guesses or scores, and emailed as a PDF', async () => {
  const mailer = fakeMailer();
  const c = await liveGame({ mailer });
  assert.equal((await archive(c)).length, 0); // still running
  await c.admin('POST', '/status', { status: 'finished' });

  const games = await archive(c);
  assert.equal(games.length, 1);
  assert.deepEqual(Object.keys(games[0]).sort(), ['emailedAt', 'endedAt', 'id', 'name', 'playlist', 'playlistId', 'songs']);
  assert.deepEqual(Object.fromEntries(games[0].songs.map((s) => [s.name, s.url])), { Ana: SP('a'), Ben: YT('b'), 'נועה': SP('c') });
  assert.deepEqual(Object.keys(games[0].songs[0]).sort(), ['artist', 'image', 'n', 'name', 'platform', 'title', 'url']);
  assert.ok(games[0].emailedAt);
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0].pdf.subarray(0, 5).toString(), '%PDF-');

  // reopening and ending it again adds a new record, with its own PDF and email
  await c.admin('POST', '/status', { status: 'live' });
  await c.admin('POST', '/status', { status: 'finished' });
  const reopened = await archive(c);
  assert.equal(reopened.length, 2);
  assert.ok(reopened.every((g) => g.emailedAt));
  assert.equal(mailer.sent.length, 2);
  assert.notEqual(mailer.sent[0].game.id, mailer.sent[1].game.id);

  // they outlive the current game, and the next game gets its own entry
  await c.admin('POST', '/status', { status: 'setup' });
  assert.ok((await archive(c)).every((g) => g.songs.every((s) => s.url))); // reset leaves the archive alone
  for (const [i, name] of ['Ana', 'Ben', 'נועה'].entries()) await c.post('/join', { name, url: SP(`next${i}`) });
  await c.admin('POST', '/status', { status: 'finished' });
  await c.admin('POST', '/new-game', {});
  assert.equal((await archive(c)).length, 3);
});

test('archive: a game that ends by itself is saved; an abandoned one is not', async () => {
  const c = await liveGame();
  for (const name of ['Ana', 'Ben', 'נועה']) await c.post('/submit', { name, guesses: await answers(c, name, 'right') });
  assert.equal((await c.get('/status')).data.status, 'finished');
  assert.equal((await archive(c)).length, 1);

  const abandoned = await liveGame();
  await abandoned.admin('POST', '/new-game', {});
  assert.equal((await archive(abandoned)).length, 0);
});

test('archive: email problems never lose the game', async () => {
  const c = await liveGame({ mailer: fakeMailer({ fail: true }) });
  assert.equal((await c.admin('POST', '/status', { status: 'finished' })).status, 200);
  const games = await archive(c);
  assert.equal(games.length, 1);
  assert.equal(games[0].emailedAt, null);
});

test('archive: the host can email any saved game again', async () => {
  const store = memoryStore();
  const as = (mailer) => client(store, stubMeta, stubSearch, undefined, ORIGIN, mailer);
  const c = await liveGame({ store, mailer: fakeMailer({ fail: true }) });
  await c.admin('POST', '/status', { status: 'finished' });
  const [{ id }] = await archive(c);

  assert.equal((await c.admin('POST', '/games/email', { id })).status, 502);
  assert.equal((await as(fakeMailer({ configured: false })).admin('POST', '/games/email', { id })).status, 409);

  const mailer = fakeMailer();
  assert.equal((await as(mailer).admin('POST', '/games/email', { id: 'nope' })).status, 404);
  assert.equal((await as(mailer).admin('POST', '/games/email', { id })).status, 200);
  assert.equal((await as(mailer).admin('POST', '/games/email', { id })).status, 200); // as often as they like
  assert.equal(mailer.sent.length, 2);
  assert.ok((await archive(c))[0].emailedAt);
});

test('archive: a failed save does not block ending the game, and is retried', async () => {
  const store = memoryStore();
  const c = await liveGame({ store });
  const { setJSON } = store;
  store.setJSON = async (key, value) => {
    if (key.startsWith('games/')) throw new Error('storage hiccup');
    return setJSON(key, value);
  };
  assert.equal((await c.admin('POST', '/status', { status: 'finished' })).status, 200);
  assert.equal((await c.admin('POST', '/new-game', {})).status, 500); // refuses to wipe an unsaved game
  store.setJSON = setJSON;
  assert.equal((await archive(c)).length, 1);
});

test('archive: a game that finished before the archive existed is picked up', async () => {
  const store = memoryStore();
  const c = await liveGame({ store });
  await store.setJSON('meta', { status: 'finished', playlistId: null });
  assert.equal((await archive(c)).length, 1);
  assert.equal((await archive(c)).length, 1);
});

test('archive: PDF download, playlist link, and permanent delete', async () => {
  const store = memoryStore();
  await connectSpotify(store);
  const c = await liveGame({ store, spotifyApi: fakeSpotifyApi() });
  await c.admin('POST', '/status', { status: 'finished' });
  let [game] = await archive(c);
  assert.equal(game.playlist.url, 'https://open.spotify.com/playlist/pl1');

  assert.equal((await c.call('GET', '/admin/games/pdf', null, 'wrong', { id: game.id })).status, 401);
  const r = await c.admin('GET', '/games/pdf', undefined, { id: game.id });
  assert.equal(r.status, 200);
  assert.equal(r.pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await c.admin('GET', '/games/pdf', undefined, { id: 'nope' })).status, 404);

  // once the playlist is deleted there is nothing left to link to
  await c.admin('POST', '/playlists/delete', { id: 'pl1' });
  [game] = await archive(c);
  assert.equal(game.playlist, null);

  assert.equal((await c.admin('POST', '/games/delete', { id: game.id })).status, 200);
  assert.equal((await archive(c)).length, 0); // deleted for good
  assert.equal((await c.admin('GET', '/games/pdf', undefined, { id: game.id })).status, 404);
});

test('pdf: mixed Hebrew and English lines are laid out in visual order', () => {
  assert.deepEqual(visualPieces('Hey Jude (Live)'), ['Hey Jude (Live)']);
  assert.deepEqual(visualPieces('שיר (חי) 1969'), ['1969', ' ', '(', 'חי', ')', ' ', 'שיר']);
});

test('archive: renaming a game shows up in the list, PDF and email', async () => {
  const mailer = fakeMailer();
  const c = await liveGame({ mailer });
  await c.admin('POST', '/status', { status: 'finished' });
  const [{ id }] = await archive(c);
  const pdf = async () => (await c.admin('GET', '/games/pdf', undefined, { id })).pdf.length;
  const unnamed = await pdf();

  assert.equal((await c.admin('POST', '/games/rename', { id, name: '  יום הולדת  לאנה ' })).status, 200);
  assert.equal((await archive(c))[0].name, 'יום הולדת לאנה');
  assert.ok((await pdf()) > unnamed);
  await c.admin('POST', '/games/email', { id });
  assert.equal(mailer.sent.at(-1).game.name, 'יום הולדת לאנה');
  assert.equal((await archive(c))[0].name, 'יום הולדת לאנה'); // emailing keeps the name

  assert.equal((await c.admin('POST', '/games/rename', { id, name: 'x'.repeat(61) })).status, 400);
  assert.equal((await c.admin('POST', '/games/rename', { id: 'nope', name: 'x' })).status, 404);
  assert.equal((await c.admin('POST', '/games/rename', { id, name: '' })).status, 200); // back to the date
  assert.equal((await archive(c))[0].name, null);
});

test('host can swap a song while live or reopened; answers stay and the playlist follows', async () => {
  const replaced = [];
  let down = false;
  const spotifyApi = fakeSpotifyApi({
    replaceTracks: async (token, id, uris) => { if (down) throw new Error('down'); replaced.push({ id, uris: [...uris].sort() }); },
  });
  const store = memoryStore();
  await connectSpotify(store);
  const c = await liveGame({ store, spotifyApi });
  const swap = (name, url) => c.admin('POST', '/entry/song', { name, url });
  const entries = async () => songsIn((await c.admin('GET', '/overview')).data);
  const before = await entries();
  await c.post('/submit', { name: 'Ana', guesses: await answers(c, 'Ana', 'right') });

  assert.deepEqual((await swap('Ben', SP('fixed'))).data, { ok: true, playlistUpdated: true });
  const after = await entries();
  assert.deepEqual(after.map((e) => [e.id, e.n, e.name]), before.map((e) => [e.id, e.n, e.name]));
  assert.equal(after.find((e) => e.name === 'Ben').url, SP('fixed'));
  assert.deepEqual(replaced, [{ id: 'pl1', uris: ['spotify:track:a', 'spotify:track:c', 'spotify:track:fixed'] }]);
  assert.equal((await c.admin('GET', '/playlists')).data.playlists[0].trackCount, 3);
  assert.equal((await c.admin('GET', '/overview')).data.submissions[0].score, 2);

  assert.equal((await swap('Ben', '')).status, 400);
  assert.equal((await swap('Zed', SP('z'))).status, 404);
  assert.equal((await c.call('POST', '/admin/entry/song', { name: 'Ben', url: SP('z') }, 'wrong')).status, 401);

  // locked once finished; reopening allows a fix, archived as a new record
  await c.admin('POST', '/status', { status: 'finished' });
  assert.equal((await swap('Ben', SP('late'))).status, 409);
  await c.admin('POST', '/status', { status: 'live' });
  down = true; // a Spotify failure is reported but doesn't block the swap
  assert.deepEqual((await swap('Ben', SP('late'))).data, { ok: true, playlistUpdated: false });
  await c.admin('POST', '/status', { status: 'finished' });
  const urls = (await archive(c)).map((g) => g.songs.find((s) => s.name === 'Ben').url);
  assert.deepEqual(urls.sort(), [SP('fixed'), SP('late')].sort());
});

test('the current game has a name that players see and the archive keeps', async () => {
  const names = [];
  const store = memoryStore();
  await connectSpotify(store);
  const spotifyApi = fakeSpotifyApi({
    createPlaylist: async (token, name) => { names.push(name); return { id: 'pl1', url: 'https://open.spotify.com/playlist/pl1' }; },
  });
  const c = client(store, stubMeta, stubSearch, spotifyApi);
  const seen = async (name = 'Ana') => (await c.post('/login', { name })).data.gameName;
  assert.equal((await c.call('POST', '/admin/game-name', { name: 'x' }, 'wrong')).status, 401);
  assert.equal((await c.admin('POST', '/game-name', { name: 'x'.repeat(61) })).status, 400);
  await c.admin('POST', '/game-name', { name: ' Party ' });
  assert.equal(await seen('Newcomer'), 'Party'); // while picking a song, even before registering

  for (const name of ['Ana', 'Ben', 'Cy']) await c.post('/join', { name, url: SP(name) });
  await c.admin('POST', '/status', { status: 'live' });
  assert.equal(await seen(), 'Party');
  assert.match(names[0], /Party$/);
  await c.admin('POST', '/status', { status: 'finished' });
  let [game] = await archive(c);
  assert.equal(game.name, 'Party');

  // until it is reset, the finished game is renamed in both places at once
  await c.admin('POST', '/games/rename', { id: game.id, name: 'Two' });
  assert.equal(await seen(), 'Two');
  await c.admin('POST', '/game-name', { name: 'Three' });
  [game] = await archive(c);
  assert.equal(game.name, 'Three');

  await c.admin('POST', '/status', { status: 'setup' }); // a new round keeps the game's name
  assert.equal(await seen(), 'Three');
  await c.admin('POST', '/game-name', { name: 'Next' });
  assert.equal((await archive(c))[0].name, 'Three');
});

test('archive: a playlist can be created or refreshed later', async () => {
  const store = memoryStore();
  const created = [];
  const replaced = [];
  let down = false;
  const spotifyApi = fakeSpotifyApi({
    createPlaylist: async (token, name) => {
      if (down) throw new Error('down');
      created.push(name);
      return { id: `pl${created.length}`, url: `https://open.spotify.com/playlist/pl${created.length}` };
    },
    replaceTracks: async (token, id, uris) => { replaced.push([id, uris.length]); },
  });
  const c = await liveGame({ store, spotifyApi }); // Spotify isn't connected yet
  await c.admin('POST', '/status', { status: 'finished' });
  const [{ id, playlist }] = await archive(c);
  assert.equal(playlist, null);
  const refresh = (gid = id) => c.admin('POST', '/games/playlist', { id: gid });
  const urlOf = async (gid) => (await archive(c)).find((g) => g.id === gid).playlist?.url;

  assert.equal((await refresh()).status, 409); // not connected
  await connectSpotify(store);
  assert.equal((await refresh('nope')).status, 404);
  down = true;
  assert.equal((await refresh()).status, 502);
  down = false;
  assert.equal((await refresh()).status, 200);
  assert.equal(await urlOf(id), 'https://open.spotify.com/playlist/pl1');
  assert.ok((await c.post('/login', { name: 'Ana' })).data.playlist); // players of the finished game get it too
  assert.equal((await c.admin('GET', '/playlists')).data.playlists.length, 1);

  assert.equal((await refresh()).status, 200); // now it only updates the existing one
  assert.equal(created.length, 1);
  assert.deepEqual(replaced, [['pl1', 2]]);

  // a reopened game shares the playlist; refreshing the old record leaves it alone
  await c.admin('POST', '/status', { status: 'live' });
  await c.admin('POST', '/status', { status: 'finished' });
  const newer = (await archive(c)).find((g) => g.id !== id).id;
  assert.equal(await urlOf(newer), 'https://open.spotify.com/playlist/pl1');
  assert.equal((await refresh(id)).status, 200);
  assert.equal(replaced.length, 1);
  assert.equal(await urlOf(id), 'https://open.spotify.com/playlist/pl2');
  assert.equal(await urlOf(newer), 'https://open.spotify.com/playlist/pl1');
});

test('auto-start: people adding themselves never start the game; the host or a listed player does', async () => {
  const c = client(memoryStore());
  const status = async () => (await c.get('/status')).data.status;
  for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
    await c.post('/join', { name, url: SP(name) });
    assert.equal(await status(), 'setup');
  }
  await c.post('/join', { name: 'Dee', url: SP('changed') }); // editing doesn't either
  assert.equal(await status(), 'setup');

  // someone is still missing: a new self-added player changes nothing...
  await c.admin('POST', '/entry', { name: 'Eve' });
  await c.post('/join', { name: 'Fay', url: SP('f') });
  assert.equal(await status(), 'setup');
  // ...and the listed player completing the list starts it
  await c.post('/join', { name: 'Eve', url: SP('e') });
  assert.equal(await status(), 'live');

  const manual = client(memoryStore());
  for (const name of ['Ana', 'Ben', 'Cy']) await manual.post('/join', { name, url: SP(name) });
  assert.equal((await manual.admin('POST', '/status', { status: 'live' })).status, 200);
});
