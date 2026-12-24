// Emails a finished game's PDF to the host through Resend's HTTP API.
// Off unless both RESEND_API_KEY and ARCHIVE_EMAIL are set.

import { fetchWithTimeout } from './http.mjs';
import { formatGameDate, pdfFileName } from './game-format.mjs';

// Resend's shared sender. It needs no domain setup, but only delivers to the
// address the Resend account was opened with. Override with EMAIL_FROM.
const DEFAULT_FROM = 'Who picked this? <onboarding@resend.dev>';
const TIMEOUT_MS = 6000;

export const isConfigured = () => !!(process.env.RESEND_API_KEY && process.env.ARCHIVE_EMAIL);

export async function sendGame(game, pdf) {
  const date = formatGameDate(game.endedAt);
  const res = await fetchWithTimeout('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'content-type': 'application/json',
      'idempotency-key': `game-${game.id}`,
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM || DEFAULT_FROM,
      to: [process.env.ARCHIVE_EMAIL],
      subject: `מי בחר את זה? המשחק מ-${date}`,
      html: `<p dir="rtl">המשחק הסתיים. רשימת ${game.songs.length} השירים ומי בחר כל אחד מצורפת כקובץ PDF.</p>`,
      attachments: [{ filename: pdfFileName(game), content: pdf.toString('base64') }],
    }),
  }, TIMEOUT_MS);
  if (!res.ok) throw new Error(`resend failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
}
