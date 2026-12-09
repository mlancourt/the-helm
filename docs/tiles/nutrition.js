/**
 * nutrition — 🥗 Alfred — Nutrition.
 *
 * Matt dictates what he ate; the engine turns each note into calories and
 * protein with one model call, appends the rows to a ledger in the vault, and
 * publishes where he sits today against his targets and what is in his weekly
 * calorie bank. Vault specs `Nutrition-Tile-Spec.md` (N1–N20) and
 * `Nutrition-Tile-Bars-Spec.md` (NB1–NB13). Read-only.
 *
 * THE FACE (Bars-Spec Page rule 1), top to bottom:
 *   1. `last_day` — label left, text right, the health tile's top line (NB6);
 *   2. the meters in payload order (NB1–NB4), each a row in the health tile's
 *      row grid — icon · label · `value_text` · `side_text` — with the Ship
 *      Status bar under it: its track (`meterTrack`) and its width clamp
 *      (`barWidth`), both exported from ship_status.js, never copied. The
 *      bar's width is `pct` through that clamp; its colour is `tone` through
 *      the health tile's own lookup (`known`, exported from doc.js); any other
 *      tone is the plain fill. `pct` not a number → the row and no bar;
 *   3. `week.text` and its strips, each the engine's icon and lights (NB7);
 *   4. `month_text` (NB8);
 *   5. `{n} note waiting` when `waiting` is above zero (N-spec Page rule 3).
 * `status: "empty"` is one quiet line and nothing else.
 *
 * THE SHEET, tap the face (the wss_ap pattern — a role=button div, so the
 * shell's long-press-to-Explain still reaches it): today's items, a rough row
 * marked `~`; the seven days, each logged one with its calories and protein
 * toned off `kcal_tone` / `protein_tone` and its `medal`, an unlogged one its
 * label and nothing else (N10); `last_note`; `problem` when set.
 *
 * NB12 / N19 — EVERY STRING, PERCENT, EMOJI AND LIGHT IS THE ENGINE'S. This
 * module prints what it is sent: no arithmetic, no sign logic, no grading, no
 * number formatting, no emoji of its own. `pct` meets a number only inside the
 * shared clamp. A tone reaches a class only through `known`.
 * RULE 7 — every date is a label string; no clock here.
 * RULE 10 — every item, amount and problem line is untrusted: textContent.
 * RULE 9 — unknown keys are ignored, a missing array is an empty one, and a
 * null or hostile key draws nothing and never throws.
 * NB9 / NB10 — no run of days is kept or shown anywhere, and nothing here
 * touches the health tile's rows, score, tally or medals.
 */

import { el } from '../lib/dom.js';
import { known } from './doc.js';
import { barWidth, meterTrack } from './ship_status.js';

const TITLE = '🥗 Alfred — Nutrition';

const arr = (v) => (Array.isArray(v) ? v : []);
/** Text as sent, or ''. */
const str = (v) => (typeof v === 'string' ? v : '');
/** A finite number as the engine sent it, or ''. */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** `doc-delta` plus the health tile's tone hook when the tone is one it knows. */
function toned(tone) {
  const k = known(tone);
  return k ? `doc-delta doc-delta-${k}` : 'doc-delta';
}

// ------------------------------------------------------------------ the face

/** Yesterday's label and result, the health tile's top line (NB6), or null. */
function lastDayLine(data) {
  const d = obj(data.last_day);
  const label = d ? str(d.label) : '';
  const result = d ? str(d.text) : '';
  if (!label && !result) return null;
  return el('div', { cls: 'doc-head nut-last-day' }, [
    label ? el('span', { cls: 'doc-day', text: label }) : null,
    result ? el('span', { cls: 'doc-score doc-score-text', text: result }) : null,
  ]);
}

/** One meter: icon · label · value · side text in the health tile's row grid, the shared bar under it. */
function meterRow(m) {
  const label = str(m.label);
  const value = str(m.value_text);
  if (!label && !value) return null;
  const side = str(m.side_text);
  const k = known(m.tone);
  return el('div', { cls: 'nut-meter' }, [
    el('div', { cls: 'doc-line nut-meter-row' }, [
      el('span', { cls: 'doc-icon nut-meter-icon', text: str(m.icon), attrs: { 'aria-hidden': 'true' } }),
      el('span', { cls: 'doc-label-cell' }, [el('span', { cls: 'doc-label', text: label })]),
      el('span', { cls: 'doc-value nut-meter-value', text: value }),
      el('span', { cls: 'doc-delta-cell' }, [side ? el('span', { cls: 'doc-delta nut-meter-side', text: side }) : null]),
    ]),
    typeof m.pct === 'number' ? meterTrack(barWidth(m.pct), k ? `ship-meter-${k}` : 'nut-fill-plain') : null,
  ]);
}

function meterRows(data) {
  const rows = arr(data.meters).filter((m) => obj(m)).map(meterRow).filter(Boolean);
  return rows.length ? el('div', { cls: 'nut-meters' }, rows) : null;
}

/** `week.text` and one strip per stat — the engine's icon and lights, verbatim (NB7) — or null. */
function weekBlock(data) {
  const w = obj(data.week);
  if (!w) return null;
  const text = str(w.text);
  const strips = arr(w.rows)
    .filter((r) => obj(r) && str(r.lights))
    .map((r) =>
      el('div', { cls: 'nut-strip' }, [
        el('span', { cls: 'nut-strip-icon', text: str(r.icon), attrs: { 'aria-hidden': 'true' } }),
        el('span', { cls: 'nut-strip-lights', text: str(r.lights) }),
      ])
    );
  if (!text && !strips.length) return null;
  const label = str(w.week_label);
  return el('div', { cls: 'nut-week', attrs: label ? { title: label } : {} }, [
    text ? el('p', { cls: 'doc-tally nut-week-text', text }) : null,
    ...strips,
  ]);
}

function monthLine(data) {
  const text = str(data.month_text);
  return text ? el('p', { cls: 'doc-tally nut-month', text }) : null;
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

/** One day: its label, and when logged its calories and protein, each toned off the engine's grade, then its medal (NB5). */
function dayRow(d) {
  const kids = [el('span', { cls: 'nut-day-label', text: str(d.label) })];
  if (d.logged === true) {
    const kcal = num(d.kcal);
    const prot = num(d.protein_g);
    if (kcal) kids.push(el('span', { cls: `nut-day-kcal ${toned(d.kcal_tone)}`, text: `${kcal} kcal` }));
    if (prot) kids.push(el('span', { cls: `nut-day-protein ${toned(d.protein_tone)}`, text: `${prot} g` }));
    if (str(d.medal)) kids.push(el('span', { cls: 'nut-day-medal', text: str(d.medal) }));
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
  const face = el('div', { cls: 'nut-face' }, [lastDayLine(data), meterRows(data), weekBlock(data), monthLine(data), waitingLine(data)]);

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
