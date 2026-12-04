/**
 * open_items — 📌 Open Items.
 *
 * What is still open across the stack, read by the engine from the
 * Architect's register, in three piles: On you (cue), Dated, Waiting. Vault
 * spec `Open-Items-Tile-Spec.md`, OI1–OI13. Read-only.
 *
 * THE FACE (OI6): the piles in payload order. Each is its label and count on
 * one line, then its first two items, then `+N more` when the count is above
 * two; an empty pile is its heading and `nothing`. A dated item leads with its
 * `date_label`, an overdue one with `overdue · {date_label}` in the warn tone
 * (OI8). `N overdue` opens the face when `overdue_count` is above zero, and a
 * faint `N untagged` closes it when `untagged.count` is (OI9).
 *
 * THE SHEET, tap the face (the wss_ap pattern — a role=button div, so the
 * shell's long-press still reaches it): every item of every pile with its
 * row id faint at the end, then `Untagged: …` and `Bad tags: …`, then the
 * engine's `as_of_label`.
 *
 * The engine sorts, counts and labels. The page works out nothing but the
 * face's slice of two and the `+N more` beside it (the count minus two).
 *
 * OI13 — NOTHING HERE WRITES: no button, no input, no event.
 * RULE 7 / OI11 — every date is a `*_label` printed verbatim; no clock here.
 * RULE 10 — every `text` and `row` is untrusted and lands as textContent.
 * RULE 9 — unknown keys are ignored, a missing array is an empty one, and a
 * pile id this module has never heard of prints its own label.
 */

import { el } from '../lib/dom.js';

const TITLE = '📌 Open Items';
const FACE_ROWS = 2;

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}
const objs = (v) => arr(v).filter((r) => obj(r));

/** A count the payload carries: a non-negative integer, or null. */
function count(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/** A pile as the module draws it: its label (its id when it has none), its count as sent, its items. */
function piles(data) {
  return objs(data.piles).map((p) => {
    const items = objs(p.items);
    const n = count(p.count);
    return { label: str(p.label) || str(p.id), n: n === null ? items.length : n, items };
  });
}

/** One item: the date lead (warn when overdue), the sentence, and in the sheet the row id, faint. */
function item(it, withRow) {
  const date = str(it.date_label);
  const overdue = it.overdue === true;
  const lead = overdue ? (date ? `overdue · ${date}` : 'overdue') : date;
  return el('div', { cls: 'oi-item' }, [
    lead ? el('span', { cls: `oi-lead${overdue ? ' oi-overdue' : ''}`, text: lead }) : null,
    el('span', { cls: 'oi-text', text: str(it.text) }),
    withRow && str(it.row) ? el('span', { cls: 'oi-row', text: str(it.row) }) : null,
  ]);
}

function pileHead(p) {
  return el('div', { cls: 'oi-pile-head' }, [
    el('span', { cls: 'oi-pile-label', text: p.label }),
    el('span', { cls: 'oi-pile-count', text: String(p.n) }),
  ]);
}

function pileBlock(p, all) {
  const shown = all ? p.items : p.items.slice(0, FACE_ROWS);
  const kids = [pileHead(p)];
  if (!p.items.length) kids.push(el('div', { cls: 'oi-nothing', text: 'nothing' }));
  for (const it of shown) kids.push(item(it, all));
  if (!all && p.n > FACE_ROWS) kids.push(el('div', { cls: 'oi-more', text: `+${p.n - FACE_ROWS} more` }));
  return el('div', { cls: 'oi-pile' }, kids);
}

function overdueLine(data) {
  const n = count(data.overdue_count);
  return n ? el('div', { cls: 'oi-overdue-count oi-overdue', text: `${n} overdue` }) : null;
}

/** `{label}: A1, A2` for untagged / bad_tags, when the payload names any. */
function rowList(label, v) {
  const rows = arr(obj(v)?.rows).filter((r) => typeof r === 'string' && r);
  return rows.length ? el('p', { cls: 'oi-faint oi-rowlist', text: `${label}: ${rows.join(', ')}` }) : null;
}

function sheetBody(data) {
  return (body) => {
    const parts = [
      overdueLine(data),
      ...piles(data).map((p) => pileBlock(p, true)),
      rowList('Untagged', data.untagged),
      rowList('Bad tags', data.bad_tags),
      str(data.as_of_label) ? el('p', { cls: 'oi-faint oi-asof', text: str(data.as_of_label) }) : null,
    ].filter(Boolean);
    for (const p of parts) body.appendChild(p);
  };
}

export function render(root, tile, ctx) {
  // Rule 8: an error tile is the shell's — its pill, its error line, its grey.
  if (tile && tile.status === 'error') return;
  const data = obj(tile && tile.data) || {};

  if (data.status === 'empty') {
    root.appendChild(el('p', { cls: 'oi-quiet', text: 'Nothing open.' }));
    return;
  }

  const face = el('div', { cls: 'oi-face' });
  const od = overdueLine(data);
  if (od) face.appendChild(od);
  for (const p of piles(data)) face.appendChild(pileBlock(p, false));
  const untagged = count(obj(data.untagged)?.count);
  if (untagged) face.appendChild(el('div', { cls: 'oi-faint oi-untagged', text: `${untagged} untagged` }));

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    // A role=button div, not a <button>: a button would swallow the shell's
    // long-press-to-Explain, which every tile owes (the Ledger's pattern).
    const open = () => openPanel(TITLE, sheetBody(data));
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open every open item');
    face.addEventListener('click', open);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('oi-tappable');
  }

  root.appendChild(face);
}
