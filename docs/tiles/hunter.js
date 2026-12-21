/**
 * hunter — Hunter's messages.
 *
 * Three times a day Hunter looks over the board and, when something is worth
 * saying, writes a short message; the engine lists the last seven days of them
 * here, newest first, and buys each one's audio once. Vault spec
 * `Hunter-Messages-Spec.md` Part 3. Read-only.
 *
 * THE FACE: the newest message's `when_label`, its text held to three lines,
 * and a play control when it has audio; a small dot when the newest `id` is
 * not the one last seen on this device. No messages: one dim line.
 *
 * THE SHEET, tap the face (a role=button div, so the shell's long-press still
 * reaches it): every message, newest first, each with its `when_label`, its
 * play control when it has audio, and its full text. Opening it records the
 * newest `id` as seen (localStorage `helm.hunter.seen`) and clears the dot.
 *
 * The play control is `lib/spoken.js`'s, placed here; the address comes from
 * the shell (`ctx.actions.spokenSrc`), so no token is read in this module.
 * HM13: the guard on purchases is the engine's — nothing here counts or caps.
 * RULE 10 — every message is untrusted and lands as textContent.
 * RULE 7 — `when_label` is printed as given; no clock here.
 * RULE 9 — a hostile `messages`, `slot` or `hash` draws nothing and never throws.
 */

import { el } from '../lib/dom.js';
import { spokenButton } from '../lib/spoken.js';

const TITLE = 'Hunter';
const LS_SEEN = 'helm.hunter.seen';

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

function control(m, ctx) {
  const src = ctx && ctx.actions ? ctx.actions.spokenSrc : null;
  return spokenButton(m, src);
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

  if (!list.length) {
    root.appendChild(el('p', { cls: 'hunter-quiet', text: 'Nothing from Hunter yet.' }));
    return;
  }

  const newest = list[0];
  const id = str(newest.id);
  let dot = id && id !== seenId() ? el('span', { cls: 'hunter-dot', attrs: { role: 'img', 'aria-label': 'new message' } }) : null;
  const head = el('div', { cls: 'hunter-head' }, [dot, el('span', { cls: 'hunter-when', text: str(newest.when_label) }), control(newest, ctx)]);
  const face = el('div', { cls: 'hunter-face' }, [head, el('p', { cls: 'hunter-text', text: str(newest.text) })]);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const open = () => {
      if (id) markSeen(id);
      if (dot) {
        head.removeChild(dot);
        dot = null;
      }
      openPanel(TITLE, sheetBody(list, ctx));
    };
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open every message from Hunter');
    face.addEventListener('click', open);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('hunter-tappable');
  }

  root.appendChild(face);
}
