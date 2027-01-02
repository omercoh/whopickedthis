// The host's podium: the top three, revealed one at a time.

import { t } from './lang.js';
import { $, esc, byName } from './dom.js';

let podiumEl = null;
let podiumStep = 0;
let podiumTotal = 0;

function topScores(d) {
  return [...d.submissions].sort((a, b) => b.score - a.score || byName(a, b)).slice(0, 3);
}

export function showPodium(d) {
  const top = topScores(d);
  if (!top.length) return;
  closePodium();
  podiumStep = 0;
  podiumTotal = top.length;
  const cols = top.map((row, i) => {
    const place = i + 1;
    return `<div class="podium-col" data-place="${place}">
      <div class="podium-card">
        <span class="podium-crown">${place === 1 ? '👑' : ''}</span>
        <span class="podium-name">${esc(row.name)}</span>
        <span class="podium-score">${row.score} / ${row.total}</span>
      </div>
      <div class="podium-block"><span class="podium-num">${place}</span></div>
    </div>`;
  }).join('');
  const el = document.createElement('div');
  el.className = 'podium-overlay';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', t('פודיום התוצאות'));
  el.innerHTML = `
    <button class="podium-close" type="button" aria-label="${t('סגירה')}">✕</button>
    <h2 class="podium-title">${t('🏆 מקומות הבית')}</h2>
    <div class="podium-stage">${cols}</div>
    <p class="podium-hint">${t('הקישו בכל מקום כדי להמשיך')}</p>
  `;
  document.body.appendChild(el);
  document.body.style.overflow = 'hidden';
  podiumEl = el;
  $('.podium-close', el).addEventListener('click', (e) => { e.stopPropagation(); closePodium(); });
  el.addEventListener('click', () => advancePodium());
  document.addEventListener('keydown', podiumKeydown);
}

function podiumKeydown(e) {
  if (e.key === 'Escape') closePodium();
}

function advancePodium() {
  if (!podiumEl) return;
  if (podiumStep >= podiumTotal) { closePodium(); return; }
  podiumStep += 1;
  const place = podiumTotal - podiumStep + 1; // reveal 3rd, then 2nd, then 1st
  const col = podiumEl.querySelector(`.podium-col[data-place="${place}"]`);
  col?.classList.add('revealed');
  if (place === 1) burstConfetti(podiumEl);
  const hint = $('.podium-hint', podiumEl);
  if (hint) hint.textContent = podiumStep >= podiumTotal ? t('הקישו כדי לסגור') : t('הקישו בכל מקום כדי להמשיך');
}

function burstConfetti(el) {
  const colors = ['#FFD23F', '#3B3AF0', '#0B7F57', '#C81F47', '#FFFFFF'];
  for (let i = 0; i < 60; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = Math.random() * 100 + '%';
    piece.style.background = colors[Math.floor(Math.random() * colors.length)];
    piece.style.animationDuration = (2.2 + Math.random() * 1.6) + 's';
    piece.style.animationDelay = (Math.random() * .4) + 's';
    el.appendChild(piece);
    piece.addEventListener('animationend', () => piece.remove());
  }
}

export function closePodium() {
  document.removeEventListener('keydown', podiumKeydown);
  document.body.style.overflow = '';
  podiumEl?.remove();
  podiumEl = null;
}
