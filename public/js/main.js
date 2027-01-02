// Starts the page: which one to show, and switching language.

import { chosenLang, uiLang, applyLang, t, chooseLang } from './lang.js';
import { app, $$, toast } from './dom.js';
import { adminCode, api, gameCode } from './api.js';
import { stopPoll } from './view.js';
import { renderHome, current, show } from './play.js';
import { closePodium } from './podium.js';
import { admin, renderAdminLogin, renderAdmin, drawAdmin } from './host.js';
import { site, renderFront, renderSite, drawSite } from './home.js';

document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-lang]');
  if (!btn) return;
  chooseLang(btn.dataset.lang);
  redrawIn(btn.dataset.lang);
});

// Asks the server for the game's default language, for people who haven't picked one.
async function useDefaultLang() {
  if (chosenLang || !gameCode) return;
  try {
    const { defaultLang } = await api('/status');
    if (!chosenLang && ['he', 'en'].includes(defaultLang) && defaultLang !== uiLang) redrawIn(defaultLang);
  } catch { /* stay in Hebrew */ }
}

// Redraws the current page in another language, keeping what was typed.
function redrawIn(lang) {
  applyLang(lang);
  if (!app.childElementCount) return; // nothing drawn yet
  const typed = $$('input[id]', app).map((el) => [el.id, el.value]);
  const openLinks = $$('.song-link-fallback', app).map((el) => el.open);
  const scrollY = window.scrollY;
  if (location.hash === '#admin') {
    if (adminCode && admin.data) drawAdmin();
    else if (adminCode && site.games) drawSite();
    else renderAdminLogin();
  } else if (!gameCode) renderFront();
  else if (current) show(current);
  else renderHome();
  typed.forEach(([id, value]) => { const el = document.getElementById(id); if (el) el.value = value; });
  $$('.song-link-fallback', app).forEach((el, i) => { el.open = openLinks[i] ?? el.open; });
  window.scrollTo(0, scrollY);
}

function route() {
  stopPoll();
  closePodium();
  const hosting = location.hash === '#admin';
  if (gameCode) hosting ? renderAdmin() : renderHome();
  else hosting ? renderSite() : renderFront();
}
window.addEventListener('hashchange', route);

function checkSpotifyCallback() {
  const params = new URLSearchParams(location.search);
  const result = params.get('spotify');
  if (!result) return;
  toast(result === 'connected' ? t('ספוטיפיי חובר בהצלחה') : t('החיבור לספוטיפיי נכשל. נסו שוב.'));
  site.tab = 'playlists';
  params.delete('spotify');
  const qs = params.toString();
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
}
// Wait briefly for the default language, so the page doesn't start in the wrong
// one. If the server is slower than that, the page switches when it answers.
applyLang(uiLang);
Promise.race([useDefaultLang(), new Promise((r) => { setTimeout(r, 1500); })]).then(() => {
  checkSpotifyCallback();
  route();
});
