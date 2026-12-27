/**
 * captains_log — the Architect tile (vault Architect-Tile-Spec AT1–AT14): the
 * morning brief, and what is still open across the stack.
 *
 * TWO LANES, TWO PAYLOADS. This tile's own data is the Captain's Log brief;
 * `open_items` keeps its own tile in the snapshot (the registry marks it
 * data-only) and is read here off `ctx.snapshot`. One that fails never blanks
 * the other (AT12). The page's only sums are the two pile counts added, the
 * marks counted for the readout, and `+N more`.
 *
 * Another system in Matt's vault writes this at 06:02 every morning and has
 * fired 75 straight mornings. It is the first thing he reads. The engine
 * publishes it as `tiles.captains_log`.
 *
 * THIS TILE SUMMARIZES NOTHING. The brief is written headline-first and the
 * engine has already split headline from body. There is no model here, no
 * shortening of meaning, no cleverness — the face lays out what it was handed
 * and the sheet shows the whole of it. The only judgement in this file is
 * WHICH rows fit on the board, which is the same judgement `local_events`
 * makes for the same reason: a card is not a scroll.
 *
 * EVERY STRING ARRIVES AS PLAIN TEXT. The engine has already stripped every
 * markdown token and every [[wikilink]]. There is deliberately no stripper in
 * here: `**` or `[[` reaching the DOM is a bug in the producer, and papering
 * over it on the page would hide the one place it is visible.
 *
 * WHAT IS NEVER READ, AND WHY:
 *
 *   headline_exact  an engine-internal quality flag. A `false` renders
 *                   IDENTICALLY to a `true` — no asterisk, no "(truncated)",
 *                   no different tone, no title attribute. Matt must never be
 *                   able to see it, so this file never mentions it at all and
 *                   a source scan says so.
 *   emitted         presence is the signal. A section with nothing in it
 *                   renders nothing; a section the framework skipped today
 *                   arrives in `omitted[]` and gets its one dim line there.
 *
 * COUNTS (hard point 3). `resolved: true` items are excluded from `live_count`
 * by the engine, so nothing on this tile ever counts a raw `items.length`:
 *
 *   the brief's count   `live_count`, printed as it arrived, never recomputed.
 *   a section's count   that section's LIVE items — the engine publishes no
 *                       per-section number, and counting the resolved ones
 *                       back in would put a figure on the face that
 *                       contradicts `live_count` two lines away.
 *
 * The face therefore shows live items only. Resolved ones are finished work;
 * they are in the sheet, in payload order, dimmed and struck through.
 *
 * NO BUTTONS (hard point 5). `tag` is a display chip and nothing more — there
 * is no act/defer/drop control, no build_request, and this tile files no
 * events of any kind. The face is a tappable div, not a `<button>`, so the
 * shell's long-press-to-Explain still reaches it — same pattern as
 * `purser_due` and `bets_ledger`.
 *
 * NOTHING HERE HAS AN OPINION (hard point 9, standing ruling 9/11 + 9/16). No
 * age counter, no "day 3", no "still open", no urgency word the tile invents.
 * The brief says all of that in its own words when it means it. The single
 * exceptions are the not-today line, which is the tile saying what it is
 * showing (hard point 2), and the word on a dated item whose `overdue` the
 * engine set (AT9).
 *
 * RULE 7, THE DISQUALIFYING ONE: `brief_date` is a Central 'YYYY-MM-DD'
 * string and is NEVER handed to `new Date()`; it is printed as sent, and an
 * open item's date is its `date_label`. There is no `new Date`, no
 * `Date.parse` and no clock in this file, and a test asserts there never
 * will be.
 *
 * RULE 10: this is the longest untrusted string on the board and it quotes
 * real email text. Every headline, body, title and footer lands via
 * textContent, through `el()`.
 *
 * SHIP STATE (spec C13, as AT5/AT6 amend it). The brief's status rows arrive
 * as `ship_state: {rows: [{label, emoji, value}], quiet_day}`, `emoji` being
 * the Log's own mark: ✅, ⚠️ or 🚨. The readout counts the marks; the face
 * prints only the rows that are not ✅, in the Log's words, and never Overall
 * (the readout is Overall). The sheet has every row whole. A mark this file
 * does not know counts as flagged: it is never assumed green.
 *
 * FRESHNESS (spec C7, v1.7). The engine owns the clock and publishes
 * `freshness: {state, label}`: `today`; `waiting` (before 06:30, yesterday's
 * brief, a dim label, NO amber); `fired_no_brief` / `not_fired` (amber, the
 * engine's label verbatim plus the shown brief's own date). A snapshot with
 * no `freshness` falls back to the old union of `status: stale` and
 * `is_today: false`.
 */

import { el, empty, genericCard } from '../lib/dom.js';

const TITLE = 'Architect';

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** A plain object, or null. An array is not one — hostile payloads send both. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}

/** How many radar-shaped rows the board gets before the rest roll into "+ N more". */
const FACE_ROWS = 3;

/**
 * The live items of a section, in payload order.
 *
 * `resolved` is the engine's word for "this one is done", and the engine has
 * already sorted those last and already left them out of `live_count`. The
 * face follows it on both counts; the sheet shows them all.
 */
function liveItems(section) {
  return arr(section && section.items).map(obj).filter((i) => i && i.resolved !== true);
}

/**
 * The decision menus this section's LIVE items carry, in payload order, with
 * duplicates collapsed.
 *
 * `tag` IS THE MENU, and it is not a constant. The Captain's Log writes the
 * options it is offering — usually 'act / defer / drop', but 'act / drop' or
 * plain 'act' on a morning it deliberately withholds one — and the chip is
 * that string and nothing else. The tile must never show an option the brief
 * did not offer, so it composes no menu, knows none of the words, and has no
 * literal 'act', 'defer' or 'drop' anywhere in it (a source scan says so).
 *
 * Collapsed rather than one-per-row because a section normally runs on one
 * menu and would otherwise wear the same chip five times; when two rows
 * genuinely disagree, BOTH are shown, because picking one would put an option
 * on the header that half the rows below it were never offered.
 *
 * Live items only, like everything else on the face: a chip about a resolved
 * row that is not on the card is a menu for a decision already made.
 */
function menusOf(section) {
  const out = [];
  for (const item of liveItems(section)) {
    const tag = str(item.tag).trim();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/**
 * The brief shown is not today's.
 *
 * Two signals, either of which is the engine saying the same thing, and
 * either is enough: `status: "stale"` on the tile, or `is_today: false` in
 * the payload. Taking the union is the safe direction — a brief written in
 * today-tense and shown as today's when it is yesterday's is worse than an
 * empty tile, so a false positive costs a grey line and a false negative
 * costs Matt his morning.
 */
function notToday(tile, data) {
  const f = obj(data.freshness);
  if (f) return str(f.state) === 'fired_no_brief' || str(f.state) === 'not_fired';
  return str(tile && tile.status) === 'stale' || data.is_today === false;
}

/** C7: before 06:30 the engine shows yesterday's, labelled, and nothing is amber. */
function waiting(data) {
  const f = obj(data.freshness);
  return !!f && str(f.state) === 'waiting';
}

// ------------------------------------------------------------------ the face

/**
 * Hard point 2: the face carries its own date, and says the date is not today's.
 * With `freshness` the words are the engine's label (C7 — it knows whether the
 * Log fired); without it, the old line.
 */
function notTodayLine(data) {
  const when = [str(data.weekday), str(data.brief_date)].filter(Boolean).join(' ');
  const label = str(obj(data.freshness) && data.freshness.label);
  const text = label
    ? (when ? `${label} · showing ${when}` : label)
    : (when ? `${when} — not today's brief` : "not today's brief");
  return el('div', { cls: 'clog-not-today' }, [
    el('span', { cls: 'clog-not-today-mark', attrs: { 'aria-hidden': 'true' }, text: '⚠︎' }),
    el('span', { text }),
  ]);
}

/** C7 before 06:30: yesterday's brief, its date, the engine's label. Dim, never amber. */
function waitingLine(data) {
  const when = [str(data.weekday), str(data.brief_date)].filter(Boolean).join(' ');
  const label = str(data.freshness.label);
  return el('div', { cls: 'clog-waiting', text: [when, label].filter(Boolean).join(' · ') });
}

// ------------------------------------------------------------- ship state

/** The rows, or null when this snapshot predates C13 (the old face then runs). */
function shipRows(data) {
  const ship = obj(data.ship_state);
  if (!ship) return null;
  const rows = arr(ship.rows).map(obj).filter(Boolean);
  return rows.length ? rows : null;
}

const markOf = (row) => str(row.emoji).replace(/\uFE0F/g, '').trim();
const isOverall = (row) => str(row.label).trim().toLowerCase() === 'overall';

/** AT6: the rows the face prints — every one that is not ✅, Overall never. */
export function flaggedRows(data) {
  return (shipRows(obj(data) || {}) || []).filter((r) => !isOverall(r) && markOf(r) !== '✅');
}

/**
 * AT5: the readout's words and tone, counted from the marks and never read
 * out of a verdict. No rows to count (an older snapshot) is no verdict, only
 * the time. A brief that is not today's has no verdict and no time: its own
 * line under the readout says which brief this is. Before 06:30 (`waiting`)
 * that is not a fault, so it takes no tone (C7).
 */
export function readoutText(tile, data) {
  if (!data || notToday(tile, data)) return { text: 'NO BRIEF TODAY', tone: 'warn' };
  if (waiting(data)) return { text: 'NO BRIEF TODAY', tone: '' };
  const flagged = flaggedRows(data);
  let verdict = '';
  let tone = '';
  if (flagged.some((r) => markOf(r) === '🚨')) [verdict, tone] = ['ALERT', 'bad'];
  else if (flagged.length) [verdict, tone] = [`${flagged.length} ${flagged.length === 1 ? 'WANTS' : 'WANT'} A LOOK`, 'warn'];
  else if ((shipRows(data) || []).some((r) => !isOverall(r))) verdict = 'ALL CLEAR';
  return { text: [verdict, str(data.generated_at_ct)].filter(Boolean).join(' · '), tone };
}

/**
 * One flagged row: mark, label, the Log's own string whole. Two lines on the
 * face (a CSS clamp, never a rewrite); all of it in `title` and in the sheet.
 */
function shipRow(row) {
  const label = str(row.label);
  const value = str(row.value);
  return el('div', { cls: 'clog-ship-row' }, [
    el('span', { cls: 'clog-emoji', attrs: { 'aria-hidden': 'true' }, text: str(row.emoji) }),
    el('div', { cls: 'clog-ship-text clog-clamp', attrs: value ? { title: value } : undefined }, [
      label ? el('span', { cls: 'clog-ship-label', text: label }) : null,
      label && value ? ' — ' : null,
      el('span', { cls: 'clog-ship-value', text: value }),
    ]),
  ]);
}

/**
 * One row.
 *
 * `clamp` is the whole difference between the two kinds. A note is one of at
 * most two and it is the point of the brief, so its headline runs to as many
 * lines as it needs. A radar item is a glance, so it gets two lines and an
 * ellipsis — the rest of it is one tap away and never lost.
 *
 * The emoji span is always drawn, even when the payload has none, so the
 * headlines line up down the card. It is `aria-hidden`: the headline beside
 * it already carries the meaning, and a screen reader announcing "anchor" is
 * noise. Two glyphs is a legitimate value and fits — the slot is a minimum,
 * not a clip.
 */
function itemRow(item, clamp) {
  const o = obj(item) || {};
  return el('div', { cls: 'clog-item' }, [
    el('span', { cls: 'clog-emoji', attrs: { 'aria-hidden': 'true' }, text: str(o.emoji) }),
    el('div', {
      cls: clamp ? 'clog-headline clog-clamp' : 'clog-headline',
      text: str(o.headline),
    }),
  ]);
}

/**
 * A section on the face: its own title, its live count, and the act chip.
 *
 * `kind: 'note'` lays out unclamped and uncapped. EVERYTHING ELSE — radar, and
 * any `id`/`kind` the framework grows next week (hard point 8) — lays out as
 * the capped, clamped rows, because an unknown section could be any length and
 * a board that a new section can take over is a board that needs a deploy the
 * morning the framework self-tunes. The section still renders under its own
 * `title`, whatever that title is.
 */
function faceSection(section) {
  const s = obj(section) || {};
  const live = liveItems(s);
  // No rows, no heading. An empty section is not news, and a bare title with
  // nothing under it reads like a tile that failed.
  if (!live.length) return null;

  const isNote = str(s.kind) === 'note';
  const shown = isNote ? live : live.slice(0, FACE_ROWS);
  const hidden = live.length - shown.length;

  const marks = [el('span', { cls: 'clog-count', text: String(live.length) })];
  // The brief's own decision menu, verbatim. Never a word this file chose.
  for (const menu of menusOf(s)) marks.push(el('span', { cls: 'clog-menu', text: menu }));

  return el('div', { cls: 'clog-sec' }, [
    el('div', { cls: 'clog-sec-head' }, [
      el('h3', { cls: 'clog-sec-title', text: str(s.title) || str(s.id) || 'Section' }),
      el('div', { cls: 'clog-sec-marks' }, marks),
    ]),
    el('div', { cls: 'clog-items' }, shown.map((i) => itemRow(i, !isNote))),
    // Not a button and not its own tap target: the whole face already opens
    // the sheet, and a nested control inside it would only give the same
    // gesture two owners.
    hidden > 0 ? el('div', { cls: 'clog-more', text: `+ ${hidden} more →` }) : null,
  ]);
}

/** One dim line per section the framework did not emit today. */
function omittedLine(entry) {
  const o = obj(entry) || {};
  const name = str(o.title) || str(o.id);
  return el('div', { cls: 'clog-omitted', text: `${name || 'Section'} — omitted today` });
}

// ----------------------------------------------------------------- the sheet

/**
 * 'Monday 2026-09-21 · 06:11 CDT · v2.9 · scheduled · 7 items'.
 *
 * `live_count` printed exactly as the engine published it (hard point 3).
 * Nothing here adds anything up: hand this tile a payload whose `live_count`
 * disagrees with its own item arrays and it prints the engine's number, which
 * is the only way a disagreement is ever visible.
 */
function metaLine(data) {
  const count = Number(data.live_count);
  const bits = [
    [str(data.weekday), str(data.brief_date)].filter(Boolean).join(' '),
    str(data.generated_at_ct),
    str(data.framework_version),
    str(data.run_mode),
    Number.isFinite(count) ? `${count} ${count === 1 ? 'item' : 'items'}` : '',
  ].filter(Boolean);
  if (!bits.length) return null;
  return el('p', { cls: 'clog-meta', text: bits.join(' · ') });
}

/**
 * One full entry: ordinal, headline, body, tag.
 *
 * A resolved item is dimmed and struck through where it sits — the engine has
 * already sorted those last and the payload order is preserved exactly, never
 * re-sorted here.
 *
 * `body` may legitimately be '' and then no element is drawn at all: an empty
 * paragraph would leave a gap that reads like text that failed to arrive.
 */
function sheetEntry(item) {
  const o = obj(item) || {};
  const ord = str(o.ordinal);
  const body = str(o.body);
  const tag = str(o.tag);
  const resolved = o.resolved === true;

  return el('div', { cls: resolved ? 'clog-entry clog-entry-resolved' : 'clog-entry' }, [
    el('div', { cls: 'clog-entry-head' }, [
      el('span', { cls: 'clog-emoji', attrs: { 'aria-hidden': 'true' }, text: str(o.emoji) }),
      el('div', { cls: 'clog-entry-title' }, [
        ord ? el('span', { cls: 'clog-ord', text: ord }) : null,
        el('span', { cls: 'clog-entry-headline', text: str(o.headline) }),
      ]),
    ]),
    body ? el('p', { cls: 'clog-entry-body', text: body }) : null,
    tag ? el('span', { cls: 'clog-tag', text: tag }) : null,
  ]);
}

/** Ship State in full: every row, label then the whole value, wrapping. */
function shipSheet(data, rows) {
  const sec = arr(data.sections).map(obj).find((s) => s && str(s.kind) === 'state');
  const title = str(sec && sec.title) || 'Ship State';
  return el('div', { cls: 'clog-sheet-sec clog-ship-sheet' }, [
    el('h3', { cls: 'clog-sec-title', text: title }),
    ...rows.map((r) =>
      el('div', { cls: 'clog-ship-entry' }, [
        el('span', { cls: 'clog-emoji', attrs: { 'aria-hidden': 'true' }, text: str(r.emoji) }),
        el('div', { cls: 'clog-ship-entry-text' }, [
          el('span', { cls: 'clog-ship-label', text: str(r.label) }),
          ' ',
          el('span', { cls: 'clog-ship-full', text: str(r.value) }),
        ]),
      ])
    ),
  ]);
}

function sheetSection(section) {
  const s = obj(section) || {};
  const items = arr(s.items);
  if (!items.length) return null;
  return el('div', { cls: 'clog-sheet-sec' }, [
    el('h3', { cls: 'clog-sec-title', text: str(s.title) || str(s.id) || 'Section' }),
    ...items.map(sheetEntry),
  ]);
}

/**
 * The whole brief, in payload order, nothing hidden and nothing collapsed.
 *
 * No search, no filters. It is about 7 KB of text and it scrolls, which is
 * what a brief does on paper too.
 */
function sheetBody(data) {
  return (body) => {
    // C13: status first, then the narrative in payload order. With
    // `ship_state` the rows come from it (full values, wrapping); without it,
    // any `kind: "state"` section is simply moved to the top.
    const sections = arr(data.sections);
    const isState = (s) => str(obj(s) && s.kind) === 'state';
    const rows = shipRows(data);
    const parts = [
      metaLine(data),
      ...(rows ? [shipSheet(data, rows)] : sections.filter(isState).map(sheetSection)),
      ...sections.filter((s) => !isState(s)).map(sheetSection),
      ...arr(data.omitted).map(omittedLine),
    ].filter(Boolean);
    for (const p of parts) body.appendChild(p);

    // The footer is the brief's OWN bookkeeping, not an item of it — so it
    // comes last, under a rule, small and dim, and it never appears on the
    // face. `source` is the vault path, last of all and monospace, because it
    // is a path and reads as one.
    const footer = str(data.footer);
    const source = str(data.source);
    if (footer || source) {
      body.appendChild(
        el('div', { cls: 'clog-footer' }, [
          footer ? el('p', { cls: 'clog-footer-text', text: footer }) : null,
          source ? el('p', { cls: 'clog-source', text: source }) : null,
        ])
      );
    }
  };
}

// ---------------------------------------------------------------- open items

/** Open items the face shows before `+N more` (AT8). */
const OPEN_ROWS = 2;
/** AT9: dated items on the face, one fewer when the brief has something on it too. */
export const datedCap = (busy) => (busy ? 2 : 3);

/** The piles as sent: id, label (its id when it has none), count (its items' when that is not a whole number), items. */
function pilesOf(open) {
  return arr(open.piles).map(obj).filter(Boolean).map((p) => {
    const items = arr(p.items).map(obj).filter(Boolean);
    const n = Number.isInteger(p.count) && p.count >= 0 ? p.count : items.length;
    return { id: str(p.id), label: str(p.label) || str(p.id), n, items };
  });
}

/** The named piles, in the order named, as one: {n, items}. A pile not in the payload is nothing. */
function merged(open, ids) {
  const picked = ids.flatMap((id) => pilesOf(obj(open) || {}).filter((p) => p.id === id));
  return { n: picked.reduce((sum, p) => sum + p.n, 0), items: picked.flatMap((p) => p.items) };
}

/** AT8: what is on Matt, then what is waiting, as one list. */
export const openList = (open) => merged(open, ['cue', 'wait']);

/** One item: its date line when it has one (AT9), the sentence, and in the sheet its row id. */
function openItem(it, withRow) {
  const late = it.overdue === true;
  const when = [str(it.date_label), late ? 'overdue' : ''].filter(Boolean).join(' · ');
  const row = withRow ? str(it.row) : '';
  return el('div', { cls: 'clog-open-item' }, [
    when ? el('div', { cls: late ? 'readout clog-date clog-late' : 'readout clog-date', text: when }) : null,
    el('div', { cls: 'clog-sentence' }, [str(it.text), row ? el('span', { cls: 'clog-row-id', text: ` ${row}` }) : null]),
  ]);
}

/** A label with its count, then up to `max` items; `+N more` is what the count has past them. */
function openBlock(label, { n, items }, max, withRow) {
  const shown = items.slice(0, max);
  return el('div', { cls: 'clog-open' }, [
    el('div', { cls: 'readout clog-open-head', text: `${label} · ${n}` }),
    ...shown.map((it) => openItem(it, withRow)),
    !n && !shown.length ? el('div', { cls: 'clog-more', text: 'nothing' }) : null,
    n > shown.length ? el('div', { cls: 'clog-more', text: `+${n - shown.length} more` }) : null,
  ]);
}

/** AT12: the open items could not be read; the reason is that tile's own. */
function openGone(tile) {
  const reason = str(obj(tile) && tile.error) || (tile ? 'no reason given' : 'not in this snapshot');
  return el('p', { cls: 'clog-gone' }, [
    'Open items unavailable ',
    el('span', { cls: 'clog-gone-mark', text: '⚠︎', attrs: { title: reason, 'aria-label': reason } }),
  ]);
}

/** `Untagged: A1, A2`, when the payload names any. */
function rowList(label, v) {
  const rows = arr(obj(v) && v.rows).filter((r) => typeof r === 'string' && r);
  return rows.length ? el('p', { cls: 'clog-faint', text: `${label}: ${rows.join(', ')}` }) : null;
}

/** AT11: every pile on its own — On you, Waiting, Dated, then any this file has not met — and the lapses. */
function openSheet(open, tile) {
  const known = ['cue', 'wait', 'dated'];
  const piles = open ? pilesOf(open) : [];
  const ordered = [...known.flatMap((id) => piles.filter((p) => p.id === id)), ...piles.filter((p) => !known.includes(p.id))];
  return el('div', { cls: 'clog-open-sheet' }, [
    el('h3', { cls: 'clog-sec-title', text: 'Open items' }),
    ...(open
      ? [
        ...ordered.map((p) => openBlock(p.label, p, p.items.length, true)),
        rowList('Untagged', open.untagged),
        rowList('Bad tags', open.bad_tags),
        str(open.as_of_label) ? el('p', { cls: 'clog-faint', text: str(open.as_of_label) }) : null,
      ]
      : [openGone(tile)]),
  ]);
}

// ---------------------------------------------------------------------- tile

/** A lane's data, or null when it failed or has nothing in it (AT12). */
function laneData(tile) {
  const data = obj(tile) && tile.status !== 'error' ? obj(tile.data) : null;
  return data && Object.keys(data).length ? data : null;
}

export function render(root, tile, ctx) {
  const openTile = obj(obj(ctx && ctx.snapshot) && ctx.snapshot.tiles)?.open_items;
  const data = laneData(tile);
  const open = laneData(openTile);
  if (!data && !open) {
    genericCard(root, tile || {}); // rule 9
    return;
  }

  const stale = !!data && notToday(tile, data);
  const face = el('div', { cls: stale ? 'clog-face clog-face-stale' : 'clog-face' });

  const { text, tone } = readoutText(tile, data);
  if (text) face.appendChild(el('div', { cls: `readout clog-readout${tone ? ` clog-readout-${tone}` : ''}`, text }));
  if (stale) face.appendChild(notTodayLine(data));
  else if (data && waiting(data)) face.appendChild(waitingLine(data));

  // The brief: the rows that want a look, then the narrative (AT6, AT7), in
  // payload order. The framework decides what leads and the page gets no vote.
  const flagged = data ? flaggedRows(data) : [];
  const sections = data ? arr(data.sections).filter((s) => str(obj(s) && s.kind) !== 'state').map(faceSection).filter(Boolean) : [];
  if (flagged.length) face.appendChild(el('div', { cls: 'clog-ship' }, flagged.map(shipRow)));
  for (const node of sections) face.appendChild(node);
  // A snapshot from before Ship State names what was left out; since then the sheet does (C13).
  if (data && !shipRows(data)) for (const o of arr(data.omitted)) face.appendChild(omittedLine(o));
  if (!data) face.appendChild(empty('No brief.'));

  if (open) {
    face.appendChild(openBlock('OPEN', openList(open), OPEN_ROWS, false));
    face.appendChild(openBlock('DATED', merged(open, ['dated']), datedCap(flagged.length + sections.length > 0), false));
    // OI9: a row with no tag shows as a lapse, never silently.
    const untagged = obj(open.untagged) && open.untagged.count;
    if (Number.isInteger(untagged) && untagged > 0) face.appendChild(el('div', { cls: 'clog-faint', text: `${untagged} untagged` }));
  } else {
    face.appendChild(openGone(openTile));
  }

  const openPanel =
    ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  if (openPanel) {
    const show = () => openPanel(TITLE, (body) => {
      if (data) sheetBody(data)(body);
      else body.appendChild(empty('No brief.'));
      body.appendChild(openSheet(open, openTile));
    });
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the full brief and every open item');
    face.addEventListener('click', show);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        show();
      }
    });
    face.classList.add('clog-tappable');
  }

  root.appendChild(face);
}
