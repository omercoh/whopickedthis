// The page's language, and translating texts and server messages into it.

import { EN } from './translations.js';
import { local } from './storage.js';

// The language this person picked, kept in their browser. Until they pick one,
// they get the site's default, which the host sets.
export let chosenLang = local.get('wpt-lang');
if (!['he', 'en'].includes(chosenLang)) chosenLang = null;
export let uiLang = chosenLang || 'he'; // what the page shows now
export function applyLang(lang) {
  uiLang = lang;
  document.documentElement.lang = uiLang;
  document.documentElement.dir = uiLang === 'en' ? 'ltr' : 'rtl';
}
export const t = (he, ...args) =>
  ((uiLang === 'en' && EN[he]) || he).replace(/\{(\d)\}/g, (_, i) => args[i]);

// A server message in the page's language. It may end with Spotify's error code.
const SERVER_SLOTS = [
  [/^שיר (\d+) כבר נבחר על ידי/, 'שיר {0} כבר נבחר על ידי שחקן אחר. בחרו שיר אחר במקומו.'],
  [/^אותו שיר נבחר על ידי (.+) וגם על ידי (.+)\. החליפו/, 'אותו שיר נבחר על ידי {0} וגם על ידי {1}. החליפו אותו אצל אחד מהם.'],
];
export function serverText(message) {
  for (const [pattern, key] of SERVER_SLOTS) {
    const found = String(message).match(pattern);
    if (found) return t(key, ...found.slice(1));
  }
  const [, text, code] = String(message).match(/^(.*?)(?: \(שגיאה (\d+) מספוטיפיי\))?$/s);
  return t(text) + (code ? ` ${t('(שגיאה {0} מספוטיפיי)', code)}` : '');
}

// Drawn rather than emoji: Chrome on Windows shows flag emoji as letters.
export const FLAG_CANADA = '<svg class="flag" viewBox="0 0 9600 4800" aria-hidden="true"><path fill="#fff" d="M0 0h9600v4800H0z"/><path fill="#d52b1e" d="M0 0h2400v4800H0zM7200 0h2400v4800H7200zM4890 4430l-45-863a95 95 0 0 1 111-98l859 151-116-320a65 65 0 0 1 20-73l941-762-212-99a65 65 0 0 1-34-79l186-572-542 115a65 65 0 0 1-73-38l-105-247-423 454a65 65 0 0 1-111-57l204-1052-327 189a65 65 0 0 1-91-27l-332-652-332 652a65 65 0 0 1-91 27l-327-189 204 1052a65 65 0 0 1-111 57l-423-454-105 247a65 65 0 0 1-73 38l-542-115 186 572a65 65 0 0 1-34 79l-212 99 941 762a65 65 0 0 1 20 73l-116 320 859-151a95 95 0 0 1 111 98l-45 863z"/></svg>';
export const FLAG_ISRAEL = '<svg class="flag" viewBox="0 0 220 110" aria-hidden="true"><path fill="#fff" d="M0 0h220v110H0z"/><path fill="#0038b8" d="M0 10h220v17H0zM0 83h220v17H0z"/><path fill="none" stroke="#0038b8" stroke-width="4" d="M110 34l18.2 31.5H91.800zM110 76L91.800 44.500h36.400z"/></svg>';

export function chooseLang(lang) {
  chosenLang = lang;
  local.set('wpt-lang', lang);
}
