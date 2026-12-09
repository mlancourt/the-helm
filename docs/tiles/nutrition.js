/**
 * nutrition — 🥗 Alfred — Nutrition.
 *
 * Matt dictates what he ate; the engine turns each note into calories and
 * protein with one model call, appends the rows to a ledger in the vault, and
 * publishes where he sits today against his targets and what is in his weekly
 * calorie bank. Vault spec `Nutrition-Tile-Spec.md`, N1–N20. Read-only.
 *
 * THE FACE (Page rule 1), and nothing else on it:
 *   1. today's calories (`today.kcal`, as sent) with `today.kcal_text`;
 *   2. `today.protein_text`;
 *   3. the bank: the Calories Pace line drawn by the `doc` tile's own
 *      pace-line renderer and tone lookup (`paceLine`, exported from doc.js —
 *      shared, not copied), with `today.afford_text` beside it;
 *   4. `{n} note waiting` when `waiting` is above zero (Page rule 3).
 * `status: "empty"` is one quiet line and nothing else.
 *
 * THE SHEET, tap the face (the wss_ap pattern — a role=button div, so the
 * shell's long-press-to-Explain still reaches it): today's items, a rough row
 * marked `~`; the seven days, each logged one with its calories and protein
 * toned off `kcal_tone` / `protein_tone`, an unlogged one its label and
 * nothing else (N10); `last_note`; `problem` when set.
 *
 * N19 — EVERY STRING IS THE ENGINE'S. This module prints what it is sent: no
 * arithmetic, no sign logic, no grading, no number formatting. A number in the
 * payload is printed as the engine sent it. A tone reaches a class through ONE
 * own-property lookup (`TONE`); anything else draws uncoloured, and the class
 * is the doc tile's delta hook, so the colours live in one stylesheet rule.
 * RULE 7 — every date is a label string; no clock here.
 * RULE 10 — every item, amount and problem line is untrusted: textContent.
 * RULE 9 — unknown keys are ignored, a missing array is an empty one, and a
 * null or hostile key draws nothing and never throws.
 * N18 — nothing here touches the doc tile's rows, score or medals; no run of
 * days is kept or shown anywhere.
 */

import { el } from '../lib/dom.js';
import { paceLine } from './doc.js';

const TITLE = '🥗 Alfred — Nutrition';

/** The one place a grade becomes a class: the doc tile's delta hooks. Anything else is uncoloured. */
const TONE = { good: 'doc-delta-good', warn: 'doc-delta-warn', bad: 'doc-delta-bad' };

const arr = (v) => (Array.isArray(v) ? v : []);
/** Text as sent, or ''. */
const str = (v) => (typeof v === 'string' ? v : '');
/** A finite number as the engine sent it, or ''. */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** `doc-delta` plus the tone's class when the tone is one this module knows. */
function toned(tone) {
  return typeof tone === 'string' && Object.prototype.hasOwnProperty.call(TONE, tone) ? `doc-delta ${TONE[tone]}` : 'doc-delta';
}

// ------------------------------------------------------------------ the face

/** `{kcal} kcal` large, `kcal_text` beside it — each only when sent. */
function kcalLine(today) {
  const kcal = num(today.kcal);
  const rest = str(today.kcal_text);
  if (!kcal && !rest) return null;
  return el('div', { cls: 'nut-kcal-line' }, [
    kcal ? el('span', { cls: 'nut-kcal', text: `${kcal} kcal` }) : null,
    rest ? el('span', { cls: 'nut-left', text: rest }) : null,
  ]);
}

function proteinLine(today) {
  const p = str(today.protein_text);
  return p ? el('div', { cls: 'nut-protein', text: p }) : null;
}

/** The Calories Pace line (the doc tile's renderer) with `afford_text` beside it, or null. */
function bankLine(data, today) {
  const line = paceLine(data.pace);
  if (!line) return null;
  const afford = str(today.afford_text);
  return el('div', { cls: 'nut-bank' }, [line, afford ? el('span', { cls: 'nut-afford', text: afford }) : null]);
}

function waitingLine(data) {
  const n = data.waiting;
  if (typeof n !== 'number' || !Number.isInteger(n) || !(n > 0)) return null;
  return el('div', { cls: 'nut-waiting', text: `${n} ${n === 1 ? 'note' : 'notes'} waiting` });
}

// ----------------------------------------------------------------- the sheet

/** One of today's rows: `~` on a rough one · meal · item · amount · kcal · protein. */
function itemRow(it) {
  const kcal = num(it.kcal);
  const prot = num(it.protein_g);
  return el('div', { cls: 'nut-item' }, [
    el('span', { cls: 'nut-rough', text: it.rough === true ? '~' : '', attrs: it.rough === true ? { title: 'rough estimate' } : {} }),
    el('span', { cls: 'nut-item-text' }, [
      str(it.meal) ? el('span', { cls: 'nut-meal', text: str(it.meal) }) : null,
      el('span', { cls: 'nut-item-name', text: str(it.item) }),
      str(it.amount) ? el('span', { cls: 'nut-amount', text: str(it.amount) }) : null,
    ]),
    el('span', { cls: 'nut-figs', text: [kcal ? `${kcal} kcal` : '', prot ? `${prot} g` : ''].filter(Boolean).join(' · ') }),
  ]);
}

function todaySection(today) {
  const items = arr(today.items).filter((it) => obj(it));
  const label = str(today.label);
  if (!items.length && !label) return null;
  return el('div', { cls: 'nut-sec nut-sec-today' }, [
    el('h3', { cls: 'nut-sec-head', text: label ? `Today · ${label}` : 'Today' }),
    ...items.map(itemRow),
  ]);
}

/** One day: its label, and when logged its calories and protein, each toned off the engine's grade. */
function dayRow(d) {
  const kids = [el('span', { cls: 'nut-day-label', text: str(d.label) })];
  if (d.logged === true) {
    const kcal = num(d.kcal);
    const prot = num(d.protein_g);
    if (kcal) kids.push(el('span', { cls: `nut-day-kcal ${toned(d.kcal_tone)}`, text: `${kcal} kcal` }));
    if (prot) kids.push(el('span', { cls: `nut-day-protein ${toned(d.protein_tone)}`, text: `${prot} g` }));
  }
  return el('div', { cls: `nut-day${d.logged === true ? '' : ' nut-day-blank'}` }, kids);
}

function daysSection(data) {
  const days = arr(data.days).filter((d) => obj(d) && str(d.label));
  if (!days.length) return null;
  return el('div', { cls: 'nut-sec nut-sec-days' }, [el('h3', { cls: 'nut-sec-head', text: 'Last seven days' }), ...days.map(dayRow)]);
}

function lastNoteLine(data) {
  const ln = obj(data.last_note);
  const label = ln ? str(ln.label) : '';
  if (!label) return null;
  const rows = typeof ln.rows === 'number' && Number.isInteger(ln.rows) ? ln.rows : null;
  return el('p', { cls: 'nut-faint nut-last', text: rows === null ? `last note ${label}` : `last note ${label} · ${rows} ${rows === 1 ? 'row' : 'rows'}` });
}

function sheetBody(data, today) {
  return (body) => {
    const parts = [
      todaySection(today),
      daysSection(data),
      lastNoteLine(data),
      str(data.problem) ? el('p', { cls: 'nut-faint nut-problem', text: str(data.problem) }) : null,
    ].filter(Boolean);
    for (const p of parts) body.appendChild(p);
  };
}

// ---------------------------------------------------------------------- tile

export function render(root, tile, ctx) {
  // Rule 8: an error tile is the shell's — its pill, its error line, its grey.
  if (tile && tile.status === 'error') return;
  const data = obj(tile && tile.data);
  if (!data) return;

  if (data.status === 'empty') {
    root.appendChild(el('p', { cls: 'nut-quiet', text: 'Nothing logged in the last seven days.' }));
    return;
  }

  const today = obj(data.today) || {};
  const face = el('div', { cls: 'nut-face' }, [kcalLine(today), proteinLine(today), bankLine(data, today), waitingLine(data)]);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const open = () => openPanel(TITLE, sheetBody(data, today));
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the day and the week from Alfred');
    face.addEventListener('click', open);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('nut-tappable');
  }

  root.appendChild(face);
}
