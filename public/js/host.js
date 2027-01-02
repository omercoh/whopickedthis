// The host's pages.

import { chosenLang, uiLang, t, serverText, FLAG_CANADA, FLAG_ISRAEL, chooseLang } from './lang.js';
import { app, $, $$, esc, safeUrl, nk, byName, toast, askConfirm, setBusy } from './dom.js';
import { adminCode, setAdminCode, api } from './api.js';
import { songLabel, songTitleHtml, playlistName, playlistLinkHtml, songBoxesHtml, chosenLinks, handleSongSearchInput, handleSongResultClick } from './songs.js';
import { stopPoll, startPoll, setView, langRowHtml, STATUS_TEXT, NICK_ATTRS } from './view.js';
import { showPodium } from './podium.js';

export const admin = { data: null, sig: '', tab: null, editing: null, spotify: null, playlists: null, editingPlaylist: null, archive: null, openGame: null, editingGame: null, reveal: false, showSongs: false, playlistError: '', namingCurrent: false };

async function loadPlaylistsTab() {
  try {
    const [status, list] = await Promise.all([
      api('/admin/spotify/status', { admin: true }),
      api('/admin/playlists', { admin: true }),
    ]);
    admin.spotify = status;
    admin.playlists = list.playlists;
  } catch (err) {
    toast(err.message);
  }
}

async function loadArchiveTab() {
  try {
    admin.archive = await api('/admin/games', { admin: true });
  } catch (err) {
    toast(err.message);
  }
}

export function renderAdminLogin(message = '') {
  stopPoll();
  setView(`
    ${langRowHtml()}
    <div class="bar"><a class="brand" href="#">${t('של מי של מי?')}</a></div>
    <div class="stack">
      <h2>${t('כניסת מנחה')}</h2>
      <form id="admin-form" class="stack" autocomplete="off">
        <div>
          <label for="code">${t('קוד מנחה')}</label>
          <input id="code" type="password" required autocomplete="current-password" dir="ltr">
        </div>
        <button class="btn block" type="submit">${t('פתיחת תצוגת מנחה')}</button>
        <p id="error" class="error" role="alert">${esc(message)}</p>
      </form>
      <p class="small muted">${t('קוד המנחה הוא ה-ADMIN_CODE שהגדרתם ב-Netlify.')}</p>
    </div>
  `, { title: t('כניסת מנחה') });
  app.onsubmit = async (e) => {
    e.preventDefault();
    setAdminCode($('#code').value);
    await renderAdmin();
  };
}

export async function renderAdmin() {
  stopPoll();
  if (!adminCode) return renderAdminLogin();
  try {
    await refreshAdmin(true);
  } catch (err) {
    if (err.status === 401 || err.status === 500) {
      setAdminCode('');
      return renderAdminLogin(err.message);
    }
    setView(`<div class="bar"><a class="brand" href="#">${t('של מי של מי?')}</a></div><p class="error">${esc(err.message)}</p>`);
    return;
  }
  startPoll(() => refreshAdmin(false), 5000);
}

const isTyping = () => {
  const a = document.activeElement;
  return (a && app.contains(a) && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName))
    // a half-filled song form, even right after clicking a search result
    || $$('.song-picker input', app).some((el) => el.value);
};

async function refreshAdmin(force) {
  const d = await api('/admin/overview', { admin: true });
  const sig = JSON.stringify(d);
  if (d.status !== admin.data?.status) admin.reveal = admin.showSongs = false; // every new stage starts spoiler-free
  if (!force && sig === admin.sig) return;
  if (!force && isTyping()) { admin.data = d; return; }
  admin.sig = sig;
  admin.data = d;
  if (!admin.tab) admin.tab = d.status === 'setup' ? 'players' : 'picks';
  if (admin.tab === 'playlists' && !admin.playlists) await loadPlaylistsTab();
  if (admin.tab === 'archive') await loadArchiveTab();
  drawAdmin();
}

export function drawAdmin() {
  const scrollY = window.scrollY;
  const d = admin.data;
  const { players, submissions, status, songsPerPlayer } = d;
  const subCount = submissions.length;
  const statusLabel = t(STATUS_TEXT[status]);

  const missing = players.filter((p) => p.songs.length < songsPerPlayer).length;

  let actions = '';
  if (status === 'setup') {
    const enough = players.length >= d.minPlayers && missing === 0;
    actions = `<button class="btn" data-action="status" data-status="live" ${enough ? '' : 'disabled'}>${t('התחלת החידון')}</button>`;
  } else if (status === 'live') {
    actions = `<button class="btn" data-action="status" data-status="finished">${t('סיום המשחק והצגת תוצאות')}</button>
               <button class="btn ghost" data-action="reopen-signup">${t('פתיחת ההרשמה מחדש')}</button>
               <button class="btn ghost" data-action="status" data-status="setup">${t('איפוס משחק')}</button>`;
  } else {
    const podiumBtn = subCount > 0 ? `<button class="btn" data-action="show-podium">${t('🏆 הצגת פודיום')}</button> ` : '';
    actions = `${podiumBtn}<button class="btn ghost" data-action="status" data-status="live">${t('פתיחה מחדש של החידון')}</button>
               <button class="btn ghost" data-action="status" data-status="setup">${t('איפוס משחק')}</button>`;
  }
  if (players.length) actions += ` <button class="btn ghost danger" data-action="remove-all">${t('הסרת כל השחקנים')}</button>`;
  const hint = status === 'setup'
    ? (players.length < d.minPlayers ? t('הוסיפו לפחות {0} שחקנים כדי להתחיל ({1} עד כה).', d.minPlayers, players.length)
      : missing > 0 && songsPerPlayer > 1 ? t('{0} שחקנים עדיין לא בחרו את כל {1} השירים שלהם. אי אפשר להתחיל עד שכולם יסיימו.', missing, songsPerPlayer)
      : missing > 0 ? t('{0} שחקנים עדיין לא הוסיפו שיר. אי אפשר להתחיל עד שלכולם יהיה שיר.', missing)
      : t('{0} שחקנים מוכנים.', players.length))
    : status === 'live' ? t('{0} מתוך {1} שחקנים הגישו תשובות.', subCount, players.length)
    : t('{0} מתוך {1} שחקנים הגישו תשובות. כל אחד יכול עכשיו לראות את טבלת התוצאות.', subCount, players.length);

  setView(`
    ${langRowHtml()}
    <div class="bar">
      <a class="brand" href="#">${t('של מי של מי?')}</a>
      <span class="small"><button class="linkbtn" data-action="copy">${t('העתקת קישור לשחקנים')}</button> · <button class="linkbtn" data-action="signout">${t('התנתקות')}</button></span>
    </div>
    <section class="panel statusbar">
      <div>${currentNameHtml(d)}<span class="pill">${statusLabel}</span><p class="small muted" style="margin:8px 0 0">${esc(hint)}</p></div>
      <div class="actions">${actions}</div>
      ${status === 'live' ? currentPlaylistHtml(d) : ''}
      ${songsPerPlayerHtml(d)}
      ${defaultLangHtml(d)}
    </section>
    <div class="tabs" role="tablist">
      <button class="tab" role="tab" data-action="tab" data-tab="players" aria-selected="${admin.tab === 'players'}">${t('שחקנים ושירים')}</button>
      <button class="tab" role="tab" data-action="tab" data-tab="picks" aria-selected="${admin.tab === 'picks'}">${t('התאמות')}</button>
      <button class="tab" role="tab" data-action="tab" data-tab="playlists" aria-selected="${admin.tab === 'playlists'}">${t('פלייליסטים')}</button>
      <button class="tab" role="tab" data-action="tab" data-tab="archive" aria-selected="${admin.tab === 'archive'}">${t('ארכיון משחקים')}</button>
    </div>
    <div id="tabbody">${{ players: playersTab, picks: picksTab, playlists: playlistsTab, archive: archiveTab }[admin.tab](d)}</div>
    <p id="error" class="error" role="alert"></p>
  `, { wide: true, title: t('תצוגת מנחה') });
  app.onclick = adminClick;
  app.onsubmit = adminSubmit;
  app.oninput = handleSongSearchInput;
  window.scrollTo(0, scrollY);
}

function songsPerPlayerHtml(d) {
  const setup = d.status === 'setup';
  const options = Array.from({ length: d.maxSongsPerPlayer }, (_, i) => i + 1)
    .map((n) => `<button class="lang-btn count-btn" type="button" data-action="songs-per-player" data-value="${n}" aria-pressed="${d.songsPerPlayer === n}" ${setup ? '' : 'disabled'}>${n}</button>`).join('');
  return `<div class="default-lang"><div><strong id="songs-per-player-label">${t('מספר השירים לכל שחקן')}</strong>
    <p class="small muted">${setup ? t('כמה שירים כל אחד בוחר למשחק.') : t('אפשר לשנות את זה רק לפני תחילת החידון.')}</p></div>
    <div class="actions" role="group" aria-labelledby="songs-per-player-label">${options}</div></div>`;
}

function defaultLangHtml(d) {
  const option = (lang, flag, label) => `<button class="lang-btn" type="button" lang="${lang}" data-action="default-lang" data-value="${lang}" aria-pressed="${d.defaultLang === lang}">${flag}<span>${label}</span></button>`;
  return `<div class="default-lang"><div><strong id="default-lang-label">${t('שפת האתר כברירת מחדל')}</strong>
    <p class="small muted">${t('למי שעוד לא בחר שפה בעצמו, וגם לקובץ ה-PDF, למייל ולפלייליסטים חדשים.')}</p></div>
    <div class="actions" role="group" aria-labelledby="default-lang-label">${option('he', FLAG_ISRAEL, 'עברית')}${option('en', FLAG_CANADA, 'English')}</div></div>`;
}

function currentPlaylistHtml(d) {
  return `<div class="game-playlist">${d.playlist ? playlistLinkHtml(d.playlist) : `<span class="small">${t('לא נוצר פלייליסט למשחק הזה.')}</span>`}
    <button class="btn ghost sm" type="button" data-action="current-playlist">${d.playlist ? t('רענון פלייליסט') : t('יצירת פלייליסט')}</button>
    ${admin.playlistError ? `<p class="error" role="alert">${esc(serverText(admin.playlistError))}</p>` : ''}</div>`;
}

function currentNameHtml(d) {
  if (admin.namingCurrent) {
    return `<form class="name-form" data-form="current-name" autocomplete="off">
      <div><label for="current-game-name">${t('שם המשחק')}</label>
      <input id="current-game-name" name="game-title" maxlength="60" value="${esc(d.gameName)}" placeholder="${t('למשל: יום הולדת 40')}" dir="auto"></div>
      <div class="actions"><button class="btn sm" type="submit">${t('שמירה')}</button>
      <button class="btn ghost sm" type="button" data-action="cancel-current-name">${t('ביטול')}</button></div></form>`;
  }
  return `<div class="game-title">${d.gameName ? `<h2>${esc(d.gameName)}</h2>` : ''}
    <button class="linkbtn small" type="button" data-action="name-current">${d.gameName ? t('שינוי שם') : t('מתן שם למשחק')}</button></div>`;
}

// The host usually plays too, so nothing shows who picked what until they ask.
const spoilerBar = () => `<div class="spoiler-bar">
  <p class="small muted">${admin.reveal ? t('התשובות הנכונות מוצגות.') : t('התשובות הנכונות מוסתרות, כדי שגם המנחה יוכל לשחק.')}</p>
  <button class="btn ghost sm" type="button" data-action="${admin.reveal ? 'hide-answers' : 'reveal-answers'}">${admin.reveal ? t('הסתרת התשובות') : t('הצגת התשובות (ספוילר)')}</button>
</div>`;

// One "who picked what" row, shared by the current game and the archive.
function entryRow({ name, songs }, controls) {
  const links = songs.map((s) => `<a class="link entry-song" dir="ltr" href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${songTitleHtml(s)}</a>`).join('')
    || `<span class="link waiting-song">${t('עדיין לא הוסיף/ה שיר')}</span>`;
  return `<li class="entry"><div><span class="who">${esc(name)}</span>${links}</div>${controls}</li>`;
}
const trackNumbers = ({ songs }) => `<span class="small muted">${songs.length > 1 ? t('שירים מס׳ {0}', songs.map((s) => s.n).sort((a, b) => a - b).join(', ')) : t('שיר מס׳ {0}', songs[0]?.n)}</span>`;

const MANY_ENOUGH = 3;

function playersTab(d) {
  const setup = d.status === 'setup';
  const live = d.status === 'live';
  const list = [...d.players].sort(byName);
  const perPlayer = d.songsPerPlayer;
  const many = perPlayer > 1;
  const add = setup ? `
    <form class="panel grid2" data-form="entry" autocomplete="off">
      <div><label for="add-name">${t('שם השחקן')}</label><input id="add-name" ${NICK_ATTRS} maxlength="30" required dir="auto"></div>
      ${songBoxesHtml('add-url', Array.from({ length: perPlayer }, (_, i) => ({ label: many ? t('שיר {0} (אפשר גם מאוחר יותר)', i + 1) : t('שיר (אפשר גם מאוחר יותר)') })))}
      <button class="btn" type="submit">${t('הוספת שחקן')}</button>
    </form>` : `<p class="muted small">${live
    ? t('אפשר להחליף שיר גם בזמן שהחידון פעיל. תשובות שכבר הוגשו נשמרות.')
    : t('המשחק הסתיים והשירים נעולים. כדי להחליף שיר, פתחו מחדש את החידון.')}</p>`;
  const rows = list.map((e) => {
    if ((setup || live) && admin.editing === nk(e.name)) {
      const boxes = Array.from({ length: live ? e.songs.length : perPlayer }, (_, i) => {
        const hidden = !!e.songs[i] && !admin.reveal;
        return {
          label: many ? (hidden ? t('במקום שיר {0} (מוסתר)', i + 1) : t('שיר {0}', i + 1)) : hidden ? t('שיר חדש (השיר הנוכחי מוסתר)') : t('שיר'),
          song: hidden ? null : e.songs[i],
        };
      });
      return `<li class="entry"><form data-form="${live ? 'song' : 'entry'}" autocomplete="off">
        ${live ? `<input type="hidden" name="name" value="${esc(e.name)}"><span class="who">${esc(e.name)}</span>`
          : `<input type="hidden" name="oldName" value="${esc(e.name)}">
        <div><label for="edit-name">${t('שם השחקן')}</label><input id="edit-name" ${NICK_ATTRS} maxlength="30" required value="${esc(e.name)}" dir="auto"></div>`}
        ${many && e.songs.length && !admin.reveal ? `<p class="small muted">${t('מה שתשאירו ריק לא ישתנה. כדי לראות איזה שיר הוא איזה, הציגו קודם את התשובות.')}</p>` : ''}
        ${songBoxesHtml('edit-url', boxes, !many && !boxes[0].song)}
        <div class="actions"><button class="btn sm" type="submit">${t('שמירה')}</button>
        <button class="btn ghost sm" type="button" data-action="cancel-edit">${t('ביטול')}</button></div></form></li>`;
    }
    const controls = setup
      ? `<div class="actions"><button class="btn ghost sm" data-action="edit" data-name="${esc(e.name)}">${t('עריכה')}</button>
         <button class="btn ghost danger sm" data-action="delete" data-name="${esc(e.name)}">${t('הסרה')}</button></div>`
      : live
        ? `<div class="actions" style="align-items:center">${trackNumbers(e)}<button class="btn ghost sm" data-action="edit" data-name="${esc(e.name)}">${t('החלפת שיר')}</button></div>`
        : trackNumbers(e);
    if (admin.reveal) return entryRow(e, controls);
    const own = setup ? controls : live
      ? `<button class="btn ghost sm" data-action="edit" data-name="${esc(e.name)}">${t('החלפת שיר')}</button>` : '';
    return `<li class="entry"><div><span class="who">${esc(e.name)}</span>
      <span class="link${e.songs.length < perPlayer ? ' waiting-song' : ''}">${!e.songs.length ? t('עדיין לא הוסיף/ה שיר') : many ? t('{0} מתוך {1} שירים', e.songs.length, perPlayer) : t('הוסיף/ה שיר')}</span></div>${own}</li>`;
  }).join('');
  if (!admin.reveal && list.length) {
    // Songs are hidden until the host asks. With only a few it is easy to work
    // out whose they are, so the button needs songs from more than MANY_ENOUGH people.
    const songs = list.flatMap((p) => p.songs);
    const canShow = list.filter((p) => p.songs.length).length > MANY_ENOUGH;
    const shown = canShow && admin.showSongs;
    const songRows = !shown ? '' : songs
      .sort((a, b) => songLabel(a).localeCompare(songLabel(b), undefined, { sensitivity: 'base', numeric: true }))
      .map((e) => `<li class="entry"><a class="link entry-song" dir="ltr" href="${esc(safeUrl(e.url))}" target="_blank" rel="noopener noreferrer">${songTitleHtml(e)}</a></li>`)
      .join('');
    const hidden = `<li class="muted">${canShow ? t('שירים שנוספו: {0}. הם מוסתרים.', songs.length) : t('שירים שנוספו: {0}. אפשר יהיה להציג אותם כשיותר מ-{1} שחקנים יוסיפו שירים, כדי שלא יהיה ברור מי בחר מה.', songs.length, MANY_ENOUGH)}</li>`;
    return `<div class="stack">${add}${spoilerBar()}<div class="split-lists">
      <div><h3>${t('שחקנים')}</h3><ul class="entry-list">${rows}</ul></div>
      <div><div class="spoiler-bar"><h3>${t('שירים')}</h3>
        <button class="btn ghost sm" type="button" data-action="toggle-songs" ${canShow ? '' : 'disabled'}>${shown ? t('הסתרת השירים') : t('הצגת השירים')}</button></div>
        <ul class="entry-list">${songRows || hidden}</ul></div>
    </div></div>`;
  }
  return `<div class="stack">${add}${list.length ? spoilerBar() : ''}<ul class="entry-list">${rows || `<li class="muted">${t('אין עדיין שחקנים. הוסיפו אחד למעלה, או שתפו את קישור השחקנים כדי שאנשים יוכלו להוסיף את השירים שלהם.')}</li>`}</ul></div>`;
}

function picksTab(d) {
  if (!d.players.length) return `<p class="muted">${t('אין עדיין שחקנים.')}</p>`;
  const tracks = d.players.flatMap((p) => p.songs.map((s) => ({ ...s, name: p.name }))).sort((a, b) => a.n - b.n);
  const players = [...d.players].sort(byName);
  if (d.status !== 'finished' && !admin.reveal) {
    const rows = players.map((p) => {
      const done = d.submissions.some((s) => nk(s.name) === nk(p.name));
      const reset = done ? `<button class="btn ghost sm" data-action="reset-guess" data-name="${esc(p.name)}">${t('איפוס')}</button>` : '';
      return `<li class="entry"><div><span class="who">${esc(p.name)}</span>
        <span class="link${done ? '' : ' waiting-song'}">${done ? t('הגיש/ה תשובות') : t('עדיין לא הגיש/ה')}</span></div>${reset}</li>`;
    }).join('');
    return `<div class="stack">${spoilerBar()}<ul class="entry-list">${rows}</ul></div>`;
  }
  const head = tracks.map((s) => `<th>${t('שיר מס׳ {0}', s.n)}<small>${esc(s.name)}</small></th>`).join('');
  const body = players.map((p) => {
    const sub = d.submissions.find((s) => nk(s.name) === nk(p.name));
    const cells = tracks.map((s) => {
      if (nk(s.name) === nk(p.name)) return `<td class="na">${t('שלו/שלה')}</td>`;
      if (!sub) return '<td></td>';
      const g = sub.guesses[s.id];
      const right = g && nk(g) === nk(s.name);
      return `<td class="${right ? 'good' : 'bad'}">${esc(g || '')}${right ? ' ✓' : ' ✗'}</td>`;
    }).join('');
    const score = sub ? `${sub.score}/${sub.total}` : t('ממתין');
    const reset = sub && d.status === 'live'
      ? `<button class="btn ghost sm" data-action="reset-guess" data-name="${esc(p.name)}">${t('איפוס')}</button>` : '';
    return `<tr class="${sub ? '' : 'waiting'}"><td>${esc(p.name)}</td><td>${score}</td>${cells}<td>${reset}</td></tr>`;
  }).join('');
  return `<div class="stack">${d.status === 'finished' ? '' : spoilerBar()}
    <p class="small muted">${t('ירוק פירושו נכון, אדום פירושו לא נכון. כותרות השירים מראות מי באמת בחר כל שיר.')}</p>
    <div class="scroll"><table class="matrix"><thead><tr><th>${t('שחקן')}</th><th>${t('ניקוד')}</th>${head}<th></th></tr></thead><tbody>${body}</tbody></table></div>
  </div>`;
}

function playlistsTab() {
  const sp = admin.spotify;
  const connectPanel = !sp
    ? `<p class="muted">${t('טוען…')}</p>`
    : sp.connected
      ? `<div class="panel"><p>${t('מחובר/ת לספוטיפיי כ־{0}. משחקים חדשים יקבלו פלייליסט אוטומטית.', `<strong>${esc(sp.displayName)}</strong>`)}</p>
         <button class="btn ghost sm" data-action="spotify-disconnect">${t('ניתוק')}</button></div>`
      : `<div class="panel"><p class="muted">${t('חברו חשבון ספוטיפיי כדי שכל משחק ייצור פלייליסט אוטומטית עם כל השירים.')}</p>
         <a class="btn" href="/api/spotify/connect?code=${encodeURIComponent(adminCode)}">${t('התחברות לספוטיפיי')}</a></div>`;

  const list = admin.playlists || [];
  const rows = list.map((p) => {
    if (admin.editingPlaylist === p.id) {
      return `<li class="entry"><form data-form="playlist-rename" data-id="${esc(p.id)}">
        <div><label for="playlist-name">${t('שם הפלייליסט')}</label><input id="playlist-name" name="name" maxlength="100" required value="${esc(p.name)}" dir="auto"></div>
        <div class="actions"><button class="btn sm" type="submit">${t('שמירה')}</button>
        <button class="btn ghost sm" type="button" data-action="cancel-playlist-edit">${t('ביטול')}</button></div></form></li>`;
    }
    const created = formatDate(p.createdAt, { dateStyle: uiLang === 'en' ? 'medium' : 'short' });
    return `<li class="entry"><div><span class="who">${esc(playlistName(p))}</span>
      <span class="link">${t('{0} שירים · נוצר ב-{1}', p.trackCount, created)}</span></div>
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

const formatDate = (ms, opts) => new Date(ms).toLocaleString(uiLang === 'en' ? 'en-GB' : 'he-IL', opts);
const gameDate = (g) => formatDate(g.endedAt, { dateStyle: uiLang === 'en' ? 'medium' : 'short', timeStyle: 'short' });

function byPicker(songs) {
  const players = new Map();
  for (const s of songs) players.set(s.name, [...(players.get(s.name) ?? []), s]);
  return [...players].map(([name, list]) => ({ name, songs: list })).sort(byName);
}

function archiveTab() {
  if (!admin.archive) return `<p class="muted">${t('לא הצלחנו לטעון את הארכיון. נסו לפתוח את הלשונית שוב.')}</p>`;
  const { games, emailConfigured } = admin.archive;
  const buttons = (g) => `<div class="actions">
    ${g.playlist ? `<a class="btn ghost sm" href="${esc(safeUrl(g.playlist.url))}" target="_blank" rel="noopener noreferrer">${t('פלייליסט')}</a>` : ''}
    <button class="btn ghost sm" type="button" data-action="refresh-playlist" data-id="${esc(g.id)}">${g.playlist ? t('רענון פלייליסט') : t('יצירת פלייליסט')}</button>
    <button class="btn ghost sm" type="button" data-action="game-pdf" data-id="${esc(g.id)}">${t('הורדת PDF')}</button>
    <button class="btn ghost sm" type="button" data-action="email-game" data-id="${esc(g.id)}">${t('שליחה למייל')}</button>
    <button class="btn ghost sm" type="button" data-action="rename-game" data-id="${esc(g.id)}">${t('שינוי שם')}</button>
    <button class="btn ghost danger sm" type="button" data-action="delete-game" data-id="${esc(g.id)}">${t('מחיקה')}</button>
  </div>`;

  const renameForm = (g) => `<form data-form="game-rename" data-id="${esc(g.id)}" autocomplete="off">
    <div><label for="game-name">${t('שם המשחק')}</label><input id="game-name" name="name" maxlength="60" value="${esc(g.name)}" placeholder="${esc(gameDate(g))}" dir="auto"></div>
    <div class="actions"><button class="btn sm" type="submit">${t('שמירה')}</button>
    <button class="btn ghost sm" type="button" data-action="cancel-game-rename">${t('ביטול')}</button></div></form>`;

  const open = games.find((g) => g.id === admin.openGame);
  if (open) {
    return `<div class="stack">
      <button class="linkbtn" type="button" data-action="close-game">${t('חזרה לכל המשחקים')}</button>
      ${admin.editingGame === open.id ? `<div class="entry">${renameForm(open)}</div>` : `<div class="statusbar">
        <div><h3>${open.name ? esc(open.name) : t('המשחק מ־{0}', esc(gameDate(open)))}</h3>
        ${open.name ? `<p class="small muted" style="margin:6px 0 0">${esc(gameDate(open))}</p>` : ''}</div>${buttons(open)}</div>`}
      <ul class="entry-list">${byPicker(open.songs).map((p) => entryRow(p, trackNumbers(p))).join('')}</ul>
    </div>`;
  }

  const rows = games.map((g) => {
    if (admin.editingGame === g.id) return `<li class="entry">${renameForm(g)}</li>`;
    const mail = emailConfigured && !g.emailedAt ? ` · ${t('לא נשלח למייל')}` : '';
    return `<li class="entry game-row"><button class="game-open" type="button" data-action="open-game" data-id="${esc(g.id)}">
      <span class="who">${esc(g.name || gameDate(g))}</span>
      <span class="link">${g.name ? `${esc(gameDate(g))} · ` : ''}${t('{0} שירים', g.songs.length)}${mail}</span></button>${buttons(g)}</li>`;
  }).join('');
  const mailNote = emailConfigured ? ''
    : `<p class="small muted">${t('שליחת ה-PDF למייל עדיין לא מוגדרת. הוסיפו RESEND_API_KEY ו-ARCHIVE_EMAIL ב-Netlify ופרסמו מחדש.')}</p>`;
  return `<div class="stack">${mailNote}
    <ul class="entry-list">${rows || `<li class="muted">${t('עדיין אין משחקים בארכיון. כל משחק שמסתיים נשמר כאן אוטומטית.')}</li>`}</ul>
  </div>`;
}

async function downloadGamePdf(btn) {
  const game = admin.archive.games.find((g) => g.id === btn.dataset.id);
  setBusy(btn, true, t('מכינים…'));
  try {
    const file = await api('/admin/games/pdf?id=' + encodeURIComponent(game.id), { admin: true, blob: true });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = `whos-whos-${new Date(game.endedAt).toLocaleDateString('en-CA')}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (err) {
    toast(err.message);
  }
  setBusy(btn, false);
}

async function mutate(fn, okMsg) {
  try {
    await fn();
    await refreshAdmin(true);
    if (okMsg) toast(okMsg);
  } catch (err) {
    if (err.status === 401) { setAdminCode(''); return renderAdminLogin(err.message); }
    toast(err.message);
  }
}

async function mutatePlaylists(fn, okMsg) {
  try {
    await fn();
    await loadPlaylistsTab();
    drawAdmin();
    if (okMsg) toast(okMsg);
  } catch (err) {
    if (err.status === 401) { setAdminCode(''); return renderAdminLogin(err.message); }
    toast(err.message);
  }
}

const unsavedNote = () => (admin.data.status === 'live' ? ` ${t('המשחק הזה לא הסתיים, ולכן הוא לא יישמר בארכיון.')}` : '');

async function adminClick(e) {
  if (handleSongResultClick(e)) return;
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const act = el.dataset.action;
  const name = el.dataset.name;
  if (act === 'tab') {
    admin.tab = el.dataset.tab; admin.editing = null; admin.openGame = null; admin.editingGame = null;
    if (admin.tab === 'playlists' && !admin.playlists) await loadPlaylistsTab();
    if (admin.tab === 'archive') await loadArchiveTab();
    drawAdmin();
  }
  else if (act === 'edit') { admin.editing = nk(name); drawAdmin(); const i = $('#edit-name') || $('#search-edit-url-1'); if (i) { i.focus(); i.select(); } }
  else if (act === 'cancel-edit') { admin.editing = null; drawAdmin(); }
  else if (act === 'signout') { setAdminCode(''); stopPoll(); renderAdminLogin(); }
  else if (act === 'copy') {
    const link = location.origin + location.pathname;
    try { await navigator.clipboard.writeText(link); toast(t('קישור השחקנים הועתק')); }
    catch { window.prompt(t('העתיקו את קישור השחקנים הזה:'), link); }
  }
  else if (act === 'delete') {
    if (await askConfirm({ title: t('להסיר את {0}?', name), body: t('הבחירות שלו/שלה יוסרו מהמשחק.'), ok: t('הסרה'), danger: true })) {
      mutate(() => api('/admin/entry/delete', { method: 'POST', admin: true, body: { name } }), t('הוסר'));
    }
  }
  else if (act === 'reset-guess') {
    if (await askConfirm({ title: t('לאפס את התשובות של {0}?', name), body: t('הם יוכלו להגיש שוב כל עוד החידון פעיל.'), ok: t('איפוס'), danger: true })) {
      mutate(() => api('/admin/reset-guess', { method: 'POST', admin: true, body: { name } }), t('התשובות אופסו'));
    }
  }
  else if (act === 'status') {
    const next = el.dataset.status;
    const d = admin.data;
    if (next === 'finished') {
      const missing = d.players.length - d.submissions.length;
      const ok = await askConfirm({
        title: t('לסיים את המשחק?'),
        body: missing > 0 ? t('{0} שחקנים עדיין לא הגישו תשובות. הם לא יראו ניקוד. כל השאר יראו את התוצאות שלהם מיד.', missing) : t('כולם יראו את התוצאות שלהם מיד.'),
        ok: t('סיום המשחק והצגת תוצאות'),
      });
      if (!ok) return;
    } else if (next === 'setup') {
      const ok = await askConfirm({ title: t('לאפס את המשחק?'), body: t('זה מוחק את כל השירים והתשובות. השחקנים יישארו, וכל אחד יבחר מחדש.') + unsavedNote(), ok: t('איפוס משחק'), danger: true });
      if (!ok) return;
    }
    mutate(() => api('/admin/status', { method: 'POST', admin: true, body: { status: next } }).then(() => { admin.tab = next === 'setup' ? 'players' : 'picks'; }));
  }
  else if (act === 'reopen-signup') {
    const sent = admin.data.submissions.length;
    const ok = await askConfirm({
      title: t('לפתוח את ההרשמה מחדש?'),
      body: t('החידון ייעצר ושחקנים נוספים יוכלו להצטרף. השחקנים והשירים יישארו.') + (sent ? ` ${t('תשובות שכבר הוגשו יימחקו: {0}.', sent)}` : ''),
      ok: t('פתיחת ההרשמה מחדש'),
      danger: sent > 0,
    });
    if (ok) mutate(() => api('/admin/status', { method: 'POST', admin: true, body: { status: 'setup', keepSongs: true } }).then(() => { admin.tab = 'players'; }), t('ההרשמה פתוחה'));
  }
  else if (act === 'default-lang') {
    if (!chosenLang) chooseLang(uiLang); // the host's own page shouldn't follow the default
    mutate(() => api('/admin/default-language', { method: 'POST', admin: true, body: { lang: el.dataset.value } }), t('שפת ברירת המחדל עודכנה'));
  }
  else if (act === 'songs-per-player') {
    const count = Number(el.dataset.value);
    if (count === admin.data.songsPerPlayer) return;
    const over = admin.data.players.filter((p) => p.songs.length > count).length;
    if (over && !(await askConfirm({ title: t('להוריד ל-{0} לכל שחקן?', count), body: t('שחקנים שכבר בחרו יותר מזה: {0}. השירים האחרונים שהם הוסיפו יימחקו.', over), ok: t('שינוי ומחיקת השירים'), danger: true }))) return;
    mutate(() => api('/admin/songs-per-player', { method: 'POST', admin: true, body: { count, dropExtra: over > 0 } }).then(() => { admin.editing = null; }), t('מספר השירים עודכן'));
  }
  else if (act === 'show-podium') { showPodium(admin.data); }
  else if (act === 'remove-all') {
    if (await askConfirm({ title: t('להסיר את כל השחקנים?'), body: t('זה מוחק את כל השחקנים, השירים והתשובות ומתחיל מאפס. אי אפשר לבטל את זה.') + unsavedNote(), ok: t('הסרת כולם'), danger: true })) {
      mutate(() => api('/admin/new-game', { method: 'POST', admin: true, body: {} }).then(() => { admin.tab = 'players'; admin.editing = null; }), t('כל השחקנים הוסרו'));
    }
  }
  else if (act === 'open-game') { admin.openGame = el.dataset.id; admin.editingGame = null; drawAdmin(); }
  else if (act === 'close-game') { admin.openGame = null; admin.editingGame = null; drawAdmin(); }
  else if (act === 'rename-game') { admin.editingGame = el.dataset.id; drawAdmin(); $('#game-name')?.focus(); }
  else if (act === 'cancel-game-rename') { admin.editingGame = null; drawAdmin(); }
  else if (act === 'game-pdf') { downloadGamePdf(el); }
  else if (act === 'refresh-playlist') {
    setBusy(el, true, t('מעדכנים…'));
    await mutate(() => api('/admin/games/playlist', { method: 'POST', admin: true, body: { id: el.dataset.id } }).then(() => { admin.playlists = null; }), t('הפלייליסט מוכן'));
    setBusy(el, false);
  }
  else if (act === 'current-playlist') {
    setBusy(el, true, t('מעדכנים…'));
    await mutate(() => api('/admin/game-playlist', { method: 'POST', admin: true })
      .then(() => { admin.playlists = null; admin.playlistError = ''; }, (err) => { admin.playlistError = err.raw ?? err.message; throw err; }), t('הפלייליסט מוכן'));
    setBusy(el, false);
    if (admin.playlistError && adminCode) drawAdmin();
  }
  else if (act === 'name-current') { admin.namingCurrent = true; drawAdmin(); $('#current-game-name')?.focus(); }
  else if (act === 'cancel-current-name') { admin.namingCurrent = false; drawAdmin(); }
  else if (act === 'toggle-songs') { admin.showSongs = !admin.showSongs; drawAdmin(); }
  else if (act === 'hide-answers') { admin.reveal = false; admin.editing = null; drawAdmin(); }
  else if (act === 'reveal-answers') {
    if (await askConfirm({ title: t('זהירות, ספוילר!'), body: t('זה יראה לכם מי בחר כל שיר. אם גם אתם משחקים, זה יהרוס לכם את הניחושים.'), ok: t('הצגת התשובות'), danger: true })) {
      admin.reveal = true; admin.editing = null; drawAdmin();
    }
  }
  else if (act === 'email-game') {
    setBusy(el, true, t('שולחים…'));
    await mutate(() => api('/admin/games/email', { method: 'POST', admin: true, body: { id: el.dataset.id } }), t('ה-PDF נשלח למייל'));
    setBusy(el, false);
  }
  else if (act === 'delete-game') {
    const id = el.dataset.id;
    if (await askConfirm({ title: t('למחוק את המשחק לתמיד?'), body: t('רשימת השירים והבוחרים תימחק מהארכיון, ואי אפשר לשחזר אותה. הפלייליסט בספוטיפיי לא יימחק.'), ok: t('מחיקה לתמיד'), danger: true })) {
      mutate(() => api('/admin/games/delete', { method: 'POST', admin: true, body: { id } }).then(() => { admin.openGame = null; }), t('המשחק נמחק'));
    }
  }
  else if (act === 'spotify-disconnect') {
    if (await askConfirm({ title: t('להתנתק מספוטיפיי?'), body: t('במשחקים הבאים לא ייווצר פלייליסט אוטומטית עד שתתחברו מחדש.'), ok: t('ניתוק'), danger: true })) {
      mutatePlaylists(() => api('/admin/spotify/disconnect', { method: 'POST', admin: true }), t('התנתקתם מספוטיפיי'));
    }
  }
  else if (act === 'copy-playlist') {
    const url = el.dataset.url;
    try { await navigator.clipboard.writeText(url); toast(t('קישור הפלייליסט הועתק')); }
    catch { window.prompt(t('העתיקו את קישור הפלייליסט:'), url); }
  }
  else if (act === 'rename-playlist') { admin.editingPlaylist = el.dataset.id; drawAdmin(); const i = $('#playlist-name'); if (i) i.focus(); }
  else if (act === 'cancel-playlist-edit') { admin.editingPlaylist = null; drawAdmin(); }
  else if (act === 'delete-playlist') {
    const id = el.dataset.id;
    if (await askConfirm({ title: t('למחוק את הפלייליסט?'), body: t('הוא יוסר מהיסטוריית הפלייליסטים, וגם מספוטיפיי אם עדיין מחוברים.'), ok: t('מחיקה'), danger: true })) {
      mutatePlaylists(() => api('/admin/playlists/delete', { method: 'POST', admin: true, body: { id } }), t('הפלייליסט נמחק'));
    }
  }
}

function adminSubmit(e) {
  const entryForm = e.target.closest('form[data-form="entry"]');
  const songForm = e.target.closest('form[data-form="song"]');
  let urls;
  if (entryForm || songForm) {
    e.preventDefault();
    try { urls = chosenLinks(e.target); } catch (err) { toast(err.message); return; }
  }
  if (entryForm) {
    const fd = new FormData(entryForm);
    const body = { name: fd.get('player-nick'), urls };
    if (fd.get('oldName')) {
      body.oldName = fd.get('oldName');
      // Current songs aren't shown while answers are hidden, so blank means "keep it".
      const old = admin.data.players.find((x) => x.name === body.oldName)?.songs ?? [];
      if (!admin.reveal) body.urls = urls.map((u, i) => u || old[i]?.url || '');
    }
    mutate(() => api('/admin/entry', { method: 'POST', admin: true, body }).then(() => { admin.editing = null; }), body.oldName ? t('נשמר') : t('השחקן נוסף'));
    return;
  }
  const nameForm = e.target.closest('form[data-form="current-name"]');
  if (nameForm) {
    e.preventDefault();
    const name = new FormData(nameForm).get('game-title');
    mutate(() => api('/admin/game-name', { method: 'POST', admin: true, body: { name } }).then(() => { admin.namingCurrent = false; }), t('שם המשחק עודכן'));
    return;
  }
  if (songForm) {
    const body = { name: new FormData(songForm).get('name'), urls };
    let playlistUpdated = true;
    mutate(() => api('/admin/entry/song', { method: 'POST', admin: true, body }).then((r) => { admin.editing = null; playlistUpdated = r.playlistUpdated; }))
      .then(() => { if (admin.editing === null) toast(playlistUpdated ? t('השיר הוחלף') : t('השיר הוחלף, אבל לא הצלחנו לעדכן את הפלייליסט בספוטיפיי')); });
    return;
  }
  const gameForm = e.target.closest('form[data-form="game-rename"]');
  if (gameForm) {
    e.preventDefault();
    const body = { id: gameForm.dataset.id, name: new FormData(gameForm).get('name') };
    mutate(() => api('/admin/games/rename', { method: 'POST', admin: true, body }).then(() => { admin.editingGame = null; }), t('שם המשחק עודכן'));
    return;
  }
  const playlistForm = e.target.closest('form[data-form="playlist-rename"]');
  if (playlistForm) {
    e.preventDefault();
    const id = playlistForm.dataset.id;
    const name = new FormData(playlistForm).get('name');
    mutatePlaylists(
      () => api('/admin/playlists/rename', { method: 'POST', admin: true, body: { id, name } }).then(() => { admin.editingPlaylist = null; }),
      t('שם הפלייליסט עודכן'),
    );
  }
}
