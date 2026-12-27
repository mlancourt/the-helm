/**
 * wss_gm — WSS.
 *
 * The business on one card (vault spec `WSS-Station-Spec.md`, WH1–WH12). It
 * draws five payloads, its own and four data-only ones read off
 * `ctx.snapshot.tiles`, top to bottom:
 *   1. the scorecard: three cells, revenue, rental and profit, whatever else
 *      `rows` holds, then the general manager's newest note. Tapping it opens
 *      the sheet: every row, every `more[]` line, the note in full;
 *   2. Invoices Out (`wss_invoices.js`) and Vendor Bills (`wss_ap.js`), each
 *      drawing what its own card's face drew;
 *   3. Site Pulse (`wss_traffic.js`): the week's three figures;
 *   4. the Crew Tape (`wss_tape.js`): the five newest rows.
 * Each section stands on its own payload (WH10): one that is missing or failed
 * is one grey line, a stale one greys in place over its own reason, and none
 * of them touches another.
 *
 * K11, WH12 — THE ENGINE OWNS EVERY NUMBER AND EVERY TONE. `value_text`,
 * `basis_text`, `vs_text`, every `more[]` line and every label print as sent
 * (`WSS-GM-Tile-Spec.md`, K1–K14). No arithmetic, no number formatting, no
 * clock. `result` reaches a class through ONE lookup, `TONE`; anything it does
 * not know is no tone. The tone sits on `vs_text` and nowhere else — the value
 * is always the text colour.
 *
 * K14 — the note, `unmapped_text` and every label are untrusted strings:
 * textContent only, through `el()`. `note: null` draws nothing.
 *
 * RULE 9: unknown keys are ignored, a missing array is an empty one, and a
 * hostile shape renders or vanishes — it never throws.
 */

import { el, genericCard } from '../lib/dom.js';
import { stat, tappable } from './bets_live.js';
import { invoicesFace, greys as invoicesGrey } from './wss_invoices.js';
import { billsFace, greys as billsGrey } from './wss_ap.js';
import { pulseFace } from './wss_traffic.js';
import { tapeFace, tapeAsOf, tapeSheet } from './wss_tape.js';

const TITLE = 'WSS';

/** WH4: the rows on the face, by id. Every other one is the sheet's. */
const FACE = ['revenue', 'rental', 'profit'];

/** The one place a result becomes a tone. Anything else is no tone. */
const TONE = { good: 'good', warn: 'warn', bad: 'bad' };

const arr = (v) => (Array.isArray(v) ? v : []);
/** Text as sent, or '' — a number is not text (K11: the page formats nothing). */
const str = (v) => (typeof v === 'string' ? v : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

function tone(result) {
  return typeof result === 'string' && Object.prototype.hasOwnProperty.call(TONE, result) ? TONE[result] : null;
}

// ------------------------------------------------------------------ the head

/** `vs plan 2027` off the engine's plan year, or `vs last year`. The year is printed, never computed. */
function basisWord(data) {
  const y = data.plan_year;
  return typeof y === 'number' && Number.isInteger(y) ? `vs plan ${y}` : 'vs last year';
}

function head(data) {
  const asOf = str(data.as_of_label);
  return el('div', { cls: 'gm-head' }, [
    asOf ? el('span', { cls: 'gm-asof', text: asOf }) : null,
    el('span', { cls: 'gm-basis-word', text: basisWord(data) }),
  ]);
}

// ------------------------------------------------------------------ the rows

/** One row: label · value over basis · vs. Only `vs_text` wears a tone. */
function scoreRow(r) {
  const id = str(r.id);
  const label = str(r.label) || id;
  const value = str(r.value_text);
  const basis = str(r.basis_text);
  const vs = str(r.vs_text);
  const t = vs ? tone(r.result) : null;
  return el('div', { cls: `gm-line${id ? ` gm-line-${id}` : ''}` }, [
    el('span', { cls: 'gm-label', text: label }),
    el('span', { cls: 'gm-value', text: value }),
    el('span', { cls: 'gm-basis', text: basis }),
    el('span', { cls: 'gm-vs-cell' }, [vs ? el('span', { cls: `gm-vs${t ? ` gm-vs-${t}` : ''}`, text: vs }) : null]),
  ]);
}

/** One cell of the face: the row's own strings, in the shared stat cell. */
function scoreCell(r) {
  const vs = str(r.vs_text);
  const t = vs ? tone(r.result) : null;
  const cell = stat(str(r.label) || r.id, str(r.value_text));
  cell.appendChild(el('span', { cls: 'gm-basis', text: str(r.basis_text) }));
  if (vs) cell.appendChild(el('span', { cls: `gm-vs${t ? ` gm-vs-${t}` : ''}`, text: vs }));
  return cell;
}

function rowsOf(data) {
  return arr(data.rows).filter((r) => obj(r));
}

// ------------------------------------------------------------------ the note

/** The note's head (`label · kind`, faint) and its text — or nothing at all. */
function noteParts(data, full) {
  const n = obj(data.note);
  if (!n) return [];
  const text = str(n.text);
  const meta = [str(n.label), str(n.kind)].filter(Boolean).join(' · ');
  if (!text && !meta) return [];
  return [
    meta ? el('p', { cls: 'gm-note-meta readout', text: meta }) : null,
    text ? el('p', { cls: full ? 'gm-note gm-note-full' : 'gm-note', text }) : null,
  ].filter(Boolean);
}

// ----------------------------------------------------------------- the sheet

function sheetBody(data) {
  return (body) => {
    body.appendChild(el('div', { cls: 'gm-sec gm-sec-rows' }, [head(data), el('div', { cls: 'gm-lines' }, rowsOf(data).map(scoreRow))]));
    const lines = arr(data.more)
      .map((m) => (obj(m) ? str(m.text) : str(m)))
      .filter(Boolean)
      .map((t) => el('div', { cls: 'gm-more' }, [el('span', { text: t })]));
    if (lines.length) body.appendChild(el('div', { cls: 'gm-sec gm-sec-more' }, lines));
    const un = str(data.unmapped_text);
    if (un) body.appendChild(el('div', { cls: 'gm-sec gm-sec-unmapped' }, [el('p', { cls: 'gm-unmapped', text: un })]));
    const note = noteParts(data, true);
    if (note.length) body.appendChild(el('div', { cls: 'gm-sec gm-sec-note' }, note));
  };
}

// -------------------------------------------------------------- the sections

/** A section's head: its name, a note beside it, and the link that says it opens. */
function secHead(name, note, link) {
  return el('div', { cls: 'wss-head' }, [
    el('h3', { cls: 'wss-name readout', text: name }),
    note ? el('span', { cls: 'wss-note readout', text: note }) : null,
    link ? el('span', { cls: 'wss-link readout', text: link }) : null,
  ]);
}

/** A node that opens a sheet, or the same node with no panel to open. */
function opens(node, openPanel, label, sheet) {
  if (!openPanel || !sheet) return node;
  tappable(node, () => openPanel(sheet.title, sheet.build));
  node.setAttribute('aria-label', label);
  return node;
}

const gone = (tile) => !tile || tile.status === 'error' || tile.status === 'missing';
const stale = (tile) => !!tile && tile.status === 'stale';

/** WH10: a section the card can name when its payload is gone, over that payload's own reason. */
function section(name, tile, grey, draw) {
  const sec = el('section', { cls: `wss-sec${grey && !gone(tile) ? ' card-degraded' : ''}` });
  if (gone(tile)) {
    sec.appendChild(secHead(name));
    sec.appendChild(el('p', { cls: 'wss-gone', text: `${name} unavailable` }));
  } else draw(sec);
  const reason = tile ? str(tile.error) : '';
  if (reason) sec.appendChild(el('p', { cls: 'wss-gone', text: reason }));
  return sec;
}

/** WH4–WH6: the cells, when they were read, and the note. Its reason is the shell's line, right above it. */
function scorecard(tile, openPanel) {
  const sec = el('section', { cls: `wss-sec${stale(tile) ? ' card-degraded' : ''}` });
  const data = obj(tile && tile.data);
  if (gone(tile) || !data || tile.status === 'empty') {
    sec.appendChild(el('p', { cls: 'gm-quiet', text: gone(tile) ? 'Scorecard unavailable' : 'No numbers yet.' }));
    return sec;
  }
  const rows = rowsOf(data);
  const cells = FACE.map((id) => rows.find((r) => r.id === id)).filter(Boolean);
  const asOf = str(data.as_of_label);
  const face = el('div', { cls: 'gm-face' }, [
    cells.length ? el('div', { cls: 'bets-stats' }, cells.map(scoreCell)) : null,
    el('div', { cls: 'wss-head' }, [
      asOf ? el('span', { cls: 'gm-asof', text: asOf }) : null,
      openPanel ? el('span', { cls: 'wss-link readout', text: 'SCORECARD ›' }) : null,
    ]),
    ...noteParts(data, false),
  ]);
  sec.appendChild(opens(face, openPanel, 'Open the WSS scorecard', { title: TITLE, build: sheetBody(data) }));
  return sec;
}

/** WH8: the week's figures, each in the tone its scoreboard row wears. */
function drawPulse(sec, tile, openPanel) {
  const { week, cells, lines, sheet } = pulseFace(tile);
  const face = el('div', { cls: 'wss-pulse' }, [
    secHead('Site Pulse', week, sheet && openPanel ? 'FULL STATS ›' : ''),
    cells.length ? el('div', { cls: 'bets-stats' }, cells.map((c) => stat(c.label, c.value, c.tone))) : null,
    ...lines,
  ]);
  sec.appendChild(opens(face, openPanel, 'Open the site pulse breakdown', sheet));
}

/** WH9: the head opens the day, however many rows fit under it. */
function drawTape(sec, tile, ctx, openPanel) {
  sec.appendChild(opens(secHead('Crew Tape', tapeAsOf(tile.data)), openPanel, 'Open the crew tape', tapeSheet(tile)));
  tapeFace(sec, tile, ctx);
}

// ---------------------------------------------------------------------- tile

export function render(root, tile, ctx) {
  const tiles = obj(ctx && ctx.snapshot && ctx.snapshot.tiles) || {};
  const [invoices, bills, pulse, tape] = ['wss_invoices', 'wss_ap', 'wss_traffic', 'wss_tape'].map((id) => obj(tiles[id]));
  if ([obj(tile), invoices, bills, pulse, tape].every(gone)) {
    genericCard(root, obj(tile));
    return;
  }
  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;

  root.appendChild(scorecard(obj(tile), openPanel));
  root.appendChild(section('Invoices Out', invoices, invoicesGrey(invoices), (sec) => invoicesFace(sec, invoices, ctx, secHead('Invoices Out'))));
  root.appendChild(section('Vendor Bills', bills, billsGrey(bills), (sec) => billsFace(sec, bills, ctx, secHead('Vendor Bills'))));
  root.appendChild(section('Site Pulse', pulse, stale(pulse), (sec) => drawPulse(sec, pulse, openPanel)));
  root.appendChild(section('Crew Tape', tape, stale(tape), (sec) => drawTape(sec, tape, ctx, openPanel)));
}
