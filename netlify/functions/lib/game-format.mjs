// Functions run in UTC; the games are played in Israel.
const timeZone = 'Asia/Jerusalem';

export const formatGameDate = (ms, lang) => (lang === 'en'
  ? new Date(ms).toLocaleString('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' })
  : new Date(ms).toLocaleString('he-IL', { timeZone, dateStyle: 'short', timeStyle: 'short' }));

const formatDay = (ms, lang) => (lang === 'en'
  ? new Date(ms).toLocaleDateString('en-GB', { timeZone, dateStyle: 'medium' })
  : new Date(ms).toLocaleDateString('he-IL', { timeZone }));

// index.html leaves these prefixes out when it shows the name in the other language.
export const playlistText = (gameName, date, lang) => (lang === 'en'
  ? { name: `Who picked this? — ${gameName || formatDay(date, lang)}`, description: 'Who picked this? All the songs from this game' }
  : { name: `מי בחר את זה — ${gameName || formatDay(date, lang)}`, description: 'מי בחר את זה - כל השירים של המשחק הזה' });

export const pdfFileName = (game) =>
  `who-picked-this-${new Date(game.endedAt).toLocaleDateString('en-CA', { timeZone })}.pdf`;
