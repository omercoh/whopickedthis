// Drawing a page and keeping it up to date, and the parts pages share.

import { uiLang, t, FLAG_CANADA, FLAG_ISRAEL } from './lang.js';
import { app, $, esc } from './dom.js';
import { syncPlayer } from './listen.js';

let pollTimer = null;
export function stopPoll() { clearInterval(pollTimer); pollTimer = null; }
export function startPoll(fn, ms) {
  stopPoll();
  pollTimer = setInterval(() => { if (!document.hidden) fn().catch(() => {}); }, ms);
}

export function setView(html, { wide = false, title = t('של מי של מי?') } = {}) {
  app.className = 'wrap' + (wide ? ' wide' : '');
  app.onclick = null;
  app.onsubmit = null;
  app.onchange = null;
  app.oninput = null;
  app.innerHTML = html;
  syncPlayer();
  document.title = title;
  window.scrollTo(0, 0);
}

export const topbar = (name) => `${langRowHtml()}
  <div class="bar">
    <a class="brand" href="#" data-action="home">${t('של מי של מי?')}</a>
    ${name ? `<span class="small muted">${t('משחקים בתור {0}', `<strong>${esc(name)}</strong>`)} · <button class="linkbtn" data-action="home">${t('החלפה')}</button></span>` : ''}
  </div>`;

export const heroHtml = () => `<section class="hero">
  <div class="disc" aria-hidden="true"></div>
  <h1>${t('של מי של מי?')}</h1>
  <p>${t('כולם בחרו שירים בסתר. תשמעו את כולם, ואז תתאימו כל שיר לאדם שבחר אותו.')}</p>
</section>`;

// Shown on every player page; kept up to date by the page's polling.
export const gameLabelHtml = (d) => `<p class="game-label" id="game-label" ${d.gameName ? '' : 'hidden'}>${esc(d.gameName)}</p>`;
export function updateGameLabel(d) {
  const el = $('#game-label');
  if (el) { el.textContent = d.gameName || ''; el.hidden = !d.gameName; }
}

export function langRowHtml() {
  const to = uiLang === 'en' ? 'he' : 'en';
  const [flag, label] = to === 'en' ? [FLAG_CANADA, 'English'] : [FLAG_ISRAEL, 'עברית'];
  return `<div class="lang-row"><button class="lang-btn" type="button" data-lang="${to}" lang="${to}">${flag}<span>${label}</span></button></div>`;
}

export const STATUS_TEXT = { setup: 'אוספים שירים', live: 'החידון פעיל', finished: 'התוצאות התקבלו' };

// Chrome offers saved credit cards on a lone field called "name", and ignores
// autocomplete="off" when it does. A distinct name plus "nickname" avoids that.
export const NICK_ATTRS = 'name="player-nick" autocomplete="nickname"';
