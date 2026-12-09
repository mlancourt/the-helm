/**
 * doc — Alfred — Health (the tile id stays `doc`; HP10).
 *
 * Five Apple Watch stats, each graded good / warn / bad against a set number or
 * against Matt's own month, a day score with a medal, the week's tally and
 * the month's medals, the weight-loss and steps pace lines, and one paragraph
 * from Alfred. Vault specs `Health-Tile-Grades-Spec.md` (HG1–HG15),
 * `Doc-Tile-Spec.md` (DT1, DT4–DT6, DT10–DT15), `Health-Pace-Gauge-Spec.md`
 * (HP1–HP10) and `Steps-Pace-Line-Spec.md` (SP1–SP9). Read-only.
 *
 * THE FACE, top to bottom (Page rules):
 *   1. the day's label, then `score.medal`, `score.text` and `score.title`
 *      when present; when `day.fresh` is false, one faint
 *      `watch data through {through_label}` line under it — and nothing else
 *      changes: no grey, no tone, no pill;
 *   2. the two pace lines (HP1, SP1), unchanged: `label` in the row-label
 *      style and `text` in the delta style, both verbatim, the text toned off
 *      the line's own `tone` through the same RESULT lookup; `last_week: true`
 *      adds the faint words `last week`; `week_label` is the tooltip. The
 *      steps line sits directly under the weight line (in its place when that
 *      one is absent). Null, missing or misshapen draws nothing;
 *   3. one row per `rows[]` entry, in payload order: the light (HG12, off
 *      `result`) · `icon` · label, its `when_label` faint when it is not the
 *      day's (sleep's night, a trend row's `7-day avg`) and `sub_text` faint
 *      under it · `value_text` in the big-value style · `delta_text` wearing
 *      the tone · ⭐ on a best;
 *   4. `week.text`, then `month.text`, in the quiet style;
 *   5. the paragraph when it has text, and its `problem` line when set.
 *
 * HG15 / DT14 — THE ENGINE OWNS EVERY NUMBER, GRADE, MEDAL AND SENTENCE.
 * This module prints every string as sent. It does no arithmetic, formats no
 * number, compares nothing and reads no clock. A result reaches a class and a
 * light through ONE lookup, `RESULT`; a value it does not know — the old
 * win / loss / push included — is no tone and a ⚪.
 *
 * HG13 / DT10 — NO READING IS NEVER A GRADE. `value_text: null` prints
 * `no reading`, faint, wears ⚪ and nothing in that row is toned. `result:
 * null` beside a value prints the value and no delta.
 *
 * DT11 / DT15 — the paragraph and every label are untrusted: textContent
 * only, through `el()`, emoji included. `note: null` draws nothing.
 *
 * DT13 — display only: no buttons, no inputs, nothing filed. The face is one
 * role=button div (the Ledger's pattern, so long-press-to-Explain still
 * reaches the shell) that opens the sheet.
 *
 * HG10 / HP9 — nothing on this tile can be broken, so it keeps no run of
 * days, and the pace lines' words arrive in the payload, never from here.
 *
 * RULE 9: unknown keys are ignored, a missing array is an empty one, and a
 * hostile shape renders or vanishes — it never throws.
 */

import { el } from '../lib/dom.js';

const TITLE = 'Alfred — Health';

/** The one place a result becomes a tone class and a light (HG12). Anything else is no tone and ⚪. */
const RESULT = { good: '🟢', warn: '🟡', bad: '🔴' };
const UNGRADED = '⚪';

const arr = (v) => (Array.isArray(v) ? v : []);
/** Text as sent, or '' — a number is not a label (DT14: the page formats nothing). */
const str = (v) => (typeof v === 'string' ? v : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** The result as a known key (`good` / `warn` / `bad`), or null. Exported: the nutrition tile reads its tones through it (Nutrition-Tile-Bars-Spec, Page rule 2). */
export function known(result) {
  return typeof result === 'string' && Object.prototype.hasOwnProperty.call(RESULT, result) ? result : null;
}

function light(result) {
  const k = known(result);
  return el('span', { cls: 'doc-light', text: k ? RESULT[k] : UNGRADED, attrs: { 'aria-hidden': 'true' } });
}

// ------------------------------------------------------------------ the rows

/**
 * One row: light · icon + label (+ faint when_label, + faint sub_text) · value · delta · ⭐.
 * A row whose `when_label` is not the card's day shows it, faint.
 */
function statRow(r, dayLabel) {
  const id = str(r.id);
  const label = str(r.label) || id;
  const icon = str(r.icon);
  const value = str(r.value_text);
  const reading = value !== '';

  // The grade: only beside a value (HG13).
  const res = reading ? known(r.result) : null;
  const delta = reading && r.result !== null && r.result !== undefined ? str(r.delta_text) : '';
  const sub = reading ? str(r.sub_text) : '';

  const when = str(r.when_label) !== dayLabel ? str(r.when_label) : '';
  const labelCell = el('span', { cls: 'doc-label-cell' }, [
    el('span', { cls: 'doc-label-line' }, [
      icon ? el('span', { cls: 'doc-icon', text: icon }) : null,
      el('span', { cls: 'doc-label', text: label }),
    ]),
    when ? el('span', { cls: 'doc-when', text: when }) : null,
    sub ? el('span', { cls: 'doc-sub', text: sub }) : null,
  ]);

  return el('div', { cls: `doc-line${id ? ` doc-line-${id}` : ''}${reading ? '' : ' doc-line-none'}` }, [
    light(res),
    labelCell,
    el('span', { cls: reading ? 'doc-value' : 'doc-value doc-noread', text: reading ? value : 'no reading' }),
    el('span', { cls: 'doc-delta-cell' }, [
      delta ? el('span', { cls: `doc-delta${res ? ` doc-delta-${res}` : ''}`, text: delta }) : null,
    ]),
    el('span', { cls: 'doc-best-cell' }, [
      reading && r.best === true ? el('span', { cls: 'doc-best', text: '⭐', attrs: { 'aria-label': 'best' } }) : null,
    ]),
  ]);
}

/** The card's day label, as sent — what a row's `when_label` is checked against. */
function dayOf(data) {
  const day = obj(data.day);
  return day ? str(day.label) : '';
}

function rowLines(data) {
  return el('div', { cls: 'doc-lines' }, arr(data.rows).filter((r) => obj(r)).map((r) => statRow(r, dayOf(data))));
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

// ------------------------------------------------------------ the pace lines

/** `{label}: {text}` (+ faint `last week`), every word the engine's, or null (HP1–HP3, HP8, SP1). */
function paceLine(line) {
  const p = obj(line);
  if (!p) return null;
  const text = str(p.text);
  if (!text) return null;
  const label = str(p.label);
  const t = known(p.tone);
  const week = str(p.week_label);
  return el('div', { cls: 'doc-pace', attrs: week ? { title: week } : {} }, [
    label ? el('span', { cls: 'doc-pace-label', text: label }) : null,
    el('span', { cls: `doc-delta doc-pace-text${t ? ` doc-delta-${t}` : ''}`, text }),
    p.last_week === true ? el('span', { cls: 'doc-pace-when', text: 'last week' }) : null,
  ]);
}

function paceLines(data) {
  return [paceLine(data.pace), paceLine(data.steps_pace)].filter(Boolean);
}

// ------------------------------------------------------------------ the face

/** `{day.label}` · `{medal} {text} {title}` — each part only when sent (HG7). */
function head(data) {
  const label = dayOf(data);
  const sc = obj(data.score);
  const parts = sc
    ? [
        str(sc.medal) ? el('span', { cls: 'doc-medal', text: str(sc.medal) }) : null,
        str(sc.text) ? el('span', { cls: 'doc-score-text', text: str(sc.text) }) : null,
        str(sc.title) ? el('span', { cls: 'doc-score-title', text: str(sc.title) }) : null,
      ].filter(Boolean)
    : [];
  if (!label && !parts.length) return null;
  return el('div', { cls: 'doc-head' }, [
    label ? el('span', { cls: 'doc-day', text: label }) : null,
    parts.length ? el('span', { cls: 'doc-score' }, parts) : null,
  ]);
}

/** `watch data through …` — only when the day is not yesterday, and it changes nothing else. */
function throughLine(data) {
  const day = obj(data.day);
  const through = str(data.through_label);
  if (!day || day.fresh !== false || !through) return null;
  return el('p', { cls: 'doc-through', text: `watch data through ${through}` });
}

/** `week.text` / `month.text` in the quiet style, or null (HG8, HG9). */
function tally(v, which) {
  const text = str(obj(v) && v.text);
  return text ? el('p', { cls: `doc-tally doc-tally-${which}`, text }) : null;
}

// ----------------------------------------------------------------- the sheet

/** `week.week_label`, then one line per day: label · a light per result · score_text · medal (HG8). */
function weekSection(data) {
  const wk = obj(data.week);
  if (!wk) return null;
  const lines = arr(wk.days)
    .filter((d) => obj(d) && str(d.label) && Array.isArray(d.results))
    .map((d) =>
      el('div', { cls: 'doc-week-day' }, [
        el('span', { cls: 'doc-week-label', text: str(d.label) }),
        el('span', { cls: 'doc-week-lights' }, d.results.map((x) => light(x))),
        el('span', { cls: 'doc-week-score', text: str(d.score_text) }),
        el('span', { cls: 'doc-week-medal', text: str(d.medal) }),
      ])
    );
  const label = str(wk.week_label);
  if (!label && !lines.length) return null;
  return el('div', { cls: 'doc-sec doc-sec-week' }, [label ? el('h3', { cls: 'doc-sec-head', text: label }) : null, ...lines]);
}

function sheetBody(data) {
  return (body) => {
    const top = head(data);
    if (top) body.appendChild(el('div', { cls: 'doc-sec doc-sec-head-line' }, [top]));
    const pace = paceLines(data);
    if (pace.length) body.appendChild(el('div', { cls: 'doc-sec doc-sec-pace' }, pace));
    const rows = rowLines(data);
    if (rows.childNodes.length) body.appendChild(el('div', { cls: 'doc-sec doc-sec-rows' }, [rows]));
    const week = weekSection(data);
    if (week) body.appendChild(week);
    const month = tally(data.month, 'month');
    if (month) body.appendChild(el('div', { cls: 'doc-sec doc-sec-month' }, [month]));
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
    ...paceLines(data),
    rowLines(data),
    tally(data.week, 'week'),
    tally(data.month, 'month'),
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
