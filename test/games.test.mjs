import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../netlify/functions/lib/game.mjs';
import { memoryStore } from './memory-store.mjs';

const SECRET = 'hostcode';
const mailer = { isConfigured: () => false };

function site(store = memoryStore()) {
  const call = (method, path, body, adminCode = SECRET) => handle({
    method, path: '/api' + path, body, adminCode, adminSecret: SECRET, mailer,
    fetchMeta: async () => ({ title: 'Song', artist: 'Artist', image: null }),
  }, store);
  const create = async (body = {}) => (await call('POST', '/admin/all-games/create', body)).data.code;
  const list = async () => (await call('GET', '/admin/all-games')).data.games;
  const play = (code) => ({
    get: (p) => call('GET', `/g/${code}${p}`),
    post: (p, b) => call('POST', `/g/${code}${p}`, b),
  });
  return { store, call, create, list, play };
}
const dump = async (store, prefix) => Object.fromEntries(await Promise.all(
  (await store.list({ prefix })).blobs.map(async ({ key }) => [key, await store.get(key, { type: 'json' })]),
));

async function playToTheEnd(game) {
  const names = ['Ana', 'Ben', 'Cy'];
  for (const n of names) assert.equal((await game.post('/join', { name: n, url: `https://open.spotify.com/track/${n}` })).status, 200);
  assert.equal((await game.post('/admin/status', { status: 'live' })).status, 200);
  const { players } = (await game.get('/admin/overview')).data;
  for (const name of names) {
    const guesses = Object.fromEntries(players.filter((p) => p.name !== name).map((p) => [p.songs[0].id, p.name]));
    assert.equal((await game.post('/submit', { name, guesses })).status, 200);
  }
}

test('games run side by side without seeing or changing each other', async () => {
  const s = site();
  const [a, b] = [await s.create({ name: 'First' }), await s.create({ name: 'Second', lang: 'en' })];
  assert.notEqual(a, b);
  // the same name and the same song are free in the other game
  await s.play(b).post('/join', { name: 'Ana', url: 'https://open.spotify.com/track/Ana' });
  await s.play(b).post('/admin/songs-per-player', { count: 2 });
  const before = await dump(s.store, `games/${b}/`);

  await playToTheEnd(s.play(a));
  assert.equal((await s.play(a).get('/status')).data.status, 'finished');
  assert.equal((await s.play(a).get('/admin/games')).data.games.length, 1);
  await s.play(a).post('/admin/status', { status: 'setup' });
  await s.play(a).post('/admin/default-language', { lang: 'en' });
  await s.play(a).post('/admin/new-game', {});

  assert.deepEqual(await dump(s.store, `games/${b}/`), before);
  assert.deepEqual((await s.play(b).get('/status')).data, { status: 'setup', gameName: 'Second', count: 1, defaultLang: 'en' });
  assert.deepEqual((await s.play(b).get('/admin/games')).data.games, []);
});

test('a game keeps its name through a reset and a fresh start', async () => {
  const s = site();
  const game = s.play(await s.create({ name: 'Party' }));
  await playToTheEnd(game);
  await game.post('/admin/status', { status: 'setup' });
  assert.equal((await game.get('/status')).data.gameName, 'Party');
  await game.post('/admin/new-game', {});
  assert.equal((await game.get('/status')).data.gameName, 'Party');
});

test('the list shows every game, newest first, and removing one leaves the others', async () => {
  const s = site();
  const a = await s.create({ name: ' One ' });
  await new Promise((r) => { setTimeout(r, 2); });
  const b = await s.create();
  await playToTheEnd(s.play(a));
  assert.deepEqual((await s.list()).map(({ createdAt, ...g }) => g), [
    { code: b, name: null, status: 'setup', players: 0 },
    { code: a, name: 'One', status: 'finished', players: 3 },
  ]);

  await s.store.setJSON('playlists/p1', { id: 'p1' });
  assert.equal((await s.call('POST', '/admin/all-games/remove', { code: a })).status, 200);
  assert.deepEqual((await s.list()).map((g) => g.code), [b]);
  assert.deepEqual(await dump(s.store, `games/${a}/`), {});
  assert.ok(await s.store.get('playlists/p1'));
  for (const code of ['', undefined, '../x', `${b}/entries`]) assert.equal((await s.call('POST', '/admin/all-games/remove', { code })).status, 400);
  assert.equal((await s.list()).length, 1);
});

test('creating, listing and removing games needs the host code', async () => {
  const s = site();
  const code = await s.create();
  assert.equal((await s.call('GET', '/admin/all-games', undefined, 'wrong')).status, 401);
  assert.equal((await s.call('POST', '/admin/all-games/create', {}, 'wrong')).status, 401);
  assert.equal((await s.call('POST', '/admin/all-games/remove', { code }, 'wrong')).status, 401);
  assert.equal((await s.call('GET', `/g/${code}/admin/overview`, undefined, 'wrong')).status, 401);
  assert.equal((await s.list()).length, 1);
});

test('a code that is no game is refused, and nothing is stored for it', async () => {
  const s = site();
  const code = await s.create();
  for (const bad of ['nope', '..', '%2e%2e', `${code}%2Fentries`, 'info']) {
    assert.equal((await s.play(bad).get('/status')).status, 404, bad);
    assert.equal((await s.play(bad).post('/join', { name: 'Ana', url: 'https://open.spotify.com/track/a' })).status, 404, bad);
  }
  assert.equal((await s.play(code.toUpperCase()).get('/status')).status, 200); // typed from a screenshot
  // game actions need a game, and a game can't reach the site's own actions
  assert.equal((await s.call('POST', '/login', { name: 'Ana' })).status, 404);
  assert.equal((await s.play(code).get('/admin/all-games')).status, 404);
  assert.equal((await s.play(code).post('/admin/spotify/disconnect', {})).status, 404);
  assert.deepEqual((await s.store.list({ prefix: '' })).blobs.map((x) => x.key).sort(), [`games/${code}/info`, `games/${code}/meta`, `games/${code}/settings`]);
});
