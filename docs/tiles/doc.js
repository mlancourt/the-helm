/**
 * doc — Health: the watch's vitals and the day's fuel on one card (the tile id
 * stays `doc`; vault Health-Vitals-Spec HV1–HV19).
 *
 * TWO LANES, TWO PAYLOADS. This tile's own data is the five watch stats;
 * `nutrition` keeps its own tile in the snapshot (the registry marks it
 * data-only) and is read here off `ctx.snapshot`, drawn by the blocks
 * `nutrition.js` exports. One that fails never blanks the other (HV15), and
 * their two scores are never added, averaged or compared (HV6).
 *
 * THE FACE, top to bottom:
 *   head      `day.label` in the card head's slot, right of the title (HV5);
 *   readout   VITALS and the day score · FUEL and yesterday's food result;
 *   VITALS    the pace cell (HV8), the steps cell with its own pace line in it
 *             (HV9), then every other row as a cell in a two-column grid (HV10);
 *   FUEL      the meters (HV11);
 *   WEEK      both week tallies, the strips, both months (HV12);
 *   footer    how far the watch data reaches, in the warn tone when
 *             `day.fresh` is false, and any food waiting to be read (HV13).
 *
 * THE SHEET (HV14): the vitals as a list — head line, pace lines, every row,
 * the week's days, the month — then Fuel.
 *
 * HG15 / DT14 / HV16 — THE ENGINE OWNS EVERY NUMBER, GRADE, MEDAL AND
 * SENTENCE. This module prints every string as sent. It does no arithmetic,
 * formats no number, compares nothing and reads no clock. A result reaches a
 * class and a light through ONE lookup, `RESULT`; a value it does not know —
 * the old win / loss / push included — is no tone and a ⚪.
 *
 * HG13 / DT10 — NO READING IS NEVER A GRADE. `value_text: null` prints
 * `no reading`, faint, wears ⚪ and nothing in that row is toned. `result:
 * null` beside a value prints the value and no delta.
 *
 * DT15 — every label is untrusted: textContent only, through `el()`, emoji
 * included. The health desk's paragraph is retired (2026-12-10): a payload
 * that still carries one draws nothing for it.
 *
 * DT13 — display only: no buttons, no inputs, nothing filed. The face is one
 * role=button div that opens the sheet.
 *
 * HG10 / HP9 — nothing on this tile can be broken, so it keeps no run of
 * days, and the pace lines' words arrive in the payload, never from here.
 *
 * RULE 9: unknown keys are ignored, a missing array is an empty one, and a
 * hostile shape renders or vanishes — it never throws.
 */

import { el, genericCard } from '../lib/dom.js';
import { metersBlock, sheetBlock, waitingText, weekBlock } from './nutrition.js';

const TITLE = 'Health';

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

/** The result as a known key (`good` / `warn` / `bad`), or null. Exported: the fuel blocks read their tones through it (Nutrition-Tile-Bars-Spec, Page rule 2). */
export function known(result) {
  return typeof result === 'string' && Object.prototype.hasOwnProperty.call(RESULT, result) ? result : null;
}

function light(result) {
  const k = known(result);
  return el('span', { cls: 'doc-light', text: k ? RESULT[k] : UNGRADED, attrs: { 'aria-hidden': 'true' } });
}

// ------------------------------------------------------------------ the rows

/**
 * One row's parts, for the sheet's line and the face's cell alike. The grade,
 * the delta, `sub_text` and the ⭐ only beside a value (HG13); `when_label`
 * only when it is not the card's day.
 */
function partsOf(r, dayLabel) {
  const value = str(r.value_text);
  const reading = value !== '';
  const res = reading ? known(r.result) : null;
  const delta = reading && r.result !== null && r.result !== undefined ? str(r.delta_text) : '';
  const when = str(r.when_label) !== dayLabel ? str(r.when_label) : '';
  const sub = reading ? str(r.sub_text) : '';
  const icon = str(r.icon);
  return {
    id: str(r.id),
    none: reading ? '' : ' doc-line-none',
    light: light(res),
    icon: icon ? el('span', { cls: 'doc-icon', text: icon }) : null,
    label: el('span', { cls: 'doc-label', text: str(r.label) || str(r.id) }),
    value: el('span', { cls: reading ? 'doc-value' : 'doc-value doc-noread', text: reading ? value : 'no reading' }),
    delta: delta ? el('span', { cls: `doc-delta${res ? ` doc-delta-${res}` : ''}`, text: delta }) : null,
    when: when ? el('span', { cls: 'doc-when', text: when }) : null,
    sub: sub ? el('span', { cls: 'doc-sub', text: sub }) : null,
    best: reading && r.best === true ? el('span', { cls: 'doc-best', text: '⭐', attrs: { 'aria-label': 'best' } }) : null,
  };
}

/** The sheet's line: light · icon + label (+ faint when_label, + faint sub_text) · value · delta · ⭐. */
function statRow(r, dayLabel) {
  const p = partsOf(r, dayLabel);
  return el('div', { cls: `doc-line${p.id ? ` doc-line-${p.id}` : ''}${p.none}` }, [
    p.light,
    el('span', { cls: 'doc-label-cell' }, [el('span', { cls: 'doc-label-line' }, [p.icon, p.label]), p.when, p.sub]),
    p.value,
    el('span', { cls: 'doc-delta-cell' }, [p.delta]),
    el('span', { cls: 'doc-best-cell' }, [p.best]),
  ]);
}

/** The face's cell: icon + label and the light, the value and its ⭐, one small line, then whatever sits inside it (HV9, HV10). */
function statCell(r, dayLabel, wide, inside) {
  const p = partsOf(r, dayLabel);
  const small = [p.delta, p.when, p.sub].filter(Boolean);
  return el('div', { cls: `doc-cell${wide ? ' doc-cell-wide' : ''}${p.id ? ` doc-cell-${p.id}` : ''}${p.none}` }, [
    el('div', { cls: 'doc-cell-top' }, [el('span', { cls: 'readout doc-cell-name' }, [p.icon, p.label]), p.light]),
    el('div', { cls: 'doc-cell-figure' }, [p.value, p.best]),
    small.length ? el('div', { cls: 'doc-cell-small' }, small) : null,
    inside,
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

// ------------------------------------------------------------ the pace lines

/** `{label}` and `{text}` (+ faint `last week`), every word the engine's, or null (HP1–HP3, HP8, SP1). */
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

/** The sheet's head line: `{day.label}` · `{medal} {text} {title}` — each part only when sent (HG7). */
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

/** One half of the readout, or null when its payload sent nothing to say (HV5). */
function half(label, parts) {
  const said = parts.filter(Boolean);
  return said.length ? [el('span', { text: label }), ...said.map((text) => el('span', { cls: 'doc-said', text }))] : null;
}

/** HV5: the two scores side by side, each as sent; the dot belongs to the second and goes with it. */
function readoutRow(data, fuel) {
  const sc = obj(data && data.score) || {};
  const last = obj(fuel && fuel.last_day) || {};
  const vitals = half('VITALS', [str(sc.medal), str(sc.text), str(sc.title)]);
  const food = half('FUEL', [str(last.label), str(last.text)]);
  if (!vitals && !food) return null;
  return el('div', { cls: 'readout doc-readout' }, [
    vitals ? el('span', { cls: 'doc-half' }, vitals) : null,
    food ? el('span', { cls: 'doc-half' }, [vitals ? el('span', { cls: 'doc-dot', text: '·' }) : null, ...food]) : null,
  ]);
}

/** A section: its label over a hairline, the engine's date label on the right (HV7), then what it holds. */
function section(label, right, kids) {
  return el('div', { cls: 'doc-block' }, [
    el('div', { cls: 'readout doc-block-head' }, [el('span', { text: label }), right ? el('span', { text: right }) : null]),
    ...kids,
  ]);
}

const quiet = () => el('p', { cls: 'doc-quiet', text: 'No watch data yet.' });

/** The row drawn full width, with the pace line that is about it (HV9). */
const WIDE_ID = 'steps';

function vitalsBlock(data) {
  if (!data) return section('VITALS', '', [quiet()]);
  const rows = arr(data.rows).filter((r) => obj(r));
  const wide = rows.find((r) => r.id === WIDE_ID);
  const rest = rows.filter((r) => r !== wide);
  const pace = paceLine(data.pace);
  const inside = paceLine(data.steps_pace);
  const paceCell = (line) => el('div', { cls: 'doc-cell doc-cell-wide doc-cell-pace' }, [line]);
  return section('VITALS', '', [
    pace ? paceCell(pace) : null,
    wide ? statCell(wide, dayOf(data), true, inside) : inside ? paceCell(inside) : null,
    rest.length ? el('div', { cls: 'doc-grid' }, rest.map((r) => statCell(r, dayOf(data), false, null))) : null,
  ]);
}

/** HV15: the fuel could not be read; the reason is that tile's own. */
function fuelGone(tile) {
  const reason = str(obj(tile) && tile.error) || null;
  return el('p', { cls: 'doc-quiet doc-gone' }, [
    'Fuel unavailable ',
    el('span', { cls: 'doc-gone-mark', text: '⚠︎', attrs: { title: reason, 'aria-label': reason } }),
  ]);
}

/** One tally line in the quiet style, or null (HG8, HG9, NB8). */
function tally(v, which) {
  const text = str(v);
  return text ? el('p', { cls: `doc-tally doc-tally-${which}`, text }) : null;
}

const monthLine = (data) => tally(obj(data && data.month) && data.month.text, 'month');

/** Whose line it is: both engines send the same words for a week and a month, so each line is named. */
function tagged(tag, line) {
  return line ? el('div', { cls: 'doc-tally-row' }, [el('span', { cls: 'readout doc-tally-tag', text: tag }), line]) : null;
}

/** HV12: both weeks, then both months; nothing at all when neither payload has any of it. */
function weekSection(data, fuel) {
  const week = obj(data && data.week) || {};
  const kids = [
    tagged('VITALS', tally(week.text, 'week')),
    tagged('FUEL', fuel ? weekBlock(fuel) : null),
    tagged('VITALS', monthLine(data)),
    tagged('FUEL', tally(fuel && fuel.month_text, 'fuel-month')),
  ].filter(Boolean);
  return kids.length ? section('WEEK', str(week.week_label), kids) : null;
}

/** HV13: how far the watch reaches, and what is waiting to be read. */
function footer(data, fuel) {
  const through = str(data && data.through_label);
  const waiting = fuel ? waitingText(fuel) : '';
  if (!through && !waiting) return null;
  const old = through && obj(data.day) && data.day.fresh === false;
  return el('div', { cls: `readout doc-foot${old ? ' doc-foot-old' : ''}` }, [
    through ? `TELEMETRY THROUGH ${through}` : null,
    through && waiting ? ' · ' : null,
    waiting ? el('span', { cls: 'doc-foot-waiting', text: waiting }) : null,
  ]);
}

// ----------------------------------------------------------------- the sheet

/** `week.week_label`, then one line per day: label · a light per result · score_text · medal (HG8). */
function weekDays(data) {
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
  return el('div', { cls: 'doc-sec doc-sec-week' }, [label ? el('h3', { cls: 'readout doc-sec-head', text: label }) : null, ...lines]);
}

function vitalsSheet(data) {
  const top = head(data);
  const pace = paceLines(data);
  const rows = rowLines(data);
  const month = monthLine(data);
  return [
    top ? el('div', { cls: 'doc-sec doc-sec-head-line' }, [top]) : null,
    pace.length ? el('div', { cls: 'doc-sec doc-sec-pace' }, pace) : null,
    rows.childNodes.length ? el('div', { cls: 'doc-sec doc-sec-rows' }, [rows]) : null,
    weekDays(data),
    month ? el('div', { cls: 'doc-sec doc-sec-month' }, [month]) : null,
  ].filter(Boolean);
}

// ---------------------------------------------------------------------- tile

/** A lane's data, or null when it failed or has nothing in it (HV15). */
function laneData(tile) {
  const t = obj(tile);
  const data = t && t.status !== 'error' && t.status !== 'empty' ? obj(t.data) : null;
  return data && Object.keys(data).length ? data : null;
}

export function render(root, tile, ctx) {
  const fuelTile = obj(obj(ctx && ctx.snapshot) && ctx.snapshot.tiles)?.nutrition;
  const data = laneData(tile);
  const fuel = laneData(fuelTile);
  if (!data && !fuel) {
    genericCard(root, tile || {}); // rule 9
    return;
  }

  const day = data ? dayOf(data) : '';
  if (day && ctx && ctx.readout) ctx.readout.appendChild(el('span', { cls: 'readout', text: day }));

  const face = el('div', { cls: 'doc-face' }, [
    readoutRow(data, fuel),
    vitalsBlock(data),
    section('FUEL', str(obj(fuel && fuel.today) && fuel.today.label), [fuel ? metersBlock(fuel) : fuelGone(fuelTile)]),
    weekSection(data, fuel),
    footer(data, fuel),
  ]);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const open = () => openPanel(TITLE, (body) => {
      for (const part of data ? vitalsSheet(data) : [quiet()]) body.appendChild(part);
      body.appendChild(el('div', { cls: 'doc-fuel-sheet' }, [
        el('h3', { cls: 'readout doc-block-head', text: 'Fuel' }),
        fuel ? sheetBlock(fuel) : fuelGone(fuelTile),
      ]));
    });
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the day and the week');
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
