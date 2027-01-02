// Talking to the server.

import { session } from './storage.js';
import { t, serverText } from './lang.js';

// The game this page is about, from its address: /g/<code>. Null on the site's own pages.
export const gameCode = location.pathname.match(/^\/g\/([^/]+)/)?.[1].toLowerCase() ?? null;

export let adminCode = session.get('wpt-admin') || '';
export function setAdminCode(code) {
  adminCode = code;
  if (code) session.set('wpt-admin', code);
  else session.del('wpt-admin');
}

export async function api(path, { method = 'GET', body, admin = false, blob = false } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (admin) headers['x-admin-code'] = adminCode;
  let res;
  try {
    res = await fetch((gameCode ? `/api/g/${gameCode}` : '/api') + path, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined }); // the server refuses a POST without a body
  } catch {
    throw Object.assign(new Error(t('אי אפשר להתחבר למשחק. בדקו את החיבור לאינטרנט ונסו שוב.')), { status: 0 });
  }
  if (blob && res.ok) return res.blob();
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  if (!res.ok) {
    const raw = data?.error || 'משהו השתבש. נסו שוב.';
    throw Object.assign(new Error(serverText(raw)), { raw, status: res.status });
  }
  return data;
}
