/**
 * Spoken messages — the play control (vault Spoken-Messages-Spec Part 3's
 * player; Hunter-Messages-Spec Part 3 moved it from the shell into the tile).
 *
 * A tile places the control: `spokenButton({slot, hash}, src)` is one
 * <button> for a message that has audio, or null. Hunter's tile is the one
 * caller; the shell draws none.
 *
 * One Audio per slot, made on the first tap and held here by slot and hash, so a
 * feed tick or a rebuilt board neither restarts nor cuts what is playing; a new
 * hash for a slot stops the old one. Nothing is fetched until the tap (no
 * prefetch, `preload = 'none'`) and no event is posted. No clock here (rule 7).
 */

import { el } from './dom.js';

const SLOT_RE = /^[a-z0-9_]{1,40}$/;
const HASH_RE = /^[0-9a-f]{1,64}$/;

/** slot -> { hash, audio, state: 'idle'|'playing'|'paused'|'error', buttons: [{ b, onChange }] } */
const players = new Map();

/** A message's audio, vetted — `{slot, hash}` — or null (draws nothing). */
export function spokenOf(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (typeof msg.slot !== 'string' || !SLOT_RE.test(msg.slot)) return null;
  if (typeof msg.hash !== 'string' || !HASH_RE.test(msg.hash)) return null;
  return { slot: msg.slot, hash: msg.hash };
}

/** The audio's address: the Worker, the slot, the page's token (an <audio> cannot send a header), the hash. */
export function spokenUrl(base, token, slot, hash) {
  return `${base}/api/spoken/${encodeURIComponent(slot)}?t=${encodeURIComponent(token)}&h=${encodeURIComponent(hash)}`;
}

const LABEL = { idle: 'Play', paused: 'Play', playing: 'Pause', error: 'unavailable' };

/** Tell each placed control's tile where the audio is: its state, and the element's own time and length. */
function report(p) {
  for (const { onChange } of p.buttons) onChange?.({ state: p.state, time: p.audio?.currentTime, duration: p.audio?.duration });
}

function paint(p) {
  for (const { b } of p.buttons) {
    b.textContent = LABEL[p.state];
    b.classList.toggle('spoken-off', p.state === 'error');
    b.classList.toggle('spoken-playing', p.state === 'playing');
  }
  report(p);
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
    // Paused or played from outside the page: the lock screen, a call, AirPods (H2-46).
    // The element's own `paused` is read, because these events land after the tap that caused them.
    const follow = () => {
      const now = a.paused ? 'paused' : 'playing';
      if (p.state === 'error' || p.state === now) return;
      p.state = now;
      paint(p);
    };
    a.addEventListener('pause', follow);
    a.addEventListener('play', follow);
    a.addEventListener('timeupdate', () => report(p));
    a.addEventListener('durationchange', () => report(p));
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
 * The control for one message, or null. `src(slot, hash)` builds the address
 * at tap time (the shell's `actions.spokenSrc`), so the token is read when it
 * is needed and never held here. `onChange({state, time, duration})`, when a
 * tile passes one, is called now and on every change; it only reads.
 */
export function spokenButton(msg, src, onChange) {
  const s = spokenOf(msg);
  if (!s || typeof src !== 'function') return null;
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
  p.buttons = p.buttons.filter((x) => x.b.isConnected !== false);
  p.buttons.push({ b, onChange });
  paint(p);
  return b;
}
