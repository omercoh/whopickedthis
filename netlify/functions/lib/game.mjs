// Game logic for "Who picked this?".
// Storage-agnostic: `store` needs get(key, {type:'json'}), setJSON(key, value),
// delete(key) and list({prefix}) -> {blobs:[{key}]}  (the @netlify/blobs API).
//
// Data layout:
//   meta                -> { status: 'setup' | 'live' | 'finished', playlistId?, gameId?, gameName?, archived? }
//   entries/<nameKey>   -> { name, url, platform, title, artist, image, songId, createdAt }
//                          (url/platform/title/artist/image are null until a song link is set)
//   guesses/<nameKey>   -> { name, guesses: { [songId]: playerName }, submittedAt }
//   playlists/<id>      -> { id, url, name, createdAt, trackCount }  (history of every game's playlist)
//   games/<id>          -> { id, name?, endedAt, playlistId, songs: [{ n, name, url, platform, title, artist, image }], emailedAt }
//                          (archive of finished games; no guesses or scores)
//   settings            -> { defaultLang: 'he' | 'en' }  (kept when a game is reset)
//   spotify-auth        -> { refreshToken, userId, displayName, connectedAt }  (one connected account)
//   spotify-oauth-state -> { state, createdAt }  (single-use CSRF token for the connect flow)

import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { fetchSongMeta } from './metadata.mjs';
import { searchSpotifyTracks } from './spotify-search.mjs';
import { SpotifyNotConfiguredError } from './spotify-errors.mjs';
import { isShortLink, isSpotifyLink } from './spotify-links.mjs';
import * as spotify from './spotify-playlist.mjs';
import * as gameMailer from './email.mjs';
import { playlistText } from './game-format.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const MIN_PLAYERS = 3;
const MAX_PLAYERS = 60;
const MAX_NAME = 30;
const MAX_GAME_NAME = 60;

// Strip invisible bidi/formatting marks (e.g. U+200F RIGHT-TO-LEFT MARK) that
// mobile keyboards silently insert into RTL text, especially on devices set
// to a non-Hebrew region/locale. Left in place, two visually identical names
// would hash to different keys and the player would look "not registered".
const INVISIBLE_MARKS = /[​-‏‪-‮⁠-⁩﻿]/g;
export const normName = (s) =>
  String(s ?? '').normalize('NFC').replace(INVISIBLE_MARKS, '').trim().replace(/\s+/g, ' ');
export const nameKey = (s) => normName(s).toLowerCase();
const entryKey = (name) => 'entries/' + encodeURIComponent(nameKey(name));
const guessKey = (name) => 'guesses/' + encodeURIComponent(nameKey(name));
const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });

function cleanName(raw) {
  const name = normName(raw);
  if (!name) throw new HttpError(400, 'הזינו שם.');
  if (name.length > MAX_NAME) throw new HttpError(400, `שם יכול להכיל עד ${MAX_NAME} תווים.`);
  return name;
}

// Turns what someone pasted into a Spotify song link. Only songs on Spotify are
// accepted, because the game's playlist can't hold anything else. `current` is
// the song they already have: saving it again unchanged is always fine, even if
// it dates from when YouTube links were allowed.
async function readSongUrl(raw, current, spotifyApi) {
  let u;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    throw new HttpError(400, 'זה לא נראה כמו קישור. הדביקו את הקישור המלא מ-Spotify.');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new HttpError(400, 'קישורים חייבים להתחיל ב-https://');
  }
  u.protocol = 'https:';
  u.username = '';
  u.password = '';
  const trackId = isShortLink(u.href) ? await spotifyApi.resolveShortLink(u.href)
    : isSpotifyLink(u.href) ? spotifyApi.extractTrackId(u.pathname) : null;
  if (trackId) return { url: `https://open.spotify.com/track/${trackId}`, platform: 'spotify' };
  if (current?.url === u.href) return { url: current.url, platform: current.platform };
  throw new HttpError(400, isSpotifyLink(u.href)
    ? 'הקישור הזה לא מוביל לשיר בספוטיפיי. חפשו את השיר לפי שם.'
    : 'אפשר להוסיף רק שירים מספוטיפיי. חפשו את השיר לפי שם.');
}

// ---------- storage helpers ----------

async function getMeta(store) {
  return (await store.get('meta', { type: 'json' })) ?? { status: 'setup' };
}

async function listJson(store, prefix) {
  const { blobs } = await store.list({ prefix });
  const rows = await Promise.all(blobs.map((b) => store.get(b.key, { type: 'json' })));
  return rows.filter(Boolean);
}

// Entries sorted by their random songId. The position is the "track number"
// everyone sees; it reveals nothing about who picked what.
async function loadEntries(store) {
  const rows = await listJson(store, 'entries/');
  rows.sort((a, b) => (a.songId < b.songId ? -1 : 1));
  return rows.map((e, i) => ({ ...e, n: i + 1 }));
}

const findEntry = (entries, name) => entries.find((e) => nameKey(e.name) === nameKey(name));
const hasMeta = (e) => !!(e?.title || e?.artist);
const publicSong = (e) => ({
  id: e.songId,
  n: e.n,
  url: e.url,
  platform: e.platform,
  title: e.title ?? null,
  artist: e.artist ?? null,
  image: e.image ?? null,
});

async function clearGuesses(store) {
  const { blobs } = await store.list({ prefix: 'guesses/' });
  await Promise.all(blobs.map((b) => store.delete(b.key)));
}

// Keeps the players but forgets their songs. Fresh song ids reshuffle the track
// order, so a player's position doesn't carry over to the next game.
async function clearSongs(store) {
  const entries = await listJson(store, 'entries/');
  await Promise.all(entries.map((e) => store.setJSON(entryKey(e.name), {
    name: e.name,
    url: null,
    platform: null,
    title: null,
    artist: null,
    image: null,
    songId: randomBytes(4).toString('hex'),
    createdAt: e.createdAt,
  })));
}

const playlistKey = (id) => 'playlists/' + encodeURIComponent(id);
const SPOTIFY_AUTH_KEY = 'spotify-auth';
const SPOTIFY_STATE_KEY = 'spotify-oauth-state';

async function currentPlaylistInfo(store, meta) {
  if (!meta.playlistId) return null;
  const p = await store.get(playlistKey(meta.playlistId), { type: 'json' });
  return p ? { url: p.url, name: p.name } : null;
}

async function getSpotifyAuth(store) {
  return store.get(SPOTIFY_AUTH_KEY, { type: 'json' });
}

// Spotify may rotate the refresh token on refresh; persist it when it does.
async function ensureSpotifyAccessToken(store, spotifyApi) {
  const auth = await getSpotifyAuth(store);
  if (!auth?.refreshToken) return null;
  const { accessToken, refreshToken: rotated } = await spotifyApi.refreshAccessToken(auth.refreshToken);
  if (rotated && rotated !== auth.refreshToken) {
    await store.setJSON(SPOTIFY_AUTH_KEY, { ...auth, refreshToken: rotated });
  }
  return accessToken;
}

// Older games may still hold short links, so those are followed here too.
async function spotifyTrackUris(entries, spotifyApi) {
  const ids = await Promise.all(entries
    .filter((e) => e.platform === 'spotify')
    .map((e) => (isShortLink(e.url) ? spotifyApi.resolveShortLink(e.url) : spotifyApi.extractTrackId(e.url))));
  return ids.filter(Boolean).map((id) => `spotify:track:${id}`);
}

// Makes an existing playlist match these songs. Throws if Spotify refuses.
async function replacePlaylistSongs(store, record, songs, spotifyApi) {
  const accessToken = await ensureSpotifyAccessToken(store, spotifyApi);
  if (!accessToken) throw new Error('spotify is not connected');
  const trackUris = await spotifyTrackUris(songs, spotifyApi);
  await spotifyApi.replaceTracks(accessToken, record.id, trackUris);
  await store.setJSON(playlistKey(record.id), { ...record, trackCount: trackUris.length });
}

// Best-effort update of the running game's playlist. Returns false only if
// there is a playlist and it could not be updated.
async function syncGamePlaylist(store, playlistId, spotifyApi) {
  const record = playlistId ? await store.get(playlistKey(playlistId), { type: 'json' }) : null;
  if (!record) return true;
  try {
    await replacePlaylistSongs(store, record, await loadEntries(store), spotifyApi);
    return true;
  } catch (err) {
    console.warn('playlist update failed', err?.message || err);
    return false;
  }
}

// Creates a playlist, adds it to the playlist history and returns its id.
// Returns null when no account is connected or no song is from Spotify.
async function createGamePlaylist(store, songs, gameName, date, spotifyApi) {
  const auth = await getSpotifyAuth(store);
  if (!auth) return null;
  const trackUris = await spotifyTrackUris(songs, spotifyApi);
  if (!trackUris.length) return null;

  const accessToken = await ensureSpotifyAccessToken(store, spotifyApi);
  if (!accessToken) return null;
  const { name, description } = playlistText(gameName, date, await getDefaultLang(store));
  const { id, url } = await spotifyApi.createPlaylist(accessToken, name, description);
  await spotifyApi.addTracks(accessToken, id, trackUris);
  await store.setJSON(playlistKey(id), { id, url, name, createdAt: Date.now(), trackCount: trackUris.length });
  return id;
}

// Flips the game live and, best-effort, creates this game's Spotify
// playlist. Playlist creation never blocks or fails the game starting.
async function startGame(store, entries, spotifyApi) {
  let playlistId = null;
  try {
    const { gameName } = await getMeta(store);
    playlistId = await createGamePlaylist(store, entries, gameName, Date.now(), spotifyApi);
  } catch (err) {
    console.warn('playlist creation failed', err?.message || err);
  }
  // Read the name again: the host may have changed it while Spotify was busy.
  const { gameName = null } = await getMeta(store);
  await store.setJSON('meta', { status: 'live', playlistId, gameId: newGameId(), gameName });
}

// ---------- archive of finished games ----------

const newGameId = () => randomBytes(8).toString('hex');
const gameKey = (id) => 'games/' + encodeURIComponent(id);

// Loaded on demand so a PDF problem can never take the game itself down.
async function renderGamePdf(game, playlist, lang) {
  const { gamePdf } = await import('./pdf.mjs');
  return gamePdf(game, playlist, lang);
}

// Saves the finished game to the archive, once per ending. Reopening a game
// gives it a new id, so ending it again adds a separate record.
async function ensureArchived(store, mailer) {
  const meta = await getMeta(store);
  if (meta.status !== 'finished' || meta.archived) return;
  const entries = await loadEntries(store);
  if (!entries.length) return;
  const game = {
    id: meta.gameId ?? newGameId(), // games started before the archive existed have no id
    name: meta.gameName ?? null,
    endedAt: Date.now(),
    playlistId: meta.playlistId ?? null,
    songs: entries.map((e) => {
      const { id, ...song } = publicSong(e);
      return { ...song, name: e.name };
    }),
    emailedAt: null,
  };
  await store.setJSON(gameKey(game.id), game);
  await store.setJSON('meta', { ...meta, gameId: game.id, archived: true });
  await autoEmailGame(store, game, mailer);
}

async function emailGame(store, game, mailer) {
  const playlist = await currentPlaylistInfo(store, game);
  const lang = await getDefaultLang(store);
  await mailer.sendGame(game, await renderGamePdf(game, playlist, lang), lang);
  // Skip the update if the host deleted the game in the meantime.
  const current = await store.get(gameKey(game.id), { type: 'json' });
  if (current) await store.setJSON(gameKey(game.id), { ...current, emailedAt: Date.now() });
}

// Best-effort: the game is already saved, and the host can send it again.
async function autoEmailGame(store, game, mailer) {
  if (!mailer.isConfigured()) return;
  try {
    await emailGame(store, game, mailer);
  } catch (err) {
    console.warn('emailing the game failed', err?.message || err);
  }
}

// Ending a game must succeed even if archiving fails. It is retried when the
// host opens the archive, and before the game's songs can be cleared.
async function finishGame(store, meta, mailer) {
  await store.setJSON('meta', { ...meta, status: 'finished' });
  try {
    await ensureArchived(store, mailer);
  } catch (err) {
    console.error('archiving the game failed', err);
  }
}

async function adminListGames(store, mailer) {
  await ensureArchived(store, mailer);
  const games = await listJson(store, 'games/');
  games.sort((a, b) => b.endedAt - a.endedAt);
  return {
    emailConfigured: mailer.isConfigured(),
    games: await Promise.all(games.map(async (g) => ({ ...g, playlist: await currentPlaylistInfo(store, g) }))),
  };
}

async function getArchivedGame(store, id) {
  const game = id ? await store.get(gameKey(id), { type: 'json' }) : null;
  if (!game) throw new HttpError(404, 'המשחק לא נמצא בארכיון.');
  return game;
}

async function adminEmailGame(store, body, mailer) {
  const game = await getArchivedGame(store, body?.id);
  if (!mailer.isConfigured()) {
    throw new HttpError(409, 'שליחת מיילים לא מוגדרת. הוסיפו RESEND_API_KEY ו-ARCHIVE_EMAIL ב-Netlify ופרסמו מחדש.');
  }
  try {
    await emailGame(store, game, mailer);
  } catch (err) {
    console.warn('emailing the game failed', err?.message || err);
    throw new HttpError(502, 'שליחת המייל נכשלה. נסו שוב, או הורידו את ה-PDF.');
  }
  return { ok: true };
}

async function adminGamePdf(store, query) {
  const game = await getArchivedGame(store, query?.id);
  return renderGamePdf(game, await currentPlaylistInfo(store, game), await getDefaultLang(store));
}

// An empty name goes back to showing just the date.
function cleanGameName(raw) {
  const name = normName(raw);
  if (name.length > MAX_GAME_NAME) throw new HttpError(400, `שם משחק יכול להכיל עד ${MAX_GAME_NAME} תווים.`);
  return name || null;
}

// A finished game exists both as the current game and in the archive until the
// host resets it, so renaming it in either place renames it in both.
async function adminRenameGame(store, body) {
  const name = cleanGameName(body?.name);
  const game = await getArchivedGame(store, body?.id);
  await store.setJSON(gameKey(game.id), { ...game, name });
  const meta = await getMeta(store);
  if (meta.gameId === game.id) await store.setJSON('meta', { ...meta, gameName: name });
  return { ok: true };
}

// The site's language for people who haven't picked one themselves. The PDF,
// the email and new playlists are written in it too.
async function getDefaultLang(store) {
  return (await store.get('settings', { type: 'json' }))?.defaultLang ?? 'he';
}

async function adminSetDefaultLang(store, body) {
  const lang = body?.lang;
  if (lang !== 'he' && lang !== 'en') throw new HttpError(400, 'בחרו עברית או אנגלית.');
  await store.setJSON('settings', { ...(await store.get('settings', { type: 'json' })), defaultLang: lang });
  return { ok: true };
}

async function adminNameCurrentGame(store, body) {
  const name = cleanGameName(body?.name);
  const meta = await getMeta(store);
  await store.setJSON('meta', { ...meta, gameName: name });
  const archived = meta.archived ? await store.get(gameKey(meta.gameId), { type: 'json' }) : null;
  if (archived) await store.setJSON(gameKey(archived.id), { ...archived, name });
  return { ok: true };
}

// Gives an archived game a playlist, or makes its existing one match its songs.
async function adminRefreshGamePlaylist(store, body, spotifyApi) {
  const game = await getArchivedGame(store, body?.id);
  if (!(await getSpotifyAuth(store))) {
    throw new HttpError(409, 'ספוטיפיי לא מחובר. התחברו בלשונית ״פלייליסטים״ ונסו שוב.');
  }
  if (!(await spotifyTrackUris(game.songs, spotifyApi)).length) {
    throw new HttpError(400, 'אין במשחק הזה שירים מספוטיפיי, אז אי אפשר ליצור לו פלייליסט.');
  }
  const meta = await getMeta(store);
  const record = game.playlistId ? await store.get(playlistKey(game.playlistId), { type: 'json' }) : null;
  // A reopened game shares its playlist with its earlier record. Their songs
  // may differ, so refreshing one of them must not overwrite the other's.
  const shared = record && (
    (meta.playlistId === record.id && meta.gameId !== game.id)
    || (await listJson(store, 'games/')).some((g) => g.id !== game.id && g.playlistId === record.id)
  );
  try {
    if (record && !shared) {
      await replacePlaylistSongs(store, record, game.songs, spotifyApi);
      return { ok: true };
    }
    const playlistId = await createGamePlaylist(store, game.songs, game.name, game.endedAt, spotifyApi);
    if (!playlistId) throw new Error('spotify returned no access token');
    const current = await store.get(gameKey(game.id), { type: 'json' });
    if (current) await store.setJSON(gameKey(game.id), { ...current, playlistId });
    const now = await getMeta(store);
    if (now.gameId === game.id) await store.setJSON('meta', { ...now, playlistId });
    return { ok: true };
  } catch (err) {
    console.warn('refreshing the playlist failed', err?.message || err);
    const code = err?.spotifyStatus ? ` (שגיאה ${err.spotifyStatus} מספוטיפיי)` : '';
    throw new HttpError(502, (record && !shared
      ? 'עדכון הפלייליסט נכשל. אם הוא שייך לחשבון ספוטיפיי אחר, מחקו אותו בלשונית ״פלייליסטים״ ונסו שוב.'
      : 'יצירת הפלייליסט נכשלה. נסו שוב, או התחברו מחדש לספוטיפיי בלשונית ״פלייליסטים״.') + code);
  }
}

// Creates the running game's playlist when that failed at the start, or brings
// it up to date. Unlike at the start, the host is told what went wrong.
async function adminCurrentPlaylist(store, spotifyApi) {
  const meta = await getMeta(store);
  if (meta.status !== 'live') throw new HttpError(409, 'אפשר ליצור פלייליסט מכאן רק כשהחידון פעיל.');
  if (!(await getSpotifyAuth(store))) {
    throw new HttpError(409, 'ספוטיפיי לא מחובר. התחברו בלשונית ״פלייליסטים״ ונסו שוב.');
  }
  const entries = await loadEntries(store);
  if (!(await spotifyTrackUris(entries, spotifyApi)).length) {
    throw new HttpError(400, 'אין במשחק הזה שירים מספוטיפיי, אז אי אפשר ליצור לו פלייליסט.');
  }
  const record = meta.playlistId ? await store.get(playlistKey(meta.playlistId), { type: 'json' }) : null;
  try {
    if (record) {
      await replacePlaylistSongs(store, record, entries, spotifyApi);
      return { ok: true };
    }
    const playlistId = await createGamePlaylist(store, entries, meta.gameName, Date.now(), spotifyApi);
    if (!playlistId) throw new Error('spotify returned no access token');
    // Read again: the host may have ended or reset the game while Spotify was busy.
    const now = await getMeta(store);
    if (now.status !== 'setup' && now.gameId === meta.gameId) await store.setJSON('meta', { ...now, playlistId });
    return { ok: true };
  } catch (err) {
    console.warn('creating the playlist failed', err?.message || err);
    const code = err?.spotifyStatus ? ` (שגיאה ${err.spotifyStatus} מספוטיפיי)` : '';
    throw new HttpError(502, `יצירת הפלייליסט נכשלה. נסו שוב, או התחברו מחדש לספוטיפיי בלשונית ״פלייליסטים״.${code}`);
  }
}

async function adminDeleteGame(store, body) {
  if (!body?.id) throw new HttpError(400, 'חסר מזהה משחק.');
  await store.delete(gameKey(body.id));
  return { ok: true };
}

function scoreRow(entries, row) {
  const me = nameKey(row.name);
  let score = 0;
  let total = 0;
  const review = entries.map((e) => {
    const own = nameKey(e.name) === me;
    const guess = own ? e.name : row.guesses?.[e.songId] ?? null;
    const correct = own ? null : guess !== null && nameKey(guess) === nameKey(e.name);
    if (!own) {
      total += 1;
      if (correct) score += 1;
    }
    return { ...publicSong(e), own, guess, answer: e.name, correct };
  });
  return { score, total, review };
}

async function buildLeaderboard(store, entries) {
  const rows = await listJson(store, 'guesses/');
  const byRow = new Map(rows.map((r) => [nameKey(r.name), r]));
  return entries
    .map((e) => {
      const row = byRow.get(nameKey(e.name));
      if (!row) return { name: e.name, submitted: false, score: null, total: null };
      const { score, total } = scoreRow(entries, row);
      return { name: e.name, submitted: true, score, total };
    })
    .sort((a, b) => {
      if (a.submitted !== b.submitted) return a.submitted ? -1 : 1;
      return a.submitted ? b.score - a.score || byName(a.name, b.name) : byName(a.name, b.name);
    });
}

// ---------- song search ----------

const MIN_SEARCH_QUERY = 2;
const MAX_SEARCH_QUERY = 100;

async function searchSongs(query, searchTracks) {
  const q = String(query ?? '').trim().slice(0, MAX_SEARCH_QUERY);
  if (q.length < MIN_SEARCH_QUERY) return { results: [] };
  try {
    return { results: await searchTracks(q) };
  } catch (err) {
    if (err instanceof SpotifyNotConfiguredError) {
      throw new HttpError(
        500,
        'חיפוש שירים לא הוגדר. הוסיפו SPOTIFY_CLIENT_ID ו-SPOTIFY_CLIENT_SECRET ב-Netlify תחת Site configuration → Environment variables, ואז פרסמו מחדש.',
      );
    }
    console.warn('song search failed', err?.message || err);
    throw new HttpError(502, 'החיפוש לא הצליח כרגע. אפשר להדביק את הקישור ידנית.');
  }
}

// ---------- player actions ----------

async function login(store, body) {
  const meta = await getMeta(store);
  return { ...(await playerView(store, body, meta)), gameName: meta.gameName ?? null };
}

async function playerView(store, body, meta) {
  const name = cleanName(body?.name);
  const entries = await loadEntries(store);
  const me = findEntry(entries, name);
  const players = entries.map((e) => e.name).sort(byName);

  if (meta.status === 'setup') {
    return {
      status: 'setup',
      name: me?.name ?? name,
      registered: !!me,
      url: me?.url ?? null,
      title: me?.title ?? null,
      artist: me?.artist ?? null,
      image: me?.image ?? null,
      players,
    };
  }
  if (!me) {
    throw new HttpError(404, 'לא מצאנו את השם הזה. בדקו את האיות או בקשו מהמנחה להוסיף אתכם.');
  }
  const row = await store.get(guessKey(me.name), { type: 'json' });
  const playlist = await currentPlaylistInfo(store, meta);

  if (meta.status === 'live') {
    if (row) return { status: 'live', name: me.name, submitted: true, playlist };
    return {
      status: 'live',
      name: me.name,
      submitted: false,
      mySongId: me.songId,
      songs: entries.map(publicSong),
      players: players.filter((p) => nameKey(p) !== nameKey(me.name)),
      playlist,
    };
  }
  // finished
  const leaderboard = await buildLeaderboard(store, entries);
  if (!row) return { status: 'finished', name: me.name, submitted: false, leaderboard, playlist };
  const { score, total, review } = scoreRow(entries, row);
  return { status: 'finished', name: me.name, submitted: true, score, total, review, leaderboard, playlist };
}

async function join(store, body, fetchMeta, spotifyApi) {
  const name = cleanName(body?.name);
  const meta = await getMeta(store);
  if (meta.status !== 'setup') throw new HttpError(409, 'איסוף השירים סגור. בקשו מהמנחה להוסיף אתכם.');
  const entries = await loadEntries(store);
  const existing = findEntry(entries, name);
  if (!existing && entries.length >= MAX_PLAYERS) throw new HttpError(409, 'המשחק הזה מלא.');
  const { url, platform } = await readSongUrl(body?.url, existing, spotifyApi);
  const hadSongBefore = !!existing?.url;
  const info = existing?.url === url && hasMeta(existing) ? existing : await fetchMeta(url, platform);
  const savedName = existing?.name ?? name;
  await store.setJSON(entryKey(savedName), {
    name: savedName,
    url,
    platform,
    title: info?.title ?? null,
    artist: info?.artist ?? null,
    image: info?.image ?? null,
    songId: existing?.songId ?? randomBytes(4).toString('hex'),
    createdAt: existing?.createdAt ?? Date.now(),
  });

  // Auto-start: only when a player who was already on the list just added
  // their missing song, and that was the last one the game needed. People who
  // add themselves never trigger it, since more may still be on their way; the
  // host starts those games. Admin-side entry edits never trigger it either.
  if (existing && !hadSongBefore) {
    const updatedEntries = await loadEntries(store);
    const readyToStart = updatedEntries.length >= MIN_PLAYERS && updatedEntries.every((e) => !!e.url);
    if (readyToStart) await startGame(store, updatedEntries, spotifyApi);
  }
  return { ok: true, name: savedName };
}

async function submit(store, body, mailer) {
  const meta = await getMeta(store);
  if (meta.status !== 'live') throw new HttpError(409, 'החידון לא פתוח לתשובות כרגע.');
  const entries = await loadEntries(store);
  const me = findEntry(entries, body?.name);
  if (!me) throw new HttpError(404, 'לא מצאנו את השם הזה.');
  if (await store.get(guessKey(me.name), { type: 'json' })) {
    throw new HttpError(409, 'כבר הגשתם את התשובות שלכם.');
  }
  const raw = body?.guesses;
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'התאימו כל שיר לפני ההגשה.');

  const others = entries.filter((e) => e !== me);
  const canonical = new Map(others.map((e) => [nameKey(e.name), e.name]));
  const used = new Set();
  const guesses = {};
  for (const song of others) {
    const picked = canonical.get(nameKey(raw[song.songId]));
    if (!picked) throw new HttpError(400, 'התאימו כל שיר לפני ההגשה.');
    if (used.has(picked)) throw new HttpError(400, 'כל שחקן יכול להיות מותאם לשיר אחד בלבד.');
    used.add(picked);
    guesses[song.songId] = picked;
  }

  const priorRows = await listJson(store, 'guesses/');
  await store.setJSON(guessKey(me.name), { name: me.name, guesses, submittedAt: Date.now() });

  // Auto-finish once every player has locked in their answers.
  const submitted = new Set(priorRows.map((r) => nameKey(r.name)));
  submitted.add(nameKey(me.name));
  if (entries.every((e) => submitted.has(nameKey(e.name)))) {
    await finishGame(store, meta, mailer);
  }
  return { ok: true };
}

// ---------- host actions ----------

function requireAdmin(code, secret) {
  if (!secret) {
    throw new HttpError(
      500,
      'ה-ADMIN_CODE לא הוגדר. הוסיפו אותו ב-Netlify תחת Site configuration → Environment variables, ואז פרסמו מחדש.',
    );
  }
  const a = createHash('sha256').update(String(code ?? '')).digest();
  const b = createHash('sha256').update(String(secret)).digest();
  if (!timingSafeEqual(a, b)) throw new HttpError(401, 'קוד המנחה לא נכון.');
}

async function adminOverview(store) {
  const meta = await getMeta(store);
  const entries = await loadEntries(store);
  const rows = await listJson(store, 'guesses/');
  return {
    status: meta.status,
    gameName: meta.gameName ?? null,
    playlist: await currentPlaylistInfo(store, meta),
    defaultLang: await getDefaultLang(store),
    minPlayers: MIN_PLAYERS,
    entries: entries.map((e) => ({ ...publicSong(e), name: e.name })),
    submissions: rows.map((r) => {
      const { score, total } = scoreRow(entries, r);
      return { name: r.name, guesses: r.guesses, score, total, submittedAt: r.submittedAt };
    }),
  };
}

async function adminSaveEntry(store, body, fetchMeta, spotifyApi) {
  const meta = await getMeta(store);
  if (meta.status !== 'setup') throw new HttpError(409, 'אפשר לערוך שירים רק לפני תחילת החידון.');
  const name = cleanName(body?.name);
  const entries = await loadEntries(store);
  const old = body?.oldName ? findEntry(entries, body.oldName) : null;
  if (body?.oldName && !old) throw new HttpError(404, 'השחקן הזה כבר לא קיים.');
  const clash = findEntry(entries, name);
  if (clash && clash !== old) throw new HttpError(409, 'השם הזה כבר קיים ברשימה.');
  if (!old && entries.length >= MAX_PLAYERS) throw new HttpError(409, 'המשחק הזה מלא.');

  const base = old;
  // Only the host can leave the song out: a player who hasn't picked one yet.
  const { url, platform } = String(body?.url ?? '').trim()
    ? await readSongUrl(body.url, base, spotifyApi)
    : { url: null, platform: null };
  const info = !url ? null : base?.url === url && hasMeta(base) ? base : await fetchMeta(url, platform);
  if (old && entryKey(old.name) !== entryKey(name)) await store.delete(entryKey(old.name));
  await store.setJSON(entryKey(name), {
    name,
    url,
    platform,
    title: info?.title ?? null,
    artist: info?.artist ?? null,
    image: info?.image ?? null,
    songId: base?.songId ?? randomBytes(4).toString('hex'),
    createdAt: base?.createdAt ?? Date.now(),
  });
  return { ok: true };
}

// Swaps one player's song while the quiz is running (or reopened). The song id
// stays, so answers and track numbers are untouched.
async function adminChangeSong(store, body, fetchMeta, spotifyApi) {
  const meta = await getMeta(store);
  if (meta.status !== 'live') throw new HttpError(409, 'אפשר להחליף שיר כך רק כשהחידון פעיל.');
  const entry = findEntry(await loadEntries(store), body?.name);
  if (!entry) throw new HttpError(404, 'השחקן הזה כבר לא קיים.');
  const { url, platform } = await readSongUrl(body?.url, entry, spotifyApi);
  if (entry.url === url && hasMeta(entry)) return { ok: true, playlistUpdated: true };

  const info = await fetchMeta(url, platform);
  const { n, ...stored } = entry;
  await store.setJSON(entryKey(entry.name), {
    ...stored,
    url,
    platform,
    title: info?.title ?? null,
    artist: info?.artist ?? null,
    image: info?.image ?? null,
  });
  return { ok: true, playlistUpdated: await syncGamePlaylist(store, meta.playlistId, spotifyApi) };
}

async function adminDeleteEntry(store, body) {
  const meta = await getMeta(store);
  if (meta.status !== 'setup') throw new HttpError(409, 'אפשר להסיר שחקנים רק לפני תחילת החידון.');
  const entries = await loadEntries(store);
  const e = findEntry(entries, body?.name);
  if (e) await store.delete(entryKey(e.name));
  return { ok: true };
}

async function adminSetStatus(store, body, spotifyApi, mailer) {
  const next = body?.status;
  const meta = await getMeta(store);
  const from = meta.status;
  if (next === 'live' && from === 'setup') {
    const entries = await loadEntries(store);
    if (entries.length < MIN_PLAYERS) {
      throw new HttpError(400, `הוסיפו לפחות ${MIN_PLAYERS} שחקנים לפני ההתחלה.`);
    }
    if (entries.some((e) => !e.url)) {
      throw new HttpError(400, 'לכל השחקנים צריך להיות שיר לפני שמתחילים. השלימו או הוסיפו קישורים לשחקנים שחסר להם.');
    }
    await startGame(store, entries, spotifyApi);
    return { ok: true, status: next };
  }
  if (next === 'live' && from === 'finished') {
    // reopen: keep submissions and the game's existing playlist, but archive
    // the next ending as a new record
    await ensureArchived(store, mailer);
    await store.setJSON('meta', { ...meta, status: next, gameId: newGameId(), archived: false });
    return { ok: true, status: next };
  } else if (next === 'finished' && from === 'live') {
    // reveal: keep the game's existing playlist
    await finishGame(store, meta, mailer);
    return { ok: true, status: next };
  } else if (next === 'setup' && (from === 'live' || from === 'finished')) {
    await ensureArchived(store, mailer);
    await clearGuesses(store);
    await clearSongs(store);
    await store.setJSON('meta', { status: next, playlistId: null });
    return { ok: true, status: next };
  } else {
    throw new HttpError(409, 'השינוי הזה לא אפשרי מהמצב הנוכחי.');
  }
}

async function adminResetGuess(store, body) {
  const meta = await getMeta(store);
  if (meta.status !== 'live') throw new HttpError(409, 'אפשר לאפס תשובות רק כשהחידון פעיל.');
  await store.delete(guessKey(body?.name));
  return { ok: true };
}

async function adminNewGame(store, mailer) {
  await ensureArchived(store, mailer);
  const { blobs } = await store.list({ prefix: 'entries/' });
  await Promise.all(blobs.map((b) => store.delete(b.key)));
  await clearGuesses(store);
  await store.setJSON('meta', { status: 'setup' });
  return { ok: true };
}

// ---------- Spotify account + playlist history ----------

async function spotifyStatus(store) {
  const auth = await getSpotifyAuth(store);
  return { connected: !!auth, displayName: auth?.displayName ?? null };
}

async function spotifyDisconnect(store) {
  await store.delete(SPOTIFY_AUTH_KEY);
  return { ok: true };
}

// A plain browser navigation (clicking a link), so the admin code travels as
// a query param rather than the x-admin-code header used everywhere else.
async function spotifyConnectUrl(store, adminCode, adminSecret, origin, spotifyApi) {
  requireAdmin(adminCode, adminSecret);
  if (!origin) throw new HttpError(500, 'לא ניתן לזהות את כתובת האתר.');
  const state = randomBytes(16).toString('hex');
  await store.setJSON(SPOTIFY_STATE_KEY, { state, createdAt: Date.now() });
  return spotifyApi.buildAuthorizeUrl(`${origin}/api/spotify/callback`, state);
}

// Always returns a URL to redirect the browser to (success or failure) -
// Spotify itself navigated here, so there's no one to hand a JSON error to.
async function spotifyCallback(store, query, origin, spotifyApi) {
  const stored = await store.get(SPOTIFY_STATE_KEY, { type: 'json' });
  await store.delete(SPOTIFY_STATE_KEY); // single-use
  const failed = `${origin}/?spotify=error#admin`;
  if (!stored || !query?.state || query.state !== stored.state || query?.error || !query?.code) {
    return failed;
  }
  try {
    const { accessToken, refreshToken } = await spotifyApi.exchangeCodeForTokens(query.code, `${origin}/api/spotify/callback`);
    const user = await spotifyApi.getCurrentUser(accessToken);
    await store.setJSON(SPOTIFY_AUTH_KEY, {
      refreshToken,
      userId: user.id,
      displayName: user.displayName,
      connectedAt: Date.now(),
    });
    return `${origin}/?spotify=connected#admin`;
  } catch (err) {
    console.warn('spotify oauth callback failed', err?.message || err);
    return failed;
  }
}

async function adminListPlaylists(store) {
  const rows = await listJson(store, 'playlists/');
  rows.sort((a, b) => b.createdAt - a.createdAt);
  return { playlists: rows };
}

async function adminRenamePlaylist(store, body, spotifyApi) {
  const id = body?.id;
  const name = normName(body?.name);
  if (!id) throw new HttpError(400, 'חסר מזהה פלייליסט.');
  if (!name) throw new HttpError(400, 'תנו שם לפלייליסט.');
  const record = await store.get(playlistKey(id), { type: 'json' });
  if (!record) throw new HttpError(404, 'הפלייליסט לא נמצא.');
  const accessToken = await ensureSpotifyAccessToken(store, spotifyApi).catch(() => null);
  if (accessToken) {
    try {
      await spotifyApi.renamePlaylist(accessToken, id, name);
    } catch (err) {
      console.warn('spotify rename failed', err?.message || err);
    }
  }
  await store.setJSON(playlistKey(id), { ...record, name });
  return { ok: true };
}

async function adminDeletePlaylist(store, body, spotifyApi) {
  const id = body?.id;
  if (!id) throw new HttpError(400, 'חסר מזהה פלייליסט.');
  const record = await store.get(playlistKey(id), { type: 'json' });
  if (record) {
    const accessToken = await ensureSpotifyAccessToken(store, spotifyApi).catch(() => null);
    if (accessToken) {
      try {
        await spotifyApi.unfollowPlaylist(accessToken, id);
      } catch (err) {
        console.warn('spotify unfollow failed', err?.message || err);
      }
    }
    await store.delete(playlistKey(id));
  }
  return { ok: true };
}

// ---------- router ----------

export async function handle(
  {
    method,
    path,
    body,
    query,
    origin,
    adminCode,
    adminSecret,
    fetchMeta = fetchSongMeta,
    searchTracks = searchSpotifyTracks,
    spotifyApi = spotify,
    mailer = gameMailer,
  },
  store,
) {
  try {
    const p = path.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
    if (p.startsWith('/admin/')) requireAdmin(adminCode, adminSecret);
    const route = `${method} ${p}`;
    switch (route) {
      case 'GET /status': {
        const meta = await getMeta(store);
        const { blobs } = await store.list({ prefix: 'entries/' });
        return ok({ status: meta.status, count: blobs.length, defaultLang: await getDefaultLang(store) });
      }
      case 'GET /search-songs': return ok(await searchSongs(query?.q, searchTracks));
      case 'POST /login': return ok(await login(store, body));
      case 'POST /join': return ok(await join(store, body, fetchMeta, spotifyApi));
      case 'POST /submit': return ok(await submit(store, body, mailer));
      case 'GET /spotify/connect': return redirect(await spotifyConnectUrl(store, query?.code, adminSecret, origin, spotifyApi));
      case 'GET /spotify/callback': return redirect(await spotifyCallback(store, query, origin, spotifyApi));
      case 'GET /admin/overview': return ok(await adminOverview(store));
      case 'POST /admin/game-name': return ok(await adminNameCurrentGame(store, body));
      case 'POST /admin/default-language': return ok(await adminSetDefaultLang(store, body));
      case 'POST /admin/game-playlist': return ok(await adminCurrentPlaylist(store, spotifyApi));
      case 'POST /admin/entry': return ok(await adminSaveEntry(store, body, fetchMeta, spotifyApi));
      case 'POST /admin/entry/song': return ok(await adminChangeSong(store, body, fetchMeta, spotifyApi));
      case 'POST /admin/entry/delete': return ok(await adminDeleteEntry(store, body));
      case 'POST /admin/status': return ok(await adminSetStatus(store, body, spotifyApi, mailer));
      case 'POST /admin/reset-guess': return ok(await adminResetGuess(store, body));
      case 'POST /admin/new-game': return ok(await adminNewGame(store, mailer));
      case 'GET /admin/games': return ok(await adminListGames(store, mailer));
      case 'GET /admin/games/pdf': return { status: 200, pdf: await adminGamePdf(store, query) };
      case 'POST /admin/games/email': return ok(await adminEmailGame(store, body, mailer));
      case 'POST /admin/games/rename': return ok(await adminRenameGame(store, body));
      case 'POST /admin/games/playlist': return ok(await adminRefreshGamePlaylist(store, body, spotifyApi));
      case 'POST /admin/games/delete': return ok(await adminDeleteGame(store, body));
      case 'GET /admin/spotify/status': return ok(await spotifyStatus(store));
      case 'POST /admin/spotify/disconnect': return ok(await spotifyDisconnect(store));
      case 'GET /admin/playlists': return ok(await adminListPlaylists(store));
      case 'POST /admin/playlists/rename': return ok(await adminRenamePlaylist(store, body, spotifyApi));
      case 'POST /admin/playlists/delete': return ok(await adminDeletePlaylist(store, body, spotifyApi));
      default: throw new HttpError(404, 'הנתיב לא נמצא.');
    }
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, data: { error: e.message } };
    console.error(e);
    return { status: 500, data: { error: 'משהו השתבש אצלנו. נסו שוב.' } };
  }
}

const ok = (data) => ({ status: 200, data });
const redirect = (url) => ({ status: 302, redirect: url });
