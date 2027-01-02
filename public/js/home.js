// The site's own pages, outside any one game: the front page, and the host's
// list of games with the Spotify account and its playlists.

import { uiLang, t } from './lang.js';
import { app, $, esc, safeUrl, toast, askConfirm, setBusy, showError } from './dom.js';
import { adminCode, setAdminCode, api } from './api.js';
import { playlistName } from './songs.js';
import { stopPoll, startPoll, setView, langRowHtml, heroHtml, STATUS_TEXT } from './view.js';
import { renderAdminLogin, isTyping, formatDate } from './host.js';

export function renderFront() {
  stopPoll();
  setView(`
    ${langRowHtml()}
    ${heroHtml()}
    <form class="stack" style="margin-top:22px" autocomplete="off">
      <div>
        <label for="game-code">${t('קוד המשחק')}</label>
        <input id="game-code" required maxlength="200" dir="ltr" autocapitalize="none" spellcheck="false">
        <p class="small muted">${t('הקוד נמצא בסוף הקישור ששלחו לכם. אפשר גם להדביק את כל הקישור.')}</p>
      </div>
      <button class="btn block" type="submit">${t('כניסה למשחק')}</button>
    </form>
    <p class="small" style="margin-top:36px"><a class="muted" href="#admin">${t('כניסת מנחה')}</a></p>
  `);
  app.onsubmit = (e) => {
    e.preventDefault();
    const typed = $('#game-code').value.trim();
    location.href = '/g/' + encodeURIComponent(typed.match(/\/g\/([^/?#]+)/)?.[1] ?? typed);
  };
}

export function renderNoGame() {
  stopPoll();
  setView(`
    ${langRowHtml()}
    <div class="bar"><a class="brand" href="/">${t('של מי של מי?')}</a></div>
    <div class="stack">
      <h2>${t('המשחק לא נמצא')}</h2>
      <p>${t('ייתכן שהקישור לא הועתק במלואו, או שהמשחק נמחק.')}</p>
      <p><a class="btn" href="/">${t('לעמוד הראשי')}</a></p>
    </div>
  `);
}

/* ---------- host: all games ---------- */
export const site = { tab: 'games', games: null, spotify: null, playlists: null, editingPlaylist: null };

async function load() {
  if (site.tab === 'games') site.games = (await api('/admin/all-games', { admin: true })).games;
  else {
    const [status, list] = await Promise.all([
      api('/admin/spotify/status', { admin: true }),
      api('/admin/playlists', { admin: true }),
    ]);
    site.spotify = status;
    site.playlists = list.playlists;
  }
}

export async function renderSite() {
  stopPoll();
  if (!adminCode) return renderAdminLogin();
  try {
    await load();
  } catch (err) {
    if (err.status === 401 || err.status === 500) {
      setAdminCode('');
      return renderAdminLogin(err.message);
    }
    setView(`<div class="bar"><a class="brand" href="#">${t('של מי של מי?')}</a></div><p class="error">${esc(err.message)}</p>`);
    return;
  }
  drawSite();
  startPoll(async () => {
    if (site.tab !== 'games' || isTyping()) return;
    const before = JSON.stringify(site.games);
    await load();
    if (site.tab === 'games' && !isTyping() && JSON.stringify(site.games) !== before) drawSite();
  }, 10000);
}

export function drawSite() {
  const scrollY = window.scrollY;
  const tab = (id, label) => `<button class="tab" role="tab" data-action="tab" data-tab="${id}" aria-selected="${site.tab === id}">${label}</button>`;
  setView(`
    ${langRowHtml()}
    <div class="bar">
      <a class="brand" href="#">${t('של מי של מי?')}</a>
      <span class="small"><button class="linkbtn" data-action="signout">${t('התנתקות')}</button></span>
    </div>
    <div class="tabs" role="tablist">${tab('games', t('כל המשחקים'))}${tab('playlists', t('פלייליסטים'))}</div>
    <div id="tabbody">${site.tab === 'games' ? gamesTab() : playlistsTab()}</div>
  `, { wide: true, title: t('כל המשחקים') });
  app.onclick = siteClick;
  app.onsubmit = siteSubmit;
  window.scrollTo(0, scrollY);
}

const created = (ms) => formatDate(ms, { dateStyle: uiLang === 'en' ? 'medium' : 'short' });

function gamesTab() {
  const rows = (site.games ?? []).map((g) => `<li class="entry game-row">
    <a class="game-open" href="/g/${esc(g.code)}#admin">
      <span class="who">${esc(g.name || t('משחק ללא שם'))}</span>
      <span class="link">${t(STATUS_TEXT[g.status])} · ${t('{0} שחקנים', g.players)} · ${t('נוצר ב-{0}', created(g.createdAt))}</span></a>
    <div class="actions">
      <a class="btn sm" href="/g/${esc(g.code)}#admin">${t('ניהול')}</a>
      <button class="btn ghost sm" type="button" data-action="copy" data-url="${esc(`${location.origin}/g/${g.code}`)}">${t('העתקת קישור לשחקנים')}</button>
      <button class="btn ghost danger sm" type="button" data-action="remove-game" data-code="${esc(g.code)}">${t('מחיקה')}</button>
    </div></li>`).join('');
  return `<div class="stack">
    <form class="panel stack" data-form="new-game" autocomplete="off">
      <div><label for="new-game-name">${t('שם המשחק')}</label>
      <input id="new-game-name" name="game-title" maxlength="60" placeholder="${t('למשל: יום הולדת 40')}" dir="auto"></div>
      <div class="actions"><button class="btn" type="submit">${t('יצירת משחק')}</button></div>
      <p id="error" class="error" role="alert"></p>
    </form>
    <ul class="entry-list">${rows || `<li class="muted">${t('עדיין אין משחקים. צרו את הראשון למעלה.')}</li>`}</ul>
  </div>`;
}

function playlistsTab() {
  const sp = site.spotify;
  const connectPanel = !sp
    ? `<p class="muted">${t('טוען…')}</p>`
    : sp.connected
      ? `<div class="panel"><p>${t('מחובר/ת לספוטיפיי כ־{0}. משחקים חדשים יקבלו פלייליסט אוטומטית.', `<strong>${esc(sp.displayName)}</strong>`)}</p>
         <button class="btn ghost sm" data-action="spotify-disconnect">${t('ניתוק')}</button></div>`
      : `<div class="panel"><p class="muted">${t('חברו חשבון ספוטיפיי כדי שכל משחק ייצור פלייליסט אוטומטית עם כל השירים.')}</p>
         <a class="btn" href="/api/spotify/connect?code=${encodeURIComponent(adminCode)}">${t('התחברות לספוטיפיי')}</a></div>`;

  const list = site.playlists || [];
  const rows = list.map((p) => {
    if (site.editingPlaylist === p.id) {
      return `<li class="entry"><form data-form="playlist-rename" data-id="${esc(p.id)}">
        <div><label for="playlist-name">${t('שם הפלייליסט')}</label><input id="playlist-name" name="name" maxlength="100" required value="${esc(p.name)}" dir="auto"></div>
        <div class="actions"><button class="btn sm" type="submit">${t('שמירה')}</button>
        <button class="btn ghost sm" type="button" data-action="cancel-playlist-edit">${t('ביטול')}</button></div></form></li>`;
    }
    return `<li class="entry"><div><span class="who">${esc(playlistName(p))}</span>
      <span class="link">${t('{0} שירים · נוצר ב-{1}', p.trackCount, created(p.createdAt))}</span></div>
      <div class="actions">
        <a class="btn ghost sm" href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">${t('פתיחה')}</a>
        <button class="btn ghost sm" type="button" data-action="copy-playlist" data-url="${esc(p.url)}">${t('העתקת קישור')}</button>
        <button class="btn ghost sm" type="button" data-action="rename-playlist" data-id="${esc(p.id)}">${t('שינוי שם')}</button>
        <button class="btn ghost danger sm" type="button" data-action="delete-playlist" data-id="${esc(p.id)}">${t('מחיקה')}</button>
      </div></li>`;
  }).join('');

  return `<div class="stack">${connectPanel}
    <div>
      <h3>${t('היסטוריית פלייליסטים')}</h3>
      <ul class="entry-list">${rows || `<li class="muted">${t('עדיין אין פלייליסטים. הם ייווצרו אוטומטית כשמשחק מתחיל, אם החשבון מחובר.')}</li>`}</ul>
    </div>
  </div>`;
}

async function change(fn, okMsg) {
  try {
    await fn();
    await load();
    drawSite();
    if (okMsg) toast(okMsg);
  } catch (err) {
    if (err.status === 401) { setAdminCode(''); return renderAdminLogin(err.message); }
    toast(err.message);
  }
}

async function copy(url, done, ask) {
  try { await navigator.clipboard.writeText(url); toast(done); }
  catch { window.prompt(ask, url); }
}

async function siteClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const act = el.dataset.action;
  if (act === 'tab') { site.tab = el.dataset.tab; site.editingPlaylist = null; change(() => {}); }
  else if (act === 'signout') { setAdminCode(''); renderAdminLogin(); }
  else if (act === 'copy') { copy(el.dataset.url, t('קישור השחקנים הועתק'), t('העתיקו את קישור השחקנים הזה:')); }
  else if (act === 'remove-game') {
    const { code } = el.dataset;
    const g = site.games.find((x) => x.code === code);
    const body = (g.status === 'live' ? `${t('החידון הזה פעיל עכשיו!')} ` : '')
      + t('השחקנים, השירים, התשובות והארכיון של המשחק יימחקו, והקישור שלו יפסיק לעבוד. אי אפשר לבטל את זה. הפלייליסט בספוטיפיי לא יימחק.');
    if (await askConfirm({ title: t('למחוק את {0}?', g.name || t('משחק ללא שם')), body, ok: t('מחיקה לתמיד'), danger: true })) {
      change(() => api('/admin/all-games/remove', { method: 'POST', admin: true, body: { code } }), t('המשחק נמחק'));
    }
  }
  else if (act === 'spotify-disconnect') {
    if (await askConfirm({ title: t('להתנתק מספוטיפיי?'), body: t('במשחקים הבאים לא ייווצר פלייליסט אוטומטית עד שתתחברו מחדש.'), ok: t('ניתוק'), danger: true })) {
      change(() => api('/admin/spotify/disconnect', { method: 'POST', admin: true }), t('התנתקתם מספוטיפיי'));
    }
  }
  else if (act === 'copy-playlist') { copy(el.dataset.url, t('קישור הפלייליסט הועתק'), t('העתיקו את קישור הפלייליסט:')); }
  else if (act === 'rename-playlist') { site.editingPlaylist = el.dataset.id; drawSite(); $('#playlist-name')?.focus(); }
  else if (act === 'cancel-playlist-edit') { site.editingPlaylist = null; drawSite(); }
  else if (act === 'delete-playlist') {
    const id = el.dataset.id;
    if (await askConfirm({ title: t('למחוק את הפלייליסט?'), body: t('הוא יוסר מהיסטוריית הפלייליסטים, וגם מספוטיפיי אם עדיין מחוברים.'), ok: t('מחיקה'), danger: true })) {
      change(() => api('/admin/playlists/delete', { method: 'POST', admin: true, body: { id } }), t('הפלייליסט נמחק'));
    }
  }
}

async function siteSubmit(e) {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.form === 'new-game') {
    const btn = $('button[type=submit]', form);
    setBusy(btn, true);
    try {
      // The new game starts in the language the host is using.
      const { code } = await api('/admin/all-games/create', { method: 'POST', admin: true, body: { name: new FormData(form).get('game-title'), lang: uiLang } });
      location.href = `/g/${code}#admin`;
    } catch (err) {
      setBusy(btn, false);
      if (err.status === 401) { setAdminCode(''); return renderAdminLogin(err.message); }
      showError(err.message);
    }
  } else if (form.dataset.form === 'playlist-rename') {
    const body = { id: form.dataset.id, name: new FormData(form).get('name') };
    change(() => api('/admin/playlists/rename', { method: 'POST', admin: true, body }).then(() => { site.editingPlaylist = null; }), t('שם הפלייליסט עודכן'));
  }
}
