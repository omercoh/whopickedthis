// Showing songs and playlists, and the boxes for choosing songs.

import { uiLang, t } from './lang.js';
import { $, $$, esc, safeUrl } from './dom.js';
import { api } from './api.js';

const PLATFORM = { spotify: 'Spotify', youtube: 'YouTube' };
// New songs are always from Spotify, but older games can hold YouTube links.
// The id that Spotify's or YouTube's embedded player needs, or null when the
// link doesn't name a song (such as a shortened link).
function embedId(s) {
  let u;
  try { u = new URL(s.url); } catch { return null; }
  const id = s.platform === 'spotify' ? u.pathname.match(/\/track\/([^/]+)/)?.[1]
    : s.platform === 'youtube' ? (u.hostname.endsWith('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1])
    : null;
  return /^[\w-]+$/.test(id || '') ? id : null;
}
// The song's title, which opens it in its app, and a round button that plays
// part of it on this page.
export function listenRowHtml(s) {
  const site = PLATFORM[s.platform] || t('רשת');
  const link = `href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer"`;
  const id = embedId(s);
  const thumb = s.image ? `<img class="thumb" src="${esc(safeUrl(s.image))}" alt="" loading="lazy" onerror="this.remove()">` : '';
  const button = id
    ? `<button class="listen" type="button" data-play="${esc(id)}" data-platform="${esc(s.platform)}" aria-label="${esc(t('האזנה: {0}', songLabel(s)))}"></button>`
    : `<a class="listen" ${link} aria-label="${esc(t('האזנה ב-{0}', site))}"></a>`;
  return `<div class="song-title-row">${thumb}<p class="song-title"><a class="song-link" ${link} title="${esc(t('פתיחה ב-{0}', site))}">${esc(songLabel(s))}</a></p>${button}</div>`;
}
export const songLabel = (s) => (s.artist && s.title ? `${s.artist} - ${s.title}` : s.title || t('שיר מס׳ {0}', s.n));
export const songTitleHtml = (s) => {
  const thumb = s.image ? `<img class="thumb" src="${esc(safeUrl(s.image))}" alt="" loading="lazy" onerror="this.remove()">` : '';
  return `<div class="song-title-row">${thumb}<p class="song-title">${esc(songLabel(s))}</p></div>`;
};

// A playlist's title starts in the language it was created in; pages in the other one show just the game's name.
export const playlistName = (p) => p.name.replace(uiLang === 'en' ? /^(של מי של מי\?|מי בחר את זה) — / : /^(Who's who's\?|Who picked this\?) — /, '');
export const playlistLinkHtml = (playlist) => playlist
  ? `<a class="playlist-link" href="${esc(safeUrl(playlist.url))}" target="_blank" rel="noopener noreferrer">${t('פלייליסט המשחק בספוטיפיי: {0}', esc(playlistName(playlist)))}</a>`
  : '';

/* ---------- song search (Spotify) ---------- */
// Boxes for choosing songs. Typing searches Spotify, and picking a result
// fills in the link input, which is also there (inside a <details>) for
// pasting a link by hand. Each box is { label, song }; song may be missing.
export function songBoxesHtml(id, boxes, openLink = false) {
  return `<div class="song-boxes">${boxes.map(({ label, song }, i) => {
    const urlId = `${id}-${i + 1}`;
    const text = song?.title ? songLabel(song) : '';
    return `<div class="song-picker">
      <label for="search-${urlId}">${label}</label>
      <input id="search-${urlId}" class="song-search-input" type="text" autocomplete="off"
        placeholder="${t('הקלידו שם שיר או אמן…')}" value="${esc(text)}">
      <ul class="song-search-results" hidden></ul>
      <details class="song-link-fallback" ${openLink ? 'open' : ''}>
        <summary>${t('או הדביקו קישור לשיר מ-Spotify')}</summary>
        <input id="${urlId}" name="url" type="url" inputmode="url" placeholder="https://open.spotify.com/track/…" value="${esc(song?.url)}" autocapitalize="none" dir="ltr">
      </details>
    </div>`;
  }).join('')}</div>`;
}

// The chosen links, in order, with '' for an empty box. Refuses when someone
// typed a search and didn't choose a result, which would silently be lost.
export function chosenLinks(form) {
  return $$('.song-picker', form).map((picker) => {
    const search = $('.song-search-input', picker);
    const url = $('input[name=url]', picker);
    if (search.value.trim() && search.value !== search.defaultValue && url.value === url.defaultValue) {
      search.focus();
      throw new Error(t('חיפשתם שיר בלי לבחור אותו. בחרו שיר מהתוצאות, או הדביקו קישור.'));
    }
    return url.value.trim();
  });
}

function renderSongResults(list, results) {
  if (!results.length) {
    list.innerHTML = `<li class="muted small">${t('לא נמצאו שירים. אפשר להדביק קישור ידנית.')}</li>`;
    list.hidden = false;
    return;
  }
  list.innerHTML = results.map((r) => {
    const label = r.artist ? `${r.artist} - ${r.title}` : r.title;
    const thumb = r.image
      ? `<img src="${esc(safeUrl(r.image))}" alt="" loading="lazy">`
      : '<span class="song-result-noimg" aria-hidden="true"></span>';
    return `<li><button type="button" class="song-result" data-url="${esc(r.url)}" data-label="${esc(label)}">${thumb}<span>${esc(label)}</span></button></li>`;
  }).join('');
  list.hidden = false;
}

export function handleSongSearchInput(e) {
  const input = e.target.closest('.song-search-input');
  if (!input) return false;
  const list = $('.song-search-results', input.closest('.song-picker'));
  clearTimeout(input._searchTimer);
  const q = input.value.trim();
  if (q.length < 2) { list.hidden = true; list.innerHTML = ''; return true; }
  input._searchTimer = setTimeout(async () => {
    const seq = (input._searchSeq = (input._searchSeq || 0) + 1);
    list.innerHTML = `<li class="muted small">${t('מחפש…')}</li>`;
    list.hidden = false;
    try {
      const { results } = await api('/search-songs?q=' + encodeURIComponent(q));
      if (input._searchSeq === seq) renderSongResults(list, results);
    } catch {
      if (input._searchSeq === seq) {
        list.innerHTML = `<li class="muted small">${t('החיפוש לא הצליח. אפשר להדביק קישור ידנית.')}</li>`;
        list.hidden = false;
      }
    }
  }, 300);
  return true;
}

export function handleSongResultClick(e) {
  const btn = e.target.closest('.song-result');
  if (!btn) return false;
  e.preventDefault();
  const picker = btn.closest('.song-picker');
  const urlInput = $('input[name=url]', picker);
  const searchInput = $('.song-search-input', picker);
  const list = $('.song-search-results', picker);
  // defaultValue too: chosenLinks() uses it to spot a later search without a choice
  urlInput.value = urlInput.defaultValue = btn.dataset.url;
  searchInput.value = searchInput.defaultValue = btn.dataset.label;
  list.hidden = true;
  list.innerHTML = '';
  return true;
}
