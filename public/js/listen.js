// Playing songs on the page.

import { t } from './lang.js';
import { app, $, $$ } from './dom.js';

// Plays part of a song in Spotify's or YouTube's own player, below the
// list of songs. One at a time, so songs never overlap.
const START_AT = 0.4; // how far into the song to start
const middleOf = (seconds) => (seconds > 60 ? Math.floor(seconds * START_AT) : 0); // short previews play as they are

const scripts = {};
// Loads a player's script once. Each one announces itself through a global callback.
function playerScript(src, callback) {
  scripts[src] ??= new Promise((resolve, reject) => {
    window[callback] = resolve;
    const el = document.createElement('script');
    el.src = src;
    el.onerror = () => { delete scripts[src]; el.remove(); reject(new Error('player blocked')); };
    document.head.append(el);
  });
  return scripts[src];
}
const spotifyScript = () => playerScript('https://open.spotify.com/embed/iframe-api/v1', 'onSpotifyIframeApiReady');
const youtubeScript = () => playerScript('https://www.youtube.com/iframe_api', 'onYouTubeIframeAPIReady').then(() => window.YT);

// Both return { toggle } and report every change through onState(isPlaying).
async function openSpotify(slot, id, onState, isCurrent) {
  const api = await spotifyScript();
  if (!isCurrent()) return null;
  return new Promise((resolve) => {
    api.createController(slot, { uri: `spotify:track:${id}`, width: '100%', height: 80 }, (c) => {
      let moved = false;
      c.addListener('ready', () => { if (isCurrent()) c.play(); });
      c.addListener('playback_update', ({ data }) => {
        if (!isCurrent()) return;
        if (!moved && !data.isPaused && data.duration > 0) {
          moved = true;
          const at = middleOf(data.duration / 1000);
          if (at) c.seek(at);
        }
        onState(!data.isPaused);
      });
      resolve({ toggle: () => c.togglePlay() });
    });
  });
}
async function openYoutube(slot, id, onState, isCurrent) {
  const YT = await youtubeScript();
  if (!isCurrent()) return null;
  let moved = false;
  let playing = false;
  const player = new YT.Player(slot, {
    host: 'https://www.youtube-nocookie.com',
    videoId: id,
    width: '100%',
    height: '100%',
    playerVars: { playsinline: 1, autoplay: 1 },
    events: {
      onReady: () => { if (isCurrent()) player.playVideo(); },
      onStateChange: ({ data }) => {
        if (!isCurrent()) return;
        if (data === YT.PlayerState.PLAYING && !moved) {
          moved = true;
          const at = middleOf(player.getDuration());
          if (at) player.seekTo(at, true);
        }
        if (data === YT.PlayerState.BUFFERING) return;
        playing = data === YT.PlayerState.PLAYING;
        onState(playing);
      },
    },
  });
  return { toggle: () => (playing ? player.pauseVideo() : player.playVideo()) };
}

const playerBar = $('#player');
let nowPlaying = null; // { id, control, state: 'loading' | 'playing' | 'paused' }

// Marks the playing song's button. A redrawn page keeps the music going; a
// page without songs closes the player.
export function syncPlayer() {
  const buttons = $$('[data-play]', app);
  if (nowPlaying && !buttons.length) stopPlayer();
  buttons.forEach((btn) => {
    const state = btn.dataset.play === nowPlaying?.id ? nowPlaying.state : '';
    btn.classList.toggle('playing', state === 'playing');
    btn.classList.toggle('loading', state === 'loading');
  });
  $('.player-close', playerBar).setAttribute('aria-label', t('סגירת הנגן'));
}
function stopPlayer() {
  nowPlaying = null;
  $('.player-frame', playerBar).replaceChildren();
  playerBar.hidden = true;
  syncPlayer();
}
$('.player-close', playerBar).addEventListener('click', stopPlayer);

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-play]');
  if (!btn) return;
  const { play: id, platform } = btn.dataset;
  if (nowPlaying?.id === id) { nowPlaying.control?.toggle(); return; }
  const mine = nowPlaying = { id, control: null, state: 'loading' };
  const isCurrent = () => nowPlaying === mine;
  const setState = (state) => { if (isCurrent()) { mine.state = state; syncPlayer(); } };
  const slot = document.createElement('div');
  const frameBox = $('.player-frame', playerBar);
  frameBox.className = `player-frame ${platform}`;
  frameBox.replaceChildren(slot); // removing the previous song's player stops it
  playerBar.hidden = false;
  syncPlayer();
  // A browser may refuse to start by itself. Then the player's own button does
  // it, so bring the player into view.
  const needsTap = () => { setState('paused'); playerBar.scrollIntoView({ behavior: 'smooth', block: 'end' }); };
  setTimeout(() => { if (isCurrent() && mine.state === 'loading') needsTap(); }, 6000);
  const onState = (playing) => setState(playing ? 'playing' : 'paused');
  try {
    mine.control = await (platform === 'spotify' ? openSpotify : openYoutube)(slot, id, onState, isCurrent);
  } catch {
    // The script was blocked: show the plain player instead.
    if (!isCurrent()) return;
    needsTap();
    const frame = document.createElement('iframe');
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.src = platform === 'spotify' ? `https://open.spotify.com/embed/track/${id}` : `https://www.youtube-nocookie.com/embed/${id}?playsinline=1`;
    slot.replaceWith(frame);
  }
});
