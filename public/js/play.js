// The players' pages: joining, choosing songs, the quiz and the results.

import { local } from './storage.js';
import { t } from './lang.js';
import { app, $, $$, esc, safeUrl, nk, toast, askConfirm, setBusy, showError } from './dom.js';
import { api, gameCode } from './api.js';
import { listenRowHtml, songLabel, playlistLinkHtml, songBoxesHtml, chosenLinks, handleSongSearchInput, handleSongResultClick } from './songs.js';
import { stopPoll, startPoll, setView, topbar, heroHtml, gameLabelHtml, updateGameLabel, langRowHtml, STATUS_TEXT, NICK_ATTRS } from './view.js';
import { renderNoGame } from './home.js';

export function renderHome() {
  current = null;
  const saved = local.get('wpt-name') || '';
  setView(`
    ${langRowHtml()}
    ${heroHtml()}
    <div style="margin-top:18px">${gameLabelHtml({})}</div>
    <form id="name-form" class="stack" style="margin-top:22px" autocomplete="off">
      <div>
        <label for="player-nick">${t('השם שלך')}</label>
        <input id="player-nick" ${NICK_ATTRS} maxlength="30" required value="${esc(saved)}" autocapitalize="words" dir="auto">
      </div>
      <button class="btn block" type="submit">${t('המשך')}</button>
      <p id="error" class="error" role="alert"></p>
    </form>
    <p class="small muted" style="margin-top:20px"><span class="pill" id="pill" hidden></span></p>
    <p class="small" style="margin-top:36px"><a class="muted" href="#admin">${t('כניסת מנחה')}</a></p>
  `);
  app.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]');
    setBusy(btn, true, t('בודק…'));
    try { await enterAs($('#player-nick').value); }
    catch (err) { setBusy(btn, false); showError(err.message); }
  };
  api('/status').then((s) => {
    const pill = $('#pill');
    if (pill) { pill.textContent = t(STATUS_TEXT[s.status] || ''); pill.hidden = false; updateGameLabel(s); }
  }).catch((err) => { if (err.status === 404 && !location.hash) renderNoGame(); });
}

async function enterAs(name) {
  const d = await api('/login', { method: 'POST', body: { name } });
  local.set('wpt-name', d.name);
  show(d);
}

export let current = null; // last login payload

export function show(d) {
  stopPoll();
  current = d;
  if (d.status === 'setup') renderSetup(d);
  else if (d.status === 'live') (d.submitted ? renderWaiting(d) : renderQuiz(d));
  else renderFinished(d);
  const sig = (x) => [x.status, x.submitted, x.registered, x.songsPerPlayer, ...(x.mySongs || []).map((s) => s.url), x.playlist?.url, ...(x.songs || []).map((s) => s.url)].join('|');
  startPoll(async () => {
    const next = await api('/login', { method: 'POST', body: { name: d.name } });
    if (sig(next) !== sig(current)) {
      // The host swapped a song mid-quiz: refresh without losing the player's place.
      const swapped = next.status === 'live' && current.status === 'live' && next.submitted === current.submitted;
      const scrollY = window.scrollY;
      show(next);
      if (swapped) window.scrollTo(0, scrollY);
    }
    else if (next.status === 'setup') { current = next; updateChips(next.players); }
    updateGameLabel(next);
  }, 5000);
}

function goHome() { stopPoll(); current = null; if (location.hash) location.hash = ''; else renderHome(); }

/* ---------- player: setup ---------- */
const chipsHtml = (players) => players.length
  ? players.map((p) => `<li>${esc(p)}</li>`).join('')
  : `<li class="muted">${t('אף אחד עדיין')}</li>`;
function updateChips(players) { const el = $('#chips'); if (el) el.innerHTML = chipsHtml(players); }

function renderSetup(d) {
  const n = d.songsPerPlayer;
  const many = n > 1;
  const mine = d.mySongs;
  const complete = mine.length >= n;
  const heading = complete ? t('נרשמת, {0}', esc(d.name))
    : mine.length ? t('היי {0}, בחרתם {1} מתוך {2} שירים', esc(d.name), mine.length, n)
    : d.registered ? (many ? t('היי {0}, נשאר רק להוסיף שירים', esc(d.name)) : t('היי {0}, נשאר רק להוסיף שיר', esc(d.name)))
    : many ? t('היי {0}, הוסיפו את השירים שלכם', esc(d.name)) : t('היי {0}, הוסיפו את השיר שלכם', esc(d.name));
  const songText = (s) => (s.title ? esc(songLabel(s))
    : `<a dir="ltr" href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.url)}</a>`);
  const intro = mine.length
    ? (many ? `<div><p>${t('השירים שלך:')}</p><ul>${mine.map((s) => `<li>${songText(s)}</li>`).join('')}</ul></div>` : `<p>${t('השיר שלך:')} ${songText(mine[0])}</p>`)
    : `<p class="muted">${d.registered
      ? (many ? t('המנחה כבר רשם אתכם למשחק. בחרו {0} שירים שהאחרים אולי לא ינחשו ששייכים לכם, וחפשו אותם לפי שם.', n) : t('המנחה כבר רשם אתכם למשחק. בחרו שיר שהאחרים אולי לא ינחשו ששייך לכם, וחפשו אותו לפי שם.'))
      : (many ? t('בחרו {0} שירים שהאחרים אולי לא ינחשו ששייכים לכם, וחפשו אותם לפי שם.', n) : t('בחרו שיר שהאחרים אולי לא ינחשו ששייך לכם, וחפשו אותו לפי שם.'))}</p>`;
  const boxes = Array.from({ length: n }, (_, i) => ({ label: many ? t('שיר {0}', i + 1) : t('חיפוש שיר בספוטיפיי'), song: mine[i] }));
  setView(`
    ${topbar(d.name)}${gameLabelHtml(d)}
    <div class="stack">
      <h2>${heading}</h2>
      ${intro}
      <form id="song-form" class="stack" autocomplete="off">
        ${songBoxesHtml('url', boxes, !many && !complete)}
        <button class="btn block" type="submit">${many ? (complete ? t('עדכון השירים שלי') : t('שמירת השירים שלי')) : complete ? t('עדכון השיר שלי') : t('שמירת השיר שלי')}</button>
        <p id="error" class="error" role="alert"></p>
      </form>
      <div>
        <h3>${t('מי כבר הצטרף')}</h3>
        <ul class="chips" id="chips">${chipsHtml(d.players)}</ul>
      </div>
      <p class="small muted">${t('המנחה מתחיל את החידון ברגע שכולם הצטרפו. הדף הזה מתעדכן לבד.')}</p>
    </div>
  `, { title: many ? t('הוספת השירים שלך') : t('הוספת השיר שלך') });
  wireHome();
  app.oninput = handleSongSearchInput;
  app.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]');
    try {
      const urls = chosenLinks(e.target);
      const left = urls.filter((u) => !u).length;
      setBusy(btn, true, t('שומר…'));
      await api('/join', { method: 'POST', body: { name: d.name, urls } });
      await enterAs(d.name);
      toast(!many ? t('השיר נשמר') : left ? t('נשמר. נשאר לבחור עוד {0}.', left) : t('השירים נשמרו'));
    } catch (err) { setBusy(btn, false); showError(err.message); }
  };
}

function wireHome() {
  app.onclick = (e) => {
    if (handleSongResultClick(e)) return;
    if (e.target.closest('[data-action="home"]')) { e.preventDefault(); goHome(); }
  };
}

/* ---------- player: quiz ---------- */
function renderQuiz(d) {
  const draftKey = `wpt-draft:${gameCode}:${nk(d.name)}`;
  const validNames = new Set(d.players);
  const validIds = new Set(d.songs.map((s) => s.id));
  let draft = {};
  try {
    const raw = JSON.parse(local.get(draftKey) || '{}');
    for (const [id, nm] of Object.entries(raw)) if (validIds.has(id) && validNames.has(nm)) draft[id] = nm;
  } catch { draft = {}; }
  const mySongs = new Set(d.mySongIds);
  const needed = d.songs.length - mySongs.size;
  const perPlayer = d.songsPerPlayer;

  const rows = d.songs.map((s) => {
    const mine = mySongs.has(s.id);
    const label = songLabel(s);
    if (mine) {
      return `<li class="track mine"><span class="n">${s.n}</span><div class="body">${listenRowHtml(s)}<p class="mine-note">${t('בחרת בשיר הזה. דלגו עליו.')}</p></div></li>`;
    }
    const opts = d.players.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
    return `<li class="track" data-id="${esc(s.id)}"><span class="n">${s.n}</span><div class="body">${listenRowHtml(s)}
      <div><label for="sel-${esc(s.id)}" class="small">${t('מי בחר את {0}?', esc(label))}</label>
      <select id="sel-${esc(s.id)}" data-song="${esc(s.id)}"><option value="">${t('בחרו אדם')}</option>${opts}</select></div></div></li>`;
  }).join('');

  setView(`
    ${topbar(d.name)}${gameLabelHtml(d)}
    ${playlistLinkHtml(d.playlist)}
    <h2>${t('התאימו כל שיר')}</h2>
    <p class="muted" style="margin-top:8px">${perPlayer > 1
      ? t('הקישו ▶ כדי לשמוע קטע מכל שיר, ואז בחרו מי בחר אותו. כל אדם בחר {0} שירים, הסדר ביניהם לא משנה, והשירים שלכם כבר סומנו.', perPlayer)
      : t('הקישו ▶ כדי לשמוע קטע מכל שיר, ואז בחרו מי בחר אותו. כל אדם מותאם לשיר אחד בלבד, והשיר שלכם כבר סומן.')}</p>
    <ol class="tracklist">${rows}</ol>
    <div class="submitbar">
      <div class="small">${t('{0} מתוך {1} הותאמו', '<strong id="count">0</strong>', needed)}</div>
      <div class="progress" aria-hidden="true"><span id="bar"></span></div>
      <button id="submit" class="btn block" disabled>${t('נעילת התשובות שלי')}</button>
      <p id="error" class="error" role="alert"></p>
    </div>
  `, { title: t('התאמת השירים'), wide: false });
  wireHome();

  const songLabels = Object.fromEntries(d.songs.map((s) => [s.id, songLabel(s)]));
  function refresh() {
    $$('select[data-song]').forEach((sel) => {
      const id = sel.dataset.song;
      $$('option', sel).forEach((o) => {
        if (!o.value) return;
        const usedOn = Object.keys(draft).filter((sid) => draft[sid] === o.value && sid !== id);
        o.textContent = usedOn.length ? `${o.value} (${usedOn.map((sid) => songLabels[sid]).join(', ')})` : o.value;
        // With one song each, choosing a used name moves it here. With more it
        // would be unclear which one to move, so that person is full.
        o.disabled = perPlayer > 1 && usedOn.length >= perPlayer;
      });
      sel.value = draft[id] || '';
      sel.closest('.track').classList.toggle('done', !!draft[id]);
    });
    const n = Object.keys(draft).length;
    $('#count').textContent = n;
    $('#bar').style.width = (needed ? (n / needed) * 100 : 0) + '%';
    $('#submit').disabled = n < needed;
  }
  app.onchange = (e) => {
    const sel = e.target.closest('select[data-song]');
    if (!sel) return;
    const id = sel.dataset.song;
    if (sel.value) {
      if (perPlayer === 1) for (const other of Object.keys(draft)) if (draft[other] === sel.value) delete draft[other];
      draft[id] = sel.value;
    } else delete draft[id];
    local.set(draftKey, JSON.stringify(draft));
    refresh();
  };
  $('#submit').addEventListener('click', async () => {
    const ok = await askConfirm({
      title: t('לנעול את התשובות שלכם?'),
      body: t('לא תוכלו לשנות אותן אחרי זה. התוצאות יופיעו כשהמנחה יסיים את המשחק.'),
      ok: t('נעילת התשובות'),
    });
    if (!ok) return;
    const btn = $('#submit');
    setBusy(btn, true, t('שולח…'));
    try {
      await api('/submit', { method: 'POST', body: { name: d.name, guesses: draft } });
      local.del(draftKey);
      app.onchange = null;
      await enterAs(d.name);
    } catch (err) { setBusy(btn, false); showError(err.message); }
  });
  refresh();
}

/* ---------- player: waiting + results ---------- */
function renderWaiting(d) {
  setView(`
    ${topbar(d.name)}${gameLabelHtml(d)}
    <div class="stack">
      ${playlistLinkHtml(d.playlist)}
      <h2>${t('התשובות ננעלו')}</h2>
      <p>${t('יפה מאוד, {0}. הניקוד והתשובות הנכונות יופיעו כאן ברגע שהמנחה יסיים את המשחק.', esc(d.name))}</p>
      <p class="small muted">${t('השאירו את הדף הזה פתוח. הוא מתעדכן לבד.')}</p>
    </div>
  `, { title: t('התשובות ננעלו') });
  wireHome();
}

function leaderboardHtml(rows, myName) {
  let rank = 0;
  const items = rows.map((r) => {
    const mine = nk(r.name) === nk(myName);
    if (r.submitted) rank += 1;
    const scoreText = r.submitted ? `${r.score} / ${r.total}` : t('עדיין לא הגיש/ה');
    return `<li class="lb-row${mine ? ' mine' : ''}${r.submitted ? '' : ' waiting'}">
      <span class="lb-rank">${r.submitted ? rank : ''}</span>
      <span class="lb-name">${esc(r.name)}</span>
      <span class="lb-score">${scoreText}</span>
    </li>`;
  }).join('');
  return `<div class="stack"><h3>${t('טבלת התוצאות')}</h3><ol class="leaderboard">${items}</ol></div>`;
}

function renderFinished(d) {
  const board = leaderboardHtml(d.leaderboard, d.name);
  if (!d.submitted) {
    setView(`
      ${topbar(d.name)}${gameLabelHtml(d)}
      <div class="stack">
        ${playlistLinkHtml(d.playlist)}
        <h2>${t('המשחק הסתיים')}</h2>
        <p>${t('לא נעלתם תשובות בסבב הזה, אז אין ניקוד להציג לכם. הנה איך כולם הסתדרו:')}</p>
        ${board}
      </div>
    `, { title: t('המשחק נגמר') });
    wireHome();
    return;
  }
  const line = d.score === d.total ? t('כל התשובות נכונות. חשוד כמה שאתם טובים.')
    : d.score === 0 ? t('אף תשובה לא נכונה. החברים שלכם מסתוריים.')
    : d.score >= d.total / 2 ? t('אוזן מוצקה לטעם של החברים שלכם.')
    : t('יש עוד מקום להכיר את החברים שלכם טוב יותר.');
  const rows = d.review.map((r) => {
    let cls, verdict;
    if (r.own) { cls = 'own'; verdict = t('<strong>שלכם.</strong> בחרתם בשיר הזה.'); }
    else if (r.correct) { cls = 'good'; verdict = t('<strong>נכון.</strong> {0} בחר/ה בו.', esc(r.answer)); }
    else { cls = 'bad'; verdict = t('<strong>לא בדיוק.</strong> אמרתם {0}. זה היה {1}.', esc(r.guess), esc(r.answer)); }
    return `<li class="res ${cls}"><span class="n">${r.n}</span><div>${listenRowHtml(r)}<p class="verdict">${verdict}</p></div></li>`;
  }).join('');
  setView(`
    ${topbar(d.name)}${gameLabelHtml(d)}
    ${playlistLinkHtml(d.playlist)}
    <h2>${t('הניקוד שלכם')}</h2>
    <div class="score">${d.score}<small> / ${d.total}</small></div>
    <p>${esc(line)}</p>
    ${board}
    <ol class="results">${rows}</ol>
  `, { title: t('ניקוד: {0}', `${d.score}/${d.total}`) });
  wireHome();
}
