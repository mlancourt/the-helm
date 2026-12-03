/**
 * doc — Alfred — Health (the tile id stays `doc`; HP10).
 *
 * Five Apple Watch stats scored one day against the day before — win, loss
 * or push — the record for the day, a week of records in the sheet, the
 * weight-loss and steps pace lines, and one paragraph from Alfred. Vault specs
 * `Doc-Tile-Spec.md` (DT1–DT15), `Health-Pace-Gauge-Spec.md` (HP1–HP10) and
 * `Steps-Pace-Line-Spec.md` (SP1–SP9).
 * Read-only.
 *
 * THE FACE, top to bottom (Page rules):
 *   1. the day's label and its record `{w}-{l}-{p}`; when `day.fresh` is
 *      false, one faint `watch data through {through_label}` line under it —
 *      and nothing else changes: no grey, no tone, no pill;
 *   1b. the pace line (HP1, HP8): `pace.label` in the row-label style and
 *      `pace.text` in the delta style, both verbatim, the text wearing the
 *      engine's `pace.tone` through the same TONE lookup; `last_week: true`
 *      adds the faint words `last week`; `week_label` is its tooltip.
 *      `pace` null, missing or misshapen draws nothing. The same line leads
 *      the sheet. The page does no sign logic and no date maths here — the
 *      engine wrote every word, the unit included;
 *   1c. the steps pace line (SP1, SP9): `steps_pace`, drawn by the same
 *      renderer directly under the weight line (in its place when that one
 *      is absent), second in the sheet; its `warn` tone draws yellow through
 *      the same TONE lookup;
 *   2. one row per `rows[]` entry, in payload order, on Site Pulse's row grid:
 *      the 7-day dot · label (the sleep row adds its faint `when_label`) ·
 *      `value_text` in the big-value style · `delta_text` · 🏆 on a best;
 *   3. the paragraph when it has text, and its `problem` line when set.
 *
 * DT14 — THE ENGINE OWNS EVERY NUMBER AND EVERY TONE. This module prints
 * `value_text`, `delta_text`, `avg_text` and every label as sent. It does no
 * arithmetic, formats no number, compares no two readings and reads no
 * clock. `result` and `avg_result` reach a colour through ONE lookup,
 * `TONE`, and a value it does not know is no tone at all.
 *
 * TWO MARKS, TWO JOBS (DT2, DT8). The delta wears the day-against-the-day-
 * before tone; the dot wears the against-its-own-week tone, hollow while the
 * engine has no average. The value never wears a tone.
 *
 * DT10 — NO READING IS NEVER A LOSS. `value_text: null` prints `no reading`,
 * faint, and nothing in that row wears a tone. `result: null` beside a value
 * prints the value and no delta.
 *
 * DT11 / DT15 — the paragraph and `problem` are Alfred's words and untrusted:
 * textContent only, through `el()`. `note: null` draws nothing.
 *
 * DT13 — display only: no buttons, no inputs, nothing filed. The face is one
 * role=button div (the Ledger's pattern, so long-press-to-Explain still
 * reaches the shell) that opens the sheet.
 *
 * DT7 / HP9 — nothing on this tile can be broken, so it keeps no run of
 * days, and the pace line's words arrive in the payload, never from here.
 *
 * RULE 9: unknown keys are ignored, a missing array is an empty one, and a
 * hostile shape renders or vanishes — it never throws.
 */

import { el } from '../lib/dom.js';

const TITLE = 'Alfred — Health';

/** The one place a result becomes a tone. Anything else is no tone. */
const TONE = { win: 'good', push: 'warn', loss: 'bad' };

/**
 * The pace line's `tone` is the engine's own word for a direction (`good` or
 * `bad`, HP1); it is turned back into the result it means so the class still
 * comes out of TONE alone (HP8). Anything else — `warn` included — is no tone.
 */
const PACE_RESULT = { good: 'win', bad: 'loss' };

/** The steps line's three tones (SP5), turned back the same way: `warn` is 1 to 500 behind. */
const STEPS_RESULT = { good: 'win', warn: 'push', bad: 'loss' };

const arr = (v) => (Array.isArray(v) ? v : []);
/** Text as sent, or '' — a number is not a label (DT14: the page formats nothing). */
const str = (v) => (typeof v === 'string' ? v : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

function tone(result) {
  return typeof result === 'string' && Object.prototype.hasOwnProperty.call(TONE, result) ? TONE[result] : null;
}

/** A count the engine sent: a non-negative integer, or null. */
function count(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/** `{w}-{l}-{p}` as sent, or '' when any of the three is not a count. */
function record(r) {
  const o = obj(r);
  if (!o) return '';
  const parts = [count(o.w), count(o.l), count(o.p)];
  return parts.every((n) => n !== null) ? parts.join('-') : '';
}

// ------------------------------------------------------------------ the rows

/**
 * One row on Site Pulse's grid: dot · label · value · delta · 🏆.
 * A row whose `when_label` is not the card's day (sleep: `Sat night`) shows
 * it beside the label, faint. `withAvg` (the sheet) writes `avg_text` out.
 */
function statRow(r, dayLabel, withAvg) {
  const id = str(r.id);
  const label = str(r.label) || id;
  const value = str(r.value_text);
  const reading = value !== '';

  // The dot: off avg_result, hollow without one — and hollow, untoned, on a row with no reading (DT10).
  const dotTone = reading ? tone(r.avg_result) : null;
  const avg = reading ? str(r.avg_text) : '';
  const dot = el('span', {
    cls: `doc-dot doc-dot-${dotTone || 'none'}`,
    attrs: avg ? { title: avg, 'aria-label': avg } : { 'aria-hidden': 'true' },
  });

  // The delta: only beside a value, and only when the engine scored it.
  const delta = reading && r.result !== null && r.result !== undefined ? str(r.delta_text) : '';
  const deltaTone = delta ? tone(r.result) : null;

  const when = str(r.when_label) !== dayLabel ? str(r.when_label) : '';
  const labelCell = el('span', { cls: 'doc-label-cell' }, [
    el('span', { cls: 'doc-label', text: label }),
    when ? el('span', { cls: 'doc-when', text: when }) : null,
    withAvg && avg ? el('span', { cls: 'doc-avg', text: avg }) : null,
  ]);

  return el('div', { cls: `doc-line${id ? ` doc-line-${id}` : ''}${reading ? '' : ' doc-line-none'}` }, [
    dot,
    labelCell,
    el('span', { cls: reading ? 'doc-value' : 'doc-value doc-noread', text: reading ? value : 'no reading' }),
    el('span', { cls: 'doc-delta-cell' }, [
      delta ? el('span', { cls: `doc-delta${deltaTone ? ` doc-delta-${deltaTone}` : ''}`, text: delta }) : null,
    ]),
    el('span', { cls: 'doc-best-cell' }, [
      reading && r.best === true ? el('span', { cls: 'doc-best', text: '🏆', attrs: { 'aria-label': 'best' } }) : null,
    ]),
  ]);
}

/** The card's day label, as sent — what a row's `when_label` is checked against. */
function dayOf(data) {
  const day = obj(data.day);
  return day ? str(day.label) : '';
}

function rowsOf(data) {
  return arr(data.rows).filter((r) => obj(r));
}

// ------------------------------------------------------------------ the note

function noteParts(data) {
  const n = obj(data.note);
  if (!n) return [];
  const text = str(n.text);
  const problem = str(n.problem);
  return [
    text ? el('p', { cls: 'doc-note', text }) : null,
    problem ? el('p', { cls: 'doc-problem', text: problem }) : null,
  ].filter(Boolean);
}

// ------------------------------------------------------------- the pace line

/**
 * `{label}: {text}` (+ faint `last week`), every word the engine's, or null (HP1–HP3, HP8).
 * One renderer for both lines: `results` turns the line's own tone word back into a result.
 */
function paceLine(line, results) {
  const p = obj(line);
  if (!p) return null;
  const text = str(p.text);
  if (!text) return null;
  const label = str(p.label);
  const t = typeof p.tone === 'string' && Object.prototype.hasOwnProperty.call(results, p.tone) ? tone(results[p.tone]) : null;
  const week = str(p.week_label);
  return el('div', { cls: 'doc-pace', attrs: week ? { title: week } : {} }, [
    label ? el('span', { cls: 'doc-pace-label', text: label }) : null,
    el('span', { cls: `doc-delta doc-pace-text${t ? ` doc-delta-${t}` : ''}`, text }),
    p.last_week === true ? el('span', { cls: 'doc-pace-when', text: 'last week' }) : null,
  ]);
}

// ------------------------------------------------------------------ the face

function head(data) {
  const day = obj(data.day);
  const label = day ? str(day.label) : '';
  const rec = record(data.record);
  if (!label && !rec) return null;
  return el('div', { cls: 'doc-head' }, [
    label ? el('span', { cls: 'doc-day', text: label }) : null,
    rec ? el('span', { cls: 'doc-record', text: rec }) : null,
  ]);
}

/** `watch data through …` — only when the day is not yesterday, and it changes nothing else. */
function throughLine(data) {
  const day = obj(data.day);
  const through = str(data.through_label);
  if (!day || day.fresh !== false || !through) return null;
  return el('p', { cls: 'doc-through', text: `watch data through ${through}` });
}

// ----------------------------------------------------------------- the sheet

function weekSection(data) {
  const wk = obj(data.week);
  if (!wk) return null;
  const rec = record(wk);
  const lines = arr(wk.days)
    .filter((d) => obj(d) && str(d.label))
    .map((d) =>
      el('div', { cls: 'doc-week-day' }, [
        el('span', { cls: 'doc-week-label', text: str(d.label) }),
        el('span', { cls: 'doc-week-record', text: record(d) }),
      ])
    );
  if (!rec && !lines.length) return null;
  return el('div', { cls: 'doc-sec doc-sec-week' }, [
    el('h3', { cls: 'doc-sec-head', text: rec ? `Last 7 days · ${rec}` : 'Last 7 days' }),
    ...lines,
  ]);
}

function sheetBody(data) {
  return (body) => {
    const pace = [paceLine(data.pace, PACE_RESULT), paceLine(data.steps_pace, STEPS_RESULT)].filter(Boolean);
    if (pace.length) body.appendChild(el('div', { cls: 'doc-sec doc-sec-pace' }, pace));
    const week = weekSection(data);
    if (week) body.appendChild(week);
    const rows = rowsOf(data);
    if (rows.length) body.appendChild(el('div', { cls: 'doc-sec doc-sec-rows' }, [el('div', { cls: 'doc-lines' }, rows.map((r) => statRow(r, dayOf(data), true)))]));
    const note = noteParts(data);
    if (note.length) body.appendChild(el('div', { cls: 'doc-sec doc-sec-note' }, note));
  };
}

// ---------------------------------------------------------------------- tile

export function render(root, tile, ctx) {
  // Rule 8: an error tile is the shell's — its pill, its error line, its grey.
  if (tile && tile.status === 'error') return;
  const data = obj(tile && tile.data);
  if (!data || (tile && tile.status === 'empty')) {
    root.appendChild(el('p', { cls: 'doc-quiet', text: 'No watch data yet.' }));
    return;
  }

  const face = el('div', { cls: 'doc-face' }, [
    head(data),
    throughLine(data),
    paceLine(data.pace, PACE_RESULT),
    paceLine(data.steps_pace, STEPS_RESULT),
    el('div', { cls: 'doc-lines' }, rowsOf(data).map((r) => statRow(r, dayOf(data), false))),
    ...noteParts(data),
  ]);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const open = () => openPanel(TITLE, sheetBody(data));
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the week from Alfred');
    face.addEventListener('click', open);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('doc-tappable');
  }

  root.appendChild(face);
}
