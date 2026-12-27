// Reading track ids out of Spotify links, including the short ones that
// Spotify's apps share (spotify.link/…), which have to be opened to see
// where they lead.

import { fetchWithTimeout } from './http.mjs';

const hostIs = (host, domain) => host === domain || host.endsWith('.' + domain);
const SHORT_HOSTS = ['spotify.link', 'spoti.fi', 'spotify.app.link'];
const MAX_HOPS = 5;

// Short links redirect a desktop browser to the song; a phone may get an
// "open the app" page instead.
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  accept: 'text/html',
};

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
export const isShortLink = (url) => SHORT_HOSTS.some((d) => hostIs(hostOf(url), d));
export const isSpotifyLink = (url) => isShortLink(url) || hostIs(hostOf(url), 'spotify.com');

// Matches a track ID out of any open.spotify.com track URL, including
// localized paths like /intl-en/track/<id>.
export function extractTrackId(url) {
  const m = String(url ?? '').match(/\/track\/([a-zA-Z0-9]+)/);
  return m ? m[1] : null;
}

// Some short links carry their target inside a parameter or the page's HTML.
function trackIdInText(text) {
  const plain = String(text ?? '').replace(/%3A/gi, ':').replace(/%2F/gi, '/').replace(/\\\//g, '/');
  return plain.match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([a-zA-Z0-9]+)/i)?.[1] ?? null;
}

// Follows a short link to its song and returns the track id, or null if it
// leads elsewhere or can't be opened. Only ever visits Spotify's own hosts.
export async function resolveShortLink(link) {
  let url = link;
  try {
    for (let hop = 0; hop < MAX_HOPS && isShortLink(url); hop++) {
      const res = await fetchWithTimeout(url, { headers: HEADERS, redirect: 'manual' }, 3000);
      const location = res.headers.get('location');
      if (!location) return trackIdInText(await res.text());
      const id = trackIdInText(location);
      if (id) return id;
      const next = new URL(location, url);
      if (next.protocol !== 'https:') next.protocol = 'https:';
      url = next.href;
    }
  } catch (err) {
    console.warn('opening a short link failed', link, err?.message || err);
  }
  return null;
}
