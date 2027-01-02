// Small helpers for building the page, and its messages and dialogs.

import { t } from './lang.js';

export const app = document.getElementById('app');
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
export const nk = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

export function askConfirm({ title, body, ok = t('אישור'), danger = false }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(body)}</p>
      <div class="row"><button class="btn ghost" value="no">${t('ביטול')}</button>
      <button class="btn ${danger ? 'danger' : ''}" value="yes">${esc(ok)}</button></div></form>`;
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'yes'); dlg.remove(); });
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

export function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.textContent; btn.textContent = label || t('עובד…'); btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}

export const showError = (msg) => { const e = $('#error'); if (e) e.textContent = msg; else toast(msg); };
