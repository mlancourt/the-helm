/**
 * Spoken messages — the shell's play control (vault Spoken-Messages-Spec Part 3, SM2/SM14/SM15).
 *
 * Any tile whose payload carries `data.spoken` and whose status is `ok` gets one
 * play control: on its card's title line (tileCard) and at the top of its sheet
 * with the script's text under it (openPanel). The shell owns it, so no tile
 * module knows it exists and a new message needs no page change.
 *
 * One Audio per slot, made on the first tap and held here by slot and hash, so a
 * feed tick or a rebuilt board neither restarts nor cuts what is playing; a new
 * hash for a slot stops the old one. Nothing is fetched until the tap (no
 * prefetch, `preload = 'none'`), no event is posted, and the script prints
 * through textContent (rule 10). No clock here (rule 7).
 */

import { el } from './dom.js';

const SLOT_RE = /^[a-z0-9_]{1,40}$/;
const HASH_RE = /^[0-9a-f]{1,64}$/;

/** slot -> { hash, audio, state: 'idle'|'playing'|'paused'|'error', buttons: [] } */
const players = new Map();

/** The tile's message, vetted — `{slot, hash, text}` — or null (draws nothing). */
export function spokenOf(tile) {
  if (!tile || typeof tile !== 'object' || tile.status !== 'ok') return null;
  const s = tile.data && typeof tile.data === 'object' ? tile.data.spoken : null;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  if (typeof s.slot !== 'string' || !SLOT_RE.test(s.slot)) return null;
  if (typeof s.hash !== 'string' || !HASH_RE.test(s.hash)) return null;
  return { slot: s.slot, hash: s.hash, text: typeof s.text === 'string' ? s.text : '' };
}

/** The audio's address: the Worker, the slot, the page's token (an <audio> cannot send a header), the hash. */
export function spokenUrl(base, token, slot, hash) {
  return `${base}/api/spoken/${encodeURIComponent(slot)}?t=${encodeURIComponent(token)}&h=${encodeURIComponent(hash)}`;
}

const LABEL = { idle: 'Play', paused: 'Play', playing: 'Pause', error: 'unavailable' };

function paint(p) {
  for (const b of p.buttons) {
    b.textContent = LABEL[p.state];
    b.classList.toggle('spoken-off', p.state === 'error');
  }
}

function stop(p) {
  try {
    p.audio?.pause();
  } catch {
    /* a dead element has nothing to stop */
  }
}

/** The slot's player for this hash; a different hash stops and forgets the old one. */
function playerFor(slot, hash) {
  let p = players.get(slot);
  if (p && p.hash !== hash) {
    stop(p);
    players.delete(slot);
    p = null;
  }
  if (!p) {
    p = { hash, audio: null, state: 'idle', buttons: [] };
    players.set(slot, p);
  }
  return p;
}

function fail(p) {
  p.state = 'error';
  paint(p);
}

/** The tap. `play()` is called inside it with nothing awaited first — iOS plays only from the gesture. */
function tap(p, slot, src) {
  if (p.state === 'error') return; // no retry loop
  if (p.state === 'playing') {
    p.audio.pause();
    p.state = 'paused';
    paint(p);
    return;
  }
  if (!p.audio) {
    const a = new Audio(src(slot, p.hash));
    a.preload = 'none';
    a.addEventListener('ended', () => {
      p.state = 'idle';
      paint(p);
    });
    a.addEventListener('error', () => fail(p));
    p.audio = a;
  }
  for (const [other, q] of players) {
    if (other !== slot && q.state === 'playing') {
      stop(q);
      q.state = 'paused';
      paint(q);
    }
  }
  p.state = 'playing';
  paint(p);
  let started;
  try {
    started = p.audio.play();
  } catch {
    fail(p);
    return;
  }
  // A pause before the audio loaded rejects play() with AbortError; that is not a failure.
  if (started && typeof started.catch === 'function') started.catch((e) => e?.name !== 'AbortError' && fail(p));
}

/**
 * The control for a tile, or null. `src(slot, hash)` builds the address at tap
 * time, so the token is read when it is needed and never held here.
 */
export function spokenButton(tile, src) {
  const s = spokenOf(tile);
  if (!s) return null;
  const p = playerFor(s.slot, s.hash);
  const b = el('button', {
    cls: 'spoken-btn',
    attrs: { type: 'button', 'aria-label': 'Play the spoken message' },
    on: {
      click: (e) => {
        e.stopPropagation(); // the card's own tap and long-press stay the card's
        tap(p, s.slot, src);
      },
    },
  });
  p.buttons = p.buttons.filter((x) => x.isConnected !== false);
  p.buttons.push(b);
  paint(p);
  return b;
}

/** The sheet's head: the control, then what was said (SM14) as plain dim text. Null when there is no message. */
export function spokenSheet(tile, src) {
  const b = spokenButton(tile, src);
  if (!b) return null;
  const { text } = spokenOf(tile);
  return el('div', { cls: 'spoken-sheet' }, [b, text ? el('p', { cls: 'spoken-text', text }) : null]);
}
