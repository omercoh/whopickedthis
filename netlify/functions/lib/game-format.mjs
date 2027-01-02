// Functions run in UTC; the games are played in Israel.
const timeZone = 'Asia/Jerusalem';

export const formatGameDate = (ms, lang) => (lang === 'en'
  ? new Date(ms).toLocaleString('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' })
  : new Date(ms).toLocaleString('he-IL', { timeZone, dateStyle: 'short', timeStyle: 'short' }));

const formatDay = (ms, lang) => (lang === 'en'
  ? new Date(ms).toLocaleDateString('en-GB', { timeZone, dateStyle: 'medium' })
  : new Date(ms).toLocaleDateString('he-IL', { timeZone }));

export const GAME_TITLE = { he: 'של מי של מי?', en: 'Who\'s who\'s?' };

// public/js/songs.js leaves these prefixes out when it shows the name in the other language.
export const playlistText = (gameName, date, lang) => (lang === 'en'
  ? { name: `${GAME_TITLE.en} — ${gameName || formatDay(date, lang)}`, description: `${GAME_TITLE.en} All the songs from this game` }
  : { name: `${GAME_TITLE.he} — ${gameName || formatDay(date, lang)}`, description: `${GAME_TITLE.he} כל השירים של המשחק הזה` });

// The language a playlist was named in, or null if the host chose its name.
// The second option in each is the game's name until January 2027.
export function playlistLang({ name, renamed }) {
  if (renamed) return null;
  if (/^(של מי של מי\?|מי בחר את זה) — /.test(name)) return 'he';
  return /^(Who's who's\?|Who picked this\?) — /.test(name) ? 'en' : null;
}

export const pdfFileName = (game) =>
  `whos-whos-${new Date(game.endedAt).toLocaleDateString('en-CA', { timeZone })}.pdf`;
