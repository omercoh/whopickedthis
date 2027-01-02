// The list of games, and each game's own space in the store.
//
//   games/<code>/info   -> { code, createdAt }   the game exists
//   games/<code>/...    -> everything game.mjs keeps for one game
//   playlists/, spotify -> the site's: one Spotify account serves every game

import { randomInt } from 'node:crypto';

// Nothing that is easily mixed up when read aloud: no 0/o, 1/l/i.
const LETTERS = '23456789abcdefghjkmnpqrstuvwxyz';
const newCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const infoKey = (code) => `games/${code}/info`;
const SHARED = /^(playlists\/|spotify-)/;

// A view of the store in which the game rules see only this game, plus what all
// games share. They can't name another game's data, so they can't touch it.
export function gameStore(store, code) {
  const space = `games/${code}/`;
  const full = (key) => (SHARED.test(key) ? key : space + key);
  return {
    get: (key, options) => store.get(full(key), options),
    setJSON: (key, value) => store.setJSON(full(key), value),
    delete: (key) => store.delete(full(key)),
    async list({ prefix }) {
      const { blobs } = await store.list({ prefix: full(prefix) });
      return { blobs: blobs.map(({ key }) => ({ key: SHARED.test(key) ? key : key.slice(space.length) })) };
    },
  };
}

export const gameExists = async (store, code) => !!(await store.get(infoKey(code), { type: 'json' }));

export async function createGame(store, { name, lang }) {
  const code = newCode();
  const game = gameStore(store, code);
  await game.setJSON('meta', { status: 'setup', gameName: name });
  await game.setJSON('settings', { defaultLang: lang });
  // Last, so a game that exists is always complete.
  await store.setJSON(infoKey(code), { code, createdAt: Date.now() });
  return code;
}

export async function listGames(store) {
  const keys = (await store.list({ prefix: 'games/' })).blobs.map((b) => b.key);
  const games = await Promise.all(keys.filter((key) => /^games\/[^/]+\/info$/.test(key)).map(async (key) => {
    const [info, meta] = await Promise.all([
      store.get(key, { type: 'json' }),
      store.get(key.replace(/info$/, 'meta'), { type: 'json' }),
    ]);
    if (!info) return null; // removed just now
    return {
      code: info.code,
      createdAt: info.createdAt,
      name: meta?.gameName ?? null,
      status: meta?.status ?? 'setup',
      players: keys.filter((k) => k.startsWith(`games/${info.code}/entries/`)).length,
    };
  }));
  return games.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt);
}

export async function removeGame(store, code) {
  await store.delete(infoKey(code)); // first, so nobody can use it while the rest goes
  const { blobs } = await store.list({ prefix: `games/${code}/` });
  await Promise.all(blobs.map((b) => store.delete(b.key)));
}
