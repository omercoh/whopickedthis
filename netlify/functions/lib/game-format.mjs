// Functions run in UTC; the games are played in Israel.
const timeZone = 'Asia/Jerusalem';

export const formatGameDate = (ms) =>
  new Date(ms).toLocaleString('he-IL', { timeZone, dateStyle: 'short', timeStyle: 'short' });

export const pdfFileName = (game) =>
  `who-picked-this-${new Date(game.endedAt).toLocaleDateString('en-CA', { timeZone })}.pdf`;
