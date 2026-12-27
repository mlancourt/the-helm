#!/usr/bin/env node
/**
 * The Helm — the one agenda (vault Calendar-Agenda-Spec, CA1–CA17, and
 * Calendar-Dinner-Spec, DN1–DN11). Node, zero deps, no network. Every event,
 * reminder, meal and place here is invented.
 *
 *   node tools/test-calendar.js
 *
 * The reminders and local_events tiles' own tests live here now, against the
 * merged tile: the overdue rules, the Later split, `cont.`, safe links, stale
 * against gone. The shell's half of CA1 is in tools/test-shell.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { El, docListenerCount, fireDocEvent } = require('./dom-shim.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}
const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const bare = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$|\s\/\/ .*$/gm, '');
const txt = (n) => (n ? n.textContent : '');
const texts = (n, sel) => n.querySelectorAll(sel).map(txt);
const count = (n, sel) => n.querySelectorAll(sel).length;

// A fixed week. The page never asks what day it is, so neither does the test.
const D = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'];
const LABELS = ['Today', 'Tomorrow', 'Mon 12/28', 'Tue 12/29', 'Wed 12/30', 'Thu 12/31', 'Fri 1/1', 'Sat 1/2'];
const ev = (date, time_ct, title, x = {}) => ({ date, time_ct, end_ct: null, all_day: !time_ct, title, location: null, cal: 'wss', source: 'Invented', ...x });
const cal = (events = [], x = {}) => ({
  today: { date: D[0], weekday: 'Saturday', label: 'December 26' },
  moon: { phase: 'Waning gibbous' },
  days: D.map((date, i) => ({ date, label: LABELS[i], events: events.filter((e) => e.date === date) })),
  ...x,
});
const todo = (title, due, days, x = {}) => ({ title, list: 'Shop', due, due_time: null, days, overdue: false, flagged: false, priority: 'none', ...x });
const rems = (...items) => ({ count: items.length, overdue: 0, due_soon: 0, source: 'test', items });
const te = (title, x = {}) => ({ time: '06:00 PM - 09:00 PM', time_ct: '18:00', title, venue: 'The Green', link: `https://example.com/${encodeURIComponent(title)}`, source: 'Visit Nowhere', blurb: `blurb for ${title}`, multi_day: false, ...x });
const town = (byDay) => ({ days: Object.entries(byDay).map(([i, events]) => ({ date: D[i], label: LABELS[i], events })), errors: [] });
const night = (i, meal, x = {}) => ({ date: D[i], day: 'Xyz', meal, emoji: '🍝', vibe: 'Quick', vibe_emoji: '⚡', is_new: false, notes: '', ...x });
const plan = (nights, x = {}) => ({ date: D[0], meal: null, notes: 'TILE NOTE', verdict: 'HIT', week: { label: 'WEEK LABEL', status: 'proposed', days: [] }, nights, ...x });
const T = (data, status = 'ok', error = null) => ({ band: 'DAILY', status, error, data });
const click = (n) => { const e = { stopped: false, stopPropagation() { this.stopped = true; } }; (n.listeners.click || []).forEach((f) => f(e)); return e; };

(async () => {
  const mod = await import('../docs/tiles/calendar.js');
  const { sortRows, agenda, capRows, nextUp } = mod;

  /** Render one board card; its teardown is run at once unless asked for. */
  function draw({ c = T(cal()), r = T(rems()), t = T(town({})), n = T(plan([])), weather = null, wxTile = null, keep = false } = {}) {
    const face = new El('div'), readout = new El('span'), panels = [];
    const tiles = { calendar: c };
    if (r) tiles.reminders = r;
    if (t) tiles.local_events = t;
    if (n) tiles.dinner = n;
    if (wxTile) tiles.weather = T(wxTile);
    const down = mod.render(face, c, { id: 'calendar', title: '📅 Calendar', readout, snapshot: { tiles }, weather, pending: [],
      actions: { openPanel: (title, build) => { const body = new El('div'); build(body); panels.push({ title, body }); } } });
    if (down && !keep) down();
    return { face, readout, panels, down, tap: () => { click(face.querySelector('.cal-face')); return panels[panels.length - 1].body; } };
  }
  const filterOf = (body, name) => body.querySelectorAll('.cal-filter').find((b) => txt(b) === name);

  // ------------------------------------------------------------ CA7: merge + sort
  console.log('\nCA7 — one agenda per day');
  {
    const week = agenda(
      cal([ev(D[0], '14:00', 'E two'), ev(D[0], null, 'E all day'), ev(D[0], '09:00', 'E nine'), ev(D[1], '08:00', 'E tomorrow')]),
      rems(todo('R untimed', D[0], 0), todo('R ten', D[0], 0, { due_time: '10:00', flagged: true, priority: 'high' }), todo('R tomorrow', D[1], 1)),
      town({ 0: [te('T one', { time_ct: '13:00' }), te('T no clock', { time: 'All weekend', time_ct: null })] })
    );
    const today = week.days[0].rows.map((r) => r.title).join(' | ');
    check('all-day first, the lanes interleaved by time, untimed reminders last', today === 'E all day | T no clock | E nine | R ten | T one | E two | R untimed', today);
    check('a row lands on the day whose date string it equals', week.days[1].rows.map((r) => r.title).join() === 'E tomorrow,R tomorrow');
    check('every day of the window is there, empty or not', week.days.map((d) => d.label).join() === LABELS.join());
    check('⚑ and priority are carried', (() => { const r = week.days[0].rows.find((x) => x.title === 'R ten'); return r.flagged === true && r.priority === 'high'; })());
    const input = [{ rank: 1, time: '14:00', lane: 'mine' }, { rank: 1, time: '09:00', lane: 'town' }, { rank: 1, time: '09:00', lane: 'mine' }];
    check('sortRows is pure: a tie goes event, reminder, town, and the input is untouched', sortRows(input).map((r) => r.lane + r.time).join() === 'mine09:00,town09:00,mine14:00' && input[0].time === '14:00');
    check('a one-digit hour still sorts as a morning', agenda(cal([ev(D[0], '10:00', 'b'), ev(D[0], '9:30', 'a')]), {}, {}).days[0].rows.map((r) => r.title).join('') === 'ab');
  }
  {
    const d = draw({
      c: T(cal([ev(D[0], '08:30', 'Standup', { cal: 'wss' }), ev(D[0], '17:45', 'Pickup', { cal: 'family', location: 'Mock Fieldhouse' }), ev(D[0], null, 'Holiday', { cal: 'other' })])),
      r: T(rems(todo('Buy bolts', D[0], 0, { flagged: true, priority: 'high' }), todo('Plain one', D[0], 0, { due_time: '16:30' }))),
      t: T(town({ 0: [te('Beach Bands')] })),
    });
    const rows = d.face.querySelectorAll('.cal-row');
    const row = (title) => rows.find((r) => txt(r).includes(title));
    check('times print through the shared formatter', txt(row('Standup').querySelector('.cal-time')) === '8:30 AM' && txt(row('Plain one').querySelector('.cal-time')) === '4:30 PM');
    check('All day and Any time are the two words for no time', txt(row('Holiday').querySelector('.cal-time')) === 'All day' && txt(row('Buy bolts').querySelector('.cal-time')) === 'Any time');
    check('three marks: a bar in the calendar\'s tone, a ring, a pin', count(row('Standup'), '.cal-wss') === 1 && count(row('Pickup'), '.cal-family') === 1 && count(row('Holiday'), '.cal-other') === 1 && count(row('Buy bolts'), '.cal-ring') === 1 && txt(row('Beach Bands').querySelector('.cal-mark')) === '📍');
    check('a location is a quiet second line, and only when there is one', txt(row('Pickup').querySelector('.cal-note')) === 'Mock Fieldhouse' && count(row('Standup'), '.cal-note') === 0);
    check('a flagged reminder wears a labelled ⚑ and its priority chip', row('Buy bolts').querySelector('.cal-flag').getAttribute('aria-label') === 'flagged' && txt(row('Buy bolts').querySelector('.pill')) === 'high');
    check('priority "none" is no chip', count(row('Plain one'), '.pill') === 0 && !/none/.test(txt(d.face)));
    const a = row('Beach Bands');
    check('a town event is an external link, new tab, noopener', a.tagName === 'A' && a.getAttribute('href') === 'https://example.com/Beach%20Bands' && a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel')));
    check('no blurb and no source on the face', !/blurb for|Visit Nowhere/.test(txt(d.face)));
  }

  // --------------------------------------------------------------- the town lane
  console.log('\ntown events');
  {
    const fest = te('Fallfest', { multi_day: true });
    const d = draw({ t: T(town({ 0: [fest], 1: [fest, te('Twice'), te('Twice')], 2: [fest] })) });
    const marked = (n) => n.querySelectorAll('.cal-link').map((r) => (count(r, '.cal-cont') ? '1' : '0')).join('');
    check('cont. on a multi_day event after its first day only', marked(d.face) === '0100', marked(d.face));
    const sheet = d.tap();
    check('and on every later day in the sheet', marked(sheet) === '01001', marked(sheet));
    check('the sheet adds blurb, source and the event\'s own hours', count(sheet, '.cal-blurb') === 5 && texts(sheet, '.cal-source')[0] === 'Visit Nowhere' && /06:00 PM - 09:00 PM · The Green/.test(txt(sheet)));

    const r = draw({ t: T(town({ 0: [te('Junk link', { link: 'javascript:alert(1)' }), te('No link', { link: null }), te('No venue', { venue: '', time: '' }), { title: 'Bare' }, { venue: 'titleless' }, null] })) });
    const rows = r.face.querySelectorAll('.cal-row');
    check('an unsafe or missing link is a plain row, never an anchor', rows.length === 4 && count(r.face, '.cal-link') === 1 && !r.face.querySelectorAll('a').some((x) => /javascript/i.test(x.getAttribute('href'))), String(rows.length));
    check('a titleless event is dropped, a bare one drawn', /Bare/.test(txt(r.face)) && !/titleless/.test(txt(r.face)));
    check('a missing half leaves no separator behind', texts(r.face, '.cal-note').every((x) => !/^\s*·|·\s*$/.test(x)));
    const w = draw({ t: T(town({ 0: [te('Open house', { time: 'All weekend', time_ct: null })] })) });
    check('an event with no clock time prints its own words', /All weekend · The Green/.test(txt(w.face)));
  }

  // ------------------------------------------------------------------ CA6: overdue
  console.log('\nCA6 — a miss is never hidden');
  {
    const items = [
      todo('undated flagged', null, null, { flagged: true }), todo('today later', D[0], 0, { due_time: '16:30' }),
      todo('missed this morning', D[0], 0, { due_time: '09:00', overdue: true }), todo('badly overdue', '2026-12-17', -9, { overdue: true, flagged: true, priority: 'high' }),
      todo('no flag, late', '2026-12-25', -1), todo('undated plain', null, null), todo('far', '2027-01-20', 25), todo('nearer', '2027-01-08', 13),
    ];
    const busy = Array.from({ length: 9 }, (_, i) => ev(D[0], `1${i}:00`, `Busy ${i}`));
    const d = draw({ c: T(cal(busy)), r: T(rems(...items)) });
    const kids = d.face.querySelector('.cal-face').childNodes;
    const at = (cls) => kids.findIndex((n) => n.classList.contains(cls));
    check('worst first', texts(d.face.querySelector('.cal-overdue'), '.cal-title').join(' | ') === '⚑ badly overdue | no flag, late | missed this morning', texts(d.face.querySelector('.cal-overdue'), '.cal-title').join(' | '));
    check('above Today, on a face already full', at('cal-overdue') >= 0 && at('cal-overdue') < at('cal-day') && count(d.face, '.cal-more') === 1);
    check('each with its lateness; due earlier today is past due', texts(d.face, '.cal-late').join() === '9d overdue,1d overdue,past due', texts(d.face, '.cal-late').join());
    check('an item due later today is an agenda row, not a miss', !/today later/.test(txt(d.face.querySelector('.cal-overdue'))));
    check('no overdue, no block', count(draw().face, '.cal-overdue') === 0);

    // -- LATER and the To-do filter (the old tile's Later group)
    check('LATER counts dated-past-window plus undated', txt(d.face.querySelector('.cal-later')) === 'LATER · 4', txt(d.face.querySelector('.cal-later')));
    check('and is absent at zero', count(draw({ r: T(rems(todo('x', D[0], 0))) }).face, '.cal-later') === 0);
    const e = click(d.face.querySelector('.cal-later'));
    check('it opens the sheet once, on To-do, without opening the face\'s too', d.panels.length === 1 && e.stopped && filterOf(d.panels[0].body, 'To-do').getAttribute('aria-pressed') === 'true');
    const body = d.panels[0].body;
    const groups = body.querySelectorAll('.cal-day').filter((g) => ['Later', 'No date'].includes(txt(g.querySelector('.cal-day-label'))));
    check('Later nearest first, then No date flagged first', groups.map((g) => texts(g, '.cal-title').join()).join(' / ') === 'nearer,far / ⚑ undated flagged,undated plain', groups.map((g) => texts(g, '.cal-title').join()).join(' / '));
    check('the misses lead the To-do sheet too', count(body, '.cal-overdue') === 1);
    check('a titleless item is labelled, junk skipped', (() => { const x = draw({ r: T({ items: [{}, null, 'x', { title: 'ok', due: D[0], days: 0 }] }) }); click(x.face.querySelector('.cal-later')); return /\(untitled\)/.test(txt(x.panels[0].body)) && /ok/.test(txt(x.face)); })());
  }

  // --------------------------------------------------------------- CA8: the face
  console.log('\nCA8 — the face and its cap');
  {
    const days = (a, b) => [{ label: 'A', rows: Array(a).fill(1) }, { label: 'B', rows: Array(b).fill(1) }];
    const shape = (x) => `${x.days.map((d) => d.label + d.rows.length).join()}+${x.hidden}`;
    check('capRows: eight between the two days', shape(capRows(days(5, 6))) === 'A5,B3+3', shape(capRows(days(5, 6))));
    check('capRows: a day cut to nothing is dropped, a clear day stays', shape(capRows(days(9, 2))) === 'A8+3' && shape(capRows(days(9, 0))) === 'A8,B0+1');
    check('capRows: at the cap nothing is hidden', shape(capRows(days(4, 4))) === 'A4,B4+0');
    const evs = [...Array.from({ length: 6 }, (_, i) => ev(D[0], `1${i}:00`, `Now ${i}`)), ...Array.from({ length: 5 }, (_, i) => ev(D[1], `1${i}:00`, `Next ${i}`)), ev(D[2], '09:00', 'Monday thing')];
    const d = draw({ c: T(cal(evs)) });
    check('Today and Tomorrow only, eight rows, +N more for the rest of those two', count(d.face, '.cal-row') === 8 && txt(d.face.querySelector('.cal-more')) === '+3 more' && !/Monday thing/.test(txt(d.face)));
    const face = d.face.querySelector('.cal-face');
    const body = d.tap();
    check('a tap opens the sheet once, titled as the card', d.panels.length === 1 && d.panels[0].title === '📅 Calendar');
    check('on All, with every row of the week', filterOf(body, 'All').getAttribute('aria-pressed') === 'true' && count(body, '.cal-row') === 12);
    const key = (over) => { const ev_ = { key: 'Enter', preventDefault() {}, target: face, currentTarget: face, ...over }; face.listeners.keydown.forEach((f) => f(ev_)); };
    key({}); key({ target: {} }); key({ key: 'a' });
    check('Enter on the face opens it, Enter on something inside does not', d.panels.length === 2, String(d.panels.length));
    const l = draw({ t: T(town({ 0: [te('Linked')] })) });
    check('a tap on a link stays the link\'s', click(l.face.querySelector('.cal-link')).stopped && l.panels.length === 0);
    check('FULL WEEK is on the foot', txt(d.face.querySelector('.cal-full')) === 'FULL WEEK ›');
    const clear = draw();
    check('two clear days say so, once each', count(clear.face, '.empty') === 2 && count(clear.face, '.cal-more') === 0);
    const inert = new El('div');
    mod.render(inert, T(cal()), { snapshot: { tiles: {} }, actions: {} });
    check('no panel action: no button role, nothing thrown', inert.querySelector('.cal-face').getAttribute('role') === undefined);
  }

  // ---------------------------------------------------------------- CA4: next up
  console.log('\nCA4 — next up');
  {
    const at = (h, m = 0) => Date.UTC(2026, 11, 26, h, m);
    const timed = (h1, h2, end_ct, title = 'X') => ev(D[0], '12:00', title, { end_ct, start_utc: new Date(at(h1)).toISOString(), end_utc: new Date(at(h2)).toISOString() });
    const c = cal([timed(20, 21, '15:00'), timed(18, 19, '13:00')]);
    check('the soonest not yet started', nextUp(c, at(15, 50)) === 'NEXT UP · 2H 10M', nextUp(c, at(15, 50)));
    check('under an hour is minutes alone', nextUp(c, at(17, 20)) === 'NEXT UP · 40M', nextUp(c, at(17, 20)));
    check('part of a minute rounds up, never 0M', nextUp(c, at(17, 59) + 30000) === 'NEXT UP · 1M', nextUp(c, at(17, 59) + 30000));
    check('under way: NOW · UNTIL the event\'s own end', nextUp(c, at(18, 30)) === 'NOW · UNTIL 1:00 PM', nextUp(c, at(18, 30)));
    check('none left today is CLEAR', nextUp(c, at(23)) === 'CLEAR');
    check('nothing without start_utc', nextUp(cal([ev(D[0], '12:00', 'X')]), at(9)) === '');
    check('an offsetless string never counts', nextUp(cal([ev(D[0], '12:00', 'X', { start_utc: '2026-12-26T18:00:00' })]), at(9)) === '');
    const tomorrow = ev(D[1], '12:00', 'Later', { start_utc: '2026-12-27T18:00:00Z', end_utc: '2026-12-27T19:00:00Z' });
    check('tomorrow\'s event is not today\'s next', nextUp(cal([tomorrow]), at(9)) === 'CLEAR');
    check('hostile payloads are an empty string', [null, 5, [], {}, { days: 'x' }, { days: [null, { events: [null, { start_utc: 7 }] }] }].every((x) => nextUp(x) === ''));

    const soon = (ms) => new Date(Date.now() + ms).toISOString();
    const live = cal([ev(D[0], '12:00', 'X', { start_utc: soon(3600000 * 2), end_utc: soon(3600000 * 3) })]);
    const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
    const timers = new Set(); let ms = null;
    globalThis.setInterval = (fn, n) => { const h = { fn }; timers.add(h); ms = n; return h; };
    globalThis.clearInterval = (h) => timers.delete(h);
    try {
      const before = docListenerCount('visibilitychange');
      const d = draw({ c: T(live), keep: true });
      const span = d.readout.querySelector('.cal-next');
      check('it is written in the head slot, in the readout style', /^NEXT UP · /.test(txt(span)) && span.classList.contains('readout') && !/NEXT UP/.test(txt(d.face)));
      check('one timer, once a minute', timers.size === 1 && ms === 60000);
      live.days[0].events[0].start_utc = soon(-7200000); live.days[0].events[0].end_utc = soon(-3600000);
      global.document.hidden = true; [...timers][0].fn();
      check('hidden, it does not move', /^NEXT UP/.test(txt(span)));
      global.document.hidden = false; fireDocEvent('visibilitychange');
      check('back in view, it repaints at once', txt(span) === 'CLEAR', txt(span));
      d.down();
      check('the teardown leaves no timer and no listener', timers.size === 0 && docListenerCount('visibilitychange') === before);
      const old = draw({ c: T(cal([ev(D[0], '12:00', 'X')])), keep: true });
      check('an older snapshot has no readout and no timer', old.readout.childNodes.length === 0 && old.down === undefined && timers.size === 0);
    } finally { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; }
  }

  // ---------------------------------------------------------- CA5, CA9: today, sky
  console.log('\nCA5, CA9 — today and the weather');
  {
    const wx = (i, hi_f, lo_f, label) => ({ date: D[i], label, hi_f, lo_f, glyph_token: 'few' });
    const sun = (date) => ({ sun: { date, sunrise_ct: '07:20', sunset_ct: '16:23' } });
    const band = { days: [wx(0, 41, 28, 'Today'), wx(1, 39, 30, 'Sun'), wx(2, null, 20, 'Mon')] };
    const d = draw({ weather: band, wxTile: { ...sun(D[0]), fallback: { days: [wx(0, 99, 98, 'Today')] } } });
    const head = d.face.querySelector('.cal-today');
    check('the engine\'s words, verbatim', txt(head.querySelector('.cal-weekday')) === 'Saturday' && txt(head.querySelector('.cal-date')) === 'December 26'
      && /Lundi/.test(txt(draw({ c: T(cal([], { today: { date: D[0], weekday: 'Lundi', label: '5 octobre' } })) }).face)));
    check('high / low, sunset, moon', txt(head.querySelector('.cal-sky')) === '41° / 28°Sunset 4:23 PM · Waning gibbous', txt(head.querySelector('.cal-sky')));
    check('the icon is an svg from wx-icons', count(head, 'svg') === 1);
    check('the band wins over the engine\'s copy, and today\'s weather is drawn once', !/99°/.test(txt(d.face)) && txt(d.face).split('41° / 28°').length === 2);
    check('tomorrow carries its weekday and weather', texts(d.face, '.cal-day-head')[1] === 'Tomorrow · Sun39° / 30°', texts(d.face, '.cal-day-head')[1]);
    check('sunset is not drawn when sun.date is another day', !/Sunset/.test(txt(draw({ wxTile: sun(D[1]) }).face)));
    check('no moon, no moon', txt(draw({ c: T(cal([], { moon: undefined })), wxTile: sun(D[0]) }).face.querySelector('.cal-sky')) === 'Sunset 4:23 PM');
    const fb = draw({ weather: { days: [] }, wxTile: { fallback: { days: [wx(0, 50, 40, 'Today')] } } });
    check('with nothing from the band, the fallback\'s days', /50° \/ 40°/.test(txt(fb.face)));
    const none = draw();
    check('no weather at all draws none, and tomorrow is just Tomorrow', count(none.face, '.cal-wx') === 0 && texts(none.face, '.cal-day-label')[1] === 'Tomorrow');
    const sheet = d.tap();
    check('every matched day in the sheet has its weather; a one-sided row says which', count(sheet, '.cal-wx') === 3 && /Low 20°/.test(txt(sheet)));
    check('a missing today draws no words and never throws', [null, 'Monday', 5, {}, { weekday: 3 }].every((today) => !/Saturday|December/.test(txt(draw({ c: T(cal([], { today })) }).face))));
  }

  // ------------------------------------------------------------- CA10: countdowns
  console.log('\nCA10 — countdowns');
  {
    const cd = (kind, name, days_out, emoji = '🎣') => ({ kind, name, emoji, date: '2027-03-01', days_out });
    const chips = (countdowns) => draw({ c: T(cal([], { countdowns })) }).face.querySelectorAll('.cal-chip');
    const three = chips({ face: [cd('off', 'A', 0), cd('trip', 'B', 1), cd('date', 'C', 300)], all: [], trip_now: null });
    check('Today at zero, the plain number after', three.map((x) => txt(x.querySelector('.cal-chip-n'))).join() === 'Today,1,300');
    check('the emoji and name under it, the date in the tooltip', txt(three[0].querySelector('.cal-chip-name')) === '🎣 A' && three[0].getAttribute('title') === '2027-03-01');
    const cls = (x) => [x.className, ...x.childNodes.map((k) => k.className)].join('/');
    check('K7: the same classes at 0, 1 and 300 days', new Set(three.map(cls)).size === 1, three.map(cls).join(' | '));
    check('zero and one chip', chips({ face: [] }).length === 0 && chips(undefined).length === 0 && chips({ face: [cd('off', 'A', 4)] }).length === 1);
    const trip_now = { name: 'Mock Island', day: 3, of: 7 };
    const under = chips({ face: [cd('off', 'A', 4), cd('trip', 'Next', 40), cd('date', 'C', 9)], trip_now });
    check('a trip under way takes the trip chip', under.length === 3 && txt(under[1]) === 'Day 3 of 7✈️ Mock Island', under.map(txt).join(' | '));
    check('and with no trip chip it still shows, three at most', (() => { const x = chips({ face: [cd('off', 'A', 4), cd('date', 'C', 9), cd('date', 'E', 11)], trip_now }); return x.length === 3 && x.filter((n) => /Day 3/.test(txt(n))).length === 1; })());
    const bad = [null, 'x', cd('off', '', 3), cd('off', 'A', '5'), cd('off', 'A', -1), cd('off', 'A', 2.5), cd('off', 'A', null)];
    check('one it cannot state is not drawn', chips({ face: bad, trip_now: { name: 'x' } }).length === 0);
    check('the old holiday line is gone', !/Thanksgiving/.test(txt(draw({ c: T(cal([], { holiday: { name: 'Thanksgiving', emoji: '🦃', date: D[1], days_out: 1 } })) }).face)));
    const s = draw({ c: T(cal([], { countdowns: { face: [], all: [cd('off', 'Alpha', 0), cd('date', 'Beta', 12)] } })) });
    check('the sheet ends on the whole list: emoji, name, the date as sent, days', (() => { const g = s.tap().querySelector('.cal-count'); return texts(g, '.cal-count-row').join(' | ') === '🎣 Alpha2027-03-01today | 🎣 Beta2027-03-01in 12 days'; })(), texts(s.tap(), '.cal-count-row').join(' | '));
  }

  // ------------------------------------------------------------------ CA14: sheet
  console.log('\nCA14 — the sheet');
  {
    const d = draw({ c: T(cal([ev(D[0], '08:00', 'Mine one')])), r: T(rems(todo('Todo one', D[0], 0), todo('Miss', D[0], -2), todo('Later one', '2027-02-01', 37))), t: T(town({ 0: [te('Town one')] })) });
    const body = d.tap();
    const titles = () => texts(body, '.cal-title').join();
    check('four filters, real buttons', texts(body, '.cal-filter').join() === 'All,Mine,To-do,Town' && body.querySelectorAll('.cal-filter').every((b) => b.tagName === 'BUTTON'));
    check('All: the miss, then the day', titles() === 'Miss,Mine one,Town one,Todo one', titles());
    check('eight days, the empty ones with one quiet line', count(body, '.cal-day') === 8 && count(body, '.empty') === 7);
    click(filterOf(body, 'Mine'));
    check('Mine', titles() === 'Mine one' && count(body, '.cal-overdue') === 0, titles());
    check('one filter pressed at a time', body.querySelectorAll('.cal-filter').filter((b) => b.getAttribute('aria-pressed') === 'true').map(txt).join() === 'Mine');
    click(filterOf(body, 'To-do'));
    check('To-do', titles() === 'Miss,Todo one,Later one', titles());
    click(filterOf(body, 'Town'));
    check('Town', titles() === 'Town one', titles());
    check('the next open is All again', filterOf(d.tap(), 'All').getAttribute('aria-pressed') === 'true');
  }

  // ------------------------------------------------------------------ CA15: lanes
  console.log('\nCA15 — a lane that fails is its own problem');
  {
    const c = T(cal([ev(D[0], '08:00', 'Mine one')])), r = T(rems(todo('Todo one', D[0], 0))), t = T(town({ 0: [te('Town one')] }));
    const warns = (n) => n.querySelectorAll('.cal-warn').map((w) => w.getAttribute('title'));
    check('all well: no mark', warns(draw({ c, r, t }).face).length === 0);
    const st = draw({ c, r, t: { ...t, status: 'stale', error: 'one invented feed timed out' } });
    check('stale: its rows, and a ⚠︎ whose tooltip is the error', /Town one/.test(txt(st.face)) && warns(st.face).join() === 'one invented feed timed out' && /timed out/.test(st.face.querySelector('.cal-warn').getAttribute('aria-label')));
    check('stale with no tile.error: the payload\'s own errors, else some words', warns(draw({ c, r, t: { ...t, status: 'stale', data: { ...t.data, errors: ['a 503', 'b parse'] } } }).face).join() === 'a 503 · b parse' && !!warns(draw({ c, r: { ...r, status: 'stale' }, t }).face)[0]);
    for (const [name, gone] of [['error', T(r.data, 'error', 'invented')], ['null data', T(null)], ['absent', null]]) {
      const d = draw({ c, r: gone, t });
      const sheet = d.tap();
      check(`reminders ${name}: the other two draw, the face has only the ⚠︎`, /Mine one/.test(txt(d.face)) && /Town one/.test(txt(d.face)) && !/Todo one|unavailable/.test(txt(d.face)) && warns(d.face).length === 1);
      check(`  and the sheet says Reminders unavailable, under its own filter`, /Reminders unavailable/.test(txt(sheet)) && (click(filterOf(sheet, 'Town')), !/unavailable/.test(txt(sheet))));
    }
    const noTown = draw({ c, r, t: T(null, 'error', 'x') });
    check('town gone reads Town events unavailable in the sheet', /Town events unavailable/.test(txt(noTown.tap())) && !/unavailable/.test(txt(noTown.face)));
    const noCal = draw({ c: T(null, 'error', 'feed down'), r, t });
    check('the calendar gone: one quiet line, and the lanes', texts(noCal.face, '.cal-quiet').join() === 'Calendar unavailable' && /Todo one/.test(txt(noCal.face)) && /Town one/.test(txt(noCal.face)));
    check('  and no day is called clear that nobody read', count(noCal.face, '.empty') === 0);
    const kept = draw({ c: T(cal([], { countdowns: { face: [{ kind: 'off', name: 'A', emoji: '', date: D[1], days_out: 1 }], all: [] } }), 'error', 'feeds down'), r, t });
    check('  an error that still carries the engine\'s own words prints them', /Saturday/.test(txt(kept.face)) && count(kept.face, '.cal-chip') === 1);
    const allGone = draw({ c: T(null, 'error', 'x'), r: T(null, 'error', 'y'), t: null, n: null });
    check('every lane gone is the rule-9 card and nothing else', count(allGone.face, '.cal-face') === 0 && allGone.face.childNodes.length > 0);
  }

  // ------------------------------------------------------- DN1–DN9: the dinners
  console.log('\nDN — each day closes with its dinner');
  {
    const row = (n) => n.querySelector('.cal-dinner');
    const dayOf = (n, label) => n.querySelectorAll('.cal-day').find((x) => txt(x.querySelector('.cal-day-label')) === label);
    const meal = (n) => txt(n.querySelector('.cal-title'));

    // DN2: the row, verbatim.
    const full = night(0, 'Mock  <b>stew</b>, No. 9', { emoji: '🥘', is_new: true, vibe: 'Hearty', vibe_emoji: '🍲', notes: 'thaw it first' });
    const d = draw({ n: T(plan([full])) });
    const r0 = row(d.face);
    check('DINNER in the time column, in the readout style', txt(r0.childNodes[0]) === 'DINNER' && r0.childNodes[0].classList.contains('readout'));
    check('emoji, meal, new mark, vibe emoji, each as sent and in that order', txt(r0) === 'DINNER🥘Mock  <b>stew</b>, No. 9✨🍲', txt(r0));
    check('markup in a meal is text', count(r0, 'b') === 0);
    check('the two marks are labelled', texts(r0, '.cal-dinner-tag').join('') === '✨🍲' && r0.querySelectorAll('.cal-dinner-tag').map((x) => x.getAttribute('aria-label')).join() === 'new recipe,Hearty');
    check('the new mark only on is_new === true', [false, undefined, null, 'yes', 1].every((is_new) => !/✨/.test(txt(row(draw({ n: T(plan([night(0, 'Plain', { is_new })])) }).face)))));
    check('a missing emoji, vibe or vibe emoji draws the rest', txt(row(draw({ n: T(plan([{ date: D[0], meal: 'Bare' }])) }).face)) === 'DINNERBare');
    check('a null or empty meal draws no row', [null, '', '  ', undefined, {}].every((m) => count(draw({ n: T(plan([night(0, m)])) }).face, '.cal-dinner') === 0));
    check('nothing of the old card is printed: notes, verdict, week label, status', !/TILE NOTE|HIT|WEEK LABEL|proposed|Xyz|thaw/.test(txt(d.face)) && !/TILE NOTE|HIT|WEEK LABEL|proposed|Xyz/.test(txt(d.tap())));

    // DN3: its place.
    const busy = Array.from({ length: 9 }, (_, i) => ev(D[0], `1${i}:00`, `Busy ${i}`));
    const last = draw({ c: T(cal([ev(D[0], '18:00', 'Evening')])), r: T(rems(todo('Untimed', D[0], 0))), n: T(plan([night(0, 'Tonight')])) });
    const kids = dayOf(last.face, 'Today').childNodes;
    check('last in its day, after an untimed reminder', kids[kids.length - 1].classList.contains('cal-dinner') && /Untimed/.test(txt(kids[kids.length - 2])));
    const over = draw({ c: T(cal(busy)), n: T(plan([night(0, 'Tonight')])) });
    check('nine rows and a dinner: eight, the dinner, +1 more', count(over.face, '.cal-row') === 8 && meal(row(over.face)) === 'Tonight⚡' && txt(over.face.querySelector('.cal-more')) === '+1 more');
    const cut = draw({ c: T(cal([...busy, ev(D[1], '09:00', 'Cut')])), n: T(plan([night(1, 'Tomorrow night')])) });
    check('a tomorrow the cap emptied keeps its dinner, and its rows are counted', /Tomorrow night/.test(txt(dayOf(cut.face, 'Tomorrow'))) && !/Cut/.test(txt(cut.face)) && txt(cut.face.querySelector('.cal-more')) === '+2 more');
    check('a day with only a dinner is the dinner alone, not Clear', (() => { const x = dayOf(d.face, 'Today'); return x.childNodes.length === 2 && count(x, '.empty') === 0; })());

    // DN4: face and sheet. DN5: no night, no row.
    const wk = [night(0, 'M0', { notes: 'note 0' }), night(1, 'M1', { notes: 'note 1' }), night(2, 'M2'), night(5, 'M5', { notes: 'note 5' }), night(7, 'M7', { notes: 'note 7' })];
    const w = draw({ c: T(cal([ev(D[0], '08:00', 'Mine one')])), r: T(rems(todo('Todo one', D[0], 0))), t: T(town({ 0: [te('Town one')] })), n: T(plan(wk)) });
    check('the face draws two days at most, and no notes', w.face.querySelectorAll('.cal-dinner').map(meal).join() === 'M0⚡,M1⚡' && !/note \d/.test(txt(w.face)), w.face.querySelectorAll('.cal-dinner').map(meal).join());
    const sheet = w.tap();
    check('the sheet draws every night in the window, each on its day', sheet.querySelectorAll('.cal-day').map((x) => (row(x) ? meal(row(x)) : '-')).join() === 'M0⚡,M1⚡,M2⚡,-,-,M5⚡,-,M7⚡');
    check('with its note under it, and none where there is none', sheet.querySelectorAll('.cal-dinner').map((x) => texts(x, '.cal-note').join()).join('|') === 'note 0|note 1||note 5|note 7');
    check('a day with no night has no placeholder', txt(dayOf(sheet, LABELS[3])) === `${LABELS[3]}Clear.`, txt(dayOf(sheet, LABELS[3])));
    const shown = (f) => { click(filterOf(sheet, f)); return count(sheet, '.cal-dinner'); };
    check('All and Mine show them, To-do and Town do not', ['Mine', 'To-do', 'Town', 'All'].map(shown).join() === '5,0,0,5');

    // DN7: an older snapshot.
    const { nights, ...older } = plan([], { week: { days: [night(0, 'Old tonight'), night(1, 'Old tomorrow')] } });
    check('no nights key: the same match against week.days', draw({ n: T(older) }).face.querySelectorAll('.cal-dinner').map(meal).join() === 'Old tonight⚡,Old tomorrow⚡');
    check('an empty nights is the engine\'s word, not a missing key', count(draw({ n: T({ ...older, nights: [] }) }).face, '.cal-dinner') === 0);

    // DN8: the lane.
    const c = T(cal([ev(D[0], '08:00', 'Mine one')])), r = T(rems(todo('Todo one', D[0], 0))), t = T(town({ 0: [te('Town one')] }));
    const three = (n) => ['Mine one', 'Todo one', 'Town one'].every((x) => txt(n).includes(x));
    const warns = (n) => n.querySelectorAll('.cal-warn').map((x) => x.getAttribute('title')).join();
    const st = draw({ c, r, t, n: T(plan([night(0, 'Kept')]), 'stale', 'invented plan is old') });
    check('stale: its rows, the ⚠︎ with its error, nothing called unavailable', three(st.face) && /Kept/.test(txt(st.face)) && warns(st.face) === 'invented plan is old' && !/unavailable/.test(txt(st.tap())));
    for (const [name, n] of [['error', T(plan([night(0, 'Hidden')]), 'error', 'x')], ['null data', T(null)], ['absent', null]]) {
      const g = draw({ c, r, t, n });
      const s = g.tap();
      check(`${name}: no rows, the ⚠︎ alone on the face, the other lanes whole`, three(g.face) && count(g.face, '.cal-dinner') === 0 && g.face.querySelectorAll('.cal-warn').length === 1 && !/unavailable/.test(txt(g.face)));
      const says = (f) => { click(filterOf(s, f)); return /Dinner plan unavailable/.test(txt(s)) ? 1 : 0; };
      check('  and the sheet says so on All and Mine only', ['All', 'Mine', 'To-do', 'Town'].map(says).join('') === '1100');
    }
    const alone = draw({ c: T(null, 'error', 'x'), r: null, t: null, n: T(plan([night(0, 'Tonight'), night(2, 'Monday')])) });
    check('the calendar and the other lanes gone: the dinners still draw, no error card', texts(alone.face, '.cal-quiet').join() === 'Calendar unavailable' && alone.face.querySelectorAll('.cal-dinner').map(meal).join() === 'Tonight⚡,Monday⚡');
    const past = draw({ c: T(null, 'error', 'x'), n: T({ date: D[2], week: { days: [night(0, 'Eaten'), night(2, 'Due')] } }) });
    check('and never a night already past', past.face.querySelectorAll('.cal-dinner').map(meal).join() === 'Due⚡');

    // Hostile shapes.
    const bad = [null, 'x', 7, {}, [null, 3, 'x', [], {}], [{ meal: 'No date' }], [night(0, 'Nowhere', { date: '2031-01-01' })], [{ date: {}, meal: [] }]];
    let threw = null;
    for (const x of bad) for (const y of [plan(x), { week: x }, { week: { days: x } }, x]) {
      try { const g = draw({ c, r, t, n: T(y) }); if (!three(g.face) || count(g.tap(), '.cal-dinner') || /undefined|\[object|Nowhere|No date/.test(txt(g.face))) throw new Error(JSON.stringify(y)); } catch (e) { threw = threw || e; }
    }
    check('hostile nights draw nothing, throw nothing, and leave the day alone', !threw, threw && threw.stack);
    check('a good night beside a bad one still draws', meal(row(draw({ n: T(plan([null, {}, night(0, 'Good')])) }).face)) === 'Good⚡');

    // DN9: read-only.
    const quietTree = (n) => !Object.keys(n.listeners || {}).length && !['BUTTON', 'A', 'INPUT'].includes(n.tagName) && (n.childNodes || []).every(quietTree);
    check('no listener, button, link or input on a dinner row', quietTree(r0) && quietTree(row(sheet)));
  }

  // ------------------------------------------------------------ hostile and older
  console.log('\nhostile shapes, older payloads, the mock');
  {
    const junk = [null, undefined, 0, 'x', [], {}, { days: 'x', items: 7 }, { days: [null, 'x', 3, {}, { date: 5, events: 'x' }, { date: D[0], events: [null, 3, [], {}, { title: {}, time_ct: {}, location: [] }] }], items: [null, 3, [], { title: [], due: {}, days: 'x' }], today: [], moon: 'x', countdowns: 'x' }];
    let threw = null;
    for (const a of junk) for (const b of junk) for (const c of junk) {
      try { const d = draw({ c: T(a), r: T(b), t: T(c), weather: c, wxTile: b }); if (d.face.querySelector('.cal-face')) for (const f of d.tap().querySelectorAll('.cal-filter')) click(f); } catch (e) { threw = threw || e; }
    }
    check('no combination of junk throws, on the face or in the sheet', !threw, threw && threw.stack);
    const good = draw({ c: T(cal([ev(D[0], '08:00', 'Still here')])), r: T(junk[7]), t: T(junk[7]) });
    check('and the good lane still draws beside it', /Still here/.test(txt(good.face)));
    const markup = draw({ c: T(cal([ev(D[0], '08:00', '<b>bold</b>')])) });
    check('markup in a title is text', /<b>bold<\/b>/.test(txt(markup.face)) && count(markup.face, 'b') === 0);

    const old = { days: [{ date: D[0], events: [{ time_ct: '08:30', title: 'Old shape', cal: 'wss' }] }, { date: D[1], events: [] }] };
    const o = draw({ c: T(old), r: null, t: null, n: null });
    check('a bare two-day payload still draws', /Old shape/.test(txt(o.face)) && count(o.face, '.cal-day') === 2 && count(o.face, '.cal-chip') === 0 && o.readout.childNodes.length === 0);

    const mock = (flag) => JSON.parse(execFileSync('node', [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { maxBuffer: 1 << 26 })).tiles;
    const drawMock = (m) => draw({ c: m.calendar, r: m.reminders, t: m.local_events, n: m.dinner, wxTile: m.weather.data });
    const m = mock();
    check('mock: eight days, start_utc on every timed event, the moon, three chips', m.calendar.data.days.length === 8 && m.calendar.data.days.flatMap((d) => d.events).every((e) => e.all_day || /Z$/.test(e.start_utc)) && !!m.calendar.data.moon.phase && m.calendar.data.countdowns.face.length === 3);
    check('mock: every town event carries time_ct', m.local_events.data.days.flatMap((d) => d.events).every((e) => 'time_ct' in e));
    const f = drawMock(m).face;
    check('mock: a busy day in all three lanes, with a miss', count(f, '.cal-row') === 8 && count(f, '.cal-overdue') === 1 && count(f, '.cal-bar') > 0 && count(f, '.cal-link') > 0);
    check('mock: --cal-old and --cal-trip-now draw', count(drawMock(mock('--cal-old')).face, '.cal-row') > 0 && /Day 3 of 7/.test(txt(drawMock(mock('--cal-trip-now')).face)));
    const nightsOf = (n) => n.querySelectorAll('.cal-dinner').length;
    const wkSheet = drawMock(m).tap();
    check('mock: a new meal tonight, and a week over two plans with a gap between them', nightsOf(f) === 2 && /✨/.test(txt(f.querySelector('.cal-dinner'))) && wkSheet.querySelectorAll('.cal-day').slice(0, 8).map((x) => (nightsOf(x) ? 1 : 0)).join('') === '11100111');
    const face = (k) => drawMock(mock(`--cal-${k}`)).face;
    const wkend = face('dinner-weekend').querySelectorAll('.cal-day');
    check('mock: the dinner faces', nightsOf(wkend[0]) === 0 && nightsOf(wkend[1]) === 1 && nightsOf(face('dinner-old')) === 2 && nightsOf(face('dinner-stale')) === 2 && nightsOf(face('dinner-gone')) === 0 && count(face('empty'), '.cal-row') === 0 && nightsOf(face('empty')) === 2);
  }

  // ------------------------------------------------------------------ source scans
  console.log('\nthe scans (CA2, CA16, CA17)');
  {
    const SRC = bare(read('docs', 'tiles', 'calendar.js'));
    check('CA16: no Date on a string, no Date.parse', !/new Date|Date\.parse/.test(SRC));
    check('CA16: no month or weekday table', !/\b(January|October|December|Jan|Dec|Monday|Sunday|Mon|Sun)\b/.test(SRC));
    check('CA16: no day arithmetic', !/getTime|86400|864e5|getUTC|setDate|daysBetween|addDays/.test(SRC));
    check('CA16: one clock', (SRC.match(/Date\.now/g) || []).length === 1 && (SRC.match(/setInterval/g) || []).length === 1);
    check('CA9: no fetch and no NWS', !/fetch|nws|weather\.gov/i.test(SRC));
    check('rule 10: no markup', !/innerHTML|outerHTML|insertAdjacentHTML/.test(SRC));
    check('DN9: no food or vibe emoji: the marks it draws, and nothing else', [...new Set(SRC.match(/\p{Extended_Pictographic}/gu))].sort().join('') === ['📍', '⚑', '⚠', '✈', '✨'].sort().join(''), [...new Set(SRC.match(/\p{Extended_Pictographic}/gu))].join(' '));
    check('it stores nothing and files nothing', !/localStorage|submitEvent/.test(SRC));
    check('the retired modules are gone and nothing imports them', !['reminders', 'local_events', 'dinner'].some((x) => fs.existsSync(path.join(root, 'docs', 'tiles', `${x}.js`)) || new RegExp(`tiles/${x}\\.js`).test(read('docs', 'sw.js') + read('docs', 'app.js') + read('docs', 'tiles', '_registry.js'))));

    const css = read('docs', 'style.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((x) => ({ sel: x[1].trim(), body: x[2] }));
    const mine = rules.filter((x) => /\.cal-|\[data-tile="calendar"\]/.test(x.sel));
    check('CA2: the brackets and title are --text through the shared lamp', rules.some((x) => x.sel === '.card[data-tile="calendar"]' && /--lamp: var\(--text\)/.test(x.body)) && rules.some((x) => /::before/.test(x.sel) && x.sel.includes('[data-tile="calendar"]') && /border: 2px solid var\(--lamp\)/.test(x.body)));
    check('CA17: no animation, gradient, glow or picture', !mine.some((x) => /animation|transition|gradient|shadow|url\(|filter:/.test(x.body)), mine.filter((x) => /animation|transition|gradient|shadow|url\(|filter:/.test(x.body)).map((x) => x.sel).join(' | '));
    check('tokens only', mine.length > 20 && !mine.some((x) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(x.body)));
    check('CA6: the warning tone is the overdue block\'s alone', mine.filter((x) => /--warn/.test(x.body)).every((x) => /^\.cal-(overdue|late)\b/.test(x.sel)), mine.filter((x) => /--warn/.test(x.body)).map((x) => x.sel).join(' | '));
    check('K7: no tone on a chip', !mine.some((x) => /\.cal-(chip|count)/.test(x.sel) && /--(warn|bad|good|info|brass)/.test(x.body)));
    check('DN3: the dashed line only under another row', rules.some((x) => x.sel === '.cal-row + .cal-dinner' && x.body.trim() === 'border-top: 1px dashed var(--line);') && !mine.some((x) => /dashed/.test(x.body) && x.sel !== '.cal-row + .cal-dinner'));
    check('DN11: the accent is the DINNER label\'s alone', mine.filter((x) => /--brass/.test(x.body) && !/focus-visible/.test(x.sel)).map((x) => x.sel).join() === '.cal-dinner-label');
    check('the retired blocks are gone', !/\.rem-|\.lc-|\.dinner-/.test(css));
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => {
  console.error('\ntest run crashed:', e && e.stack);
  process.exit(1);
});
