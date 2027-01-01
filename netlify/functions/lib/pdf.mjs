// Renders an archived game as a PDF: a table of songs and who picked each one,
// right-to-left in Hebrew and left-to-right in English. pdfkit shapes single words correctly but knows nothing
// about mixed-direction lines, so line wrapping and word order happen here.

import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import bidiFactory from 'bidi-js';
import { GAME_TITLE, formatGameDate } from './game-format.mjs';

const require = createRequire(import.meta.url);
// DejaVu covers Hebrew, Latin with accents, Cyrillic, Greek and Arabic.
const REGULAR = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const bidi = bidiFactory();
const INK = '#1C1B3A';
const MUTED = '#5B5A85';
const LINE = '#D4D6F4';
const COBALT = '#3B3AF0';
const MARGIN = 40;
const PAD = 8;

// The font has no color emoji; dropping them beats printing empty boxes.
const clean = (s) =>
  String(s ?? '').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, '').replace(/\s+/g, ' ').trim();

// Splits one line into pieces in left-to-right drawing order.
export function visualPieces(line) {
  const levels = bidi.getEmbeddingLevels(line);
  const order = bidi.getReorderedIndices(line, levels);
  const pieces = [];
  for (let i = 0; i < order.length;) {
    const rtl = levels.levels[order[i]] % 2 === 1;
    const step = rtl ? -1 : 1;
    let j = i + 1;
    while (j < order.length && order[j] === order[j - 1] + step && (levels.levels[order[j]] % 2 === 1) === rtl) j += 1;
    const from = Math.min(order[i], order[j - 1]);
    const text = line.slice(from, from + (j - i));
    if (!rtl) pieces.push(text);
    else {
      // Whole RTL words are left for the font engine to reverse and shape;
      // punctuation and spaces between them are placed (and mirrored) here.
      const tokens = text.match(/[\p{Script=Hebrew}\p{Script=Arabic}\p{M}]+|[^]/gu) ?? [];
      pieces.push(...tokens.reverse().map((t) => bidi.getMirroredCharacter(t) ?? t));
    }
    i = j;
  }
  return pieces;
}

const TEXT = {
  he: {
    title: GAME_TITLE.he, song: 'שיר', artist: 'אמן', pickedBy: 'מי בחר/ה', playlist: 'לפלייליסט המשחק בספוטיפיי',
    songNumber: (n) => `שיר מס׳ ${n}`, songCount: (n) => `${n} שירים`,
  },
  en: {
    title: GAME_TITLE.en, song: 'Song', artist: 'Artist', pickedBy: 'Picked by', playlist: 'Open the game\'s Spotify playlist',
    songNumber: (n) => `Song ${n}`, songCount: (n) => `${n} songs`,
  },
};

export function gamePdf(game, playlist, lang = 'he') {
  const text = TEXT[lang];
  const ltr = lang === 'en';
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    font: REGULAR, // avoids pdfkit's built-in Helvetica, whose data file isn't bundled
    info: { Title: `${text.title} ${game.name || formatGameDate(game.endedAt, lang)}` },
  });
  const done = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const right = doc.page.width - MARGIN;
  const bottom = doc.page.height - MARGIN;
  // Lines and columns start at one side of the page and run towards the other.
  const start = ltr ? MARGIN : right;
  const dir = ltr ? 1 : -1;

  const use = ({ bold = false, size = 11, color = INK } = {}) =>
    doc.font(bold ? BOLD : REGULAR).fontSize(size).fillColor(color);
  const widthOf = (line) => visualPieces(line).reduce((w, p) => w + doc.widthOfString(p), 0);

  function wrap(text, width) {
    const lines = [];
    let line = '';
    for (let word of text.split(' ')) {
      if (line && widthOf(`${line} ${word}`) <= width) { line += ` ${word}`; continue; }
      if (line) lines.push(line);
      // break a single word that is wider than the whole column
      while (widthOf(word) > width) {
        const chars = [...word];
        let n = chars.length - 1;
        while (n > 1 && widthOf(chars.slice(0, n).join('')) > width) n -= 1;
        lines.push(chars.slice(0, n).join(''));
        word = chars.slice(n).join('');
        if (n >= chars.length) break;
      }
      line = word;
    }
    lines.push(line);
    return lines;
  }

  // Draws one line starting at x = `edge`: its left end in English, its right end in Hebrew.
  function drawLine(line, edge, y, link) {
    const width = widthOf(line);
    const left = ltr ? edge : edge - width;
    let x = left;
    for (const p of visualPieces(line)) {
      doc.text(p, x, y, { lineBreak: false });
      x += doc.widthOfString(p);
    }
    if (link && width) doc.link(left, y, width, doc.currentLineHeight(), link);
  }

  const columns = [
    { title: '#', width: 36, value: (s) => String(s.n) },
    { title: text.song, width: 200, value: (s) => clean(s.title) || text.songNumber(s.n), link: (s) => s.url, style: { color: COBALT } },
    { title: text.artist, width: 150, value: (s) => clean(s.artist) },
    { title: text.pickedBy, width: right - MARGIN - 386, value: (s) => clean(s.name) || s.name, style: { bold: true } },
  ];

  let y = MARGIN;
  function header() {
    use({ bold: true, size: 10, color: MUTED });
    let edge = start;
    for (const c of columns) { drawLine(c.title, edge + dir * PAD, y); edge += dir * c.width; }
    y += 20;
    doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(1.5).strokeColor(INK).stroke();
  }

  use({ bold: true, size: 22 });
  drawLine(text.title, start, y);
  y += 32;
  const name = clean(game.name);
  if (name) {
    use({ bold: true, size: 15 });
    for (const line of wrap(name, right - MARGIN)) { drawLine(line, start, y); y += 21; }
    y += 2;
  }
  use({ color: MUTED });
  drawLine(`${formatGameDate(game.endedAt, lang)} · ${text.songCount(game.songs.length)}`, start, y);
  y += 20;
  if (playlist) {
    use({ color: COBALT });
    drawLine(text.playlist, start, y, playlist.url);
    y += 20;
  }
  y += 14;
  header();

  for (const song of game.songs) {
    const cells = columns.map((c) => { use(c.style); return wrap(c.value(song), c.width - 2 * PAD); });
    use();
    const lineHeight = doc.currentLineHeight() + 2;
    const height = Math.max(...cells.map((lines) => lines.length)) * lineHeight + 2 * PAD;
    if (y + height > bottom) { doc.addPage(); y = MARGIN; header(); }
    let edge = start;
    columns.forEach((c, i) => {
      use(c.style);
      cells[i].forEach((line, k) => drawLine(line, edge + dir * PAD, y + PAD + k * lineHeight, c.link?.(song)));
      edge += dir * c.width;
    });
    y += height;
    doc.moveTo(MARGIN, y).lineTo(right, y).lineWidth(0.5).strokeColor(LINE).stroke();
  }
  doc.end();
  return done;
}
