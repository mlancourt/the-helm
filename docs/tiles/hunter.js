/**
 * hunter — Hunter's messages.
 *
 * Three times a day Hunter looks over the board and, when something is worth
 * saying, writes a short message; the engine lists the last seven days of them
 * here, newest first, and buys each one's audio once. Vault spec
 * `Hunter-Messages-Spec.md` Part 3. Read-only.
 *
 * THE FACE (`Hunter-Station-Spec.md`, HS3–HS13) is a comm-station console. In
 * the card's head, the status readout (`ctx.readout`): INCOMING while the
 * newest `id` is not the one last seen on this device, PLAYING while its audio
 * plays, RECEIVED otherwise, STANDING BY with no messages — then that
 * message's `when_label`. Below it, only when the newest message has audio,
 * the console row: transmit button, waveform, clock. Then its text held to
 * three lines, and the footer: the count, and the way into the log.
 *
 * HS8 — the waveform is a signature drawn from the message's hash, not
 * analysis: nothing here touches the sound. HS7 — the clock is the audio
 * element's own time; a length it has not given is not printed.
 * HS12 — every readout is data or state, never decoration.
 *
 * THE SHEET, tap the face (a role=button div): every message, newest first,
 * each with its `when_label`, its play control when it has audio, and its full
 * text. Opening it, or playing the newest message, records the newest `id` as
 * seen (localStorage `helm.hunter.seen`).
 *
 * The play control is `lib/spoken.js`'s, placed here; the address comes from
 * the shell (`ctx.actions.spokenSrc`), so no token is read in this module.
 * HM13: the guard on purchases is the engine's — nothing here counts or caps.
 * RULE 10 — every message is untrusted and lands as textContent.
 * RULE 7 — `when_label` is printed as given; no clock here.
 * RULE 9 — a hostile `messages`, `slot` or `hash` draws nothing and never throws.
 */

import { el, clear } from '../lib/dom.js';
import { spokenButton } from '../lib/spoken.js';

const TITLE = 'Hunter';
const LS_SEEN = 'helm.hunter.seen';
/** Bars in the waveform. Narrow screens show every second or fourth (style.css), so the lit share holds. */
const BARS = 160;

const str = (v) => (typeof v === 'string' ? v : '');
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

function messages(data) {
  return (Array.isArray(data.messages) ? data.messages : []).filter((m) => obj(m));
}

function seenId() {
  try {
    return globalThis.localStorage?.getItem(LS_SEEN) ?? null;
  } catch {
    return null; // blocked storage: every newest message reads as unseen
  }
}

function markSeen(id) {
  try {
    globalThis.localStorage?.setItem(LS_SEEN, id);
  } catch {
    /* blocked storage: the dot comes back on the next render */
  }
}

/** `n` bar heights in 0.15–1 off a seed string: the same seed, the same bars (HS8). */
export function waveBars(seed, n) {
  let h = 2166136261;
  for (const c of str(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return Array.from({ length: n }, () => {
    h = (Math.imul(h, 1664525) + 1013904223) | 0;
    return 0.15 + 0.85 * ((h >>> 8) / 0xffffff);
  });
}

/** What a message's waveform is drawn from: its hash, or its id without one. */
export const waveSeed = (m) => str(m.hash) || str(m.id);

const known = (n) => Number.isFinite(n) && n > 0;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** `0:12 / 0:41`, or the elapsed time alone while the length is unknown (HS7). */
export function clockText(time, duration) {
  const elapsed = mmss(known(time) ? time : 0);
  return known(duration) ? `${elapsed} / ${mmss(duration)}` : elapsed;
}

function control(m, ctx, onChange) {
  const src = ctx && ctx.actions ? ctx.actions.spokenSrc : null;
  return spokenButton(m, src, onChange);
}

/** The console row, or null when the message has no audio. `onState` hears every state. */
function consoleRow(m, ctx, onState) {
  const bars = waveBars(waveSeed(m), BARS).map((h) => el('i', { cls: 'hunter-bar', attrs: { style: `height:${(h * 100).toFixed(1)}%` } }));
  const clock = el('span', { cls: 'readout hunter-clock' });
  const button = control(m, ctx, ({ state, time, duration }) => {
    const lit = known(duration) && known(time) ? Math.round((time / duration) * BARS) : 0;
    bars.forEach((b, i) => b.classList.toggle('hunter-lit', i < lit));
    clock.textContent = state === 'error' ? 'unavailable' : clockText(time, duration);
    onState(state);
  });
  if (!button) return null;
  return el('div', { cls: 'hunter-console' }, [button, el('div', { cls: 'hunter-wave', attrs: { 'aria-hidden': 'true' } }, bars), clock]);
}

/** The head's readout: a state word, then the newest message's label. */
function status(slot, word, when) {
  if (!slot) return;
  clear(slot);
  slot.appendChild(
    el('span', { cls: 'readout hunter-status' }, [
      word === 'INCOMING' ? el('span', { cls: 'hunter-dot', attrs: { 'aria-hidden': 'true' } }) : null,
      el('span', { cls: 'hunter-state', text: when ? `${word} · ${when}` : word }),
    ])
  );
}

function sheetBody(list, ctx) {
  return (body) => {
    for (const m of list) {
      body.appendChild(
        el('div', { cls: 'hunter-msg' }, [
          el('div', { cls: 'hunter-head' }, [el('span', { cls: 'hunter-when', text: str(m.when_label) }), control(m, ctx)]),
          el('p', { cls: 'hunter-full', text: str(m.text) }),
        ])
      );
    }
  };
}

export function render(root, tile, ctx) {
  // Rule 8: an error tile is the shell's — its pill, its error line, its grey.
  if (tile && tile.status === 'error') return;
  const data = obj(tile && tile.data) || {};
  const list = messages(data);
  const slot = ctx ? ctx.readout : null;

  if (!list.length) {
    status(slot, 'STANDING BY', '');
    root.appendChild(el('p', { cls: 'hunter-quiet', text: 'Nothing from Hunter yet.' }));
    return;
  }

  const newest = list[0];
  const id = str(newest.id);
  let unseen = !!id && id !== seenId();
  let playing = false;
  const show = () => status(slot, playing ? 'PLAYING' : unseen ? 'INCOMING' : 'RECEIVED', str(newest.when_label));
  const seen = () => {
    if (id) markSeen(id);
    unseen = false;
  };

  const row = consoleRow(newest, ctx, (state) => {
    const now = state === 'playing';
    if (now === playing) return; // a clock tick: the head has nothing new to say
    playing = now;
    if (playing) seen();
    show();
  });
  show();
  const face = el('div', { cls: 'hunter-face' }, [
    row,
    el('p', { cls: 'hunter-text', text: str(newest.text) }),
    el('div', { cls: 'readout hunter-foot' }, [el('span', { text: `${list.length} IN THE LOG` }), el('span', { text: 'MESSAGE LOG ›' })]),
  ]);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const open = () => {
      seen();
      show();
      openPanel(TITLE, sheetBody(list, ctx));
    };
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open every message from Hunter');
    face.addEventListener('click', open);
    slot?.addEventListener('click', open); // the head's readout is part of the face
    face.addEventListener('keydown', (e) => {
      if (e.target !== e.currentTarget) return; // Enter on the transmit button is that button's own (HS11)
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('hunter-tappable');
  }

  root.appendChild(face);
}
