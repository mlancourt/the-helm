/**
 * calendar — the one agenda (vault Calendar-Agenda-Spec CA1–CA17): Matt's
 * events, his reminders and the town events, on one face and one week sheet,
 * with each night's dinner closing its day (Calendar-Dinner-Spec DN1–DN11).
 *
 * Four lanes, four payloads. `reminders`, `local_events` and `dinner` keep
 * their own tiles in the snapshot (the registry marks them data-only) and are
 * read here off `ctx.snapshot`; one that fails never blanks the others (CA15).
 *
 * Rule 7 (CA16): this module does no calendar arithmetic. Every date, label
 * and count is the engine's string; a row belongs to a day when the two date
 * strings are equal. The one clock is the next-up readout, and it counts only
 * to `start_utc` / `end_utc`, which carry an offset (`msUntil` refuses the rest).
 */

import { el, clear, empty, genericCard, pill, safeUrl } from '../lib/dom.js';
import { countdown, ctClock, daysOutText, dueLabel, msUntil, shortDay } from '../lib/fmt.js';
import { wxIcon } from '../lib/wx-icons.js';

/** Agenda rows on the face, Today and Tomorrow together (CA8). Overdue is not counted. */
const FACE_ROWS = 8;
const FILTERS = [['all', 'All'], ['mine', 'Mine'], ['todo', 'To-do'], ['town', 'Town']];
const LANES = { mine: 'Calendar', todo: 'Reminders', town: 'Town events', dinner: 'Dinner plan' };

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const objs = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const num = (v) => typeof v === 'number' && Number.isFinite(v);
/** A Central wall clock that sorts as text ('09:00'), or ''. */
const hhmm = (v) => (ctClock(v) ? String(v).padStart(5, '0') : '');

// ---------------------------------------------------------------- the lanes → days

function eventRow(e) {
  const cal = str(e.cal).toLowerCase();
  const time = e.all_day ? '' : hhmm(e.time_ct);
  return { lane: 'mine', time, when: time ? ctClock(time) : 'All day', rank: time ? 1 : 0,
    title: str(e.title) || '(untitled)', note: str(e.location), tone: cal === 'family' || cal === 'wss' ? cal : 'other' };
}

function todoRow(r) {
  const time = hhmm(r.due_time);
  const priority = str(r.priority).toLowerCase();
  return { lane: 'todo', time, when: time ? ctClock(time) : 'Any time', rank: time ? 1 : 2,
    title: str(r.title) || '(untitled)', list: str(r.list), flagged: !!r.flagged,
    priority: priority === 'none' ? '' : priority, // "none" is Reminders' way of saying no priority
    due: str(r.due), days: num(r.days) ? r.days : null, overdue: r.overdue === true };
}

function townRow(e, cont) {
  const time = hhmm(e.time_ct);
  return { lane: 'town', time, when: ctClock(time), rank: time ? 1 : 0, title: str(e.title), note: str(e.venue),
    raw: str(e.time), link: str(e.link), blurb: str(e.blurb), source: str(e.source), cont };
}

const LANE_ORDER = { mine: 0, todo: 1, town: 2 };
/** CA7: all-day first, then by time, then the untimed reminders. */
export function sortRows(rows) {
  return [...rows].sort((a, b) => a.rank - b.rank || a.time.localeCompare(b.time) || LANE_ORDER[a.lane] - LANE_ORDER[b.lane]);
}

/** Nearest first; a tie goes to the flagged one, then the title. */
const byDays = (a, b) => a.days - b.days || Number(b.flagged) - Number(a.flagged) || a.title.localeCompare(b.title);

/** The plan's nights by date (DN2): the engine's window, or an older snapshot's one plan week (DN7). */
function dinners(data) {
  const d = obj(data);
  const nights = objs('nights' in d ? d.nights : obj(d.week).days).filter((n) => str(n.date) && str(n.meal));
  return new Map(nights.map((n) => [str(n.date), n]));
}

/**
 * The four payloads → {days: [{date, label, rows, dinner}], overdue, later, undated}.
 * `dinner` is that night's entry or null: it is not a row, so nothing that
 * sorts, caps or counts rows ever sees it (DN3).
 *
 * The calendar's own days are the window. A date only another lane has is
 * added after them, so an older two-day payload, or a calendar that failed,
 * still shows what the others know. Dinner adds a date only when the
 * calendar sent no days at all, and never a night already past.
 */
export function agenda(calendar, reminders, town, dinner) {
  const days = new Map();
  const at = (date, label) => {
    if (date && !days.has(date)) days.set(date, { date, label: label || shortDay(date), rows: [] });
    return days.get(date);
  };
  for (const d of objs(obj(calendar).days)) {
    const day = at(str(d.date), str(d.label));
    if (day) day.rows.push(...objs(d.events).map(eventRow));
  }
  const first = [...days.keys()].sort()[0] || '';

  // `cont.` is judged once, over the whole week in the engine's order.
  const seen = new Set();
  for (const d of objs(obj(town).days)) {
    for (const e of objs(d.events)) {
      const key = str(e.title).toLowerCase();
      if (!key) continue;
      const row = townRow(e, !!e.multi_day && seen.has(key));
      seen.add(key);
      const date = str(d.date);
      if (date >= first) at(date, str(d.label))?.rows.push(row);
    }
  }

  const overdue = [], later = [], undated = [];
  for (const r of objs(obj(reminders).items).map(todoRow)) {
    // The engine's word, its count, or a due date the window has already left behind.
    if (r.overdue || (r.days !== null && r.days < 0) || (r.due && r.due < first)) overdue.push(r);
    else if (!r.due) undated.push(r);
    else if (days.has(r.due) || (r.days !== null && r.days <= 7)) at(r.due).rows.push(r);
    else later.push(r);
  }

  const nights = dinners(dinner);
  if (!first) for (const date of nights.keys()) if (date >= str(obj(dinner).date)) at(date);
  return {
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d, rows: sortRows(d.rows), dinner: nights.get(d.date) || null })),
    overdue: overdue.sort(byDays), later: later.sort(byDays), undated: undated.sort(byDays),
  };
}

/** CA8: at most `max` rows across the days given. A day cut to nothing is dropped, unless it has a dinner; a day that had nothing stays. */
export function capRows(days, max = FACE_ROWS) {
  let left = max, hidden = 0;
  const shown = [];
  for (const d of days) {
    const rows = d.rows.slice(0, left);
    left -= rows.length;
    hidden += d.rows.length - rows.length;
    if (rows.length || !d.rows.length || d.dinner) shown.push({ ...d, rows });
  }
  return { days: shown, hidden };
}

/** CA4: the readout's words off today's timed events, or '' when no event in the payload carries `start_utc`. */
export function nextUp(calendar, now = Date.now()) {
  const days = objs(obj(calendar).days);
  const until = (iso) => msUntil(iso, now);
  if (!days.some((d) => objs(d.events).some((e) => until(e.start_utc) !== null))) return '';
  const today = str(obj(obj(calendar).today).date);
  const events = objs((days.find((d) => str(d.date) === today) || days[0]).events).filter((e) => until(e.start_utc) !== null);
  const on = events.find((e) => until(e.start_utc) <= 0 && until(e.end_utc) > 0);
  if (on) return ctClock(on.end_ct) ? `NOW · UNTIL ${ctClock(on.end_ct)}` : 'NOW';
  const next = Math.min(...events.map((e) => until(e.start_utc)).filter((ms) => ms > 0));
  if (!Number.isFinite(next)) return 'CLEAR';
  // Whole minutes, rounded up: the readout moves once a minute and never says 0m.
  return `NEXT UP · ${countdown(Math.ceil(next / 60000) * 60000).replace(/ \d+s$/, '').toUpperCase()}`;
}

// ------------------------------------------------------------------ what a lane says

/** 'ok' · 'stale' · 'gone' (error, absent, or nothing in it), and the reason (CA15). */
function laneState(tile) {
  const t = obj(tile);
  const gone = t.status === 'error' || !t.data || typeof t.data !== 'object' || Array.isArray(t.data);
  const errors = Array.isArray(obj(t.data).errors) ? obj(t.data).errors.map(str).filter(Boolean).join(' · ') : '';
  return { state: gone ? 'gone' : t.status === 'stale' ? 'stale' : 'ok', data: gone ? {} : t.data,
    reason: str(t.error) || errors || (tile ? 'no reason given' : 'not in this snapshot') };
}

function warnMark(lane, reason) {
  return el('span', { cls: 'cal-warn', text: '⚠︎', attrs: { title: reason, 'aria-label': `${LANES[lane]}: ${reason}` } });
}

/** The week the weather band holds, else the engine's offline copy (CA9): date → row. */
function weatherDays(ctx) {
  const band = objs(obj(ctx && ctx.weather).days);
  const rows = band.length ? band : objs(obj(obj(weatherData(ctx)).fallback).days);
  return new Map(rows.map((r) => [str(r.date), r]));
}
const weatherData = (ctx) => obj(obj(obj(obj(ctx && ctx.snapshot).tiles).weather).data);

function wxLine(row) {
  if (!row) return null;
  const hi = num(row.hi_f) ? `${Math.round(row.hi_f)}°` : '';
  const lo = num(row.lo_f) ? `${Math.round(row.lo_f)}°` : '';
  if (!hi && !lo) return null;
  return el('span', { cls: 'cal-wx' }, [
    wxIcon(row.glyph_token, { size: 16, night: row.label === 'Tonight' }),
    el('span', { text: hi && lo ? `${hi} / ${lo}` : hi ? `High ${hi}` : `Low ${lo}` }),
  ]);
}

// ---------------------------------------------------------------------------- rows

function mark(row) {
  if (row.lane === 'town') return el('span', { cls: 'cal-mark', text: '📍', attrs: { title: 'town event' } });
  if (row.lane === 'todo') return el('span', { cls: 'cal-mark cal-ring', attrs: { title: 'reminder' } });
  return el('span', { cls: `cal-mark cal-bar cal-${row.tone}`, attrs: { title: row.tone === 'other' ? 'calendar' : row.tone } });
}

function flag() {
  return el('span', { cls: 'cal-flag', text: '⚑ ', attrs: { title: 'flagged', 'aria-label': 'flagged' } });
}

/** One agenda row. `full` is the sheet: a reminder's list, a town event's own hours, blurb and source. */
function agendaRow(row, { full = false, when = row.when } = {}) {
  const notes = row.lane === 'town'
    ? [full || !row.time ? row.raw : '', row.note].filter(Boolean).join(' · ')
    : row.lane === 'todo' ? (full ? row.list : '') : row.note;
  const kids = [
    el('span', { cls: 'cal-time', text: when }),
    mark(row),
    el('span', { cls: 'cal-main' }, [
      el('span', { cls: 'cal-title' }, [row.flagged ? flag() : null, row.title]),
      notes ? el('span', { cls: 'cal-note', text: notes }) : null,
      full && row.blurb ? el('span', { cls: 'cal-blurb', text: row.blurb }) : null,
      full && row.source ? el('span', { cls: 'cal-source', text: row.source }) : null,
    ]),
    row.priority ? pill(row.priority) : null,
    row.cont ? el('span', { cls: 'cal-cont', text: 'cont.', attrs: { title: 'continues from an earlier day' } }) : null,
  ];
  const href = row.lane === 'town' ? safeUrl(row.link) : null;
  if (!href) return el('div', { cls: 'cal-row' }, kids);
  return el('a', { cls: 'cal-row cal-link', attrs: { href, target: '_blank', rel: 'noopener noreferrer' }, on: { click: (e) => e.stopPropagation() } }, kids);
}

/** DN2–DN4: the night's dinner, every string as sent; the sheet adds its note. */
function dinnerRow(n, full) {
  const vibe = str(n.vibe) || null;
  return el('div', { cls: 'cal-dinner' }, [
    el('span', { cls: 'readout cal-dinner-label', text: 'DINNER' }),
    el('span', { cls: 'cal-mark cal-dinner-food', text: str(n.emoji), attrs: { 'aria-hidden': 'true' } }),
    el('span', { cls: 'cal-main' }, [
      el('span', { cls: 'cal-title' }, [
        str(n.meal),
        n.is_new === true ? el('span', { cls: 'cal-dinner-tag', text: '✨', attrs: { title: 'New recipe', 'aria-label': 'new recipe' } }) : null,
        str(n.vibe_emoji) ? el('span', { cls: 'cal-dinner-tag', text: str(n.vibe_emoji), attrs: { title: vibe, 'aria-label': vibe } }) : null,
      ]),
      full && str(n.notes) ? el('span', { cls: 'cal-note', text: str(n.notes) }) : null,
    ]),
  ]);
}

/** CA6: every miss, worst first, above Today. The face's one warning tone. */
function overdueBlock(list) {
  if (!list.length) return null;
  return el('div', { cls: 'cal-overdue' }, list.map((r) => el('div', { cls: 'cal-late-row' }, [
    el('span', { cls: 'cal-mark cal-ring', attrs: { title: 'reminder' } }),
    el('span', { cls: 'cal-title' }, [r.flagged ? flag() : null, r.title]),
    r.priority ? pill(r.priority) : null,
    // Due earlier today is past its time but not a day late.
    el('span', { cls: 'cal-late', text: r.days !== null && r.days < 0 ? dueLabel(r.days).text : 'past due' }),
  ])));
}

/** A day: its label (tomorrow's weekday is the weather row's word), its weather, its rows, its dinner last. */
function dayBlock(day, wx, opts = {}) {
  const weekday = day.label === 'Tomorrow' && wx ? str(wx.label) : '';
  return el('div', { cls: 'cal-day' }, [
    el('div', { cls: 'readout cal-day-head' }, [
      el('span', { cls: 'cal-day-label', text: weekday ? `${day.label} · ${weekday}` : day.label }),
      opts.noWeather ? null : wxLine(wx),
    ]),
    ...day.rows.map((r) => agendaRow(r, opts)),
    day.dinner ? dinnerRow(day.dinner, opts.full) : day.rows.length ? null : empty('Clear.'),
  ]);
}

// ---------------------------------------------------------------------------- face

/** CA5: the engine's words left; the sky right. */
function todayBlock(today, wx, ctx, moon) {
  const sun = obj(weatherData(ctx).sun);
  const sunset = str(sun.date) && str(sun.date) === str(today.date) ? ctClock(sun.sunset_ct) : '';
  const sky = [sunset ? `Sunset ${sunset}` : '', str(obj(moon).phase)].filter(Boolean).join(' · ');
  const line = wxLine(wx);
  const weekday = str(today.weekday), label = str(today.label);
  if (!weekday && !label && !line && !sky) return null;
  return el('div', { cls: 'cal-today' }, [
    el('div', {}, [
      weekday ? el('div', { cls: 'cal-weekday', text: weekday }) : null,
      label ? el('div', { cls: 'cal-date', text: label }) : null,
    ]),
    el('div', { cls: 'cal-sky' }, [line, sky ? el('span', { text: sky }) : null]),
  ]);
}

const counted = (list) => objs(list).filter((c) => str(c.name) && Number.isInteger(c.days_out) && c.days_out >= 0);

/** CA10: up to three chips; a trip under way takes the trip's. No tone at any number (K7). */
function countdownStrip(countdowns) {
  const c = obj(countdowns);
  const chips = counted(c.face).slice(0, 3).map((x) => ({ kind: x.kind, big: x.days_out === 0 ? 'Today' : String(x.days_out), under: `${str(x.emoji)} ${str(x.name)}`.trim(), date: str(x.date) }));
  const t = obj(c.trip_now);
  if (str(t.name) && Number.isInteger(t.day) && Number.isInteger(t.of)) {
    const at = chips.findIndex((x) => x.kind === 'trip');
    chips.splice(at < 0 ? 1 : at, at < 0 && chips.length < 3 ? 0 : 1, { big: `Day ${t.day} of ${t.of}`, words: true, under: `✈️ ${str(t.name)}`, date: '' });
  }
  if (!chips.length) return null;
  return el('div', { cls: 'cal-chips' }, chips.map((x) => el('div', { cls: 'cal-chip', attrs: { title: x.date || null } }, [
    el('span', { cls: x.words ? 'cal-chip-n cal-chip-words' : 'cal-chip-n', text: x.big }),
    el('span', { cls: 'cal-chip-name', text: x.under }),
  ])));
}

// --------------------------------------------------------------------------- sheet

/** The sheet's filter. All on every open but LATER's. */
let filter = 'all';

function sheetBody(week, lanes, wx, countdowns) {
  return (body) => {
    const pane = el('div', { cls: 'cal-pane' });
    const paint = () => {
      clear(pane);
      const on = (lane) => filter === 'all' || filter === (lane === 'dinner' ? 'mine' : lane); // DN4: dinner is his
      const notes = Object.keys(LANES).filter((l) => on(l) && lanes[l].state !== 'ok').map((l) => el('span', { cls: 'cal-lane' }, [
        warnMark(l, lanes[l].reason), lanes[l].state === 'gone' ? ` ${LANES[l]} unavailable` : null,
      ]));
      if (notes.length) pane.appendChild(el('p', { cls: 'cal-notes' }, notes));
      const miss = on('todo') ? overdueBlock(week.overdue) : null;
      if (miss) pane.appendChild(miss);
      for (const d of week.days) pane.appendChild(dayBlock({ ...d, rows: d.rows.filter((r) => on(r.lane)), dinner: on('dinner') ? d.dinner : null }, wx.get(d.date), { full: true }));
      if (filter === 'todo') {
        for (const [label, list] of [['Later', week.later], ['No date', week.undated]]) {
          if (!list.length) continue;
          pane.appendChild(el('div', { cls: 'cal-day' }, [
            el('div', { cls: 'readout cal-day-head' }, [el('span', { cls: 'cal-day-label', text: label })]),
            ...list.map((r) => agendaRow(r, { full: true, when: r.due ? shortDay(r.due) : '' })),
          ]));
        }
      }
      const all = counted(obj(countdowns).all);
      if (all.length) {
        pane.appendChild(el('div', { cls: 'cal-day cal-count' }, [
          el('div', { cls: 'readout cal-day-head' }, [el('span', { cls: 'cal-day-label', text: 'Countdowns' })]),
          ...all.map((c) => el('div', { cls: 'cal-count-row' }, [
            el('span', { cls: 'cal-count-name', text: `${str(c.emoji)} ${str(c.name)}`.trim() }),
            el('span', { cls: 'cal-note', text: str(c.date) }),
            el('span', { cls: 'cal-count-n', text: daysOutText(c.days_out) }),
          ])),
        ]));
      }
    };
    const chips = FILTERS.map(([id, label]) => el('button', {
      cls: 'cal-filter', text: label, attrs: { type: 'button', 'aria-pressed': String(filter === id) },
      on: { click: () => {
        filter = id;
        chips.forEach((c, i) => c.setAttribute('aria-pressed', String(FILTERS[i][0] === id)));
        paint();
      } },
    }));
    body.appendChild(el('div', { cls: 'cal-filters' }, chips));
    body.appendChild(pane);
    paint();
  };
}

// ---------------------------------------------------------------------------- tile

/** The readout's clock: once a minute while the page is visible, and on its return. */
function startClock(paint) {
  const tick = () => { if (!document.hidden) paint(); };
  const id = setInterval(tick, 60000);
  document.addEventListener('visibilitychange', tick);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', tick);
  };
}

export function render(root, tile, ctx) {
  const tiles = obj(obj(ctx && ctx.snapshot).tiles);
  const lanes = { mine: laneState(tile), todo: laneState(tiles.reminders), town: laneState(tiles.local_events), dinner: laneState(tiles.dinner) };
  if (Object.values(lanes).every((l) => l.state === 'gone')) {
    genericCard(root, tile || {}); // rule 9
    return undefined;
  }

  // Every feed down still leaves the engine's own words: the day, the countdowns.
  const data = obj(obj(tile).data);
  const week = agenda(data, lanes.todo.data, lanes.town.data, lanes.dinner.data);
  // A day nobody could read is not a clear one.
  if (lanes.mine.state === 'gone') week.days = week.days.filter((d) => d.rows.length || d.dinner);
  const wx = weatherDays(ctx);
  const today = obj(data.today);
  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  const open = (as) => {
    filter = as;
    openPanel((ctx && ctx.title) || 'Calendar', sheetBody(week, lanes, wx, data.countdowns));
  };

  const { days, hidden } = capRows(week.days.slice(0, 2));
  const head = todayBlock(today, wx.get(str(today.date)), ctx, data.moon);
  const later = week.later.length + week.undated.length;
  const face = el('div', { cls: 'cal-face' }, [
    head,
    lanes.mine.state === 'gone' ? el('p', { cls: 'cal-quiet', text: 'Calendar unavailable' }) : null,
    overdueBlock(week.overdue),
    ...days.map((d) => dayBlock(d, wx.get(d.date), { noWeather: !!head && d.date === str(today.date) })),
    week.days.length ? null : empty('Nothing scheduled.'),
    hidden ? el('div', { cls: 'cal-more', text: `+${hidden} more` }) : null,
    countdownStrip(data.countdowns),
    el('div', { cls: 'readout cal-foot' }, [
      later ? el('button', {
        cls: 'cal-later', text: `LATER · ${later}`, attrs: { type: 'button' },
        on: { click: (e) => { e.stopPropagation(); if (openPanel) open('todo'); } },
      }) : null,
      ...['todo', 'town', 'dinner'].filter((l) => lanes[l].state !== 'ok').map((l) => warnMark(l, lanes[l].reason)),
      el('span', { cls: 'cal-full', text: 'FULL WEEK ›' }),
    ]),
  ]);

  if (openPanel) {
    face.classList.add('cal-tappable');
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the full week');
    face.addEventListener('click', () => open('all'));
    face.addEventListener('keydown', (e) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      open('all');
    });
  }
  root.appendChild(face);

  if (!ctx || !ctx.readout || !nextUp(data)) return undefined;
  const readout = el('span', { cls: 'readout cal-next', text: nextUp(data) });
  ctx.readout.appendChild(readout);
  return startClock(() => { readout.textContent = nextUp(data); });
}
