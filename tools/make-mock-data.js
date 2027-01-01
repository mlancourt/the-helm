#!/usr/bin/env node
/**
 * The Helm — fake snapshot generator. Node, zero deps.
 *
 *   node tools/make-mock-data.js            > docs/mock/helm-data.json
 *   node tools/make-mock-data.js --pending  > docs/mock/pending.json
 *   node tools/make-mock-data.js --espn     > docs/mock/espn-today.json
 *   node tools/make-mock-data.js --cards-stale > docs/mock/cards-stale.json
 *   node tools/make-mock-data.js --cards-keep-net > docs/mock/cards-keep-net.json
 *   node tools/make-mock-data.js --newsstand-stale > docs/mock/newsstand-stale.json
 *   node tools/make-mock-data.js --top > docs/mock/top.json
 *   node tools/make-mock-data.js --events   > two POST /api/event bodies
 *
 * Git tracks helm-data, pending, espn-today and top; every other face is built
 * by `npm run mock` for a local server and ignored, and a test that needs one
 * runs this file with its flag.
 *
 * The `--espn` slate is the other half of `today_games`: that tile's games all
 * come from ESPN in the browser, so a snapshot alone cannot show it working.
 * See tools/mock-espn.js.
 *
 * EVERY value below is invented. No real bets, balances, people, feeds, or
 * calendar items ever land in this repo. League slugs and team abbreviations
 * are real because ESPN's API needs them; the games, lines, and money are not.
 *
 * Rule 7: business dates are plain 'YYYY-MM-DD' Central strings. We do date
 * arithmetic on the parts via Date.UTC and never hand a date-only string to
 * `new Date()`.
 */

const { todayGamesPayload, slate, PARLAY_EVT, COLLEGE_EVT } = require('./mock-espn.js');

const CT_YMD = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The one clock: read once, so a pinned `Date.now` makes the same file byte for byte (tools/test-mock.js). */
const NOW = Date.now();

const pad = (n) => String(n).padStart(2, '0');

/** Today's Central business date as 'YYYY-MM-DD'. */
function ctToday() {
  return CT_YMD.format(new Date(NOW));
}

/** Calendar arithmetic on a 'YYYY-MM-DD' string. Returns a string. */
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/**
 * The Monday of the Central week 'YYYY-MM-DD' falls in — what the Top 5's
 * `week_of` is. Read off the parts with Date.UTC (rule 7); a date-only string
 * is never handed to `new Date()`.
 */
function mondayOf(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(ymd, wd === 0 ? -6 : 1 - wd);
}

/**
 * 'YYYY-MM-DD' -> 'Sat 9/19', the way the engine writes a day heading for the
 * Lake Country tile. Built from the parts with Date.UTC — rule 7: a date-only
 * string is never handed to `new Date()`.
 */
function ctLabel(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${m}/${d}`;
}

/**
 * Central WALL-CLOCK stamp, `minutes` from now: 'YYYY-MM-DDTHH:MM'.
 *
 * The shape the engine publishes an auction's `ends_ct` in — already converted
 * to Central, so the page can print it verbatim (rule 7). Built here through
 * Intl with an explicit America/Chicago, exactly as lib/fmt.js does it, so the
 * "ends inside two hours" fixture is genuinely inside two hours wherever the
 * generator is run.
 */
const CT_STAMP = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  hourCycle: 'h23',
});

function ctStampIn(minutes) {
  const p = {};
  for (const part of CT_STAMP.formatToParts(new Date(NOW + minutes * 60000))) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * The same moment as a real UTC instant — an auction's `ends_utc` (v1.6.0).
 *
 * The countdown is counted from this and the wall stamp above is printed, so
 * the two MUST describe the same moment or the mock would teach the tile a
 * lie. Both are minted from one `NOW + minutes`, and the seconds are
 * flattened to :00 so the instant lands on the same minute the wall stamp
 * names rather than up to 59 seconds past it.
 */
function utcStampIn(minutes) {
  const t = NOW + minutes * 60000;
  return new Date(t - (t % 60000)).toISOString();
}

const nowIso = () => new Date(NOW).toISOString();
const agoIso = (mins) => new Date(NOW - mins * 60000).toISOString();
const aheadIso = (mins) => new Date(NOW + mins * 60000).toISOString();

/**
 * 'YYYY-MM-DD' -> {date, weekday, label} the way the engine writes them
 * ("Monday", "October 5"). Read off the parts with Date.UTC — rule 7.
 */
function todayWords(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const weekday = t.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const month = t.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  return { date: ymd, weekday, label: `${month} ${d}` };
}

const TODAY = ctToday();
const TOMORROW = addDays(TODAY, 1);

// Invented event ids in ESPN's real shapes: 9-digit for US leagues, 6-digit
// for soccer. These will not resolve against the live API — that is the point.
const EVT = {
  nfl1: '401770114',
  nfl2: '401770119',
  nba1: '401810422',
  soccer1: '731204',
};

function tile(band, data, status = 'ok', updatedAt = nowIso()) {
  return { band, updated_at: updatedAt, status, error: null, data };
}

/**
 * Wren (Wren-Tile-Spec WT3/WT12): the brief + her open questions, the shape
 * the engine's `wren()` publishes. Every person, company and line below is
 * invented (rule 1). Bold markers are left in, as the engine leaves them.
 */
/** The engine's `_wren_label()` (WT17): `Sun 4:39 AM` inside six days, else `Oct 30, 4:39 AM`, Central. */
function wrenLabel(t) {
  const hm = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
  const head = NOW - t.getTime() <= 6 * 86400e3
    ? t.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/Chicago' })
    : `${t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })},`;
  return `${head} ${hm}`;
}

/**
 * v1.2 (WT17/WT18): the mock is CARRIED — the brief was written 14 h ago and
 * a quiet pass ran an hour ago — so `?mock=1` shows the face Matt sees on a
 * weekend evening. `--wren-current` / `--wren-silent` flip it.
 */
function wrenTile() {
  const face = process.argv.includes('--wren-silent') ? 'silent' : process.argv.includes('--wren-current') ? 'current' : 'carried';
  const born = new Date(NOW - (face === 'current' ? 1 : 14) * 3600e3);
  const last = new Date(NOW - (face === 'silent' ? 20 : 1) * 3600e3);
  return tile('DAILY', {
    pass: { last_at: last.toISOString().replace(/\.\d{3}Z$/, 'Z'), last_label: wrenLabel(last), silent: face === 'silent' },
    brief: {
      path: `06-AI-Stack/Wren/Briefs/${TODAY.slice(0, 7)}/${TODAY} 0449 - Brief.md`,
      date: TODAY,
      generated_at: born.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      when_label: wrenLabel(born),
      carried: face !== 'current',
      title: 'Comms — mock morning, 4:52 CST',
      opening: 'Quiet-ish morning. Two things worth a minute; the rest can wait.',
      attention: [
        '**Pat Example (Acme Rentals) — fishing for a discount.** Third order this month, third ask. Hold price, offer free delivery. → draft ready',
        '**Riverbend Supply — the invoice is late again.** Nothing for you to do yet; I’d leave it until Friday.',
        '**Lee Sample — wants a date for the demo.** → your call: Tuesday or Thursday',
        '**A fourth line** that only the sheet shows.',
      ],
      people: ['**Aunt Example** — another joke about the weather. She likes hearing about the girls.'],
      record: ['The parts order shipped; tracking is in the thread.'],
      question_lines: ['Weekends: one morning sweep, or leave them quiet?'],
      extra: [{ title: 'For the crew', lines: ['**Mission Control → the Architect** — an invented mismatch.\n> paste this block'] }],
    },
    questions: [
      { qid: '3fa1c92b0e', date: TODAY, text: 'Weekends: one morning sweep, or leave them quiet? (re: cadence)' },
      { qid: '9b2e4d1c07', date: TODAY, text: 'Aunt Example — a nudge when it’s been a few weeks, or leave her to you? (re: Aunt Example)' },
    ],
  });
}

/**
 * Site Pulse (Site-Pulse-Tile-Spec S1–S10) — the shape the engine's
 * `wss_traffic()` publishes, modelled on its own assertions
 * (`_templates/test_wss_traffic.py`). Every number, query and path below is
 * invented. Deterministic: values are a function of the day's index.
 *
 * GA4 and Cloudflare reach yesterday; Search Console lags — its two newest
 * days are null, so its latest block is dated three days back (S4). The
 * oldest five days have no ratio (S10: fewer than three same-weekday points).
 * `ga4.checkouts` and `cf.threats` are metrics the contract does not name,
 * there so S9's "surfaced, never dropped" has something to surface.
 */
/**
 * Site Pulse's weekly scoreboard (Site-Pulse-Scoreboard-Spec SB1–SB11) — the
 * `weekly` block site-pulse.py writes and the engine passes through. Every
 * number and query below is invented. The window ends on Search Console's
 * newest day (three days back, as in the days[] above).
 *
 *   toned     all six face rows wear a tone (good / warn / bad), leads' change
 *             is 0 (no arrow), two searches flagged
 *   null-row  SB7: leads and net clicks have no 4-week average (hollow dots)
 *   ga4-gap   SB8: GA4 missing a day — its two rows print, untoned, no arrow
 */
function wssTrafficWeekly(kind = 'toned') {
  const end = addDays(TODAY, -3);
  const ratio = (w, avg, lower) => (w === null || avg === null || !avg || (lower && !w) ? null : Math.round((lower ? avg / w : w / avg) * 100) / 100);
  const row = (key, label, w, p, avg, lower = false) => ({
    key, label, w, p, avg, ratio: ratio(w, avg, lower), delta: w === null || p === null ? null : Math.round((w - p) * 10) / 10, lower_is_better: lower,
  });
  const rows = [
    row('clicks', 'Clicks', 212, 198, 224.5),                         // 0.94 warn
    row('clicks_net', 'Clicks, net of flagged', 171, 180, 168.25),    // 1.02 good
    row('mobile_clicks', 'Mobile clicks', 88, 91, 101.5),             // 0.87 warn
    row('mobile_impressions', 'Mobile impressions', 2610, 3950, 4120.75), // 0.63 bad
    row('organic_sessions', 'Organic sessions', 301, 287, 296.25),    // 1.02 good
    row('leads', 'Leads', 6, 6, 4.75),                                // 1.26 good, no change
    row('mobile_position', 'Mobile average position', 12.4, 11.8, 10.9, true), // 0.88 warn, slid 0.6
    row('desktop_clicks', 'Desktop clicks', 124, 107, 123),
    row('desktop_impressions', 'Desktop impressions', 8800, 9120, 30410.5),
  ];
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  let flagged = [
    { query: 'example rank checker query', w: { clicks: 31, impressions: 84, ctr: 36.9 }, p: { clicks: 19, impressions: 52, ctr: 36.5 } },
    { query: 'sample scrubber parts lookup', w: { clicks: 4, impressions: 30, ctr: 13.3 }, p: { clicks: 11, impressions: 28, ctr: 39.3 } },
  ];
  let gap = 0;
  if (kind === 'null-row') {
    Object.assign(by.leads, { avg: null, ratio: null });
    Object.assign(by.clicks_net, { avg: null, ratio: null });
    flagged = flagged.slice(0, 1);
  }
  if (kind === 'ga4-gap') {
    gap = 1;
    Object.assign(by.organic_sessions, { w: 254, ratio: null, delta: null });
    Object.assign(by.leads, { w: 5, ratio: null, delta: null });
  }
  return {
    window: { start: addDays(end, -6), end },
    prev_window: { start: addDays(end, -13), end: addDays(end, -7) },
    avg_window: { start: addDays(end, -41), end: addDays(end, -14), weeks: 4 },
    rows,
    flagged,
    ga4_gap_days: gap,
    sections_failed: [],
  };
}

function wssTrafficPayload({ gscDown = false, status = 'ok', weekly = 'toned' } = {}) {
  const m = (value, dod, baseline) => ({
    value,
    dod,
    baseline,
    ratio: baseline === null ? null : Math.round((value / baseline) * 100) / 100,
  });
  const days = [];
  for (let i = 0; i < 28; i++) {
    const date = addDays(TODAY, -(i + 1));
    const base = i < 23;                       // the oldest five have no baseline
    const wave = [0, 9, -4, 6, -11, 3, 14][i % 7];
    const sessions = 120 + wave - (i % 5);
    const ga4 = {
      date,
      pulled_at: nowIso(),
      final: i > 1,
      sessions: m(sessions, (i % 2 ? -1 : 1) * (3 + (i % 4)), base ? 131 : null),
      users: m(sessions - 14, i % 3 - 1, base ? 112 : null),
      leads: m(i % 4, i % 3 - 1, base ? 2 : null),
      carts: m(i % 3, 0, base ? 1 : null),
      purchases: m(i % 6 === 0 ? 1 : 0, 0, null),
      checkouts: m(i % 5 === 0 ? 1 : 0, 0, null),
      channels: { 'Organic Search': sessions - 40, Direct: 22, 'Paid Search': 14, Referral: 4 },
    };
    const gsc =
      i < 2 || (gscDown && i < 5)
        ? null
        : {
            date,
            pulled_at: nowIso(),
            clicks: m(48 + wave, wave, base ? 50 : null),
            impressions: m(2100 + wave * 20, wave * 20, base ? 2200 : null),
            ctr: m(2.3, 0.1, base ? 2.3 : null),
            position: m(8.4 + (i % 3) / 10, -0.2, base ? 8.1 : null),
          };
    const cf = {
      date,
      pulled_at: nowIso(),
      day_basis: 'UTC',
      requests: m(5400 + wave * 30, wave * 30, null),
      page_views: m(980 + wave * 5, wave * 5, null),
      err5xx_pct: m(i === 3 ? 0.4 : i === 9 ? 0.12 : 0, 0, null),   // CF has no baseline yet, as live
      threats: m(i % 4, 0, null),
    };
    days.push({ date, ga4, gsc, cf });
  }
  // The headline numbers the tests read: 0.66 → warn, 1.0 → good, 0.55 → bad, null → hollow.
  days[0].ga4.sessions = { value: 87, dod: -9, baseline: 131, ratio: 0.66 };
  days[0].ga4.leads = { value: 3, dod: 2, baseline: 1, ratio: null };
  days[0].ga4.carts = { value: 1, dod: 0, baseline: 1, ratio: 1.0 };
  if (!gscDown) {
    days[2].gsc.clicks = { value: 27, dod: -21, baseline: 49, ratio: 0.55 };
    days[2].gsc.impressions = { value: 2210, dod: 12, baseline: 2210, ratio: 1.0 };
    days[2].gsc.position = { value: 11.2, dod: 1.4, baseline: 8.0, ratio: 1.4 };
  }
  const first = (src) => (days.find((d) => d[src]) || {})[src] || null;
  const gen = `${TODAY}T06:17:03-06:00`;
  return {
    status,
    generated_at: gen,
    run_today: TODAY,
    latest: { ga4: first('ga4'), gsc: first('gsc'), cf: first('cf') },
    days,
    queries_top10: [
      ['example floor scrubber', 14, 210, 3.2, 4.1],
      ['ride on sweeper used', 11, 480, 6.8, 6.9],
      ['scrubber battery sample', 9, 160, 4.4, 9.0],
      ['walk behind scrubber rental', 7, 300, 9.1, 7.0],
      ['sweeper parts mock', 6, 95, 2.0, 2.2],
    ].map(([query, clicks, impressions, position, position_prev]) => ({ query, clicks, impressions, position, position_prev })),
    pages_top10: [
      ['/machines/example-mini-hd', 9, 88],
      ['/', 8, 410],
      ['/parts/sample-squeegee', 5, 120],
    ].map(([path, clicks, impressions]) => ({ path, clicks, impressions })),
    gsc_window: { start: addDays(TODAY, -9), end: addDays(TODAY, -3) },
    gsc_site: 'sc-domain:example.invalid',
    channels_7d: { organic: 412, paid: 96, direct: 74, referral: 21, other: 0 },
    channels_7d_days: 7,
    sources_status: {
      ga4: { ok: true, last_good: addDays(TODAY, -1), error: null, failing_since: null, fail_runs: 0 },
      gsc: gscDown
        ? { ok: false, last_good: addDays(TODAY, -6), error: '403 permission', failing_since: addDays(TODAY, -3), fail_runs: 3 }
        : { ok: true, last_good: addDays(TODAY, -3), error: null, failing_since: null, fail_runs: 0 },
      cf: { ok: true, last_good: addDays(TODAY, -1), error: null, failing_since: null, fail_runs: 0, day_basis: 'UTC' },
    },
    tripwire: { tag_gone: false, since: null },
    units: { ctr: '%', err5xx_pct: '%', position: 'rank' },
    lower_is_better: ['position', 'err5xx', 'err5xx_pct', 'threats'],
    weekly: weekly ? wssTrafficWeekly(weekly) : null,
    // Every device's impressions for the same week, in a row's own shape (WSS-Station-Spec WH8).
    impressions_week: { key: 'impressions', label: 'Impressions', w: 11410, p: 13070, avg: 14531.25, ratio: 0.79, delta: -1660, lower_is_better: false },
    source: '01-WSS/Projects/Website-Migration/State/traffic-pulse.json',
    ...(status === 'stale' ? { stale_since: addDays(TODAY, -2) } : {}),
  };
}

function wssTrafficSnapshot(kind) {
  const snap = snapshot();
  if (kind === 'gsc-down') snap.tiles.wss_traffic = tile('DAILY', wssTrafficPayload({ gscDown: true }));
  if (kind === 'null-row') snap.tiles.wss_traffic = tile('DAILY', wssTrafficPayload({ weekly: 'null-row' }));
  if (kind === 'ga4-gap') snap.tiles.wss_traffic = tile('DAILY', wssTrafficPayload({ weekly: 'ga4-gap' }));
  // SB11: an older file with no `weekly` — the engine passes None.
  if (kind === 'no-weekly') snap.tiles.wss_traffic = tile('DAILY', wssTrafficPayload({ weekly: null }));
  if (kind === 'stale') {
    const t = tile('DAILY', { ...wssTrafficPayload({ status: 'stale' }), generated_at: `${addDays(TODAY, -2)}T06:17:03-06:00` }, 'stale');
    t.error = `site-pulse last wrote ${addDays(TODAY, -2)}T06:17 — stale since ${addDays(TODAY, -2)}`;
    snap.tiles.wss_traffic = t;
  }
  if (kind === 'empty') {
    const t = tile('DAILY', {
      status: 'empty', generated_at: null, latest: { ga4: null, gsc: null, cf: null }, days: [],
      queries_top10: [], pages_top10: [], channels_7d: {}, sources_status: {}, tripwire: { tag_gone: false, since: null },
      source: '01-WSS/Projects/Website-Migration/State/traffic-pulse.json',
    }, 'stale');
    t.error = "traffic-pulse.json not written yet — site-pulse.py hasn't run";
    snap.tiles.wss_traffic = t;
  }
  return snap;
}

/**
 * Vendor Bills (AP-Bills-Tile-Spec AP1–AP12) — the shape the engine's
 * `wss_ap()` publishes, modelled on `_templates/test_wss_ap.py`. EVERY
 * vendor, invoice, record, customer and amount below is invented. Totals and
 * counts are the producer's (AP9): they are written here as the engine would
 * have summed them, and the page adds nothing up.
 *
 * kinds: normal (the default board) · stuck · held · adopted · nulls ·
 * older · empty · error.
 */
function wssApPayload(kind = 'normal') {
  const d1 = addDays(TODAY, -1);
  const d3 = addDays(TODAY, -3);
  const bill = (o) => ({
    state: 'created', vendor: 'Example Parts Co', invoice: 'EX-10021', total: 212.4, gl: '5030', record: 'P0101',
    description: 'Fictional Foods - P0101', inv_date: addDays(TODAY, -2), inv_label: ctLabel(addDays(TODAY, -2)).split(' ')[1],
    due: addDays(TODAY, 28), due_label: ctLabel(addDays(TODAY, 28)).split(' ')[1], note: '2 lines · tax 12.85',
    qbo_url: 'https://qbo.example.invalid/app/bill?txnId=90001', ...o,
  });
  const dayOf = (date, bills, total) => ({ date, label: ctLabel(date), count: bills.length, total, bills });
  const heldRow = (o) => ({
    vendor: 'Sample Supply', invoice: 'SS-55120', total: 31.6, po: 'VERBAL-EXAMPLE',
    why: 'no Tracker record on the PO field (PO VERBAL-EXAMPLE) — an AP-workflow invoice, enter it by hand',
    since: d1, since_label: ctLabel(d1), days: 1, ...o,
  });
  const unbilledRow = (o) => ({
    vendor: 'Demo Filters Inc', invoice: 'DF-3300', total: 84.25, landed_label: ctLabel(TODAY) + ' 6:30 AM',
    why: 'not seen by the fleet engine yet', stuck: false, ...o,
  });
  const base = {
    status: 'ok', today: TODAY, last_day: null, today_so_far: { count: 0, total: 0 }, days: [], held: [], held_older: 0,
    unbilled: [], source: '01-WSS/Projects/WSS-Dashboard/_runtime/ap-seen.json',
  };
  if (kind === 'empty' || kind === 'error') return { ...base, status: 'empty' };
  if (kind === 'held') return { ...base, held: [heldRow({}), heldRow({ vendor: 'Sample Supply', invoice: 'SS-55001', total: null, since: d3, since_label: ctLabel(d3), days: 3, why: 'no vendor match in QuickBooks for "SAMPLE SUPPLY"' })] };
  if (kind === 'older') return { ...base, held_older: 4 };
  if (kind === 'stuck') {
    return {
      ...base,
      unbilled: [
        unbilledRow({ invoice: 'DF-3291', landed_label: ctLabel(addDays(TODAY, -2)) + ' 6:30 PM', why: 'waiting for the bill pass', stuck: true }),
        unbilledRow({}),
      ],
    };
  }
  if (kind === 'adopted') {
    const b = [bill({ state: 'adopted', vendor: 'Example Parts Co', invoice: 'EX-10007', total: 55.5, note: '1 line · count 2 in QuickBooks', qbo_url: null })];
    return { ...base, last_day: { date: d1, label: ctLabel(d1), count: 1, total: 55.5 }, days: [dayOf(d1, b, 55.5)] };
  }
  if (kind === 'nulls') {
    const b = [bill({ vendor: null, invoice: null, total: null, gl: null, record: null, description: '', inv_date: null, inv_label: null, due: null, due_label: null, note: '', qbo_url: null, state: 'created' })];
    return {
      ...base,
      last_day: { date: d1, label: ctLabel(d1), count: 1, total: 0 },
      days: [dayOf(d1, b, 0)],
      held: [heldRow({ vendor: null, invoice: null, total: null, po: null, why: '', since: null, since_label: null, days: null })],
      unbilled: [unbilledRow({ vendor: null, invoice: null, total: null, landed_label: null, why: '' })],
    };
  }
  // normal: yesterday's three bills headline the face, two more today, one held, one waiting.
  const yday = [
    bill({ vendor: 'Demo Filters Inc', invoice: 'DF-3288', total: 264.05, record: 'P0103', description: 'Imaginary Motors - P0103', note: '5 lines', qbo_url: 'https://qbo.example.invalid/app/bill?txnId=90002' }),
    bill({}),
    bill({ invoice: 'EX-10044', total: 301.77, record: 'P0099', description: 'Pretend Woodworks - P0099', note: '2 lines · freight 12.50 · other 3.00 (fuel surcharge)', qbo_url: 'javascript:alert(1)' }),
  ];
  const today = [
    bill({ vendor: 'Sample Supply', invoice: 'SS-55190', total: 120.0, record: 'S0042', description: 'Make-Believe Dairy - S0042', inv_date: d1, inv_label: ctLabel(d1).split(' ')[1], note: '1 line', qbo_url: 'https://qbo.example.invalid/app/bill?txnId=90010' }),
    bill({ state: 'adopted', vendor: 'Example Parts Co', invoice: 'EX-10050', total: 176.35, note: '3 lines · count 2 in QuickBooks', qbo_url: 'https://qbo.example.invalid/app/bill?txnId=90011' }),
  ];
  return {
    ...base,
    last_day: { date: d1, label: ctLabel(d1), count: 3, total: 778.22 },
    today_so_far: { count: 2, total: 296.35 },
    days: [dayOf(TODAY, today, 296.35), dayOf(d1, yday, 778.22)],
    held: [heldRow({})],
    unbilled: [unbilledRow({})],
  };
}

function wssApSnapshot(kind) {
  const snap = snapshot();
  const t = tile('DAILY', wssApPayload(kind), kind === 'error' ? 'error' : 'ok');
  if (kind === 'error') t.error = "ap-seen.json not found — the fleet engine's bill ledger is missing";
  snap.tiles.wss_ap = t;
  return snap;
}

/**
 * Open items (Open-Items-Tile-Spec OI1–OI13; drawn by captains_log) — the shape the engine's
 * `open_items()` publishes, modelled on `_templates/test_open_items.py`.
 * EVERY row id and sentence below is invented; none is the register's. The
 * piles arrive sorted, counted and labelled (OI7/OI8): the page adds nothing.
 *
 * kinds: normal (all three piles past two) · one-empty · overdue · untagged ·
 * bad-tags · empty · stale · error.
 */
function openItemsPayload(kind = 'normal') {
  const yr = Number(TODAY.slice(0, 4));
  const dated = (row, ymd, text) => ({
    row, text, date: ymd,
    date_label: ctLabel(ymd) + (Number(ymd.slice(0, 4)) === yr ? '' : `/${ymd.slice(2, 4)}`),
    overdue: ymd < TODAY,
  });
  const plain = (row, text) => ({ row, text, date: null, date_label: null, overdue: false });
  const pile = (id, label, items) => ({ id, label, count: items.length, items });
  const cue = [
    plain('A901', 'Pick which morning the backup drill runs'),
    plain('A904', 'Say yes or no to moving the porch camera'),
    plain('A907', 'Choose a name for the new garage shelf label set'),
  ];
  let due = [
    dated('A902', addDays(TODAY, 2), 'Check the sprinkler timer kept its new schedule'),
    dated('A905', addDays(TODAY, 5), 'Look at the second week of the reading log'),
    dated('A908', addDays(TODAY, 9), 'See whether the shed light timer held'),
    dated('A911', `${yr + 1}-01-08`, 'Renew the pretend library card'),
  ];
  let wait = [
    plain('A903', 'The new hinges arrive'),
    plain('A906', 'The paint on the fence has a week to dry'),
    plain('A909', 'Ride along the next time the toolbox list is opened'),
    plain('A912', 'The neighbour returns the long ladder'),
    plain('A913', 'The pantry shelf brackets come back in stock'),
  ];
  const base = { status: 'ok', as_of_label: ctLabel(TODAY) + ' 9:36 AM', overdue_count: 0,
    untagged: { count: 0, rows: [] }, bad_tags: { count: 0, rows: [] } };
  if (kind === 'empty' || kind === 'error') {
    return { ...base, status: 'empty', piles: [pile('cue', 'On you', []), pile('dated', 'Dated', []), pile('wait', 'Waiting', [])] };
  }
  if (kind === 'one-empty') wait = [];
  if (kind === 'overdue') {
    due = [
      dated('A920', addDays(TODAY, -6), 'Look at the gutter report from last week'),
      dated('A921', addDays(TODAY, -1), 'Check the furnace filter reminder fired'),
      ...due,
    ];
  }
  const out = { ...base, piles: [pile('cue', 'On you', cue), pile('dated', 'Dated', due), pile('wait', 'Waiting', wait)] };
  out.overdue_count = due.filter((d) => d.overdue).length;
  if (kind === 'untagged') out.untagged = { count: 2, rows: ['A930', 'A931'] };
  if (kind === 'bad-tags') out.bad_tags = { count: 1, rows: ['A940'] };
  return out;
}

/**
 * 🥗 Nutrition (Nutrition-Tile-Spec N1–N20, Bars-Spec NB1–NB13). Every food, figure and
 * target here is INVENTED — the repo is public and what Matt eats is his
 * health data. The strings are written the way the engine writes them (N19:
 * the page prints them verbatim). Days run back from TODAY; labels via
 * ctLabel(); the week ends on the Friday the engine names, here a fixed
 * invented label so the generator does no week arithmetic of its own.
 */
function nutritionPayload(kind = 'normal') {
  const day = (k, kcal, protein, kt, pt) =>
    kcal === null
      ? { date: addDays(TODAY, -k), label: ctLabel(addDays(TODAY, -k)), logged: false }
      : { date: addDays(TODAY, -k), label: ctLabel(addDays(TODAY, -k)), logged: true, kcal, protein_g: protein, kcal_tone: kt, protein_tone: pt,
          medal: kt === 'good' && pt === 'good' ? '🏆' : null };
  // Bars-Spec NB1–NB4: the three meters, every string and percent the engine's.
  const meter = (id, icon, label, value_text, side_text, pct, tone) => ({ id, icon, label, value_text, side_text, pct, tone });
  const items = [
    { meal: 'breakfast', item: 'oat porridge with berries', amount: '1 bowl', kcal: 410, protein_g: 14, rough: false },
    { meal: 'lunch', item: 'turkey and swiss wrap', amount: '1 wrap', kcal: 560, protein_g: 38, rough: false },
    { meal: 'snack', item: 'trail mix', amount: 'a handful', kcal: 230, protein_g: 6, rough: true },
  ];
  const out = {
    status: 'ok',
    today: {
      date: TODAY, label: ctLabel(TODAY), kcal: 1200, protein_g: 58, entries: 3, rough: 1,
      kcal_text: '950 kcal left', protein_text: '58 g of 160–190 · 102 g to go', afford_text: '1,370 with the bank', items,
    },
    pace: { label: 'Calories Pace', text: '+420 kcal banked', tone: 'good', week_label: 'week ending Fri 1/8', days_logged: 3 },
    days: [
      day(1, 1980, 171, 'good', 'good'),
      day(2, 2240, 149, 'warn', 'warn'),
      day(3, 1710, 182, 'good', 'good'),
      day(4, null),
      day(5, 2620, 120, 'bad', 'bad'),
      day(6, 2050, 165, 'good', 'good'),
      day(7, null),
    ],
    last_note: { label: '12:40 PM', rows: 1 },
    waiting: 0,
    problem: null,
    meters: [
      meter('kcal', '🔥', 'Calories', '1,200 kcal', '950 left', 44, 'good'),
      meter('protein', '💪', 'Protein', '58 g', '102 g to go', 36, null),
      meter('bank', '🏦', 'Bank', '+420 kcal', '1,370 with the bank', 20, 'good'),
    ],
    last_day: { label: ctLabel(addDays(TODAY, -1)), text: '🏆 2/2 Perfect Day' },
    week: { text: 'This week: 🟢 4 of 6', week_label: 'week ending Fri 1/8', rows: [{ icon: '🔥', lights: '⚪🟢🟡🟢' }, { icon: '💪', lights: '⚪🟢🟡🟢' }] },
    month_text: 'January: 🏆 3',
  };
  if (kind === 'over') {
    Object.assign(out.today, { kcal: 2460, kcal_text: '310 kcal over', protein_text: '171 g of 160–190 · target met', afford_text: null });
    out.pace = { label: 'Calories Pace', text: '−820 kcal over', tone: 'bad', week_label: 'week ending Fri 1/8', days_logged: 4 };
    out.meters = [
      meter('kcal', '🔥', 'Calories', '2,460 kcal', '310 over', 0, 'bad'),
      meter('protein', '💪', 'Protein', '171 g', '🎯 target met', 100, 'good'),
      meter('bank', '🏦', 'Bank', '−820 kcal', null, 0, 'bad'),
    ];
  }
  if (kind === 'warn') {
    out.pace = { label: 'Calories Pace', text: '−240 kcal over', tone: 'warn', week_label: 'week ending Fri 1/8', days_logged: 2 };
    out.today.afford_text = null;
    out.meters[2] = meter('bank', '🏦', 'Bank', '−240 kcal', null, 0, 'warn');
  }
  if (kind === 'even') {
    out.pace = { label: 'Calories Pace', text: 'even', tone: 'good', week_label: 'week ending Fri 1/8', days_logged: 2 };
    out.today.afford_text = null;
    out.meters[2] = meter('bank', '🏦', 'Bank', 'even', null, 0, 'good');
  }
  if (kind === 'saturday') {
    out.pace = null;
    out.today.afford_text = null;
    out.meters = out.meters.slice(0, 2);
    out.week = null;
  }
  if (kind === 'targets') {
    Object.assign(out.today, { kcal_text: null, protein_text: '58 g', afford_text: null });
    out.pace = null;
    out.days = out.days.map((d) => (d.logged ? { ...d, kcal_tone: null, protein_tone: null, medal: null } : d));
    out.problem = "The plan's Food targets could not be read, so there is no left, no grade and no bank.";
    out.meters = [meter('kcal', '🔥', 'Calories', '1,200 kcal', null, null, null), meter('protein', '💪', 'Protein', '58 g', null, null, null)];
    Object.assign(out, { last_day: null, week: null, month_text: null });
  }
  if (kind === 'waiting') {
    out.waiting = 1;
    out.problem = 'A note is waiting for the next run.';
  }
  if (kind === 'blank') {
    out.days = out.days.map((d, i) => (i % 2 ? d : { date: d.date, label: d.label, logged: false }));
    out.last_day = null;
    out.week.text = 'This week: 🟢 0 of 2';
    out.week.rows = [{ icon: '🔥', lights: '⚪⚪🟡⚪' }, { icon: '💪', lights: '⚪⚪🟡⚪' }];
    out.month_text = 'January: 🏆 1';
  }
  if (kind === 'fresh') {
    Object.assign(out.today, { kcal: 0, protein_g: 0, entries: 0, rough: 0, kcal_text: '2,150 kcal left', protein_text: '0 g of 160–190 · 160 g to go', items: [] });
    out.today.afford_text = '2,570 with the bank';
    out.meters = [
      meter('kcal', '🔥', 'Calories', '0 kcal', '2,150 left', 100, 'good'),
      meter('protein', '💪', 'Protein', '0 g', '160 g to go', 0, null),
      meter('bank', '🏦', 'Bank', '+420 kcal', '2,570 with the bank', 20, 'good'),
    ];
  }
  if (kind === 'empty') {
    return { status: 'empty', today: { ...out.today, kcal: 0, protein_g: 0, entries: 0, rough: 0, items: [] }, pace: null,
      days: out.days.map((d) => ({ date: d.date, label: d.label, logged: false })), last_note: null, waiting: 0, problem: null,
      meters: [meter('kcal', '🔥', 'Calories', '0 kcal', '2,150 left', 100, 'good'), meter('protein', '💪', 'Protein', '0 g', '160 g to go', 0, null)],
      last_day: null, week: null, month_text: null };
  }
  return out;
}

function nutritionSnapshot(kind) {
  const snap = snapshot();
  const status = kind === 'error' ? 'error' : 'ok';
  const t = tile('DAILY', kind === 'error' ? null : nutritionPayload(kind), status);
  if (kind === 'error') t.error = 'nutrition: the ledger could not be read';
  snap.tiles.nutrition = t;
  return snap;
}

/**
 * Hunter's messages (Hunter-Messages-Spec Part 1) — the shape the engine's
 * `hunter_tile()` publishes: newest first, `slot`/`hash` only on a message
 * whose audio is uploaded. EVERY word below is invented, and so is every hash.
 *
 * kinds: several (the default board: three, the middle one text only) · one ·
 * none · text-only (one message with no audio).
 */
function hunterPayload(kind = 'several') {
  const dow = (ymd) => {
    const [yy, mm, dd] = ymd.split('-').map(Number);
    return WEEKDAYS_FULL[new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay()].slice(0, 3);
  };
  const msg = (ymd, hhmm, label, text, hash) => ({
    id: `${ymd} ${hhmm}`,
    when_label: `${dow(ymd)} ${label}`,
    text,
    chars: text.length,
    slot: hash ? `hunter_${ymd.replace(/-/g, '')}_${hhmm}` : null,
    hash: hash || null,
  });
  const yday = addDays(TODAY, -1);
  const all = [
    msg(TODAY, '1405', '2:05 PM', 'Afternoon. The invented harbour tile went amber an hour ago and nobody touched it, so I looked: the mock tide feed is late again. Nothing for you to do. Also, the invented Gulls won by a goal, which I will be bringing up all week.', '0a1b2c3d4e5f6071'),
    msg(TODAY, '1007', '10:07 AM', 'Quick one. Your invented calendar has the boat inspection Thursday and the mock crane booking the same morning. You may want to move one.', null),
    msg(yday, '1806', '6:06 PM', 'Evening. A quiet invented day on the board: every mock job ran, the made-up ledger is level, and the pretend weather holds through Saturday.', '8192a3b4c5d6e7f8'),
  ];
  if (kind === 'none') return { messages: [] };
  if (kind === 'one') return { messages: all.slice(0, 1) };
  if (kind === 'text-only') return { messages: all.slice(1, 2) };
  return { messages: all };
}

function hunterSnapshot(kind) {
  const snap = snapshot();
  snap.tiles.hunter = tile('DAILY', hunterPayload(kind));
  return snap;
}

/** A Central wall time on a Central date → the instant the engine stamps: whichever offset reads back as the same wall time. */
function ctUtc(ymd, hhmm) {
  const at = ['-05:00', '-06:00'].map((o) => new Date(`${ymd}T${hhmm}:00${o}`)).find((d) => CT_STAMP.format(d).endsWith(`${hhmm}`));
  return at.toISOString().replace('.000Z', 'Z');
}

/** A show's last episode: its air date, and that day's start in Central as an instant. */
function aired(season, episode, name, days) {
  const air_date = addDays(TODAY, days);
  return { season, episode, name, air_date, aired_at: ctUtc(air_date, '00:00') };
}

/**
 * calendar (Calendar-Agenda-Spec, Contract delta): eight days, UTC stamps on
 * the timed events, the countdowns and the moon. Every event, place and count
 * is invented; the counts float a fixed distance ahead so none goes stale.
 */
function calendarPayload(kind) {
  const timed = (i, time_ct, end_ct, title, cal, location = null) => {
    const date = addDays(TODAY, i);
    return { date, time_ct, end_ct, start_utc: ctUtc(date, time_ct), end_utc: ctUtc(date, end_ct), all_day: false, title, location, cal, source: 'Invented' };
  };
  const allDay = (i, title, cal) => ({ date: addDays(TODAY, i), time_ct: null, end_ct: null, all_day: true, title, location: null, cal, source: 'Invented' });
  // A school row sits on weekdays only: the first two from three days out.
  const school = [3, 4, 5, 6].filter((i) => weekdayIndex(addDays(TODAY, i)) % 6 !== 0).slice(0, 2)
    .map((i) => ({ ...allDay(i, 'No school (invented)', 'family'), source: 'Mock Schools' }));
  const count = (kind_, name, emoji, days_out) => ({ kind: kind_, name, emoji, date: addDays(TODAY, days_out), days_out });
  const away = kind === 'trip-now';
  const events = kind === 'empty' ? [] : [
    ...(away ? [0, 1, 2, 3, 4].map((i) => allDay(i, '✈️ Mock Island', 'family')) : []),
    timed(0, '08:30', '09:00', 'Standup — shop floor', 'wss'),
    timed(0, '12:00', '13:00', 'Lunch w/ parts rep', 'wss', 'The Invented Diner'),
    timed(0, '17:45', '18:30', "Nora's practice pickup", 'family', 'Mock Fieldhouse'),
    timed(0, '22:30', '23:30', 'Call the imaginary night crew', 'wss'),
    timed(1, '09:00', '11:00', 'Deep work block', 'wss'),
    timed(1, '14:00', '15:30', 'Service call — Cedar Ridge', 'wss', '12 Nonexistent Rd'),
    timed(1, '19:00', '21:00', 'Family movie night', 'family'),
    ...school,
    timed(4, '10:15', '11:00', 'Dentist who does not exist', 'family'),
    timed(7, '18:00', '20:00', 'Made-up league banquet', 'family', 'Mock Village Hall'),
  ];
  const all = [count('date', 'Mock Pie Day', '🥧', 9), count('off', 'Thanksgiving', '🦃', 12), count('off', 'Invented Eve', '🎄', 41),
    ...(away ? [] : [count('trip', 'Mock Island', '✈️', 58)]), count('date', 'Pretend Opener', '🎣', 133)];
  const face = ['off', 'trip', 'date'].map((k) => all.find((c) => c.kind === k)).filter(Boolean);
  const data = {
    today: todayWords(TODAY),
    holiday: { name: 'Thanksgiving', emoji: '🦃', date: addDays(TODAY, 12), days_out: 12 },
    moon: { phase: 'Waning gibbous' },
    days: Array.from({ length: 8 }, (_, i) => {
      const date = addDays(TODAY, i);
      return { date, label: ['Today', 'Tomorrow'][i] || ctLabel(date), events: events.filter((e) => e.date === date) };
    }),
    countdowns: { face, all, trip_now: away ? { name: 'Mock Island', day: 3, of: 7 } : null },
  };
  if (kind !== 'old') return data;
  // An engine from before the agenda: two days, no stamps, none of the new keys.
  const { today, holiday } = data;
  const days = data.days.slice(0, 2).map((d) => ({ ...d, events: d.events.map(({ start_utc, end_utc, ...e }) => e) }));
  return { today, holiday, days };
}

/**
 * dinner (Calendar-Dinner-Spec, Contract delta): `nights` over two plan weeks,
 * today + 0..7 with a weekend between them; `week` is the one plan week an
 * older page reads. Every meal and note is invented.
 *
 * kinds: normal (a new meal tonight) · weekend (nothing tonight, one tomorrow)
 * · old (a snapshot from before `nights`).
 */
function dinnerPayload(kind) {
  const night = (i, meal, emoji, vibe, vibe_emoji, notes, is_new = false) => {
    const date = addDays(TODAY, i);
    return { date, day: ctLabel(date).split(' ')[0], meal, emoji, vibe, vibe_emoji, is_new, notes };
  };
  const quick = ['Quick', '⚡'], standard = ['Standard', '🧑‍🍳'], hearty = ['Hearty', '🍲'];
  const plan = (from) => [
    night(from, 'Invented noodle bake', '🍝', ...quick, 'Double the sauce that does not exist.'),
    night(from + 1, 'Made-up taco night', '🌮', ...quick, ''),
    night(from + 2, 'Sheet-pan sausage and peppers with pretend potatoes', '🌭', ...quick, 'Start the oven at 5:15 or it slips past bedtime.', true),
    night(from + 3, 'Pretend pot roast', '🥩', ...hearty, 'Goes in the slow cooker before the invented school run. Pull the roast from the freezer the night before, and save the broth for a soup nobody has planned yet.'),
    night(from + 4, 'Placeholder pancakes', '🥞', ...standard, 'Breakfast for dinner.'),
  ];
  const [week, next] = kind === 'weekend' ? [plan(1), plan(8)] : [plan(-2), plan(5)];
  const nights = [...week, ...next].filter((n) => n.date >= TODAY && n.date <= addDays(TODAY, 7));
  const tonight = nights.find((n) => n.date === TODAY) || { date: TODAY, meal: null, notes: 'Weekend — off the plan.' };
  const data = { ...tonight, verdict: null, week_of: week[0].date,
    week: { label: kind === 'weekend' ? 'Next week' : 'This week', week_of: week[0].date, status: 'approved', days: week }, nights };
  if (kind === 'old') delete data.nights;
  return data;
}

/** The agenda's other faces: a lane stale or gone (CA15, DN8), a day with only its dinner (`empty`), the dinner's own kinds, a trip under way, an older payload. */
function agendaSnapshot(kind) {
  const snap = snapshot();
  const [lane, how] = { cal: ['calendar'], rem: ['reminders'], town: ['local_events'], dinner: ['dinner'] }[kind.split('-')[0]]?.concat(kind.split('-')[1]) || [];
  if (how === 'stale') Object.assign(snap.tiles[lane], { status: 'stale', error: 'an invented feed did not answer' });
  if (how === 'gone') snap.tiles[lane] = { ...tile('DAILY', null, 'error'), error: 'the invented source is missing' };
  if (kind === 'empty') {
    snap.tiles.reminders.data.items = [];
    snap.tiles.local_events.data.days = [];
  }
  if (lane === 'dinner' && (how === 'weekend' || how === 'old')) snap.tiles.dinner = tile('DAILY', dinnerPayload(how));
  if (!lane) snap.tiles.calendar = tile('DAILY', calendarPayload(kind));
  return snap;
}
const AGENDA_KINDS = ['cal-stale', 'cal-gone', 'rem-stale', 'rem-gone', 'town-stale', 'town-gone', 'dinner-stale', 'dinner-gone', 'dinner-weekend', 'dinner-old', 'empty', 'trip-now', 'old'];

function openItemsSnapshot(kind) {
  const snap = snapshot();
  const status = kind === 'error' ? 'error' : kind === 'stale' ? 'stale' : 'ok';
  const t = tile('DAILY', kind === 'error' ? {} : openItemsPayload(kind), status);
  if (kind === 'error') t.error = 'the open-items register is missing';
  if (kind === 'stale') t.error = 'the engine missed its last pass';
  snap.tiles.open_items = t;
  return snap;
}

/**
 * 📤 Invoices Out (Invoices-Out-Tile-Spec IO1–IO14) — the shape the engine's
 * `wss_invoices()` publishes, modelled on the vault's `test_wss_invoices.py`.
 * EVERY customer, invoice number, email address and amount below is
 * invented; `qbo.example.invalid` is not QuickBooks. Counts are the
 * producer's (IO11): written here as the engine would have counted them, and
 * the page adds nothing up.
 *
 * kinds: normal (the default board: unsent + bounced needs, a last day with
 * one not sent, today, one ignored) · chips (every chip state in one day) ·
 * older (needs_older only) · ignored (the ignored list only — `status: empty`)
 * · empty · stale · error.
 */
function wssInvoicesPayload(kind = 'normal') {
  const d1 = addDays(TODAY, -1);
  const d6 = addDays(TODAY, -6);
  const checked = ctLabel(TODAY) + ' 7:05 AM';
  const url = (t) => `https://qbo.example.invalid/app/invoice?txnId=${t}`;
  const need = (o) => ({
    txn_id: '90003', doc: 'P0103', customer: 'Fictional Foods', total: 112.04, kind: 'unsent',
    built_label: ctLabel(d6), email: 'ap@fictional-foods.example.invalid', send_note: null, qbo_url: url('90003'), ...o,
  });
  const drow = (o) => ({ txn_id: '90001', doc: 'P0101', customer: 'Fictional Foods', total: 412.5, state: 'sent', when_label: null, qbo_url: url('90001'), ...o });
  const day = (date, rows, out, notOut) => ({ date, label: ctLabel(date), count: out + notOut, out, not_out: notOut, rows });
  const base = {
    status: 'ok', checked_label: checked, needs: [], needs_older: 0, last_day: null,
    today_so_far: { count: 0, out: 0, not_out: 0 }, days: [], ignored: [],
    source: '01-WSS/Projects/WSS-Dashboard/_runtime/invoice-sends.json',
  };
  if (kind === 'empty' || kind === 'error') return { ...base, status: 'empty', checked_label: kind === 'error' ? null : checked };
  if (kind === 'older') return { ...base, needs_older: 2 };
  if (kind === 'ignored') {
    return {
      ...base, status: 'empty',
      ignored: [
        { txn_id: '90002', doc: 'R9002-7', customer: 'Pretend Woodworks', total: 555.45, at_label: ctLabel(d1) + ' 7:52 PM', by: 'helm' },
        { txn_id: '90077', doc: 'R9077-1', customer: null, total: null, at_label: ctLabel(d6) + ' 9:10 AM', by: 'mission-control' },
      ],
    };
  }
  if (kind === 'chips') {
    const rows = [
      drow({ txn_id: '90011', doc: 'P0111', customer: 'Imaginary Motors', state: 'viewed', when_label: ctLabel(d1) + ' 8:12 AM', qbo_url: url('90011') }),
      drow({ txn_id: '90012', doc: 'P0112', customer: 'Make-Believe Dairy', total: 64.0, state: 'sent', when_label: ctLabel(d1) + ' 7:12 PM', qbo_url: url('90012') }),
      drow({ txn_id: '90013', doc: 'P0113', customer: 'Fictional Foods', total: 230.1, state: 'unsent', qbo_url: url('90013') }),
      drow({ txn_id: '90014', doc: 'P0114', customer: 'Pretend Woodworks', total: 1875.0, state: 'bounced', when_label: ctLabel(d1) + ' 9:30 AM', qbo_url: url('90014') }),
      drow({ txn_id: '90015', doc: 'P0115', customer: 'Example Parts Co', total: 48.75, state: 'paid', qbo_url: url('90015') }),
      drow({ txn_id: '90016', doc: 'R9016-2', customer: 'Sample Supply', total: 300.0, state: 'ignored', qbo_url: url('90016') }),
    ];
    return {
      ...base,
      needs: [need({ txn_id: '90014', doc: 'P0114', customer: 'Pretend Woodworks', total: 1875.0, kind: 'bounced', built_label: ctLabel(d1), qbo_url: url('90014') }),
              need({ txn_id: '90013', doc: 'P0113', total: 230.1, built_label: ctLabel(d1), qbo_url: url('90013') })],
      last_day: { date: d1, label: ctLabel(d1), count: 6, out: 4, not_out: 2 },
      days: [day(d1, rows, 4, 2)],
    };
  }
  // normal (and stale, which is the same data under the shell's grey)
  return {
    ...base,
    needs: [
      need({ txn_id: '90009', doc: 'P0109', customer: 'Pretend Woodworks', total: 2810.0, kind: 'bounced', built_label: ctLabel(addDays(TODAY, -9)),
             email: 'billing@pretend-woodworks.example.invalid', qbo_url: url('90009') }),
      need({}),
      need({ txn_id: '90004', doc: 'R9004-3', customer: 'Make-Believe Dairy', total: 640.0, built_label: ctLabel(addDays(TODAY, -4)), email: null,
             send_note: 'invented note: mailed with the delivery ticket', qbo_url: 'javascript:alert(1)' }),
      need({ txn_id: '90008', doc: 'P0108', customer: 'Imaginary Motors', total: 75.25, built_label: ctLabel(d1), qbo_url: url('90008') }),
    ],
    last_day: { date: d1, label: ctLabel(d1), count: 3, out: 2, not_out: 1 },
    today_so_far: { count: 2, out: 1, not_out: 1 },
    days: [
      day(TODAY, [drow({ txn_id: '90020', doc: 'P0120', customer: 'Example Parts Co', total: 99.0, state: 'sent', when_label: ctLabel(TODAY) + ' 9:41 AM', qbo_url: url('90020') }),
                  drow({ txn_id: '90021', doc: 'P0121', customer: 'Sample Supply', total: 18.5, state: 'unsent', qbo_url: url('90021') })], 1, 1),
      day(d1, [drow({ txn_id: '90001', state: 'viewed', when_label: ctLabel(TODAY) + ' 8:12 AM' }),
               drow({ txn_id: '90008', doc: 'P0108', customer: 'Imaginary Motors', total: 75.25, state: 'unsent', qbo_url: url('90008') }),
               drow({ txn_id: '90002', doc: 'R9002-7', customer: 'Pretend Woodworks', total: 555.45, state: 'ignored', qbo_url: url('90002') })], 2, 1),
    ],
    ignored: [{ txn_id: '90002', doc: 'R9002-7', customer: 'Pretend Woodworks', total: 555.45, at_label: ctLabel(d1) + ' 7:52 PM', by: 'helm' }],
  };
}

function wssInvoicesSnapshot(kind) {
  const snap = snapshot();
  const t = tile('DAILY', wssInvoicesPayload(kind), kind === 'error' ? 'error' : kind === 'stale' ? 'stale' : 'ok');
  if (kind === 'error') t.error = 'invoice-sends.json not found — the invoice send check has not run';
  if (kind === 'stale') t.error = `the invoice send check last ran ${ctLabel(addDays(TODAY, -2))} 7:05 PM`;
  snap.tiles.wss_invoices = t;
  return snap;
}

/**
 * The pending list with an Ignore already filed on one of the default
 * board's "Needs you" rows (P0103) — the Worker's /api/data shape, stamped
 * {id, ts, actor}. Rule 5: the snapshot still lists the row as a need; the
 * page dims it and offers Undo until the engine moves it.
 */
function invoicesPending() {
  const ts = new Date(NOW - 4 * 60000).toISOString();
  return [
    ...mockPending(),
    { id: `${ts}:mockiv`, ts, actor: 'Matt', type: 'invoice_ignore', payload: { txn_id: '90003', doc: 'P0103' } },
  ];
}

/**
 * Health (`doc`; Health-Tile-Grades-Spec HG1–HG15, Doc-Tile-Spec,
 * Health-Pace-Gauge-Spec HP1–HP10, Steps-Pace-Line-Spec SP1–SP9) — the shape
 * the engine's `doc_watch()` publishes. EVERY reading below is invented: no
 * number here is anyone's watch data, no target is anyone's plan, and the pace
 * lines are made up. Every text field is already
 * the engine's finished string (HG15) — the page prints them and adds nothing.
 *
 * kinds: full (the default board — good, warn and bad rows, a ⭐, two trend
 * rows with their sub_text, 🥈 3/5, the week and the month, the weight line
 * running heavier) · perfect (🏆 Perfect Day) · gaps (a trend row with
 * no delta yet and a row with no reading) · month-null · old (the v1.55.0
 * payload — record, win/loss/push, the 7-day dot — for the page's
 * deploy-before-the-engine case) · stale (fresh false) · quiet (the same card
 * as full since the note was retired, 2026-12-10) · problem (the one hostile
 * payload: a retired `note` still sent, paragraph and problem line both, which
 * the page draws nothing for) · pace-good · pace-onpace ·
 * pace-lastweek · pace-null · steps-good · steps-warn · steps-bad ·
 * steps-onpace (each under the default weight line) · steps-null (the key sent
 * as null) · steps-only (no weight line) · empty. The kinds other than the
 * steps ones carry no `steps_pace` key at all — the missing case.
 */
function docPayload(kind = 'full') {
  const day = addDays(TODAY, kind === 'stale' ? -3 : -1);
  const label = ctLabel(day);
  const night = `${label.split(' ')[0]} night`;
  const M = '−';
  if (kind === 'old') return docOldPayload(day, label, night);
  const r = (o) => ({ when_label: label, value_text: null, delta_text: null, sub_text: null, result: null, best: false, ...o });
  const avg = (o) => r({ when_label: '7-day avg', ...o });
  const rows = [
    r({ id: 'steps', label: 'Steps', icon: '👟', value_text: '7,341', delta_text: '+683', result: 'good', best: true }),
    r({ id: 'energy', label: 'Active energy', icon: '🔥', value_text: '466', delta_text: M + '184', result: 'bad' }),
    r({ id: 'sleep', label: 'Sleep', icon: '😴', when_label: night, value_text: '6h 50m', delta_text: M + '40m', result: 'warn' }),
    avg({ id: 'rhr', label: 'Resting HR', icon: '❤️', value_text: '58.4', delta_text: M + '0.6', sub_text: `${label}: 57`, result: 'good', best: true }),
    avg({ id: 'hrv', label: 'HRV', icon: '📈', value_text: '38.4', delta_text: '+1.4', sub_text: `${label}: 44`, result: 'good' }),
  ];
  if (kind === 'perfect') {
    rows[1] = { ...rows[1], value_text: '702', delta_text: '+52', result: 'good' };
    rows[2] = { ...rows[2], value_text: '7h 30m', delta_text: 'on target', result: 'good' };
  }
  if (kind === 'gaps') {
    rows[3] = { ...rows[3], delta_text: null, result: null, best: false };   // a week of readings, not yet a month
    rows[4] = avg({ id: 'hrv', label: 'HRV', icon: '📈' });                   // no reading
  }
  const results = rows.map((x) => x.result);
  const green = results.filter((x) => x === 'good').length;
  const of = results.filter((x) => x).length;
  const MEDALS = { 5: '🏆', 4: '🥇', 3: '🥈' };
  const score = { text: `${green}/${of}`, green, of, medal: MEDALS[green] || null, title: green === 5 ? 'Perfect Day' : null };
  // The plan week (Sat–Fri) that holds the day; the week lists Saturday through the day, newest first.
  let fri = day;
  while (!ctLabel(fri).startsWith('Fri')) fri = addDays(fri, 1);
  const earlier = [
    { score_text: '5/5', medal: '🏆', results: ['good', 'good', 'good', 'good', 'good'] },
    { score_text: '4/5', medal: '🥇', results: ['good', 'good', 'warn', 'good', 'good'] },
    { score_text: '2/4', medal: null, results: ['good', null, 'bad', 'good', 'warn'] },
    { score_text: '3/5', medal: '🥈', results: ['bad', 'good', 'good', 'good', 'warn'] },
  ];
  const days = [{ date: day, label, score_text: score.text, medal: score.medal, results }];
  for (let k = 1; k <= earlier.length && !ctLabel(addDays(day, 1 - k)).startsWith('Sat'); k++) {
    days.push({ date: addDays(day, -k), label: ctLabel(addDays(day, -k)), ...earlier[k - 1] });
  }
  const wg = days.reduce((n, x) => n + x.results.filter((v) => v === 'good').length, 0);
  const wo = days.reduce((n, x) => n + x.results.filter((v) => v).length, 0);
  const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // The pace line (HP1–HP3): the engine's text, tone and Friday.
  const paceOf = (text, tone, lastWeek = false) => ({
    label: 'Weight Loss Pace',
    text,
    tone,
    week_label: `week ending ${ctLabel(lastWeek ? addDays(fri, -7) : fri)}`,
    last_week: lastWeek,
  });
  const pace =
    kind === 'pace-good' ? paceOf(M + '3 lbs / Target', 'good')
    : kind === 'pace-onpace' ? paceOf('on pace', 'good')
    : kind === 'pace-lastweek' ? paceOf('+1 lb / Target', 'bad', true)
    : kind === 'pace-null' ? null
    : kind === 'steps-only' ? null
    : paceOf('+2 lbs / Target', 'bad');
  // The steps line (SP1–SP5): the engine's text and tone, the same Friday; invented figures.
  const stepsOf = (text, tone) => ({ label: 'Steps Pace', text, tone, week_label: `week ending ${ctLabel(fri)}` });
  const steps =
    kind === 'steps-good' ? stepsOf('+2,400 steps / pace', 'good')
    : kind === 'steps-warn' ? stepsOf(M + '320 steps / pace', 'warn')
    : kind === 'steps-bad' || kind === 'steps-only' ? stepsOf(M + '1,429 steps / pace', 'bad')
    : kind === 'steps-onpace' ? stepsOf('on pace', 'good')
    : kind === 'steps-null' ? null
    : undefined;
  return {
    day: { date: day, label, fresh: kind !== 'stale' },
    through_label: kind === 'stale' ? `${ctLabel(addDays(TODAY, -2))} 9:40 PM` : `${ctLabel(TODAY)} 7:12 AM`,
    score,
    rows,
    week: { text: `This week: 🟢 ${wg} of ${wo}`, week_label: `week ending ${ctLabel(fri)}`, days },
    month: kind === 'month-null' ? null : { text: `${MONTH[Number(day.slice(5, 7)) - 1]}: 🏆 1 · 🥇 3 · 🥈 4` },
    ...(kind === 'problem'
      ? { note: { date: TODAY, label: ctLabel(TODAY), text: 'An invented paragraph <b>no tile draws</b>.', problem: 'an invented problem line no tile draws' } }
      : {}),
    pace,
    ...(steps === undefined ? {} : { steps_pace: steps }),
  };
}

/** The v1.55.0 payload (day-against-day win / loss / push, the record, the 7-day dot) — what the page meets if it ships first. */
function docOldPayload(day, label, night) {
  const r = (o) => ({ when_label: label, value_text: null, delta_text: null, result: null, avg_result: null, avg_text: null, best: false, ...o });
  return {
    day: { date: day, label, fresh: true },
    through_label: `${ctLabel(TODAY)} 7:12 AM`,
    record: { w: 2, l: 2, p: 1 },
    rows: [
      r({ id: 'steps', label: 'Steps', value_text: '6,480', delta_text: '+512', result: 'win', avg_result: 'win', avg_text: '7-day avg 5,900', best: true }),
      r({ id: 'energy', label: 'Active energy', value_text: '412', delta_text: '−41', result: 'loss', avg_result: 'push', avg_text: '7-day avg 430' }),
      r({ id: 'sleep', label: 'Sleep', when_label: night, value_text: '6h 50m', delta_text: '−35m', result: 'loss', avg_result: 'push', avg_text: '7-day avg 7h 02m' }),
      r({ id: 'rhr', label: 'Resting HR', value_text: '57', delta_text: '−1', result: 'push' }),
      r({ id: 'hrv', label: 'HRV', value_text: '44', delta_text: '+5', result: 'win', avg_result: 'loss', avg_text: '7-day avg 49' }),
    ],
    week: { w: 4, l: 3, p: 2, days: [{ date: day, label, w: 2, l: 2, p: 1 }, { date: addDays(day, -1), label: ctLabel(addDays(day, -1)), w: 2, l: 1, p: 1 }] },
    pace: null,
  };
}

function docSnapshot(kind) {
  const snap = snapshot();
  snap.tiles.doc = kind === 'empty' ? tile('DAILY', null, 'empty') : tile('DAILY', docPayload(kind));
  return snap;
}

/** The merged card's own faces (Health-Vitals-Spec HV9, HV15): no steps row but its pace line · nutrition not in the snapshot · neither lane readable. */
function vitalsSnapshot(kind) {
  const snap = docSnapshot('steps-good');
  if (kind === 'no-steps-row') snap.tiles.doc.data.rows = snap.tiles.doc.data.rows.filter((r) => r.id !== 'steps');
  if (kind === 'no-fuel') delete snap.tiles.nutrition;
  if (kind === 'both-gone') {
    snap.tiles.doc = { ...tile('DAILY', null, 'error'), error: 'doc: the watch file could not be read' };
    snap.tiles.nutrition = nutritionSnapshot('error').tiles.nutrition;
  }
  return snap;
}

/**
 * 📈 WSS (WSS-GM-Tile-Spec K1–K14) — the shape the engine's `wss_gm()`
 * publishes off the vault's kpi.json. EVERY figure, name and note below is
 * invented: no number here is the company's books. Every text field is the
 * engine's finished string (K11) — the page prints it and adds nothing up.
 *
 * kinds: plan (the default — a plan year mid-quarter, one row with nothing to
 * grade against, a note) · noplan · nullrow (a row the script could not read)
 * · stale · empty · longnote · unmapped.
 */
function wssGmPayload(kind = 'plan') {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const asOf = kind === 'stale' ? addDays(TODAY, -2) : TODAY;
  const prevMon = MON[(Number(TODAY.slice(5, 7)) + 10) % 12];
  const M = '−';
  const noplan = kind === 'noplan';
  const row = (id, label, value_text, basis_text, vs_text, result) => ({ id, label, value_text, basis_text, vs_text, result });
  const rows = noplan
    ? [
        row('revenue', 'Revenue', '$84K', 'quarter to date', '+6% vs last year', 'good'),
        row('rental', 'Rental', '$21K', 'quarter to date · 25% of revenue · 13 of 28 on rent', '+12% vs last year', 'good'),
        row('placements_new', 'New placements', '2', 'this year', M + '1 vs last year', 'warn'),
        row('equipment', 'Equipment', '$96K', 'last 90 days', M + '18% vs last year', 'bad'),
        row('profit', 'Profit', '$6,880', `${prevMon}, closed`, '+9% vs last year', 'good'),
      ]
    : [
        row('revenue', 'Revenue', '$101K', 'quarter to date', '94% of plan pace', 'warn'),
        row('rental', 'Rental', '$24K', 'quarter to date · 24% of revenue · 14 of 30 on rent', '111% of plan pace', 'good'),
        row('placements_new', 'New placements', '1', 'this year', 'nothing to grade against', null),
        row('equipment', 'Equipment', '$180K', 'last 90 days', '90% of target', 'warn'),
        row('profit', 'Profit', '$11K', `closed through ${prevMon}`, '110% of plan', 'good'),
      ];
  if (kind === 'nullrow') rows[3] = row('equipment', 'Equipment', '—', 'not read today', null, null);
  const more = [
    ['ar_over_60', 'AR over 60 days $1,200 · target at most $3,000'],
    ['cash_collected', 'Cash collected $30K this month · +7% vs last year'],
    ['checking', `Checking $40K at ${prevMon} month-end · target at least $30K`],
    ['line_of_credit', 'Line of credit $10K · peak $10K this year · peak at most $60K · year-end at most $15K'],
    ['units_on_rent', 'Units on rent 14 of 30 · target at least 18 by 3/31'],
    ['parts_service', 'Parts and service $2K · quarter to date · nothing to grade against'],
    ['contracted_base', 'Contracted base $15K per 28 days · 9 agreements · largest customer 40%'],
    ['close_rate', 'Close rate rental 50% · new machines 70% · last 90 days · targets 60% / 80%'],
    ['leads', 'Leads 70 · 80% quoted · last 90 days · targets 75 / 85% quoted'],
    ['tickets_closed', 'Tickets closed 41 · last 90 days · target 45'],
    ['tracker_as_of', `Fleet Tracker as of ${ctLabel(addDays(asOf, -1))} 9:10 PM`],
  ].map(([id, text]) => ({ id, text }));
  const note = {
    date: addDays(TODAY, -2),
    label: ctLabel(addDays(TODAY, -2)),
    kind: 'Weekly Note',
    text:
      kind === 'longnote'
        ? ('An invented weekly note for the mock board, long on purpose so the face clamps it and the sheet shows it whole. ' +
            'Rental is ahead of pace on two made-up placements; equipment is the soft spot because one invented machine slid a month. ').repeat(5).trim()
        : 'An invented weekly note. Rental is ahead of pace on two made-up placements; equipment is the soft spot because one invented machine slid a month. Nothing here needs doing before Friday.',
  };
  return {
    as_of: asOf,
    as_of_label: `${ctLabel(asOf)} 5:46 AM`,
    plan_year: noplan ? null : Number(TODAY.slice(0, 4)),
    rows,
    more,
    unmapped_text: kind === 'unmapped' ? 'Not in a bucket: 4045 Invented propane $120 · 4060 Invented freight income $2,310' : null,
    note: kind === 'noplan' ? null : note,
  };
}

function wssGmSnapshot(kind) {
  const snap = snapshot();
  if (kind === 'empty') snap.tiles.wss_gm = tile('DAILY', null, 'empty');
  else if (kind === 'stale') {
    const t = tile('DAILY', wssGmPayload('stale'), 'stale');
    t.error = `kpi.json is 50 h old — last written ${wssGmPayload('stale').as_of_label}`;
    snap.tiles.wss_gm = t;
  } else snap.tiles.wss_gm = tile('DAILY', wssGmPayload(kind));
  return snap;
}

/**
 * The WSS card's faces (WSS-Station-Spec WH4–WH10). The default snapshot is a
 * normal day: an unsent and a bounced invoice, a held bill, a mixed week and
 * twelve tape items. `-clear` has nothing to chase; the `-gone` ones drop a
 * payload out of the snapshot altogether.
 */
const WSS_LANES = { score: 'wss_gm', invoices: 'wss_invoices', bills: 'wss_ap', pulse: 'wss_traffic', tape: 'wss_tape' };
const WSS_FACES = ['clear', 'no-impressions', 'above', 'no-average', 'eight', 'three', 'quiet', 'stale', 'failed', 'gone', ...Object.keys(WSS_LANES).map((k) => `${k}-gone`)];

function wssSnapshot(face) {
  const snap = snapshot();
  const t = snap.tiles;
  const pulse = t.wss_traffic.data;
  const tape = t.wss_tape.data;
  const week = [pulse.impressions_week, ...pulse.weekly.rows];
  if (face === 'clear') {
    t.wss_invoices = tile('DAILY', wssInvoicesPayload('empty'));
    t.wss_ap = tile('DAILY', wssApPayload('empty'));
  }
  if (face === 'no-impressions') delete pulse.impressions_week;
  if (face === 'above') for (const r of week) r.ratio = 1.12;
  if (face === 'no-average') for (const r of week) Object.assign(r, { avg: null, ratio: null });
  if (face === 'eight' || face === 'three') tape.items = tape.items.slice(0, face === 'eight' ? 8 : 3);
  if (face === 'quiet') Object.assign(tape, { items: [], by_actor: [], count: 0 });
  if (face === 'stale') for (const id of Object.values(WSS_LANES)) Object.assign(t[id], { status: 'stale', error: `mock: ${id} is two days old` });
  if (face === 'failed') for (const id of Object.values(WSS_LANES).slice(1)) Object.assign(t[id], { status: 'error', error: `mock: ${id} could not be read`, data: null });
  if (face === 'gone') for (const id of Object.values(WSS_LANES)) delete t[id];
  else if (face.endsWith('-gone')) delete t[WSS_LANES[face.slice(0, -5)]];
  return snap;
}

/**
 * The Due Stack with the Purser's notes and money out (Money Desk spec
 * PM1–PM8). Every merchant, card and figure is invented. The default
 * snapshot carries neither key — that IS the "notes absent" face, and it must
 * render exactly as it did before v1.49.0.
 */
const PURSER_NOTES = {
  quiet: { headline: 'Invented Streaming went up', kind: 'recurring', urgent: false, body: 'Pretend Flix billed a new amount on the Blue card this month. I would leave it unless you stopped watching.', evidence: [`${addDays(TODAY, -1)} · Blue card · PRETEND FLIX · -21.99 · posted`] },
  urgent: { headline: 'Store card is due in two days, unpaid', kind: 'due', urgent: true, body: 'The made-up statement is still open and it pays manually. I would pay it today from checking.', evidence: [`stmt ${addDays(TODAY, -27)} · Store card · due ${addDays(TODAY, 2)} · 318.05 · unpaid`] },
  pace: { headline: 'Dining is running ahead of its target', kind: 'pace', urgent: false, body: 'Two weeks in and the invented dining line is most of the way to its month.', evidence: [`${addDays(TODAY, -3)} · Blue card · CORNER BISTRO (FAKE) · -64.20 · posted`, `${addDays(TODAY, -2)} · Shop card · TACO STAND TEST · -18.75 · pending`] },
  wrong: { headline: 'A pretend gym is billing the travel card', kind: 'wrong-card', urgent: false, body: 'It used to bill the Blue card.', evidence: [] },
  account: { headline: 'A new account appeared in the feed', kind: 'account', urgent: false, body: '', evidence: [] },
};
function purserMoneyOut(over = {}) {
  return { date: addDays(TODAY, -1), label: shortDayLabel(addDays(TODAY, -1)), out_total: 187.42, count: 9, pending_count: 2, through_label: `${shortDayLabel(TODAY)} 6:12 AM`, fresh: true, ...over };
}
function purserHeadsUp(notes, problem = null) {
  return { date: TODAY, label: shortDayLabel(TODAY), notes, problem };
}
function purserSnapshot(kind) {
  const snap = snapshot();
  const d = snap.tiles.purser_due.data;
  const N = PURSER_NOTES;
  if (kind === 'quiet') d.heads_up = purserHeadsUp([N.quiet]);
  if (kind === 'urgent') d.heads_up = purserHeadsUp([N.urgent, N.quiet, N.pace]);
  if (kind === 'five') d.heads_up = purserHeadsUp([N.urgent, N.quiet, N.pace, N.wrong, N.account]);
  if (kind === 'problem') d.heads_up = purserHeadsUp([], "today's note file has nothing the tile can read");
  if (kind === 'out') d.money_out = purserMoneyOut();
  if (kind === 'out-old') d.money_out = purserMoneyOut({ date: addDays(TODAY, -4), label: shortDayLabel(addDays(TODAY, -4)), through_label: `${shortDayLabel(addDays(TODAY, -3))} 11:40 PM`, fresh: false });
  if (kind === 'out-bare') d.money_out = purserMoneyOut({ pending_count: 0, through_label: null });
  if (kind === 'desk') {
    d.heads_up = purserHeadsUp([N.urgent, N.quiet, N.pace]);
    d.money_out = purserMoneyOut();
  }
  return snap;
}
/** 'Thu 11/12' off a Central YYYY-MM-DD, by calendar arithmetic on the parts (no clock). */
function shortDayLabel(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd} ${m}/${d}`;
}

function snapshot() {
  return {
    schema: 1,
    generated_at: nowIso(),
    run_id: `run-mock-${NOW.toString(36)}`,
    tz: 'America/Chicago',
    tiles: {
      yeoman: wrenTile(),
      bets_live: tile('DAILY', {
        net_u: 4.5,
        open_u: 6.0,
        record: '11-9-1',
        tickets: [
          {
            id: 'tkt-mock-001',
            league: 'football/nfl',
            espn_event_id: EVT.nfl1,
            game: 'Harbor Kestrels at Foundry Ironsides',
            kick_ct: `${TODAY} 15:25`,
            market: 'spread',
            side: 'away',
            line: -3.5,
            player: null,
            label: 'Kestrels -3.5',
            stake_u: 2.0,
            price: -110,
            class: 'core',
            // B2/B4 — the Bookie's Sport column, and the units a winner
            // returns at the logged price. The page prints both and computes neither.
            sport: '🏈',
            to_win_u: 1.82,
            // B26 — the implied chance of the logged price, the engine's
            // (off the same American string as to_win_u). The page starts the
            // lean here and does no odds math of its own.
            p0: 0.5238,
            // RC10 — the receipt check failed on this ticket; the page prints
            // the engine's words. Invented, like every figure here.
            receipt: { ok: false, text: 'src-5 stamped, 3 counted' },
          },
          {
            id: 'tkt-mock-002',
            league: 'football/nfl',
            espn_event_id: EVT.nfl1,
            game: 'Harbor Kestrels at Foundry Ironsides',
            kick_ct: `${TODAY} 15:25`,
            market: 'total_over',
            side: null,
            line: 44.5,
            player: null,
            label: 'Over 44.5',
            stake_u: 1.0,
            price: -105,
            class: 'lean',
            sport: '🏈',
            to_win_u: 0.95,
            p0: 0.5122,
          },
          {
            id: 'tkt-mock-003',
            league: 'football/nfl',
            espn_event_id: EVT.nfl2,
            game: 'Cedar Valley Drays at North Pike Sentinels',
            kick_ct: `${TODAY} 19:15`,
            market: 'anytime_td',
            side: null,
            line: null,
            player: 'D. Vasquez',
            label: 'Vasquez anytime TD',
            stake_u: 1.0,
            price: 135,
            class: 'flier',
            sport: '🏈',
            to_win_u: 1.35,
            p0: 0.4255,
            receipt: { ok: false, text: 'no tally' },
          },
          {
            id: 'tkt-mock-004',
            league: 'basketball/nba',
            espn_event_id: EVT.nba1,
            game: 'Lakeshore Current at Granite City Foremen',
            kick_ct: `${TODAY} 20:00`,
            market: 'ml',
            side: 'home',
            line: null,
            player: null,
            label: 'Foremen ML',
            stake_u: 1.5,
            price: -145,
            class: 'core',
            sport: '🏀',
            to_win_u: 1.03,
            p0: 0.5918,
          },
          {
            id: 'tkt-mock-005',
            league: 'soccer/usa.1',
            espn_event_id: EVT.soccer1,
            game: 'Riverbend FC vs Cross Harbor SC',
            kick_ct: `${TOMORROW} 19:30`,
            market: 'btts',
            side: null,
            line: null,
            player: null,
            label: 'Both teams to score',
            stake_u: 0.5,
            price: -120,
            class: 'flier',
            sport: '⚽',
            to_win_u: 0.42,
            p0: 0.5455,
          },
          {
            // No price in the log, so the Bookie publishes no `to_win_u`. The
            // row shows its plain stake in every state and leans nowhere —
            // the page will not invent a return it was not given (B4).
            id: 'tkt-mock-006',
            league: 'basketball/nba',
            espn_event_id: EVT.nba1,
            game: 'Lakeshore Current at Granite City Foremen',
            kick_ct: `${TODAY} 20:00`,
            market: 'spread',
            side: 'away',
            line: 4.5,
            player: null,
            label: 'Current +4.5',
            stake_u: 0.5,
            price: null,
            class: 'lean',
            sport: '🏀',
            to_win_u: null,
            p0: null,
          },
          // Today's Games v1.4 (C5): a ticket on a college game the board
          // filter would drop — two mid-majors — so the board keeps it and
          // wears the 🎟️. Final; the Hawks won it in OT.
          {
            id: 'tkt-mock-010',
            league: 'basketball/mens-college-basketball',
            espn_event_id: COLLEGE_EVT.cbbPinned,
            game: 'Hollow Creek Hawks at Ashfall State Embers',
            kick_ct: `${TODAY} 12:00`,
            market: 'ml',
            side: 'away',
            line: null,
            player: null,
            label: 'Hollow Creek ML',
            stake_u: 1.0,
            price: 120,
            class: 'flier',
            sport: '🏀',
            to_win_u: 1.2,
            p0: 0.4545,
          },
          // B32 — the three markets the engine parses since 2026-11-11: one
          // team's total, the draw, and double chance (side or draw).
          {
            id: 'tkt-mock-011',
            league: 'football/nfl',
            espn_event_id: EVT.nfl1,
            game: 'Harbor Kestrels at Foundry Ironsides',
            kick_ct: `${TODAY} 15:25`,
            market: 'team_total_over',
            side: 'home',
            line: 20.5,
            player: null,
            label: 'Ironsides Team Total O20.5',
            stake_u: 1.0,
            price: -115,
            class: 'lean',
            sport: '🏈',
            to_win_u: 0.87,
            p0: 0.5349,
          },
          {
            id: 'tkt-mock-012',
            league: 'soccer/usa.1',
            espn_event_id: EVT.soccer1,
            game: 'Riverbend FC vs Cross Harbor SC',
            kick_ct: `${TOMORROW} 19:30`,
            market: 'draw',
            side: null,
            line: null,
            player: null,
            label: 'Draw',
            stake_u: 0.5,
            price: 240,
            class: 'flier',
            sport: '⚽',
            to_win_u: 1.2,
            p0: 0.2941,
          },
          {
            id: 'tkt-mock-013',
            league: 'soccer/usa.1',
            espn_event_id: EVT.soccer1,
            game: 'Riverbend FC vs Cross Harbor SC',
            kick_ct: `${TOMORROW} 19:30`,
            market: 'dc',
            side: 'home',
            line: null,
            player: null,
            label: 'Cross Harbor "No" (Riverbend or Draw)',
            stake_u: 1.0,
            price: -150,
            class: 'core',
            sport: '⚽',
            to_win_u: 0.67,
            p0: 0.6,
          },
          // B36 — singles on the two live mock games that carry plays, so
          // `?mock=1` opens a football and a basketball game sheet.
          {
            id: 'tkt-mock-014',
            league: 'football/nfl',
            espn_event_id: PARLAY_EVT.live,
            game: 'Harbor Kestrels at Foundry Ironsides',
            kick_ct: `${TODAY} 12:00`,
            market: 'spread',
            side: 'away',
            line: -3.5,
            player: null,
            label: 'Kestrels -3.5',
            stake_u: 1,
            price: -110,
            class: 'core',
            sport: '🏈',
            to_win_u: 0.91,
            p0: 0.5238,
          },
          {
            id: 'tkt-mock-015',
            league: 'football/nfl',
            espn_event_id: PARLAY_EVT.live,
            game: 'Harbor Kestrels at Foundry Ironsides',
            kick_ct: `${TODAY} 12:00`,
            market: 'total_over',
            side: null,
            line: 44.5,
            player: null,
            label: 'Over 44.5',
            stake_u: 1,
            price: -105,
            class: 'lean',
            sport: '🏈',
            to_win_u: 0.95,
            p0: 0.5122,
          },
          {
            id: 'tkt-mock-016',
            league: 'basketball/mens-college-basketball',
            espn_event_id: COLLEGE_EVT.cbbRank,
            game: 'Alder University Lynx at Copperline Miners',
            kick_ct: `${TODAY} 18:00`,
            market: 'ml',
            side: 'away',
            line: null,
            player: null,
            label: 'Alder ML',
            stake_u: 1,
            price: 120,
            class: 'core',
            sport: '🏀',
            to_win_u: 1.2,
            p0: 0.4545,
          },
          {
            id: 'tkt-mock-017',
            league: 'basketball/mens-college-basketball',
            espn_event_id: COLLEGE_EVT.cbbRank,
            game: 'Alder University Lynx at Copperline Miners',
            kick_ct: `${TODAY} 18:00`,
            market: 'total_under',
            side: null,
            line: 141.5,
            player: null,
            label: 'Under 141.5',
            stake_u: 0.5,
            price: -110,
            class: 'lean',
            sport: '🏀',
            to_win_u: 0.45,
            p0: 0.5238,
          },
          // B16 — two parlays, on the three invented NFL games in the mock
          // slate (one live, one to come, one final). `payout_x` and
          // `to_win_u` are the engine's; the page prints them and computes
          // neither. `espn_event_id`/`home`/`away` repeat games[0]'s, as the
          // engine sends them, and the page ignores them for a parlay.
          {
            id: 'tkt-mock-007',
            market: 'parlay',
            // The engine never sends this on a parlay; a stray one draws nothing.
            receipt: { ok: false, text: 'src-5 stamped, 3 counted' },
            game: '3-leg parlay · 4.10x',
            label: 'Okafor O59.5 rush yds + Ibanez ATD + Pruitt O39.5 rush yds',
            stake_u: 0.25,
            price: '4.10x',
            payout_x: 4.1,
            to_win_u: 0.78,
            sport: '🏈',
            class: 'flier',
            kick_ct: `${TODAY} 12:00`,
            league: 'football/nfl',
            espn_event_id: PARLAY_EVT.live,
            home: 'FDI',
            away: 'HRK',
            legs: [
              { label: 'Renny Okafor O59.5 rush yds', market: 'player_rush_yds', player: 'Renny Okafor', side: 'over', line: 59.5 },
              // Plain on the slip, accented in the box score.
              { label: 'Ibanez ATD', market: 'anytime_td', player: 'Tomas Ibanez', side: null, line: null },
              // Surname only, and his game has not kicked.
              { label: 'Pruitt O39.5 rush yds', market: 'player_rush_yds', player: 'Pruitt', side: 'over', line: 39.5 },
            ],
            games: [
              { game: 'Kestrels @ Ironsides', league: 'football/nfl', espn_event_id: PARLAY_EVT.live, home: 'FDI', away: 'HRK', kick_ct: `${TODAY} 12:00` },
              { game: 'Foremen @ Drays', league: 'football/nfl', espn_event_id: PARLAY_EVT.post, home: 'CVD', away: 'GCF', kick_ct: `${TODAY} 12:00` },
              { game: 'Sentinels @ Loons', league: 'football/nfl', espn_event_id: PARLAY_EVT.pre, home: 'LKL', away: 'NPS', kick_ct: `${TODAY} 19:20` },
            ],
          },
          {
            id: 'tkt-mock-008',
            market: 'parlay',
            game: '3-leg SGP · 2.45x',
            label: 'Lindqvist O199.5 pass yds + Kowalczyk O2.5 rec + Bell U30.5 rec yds',
            stake_u: 0.25,
            price: '2.45x',
            payout_x: 2.45,
            to_win_u: 0.36,
            sport: '🏈',
            class: 'flier',
            kick_ct: `${TODAY} 12:00`,
            league: 'football/nfl',
            espn_event_id: PARLAY_EVT.live,
            home: 'FDI',
            away: 'HRK',
            legs: [
              { label: 'Sven Lindqvist O199.5 pass yds', market: 'player_pass_yds', player: 'Sven Lindqvist', side: 'over', line: 199.5 },
              { label: 'Dariusz Kowalczyk O2.5 rec', market: 'player_rec', player: 'Dariusz Kowalczyk', side: 'over', line: 2.5 },
              // In no box-score block at all: 0 recorded, so the under leads.
              { label: 'Marcus Bell U30.5 rec yds', market: 'player_rec_yds', player: 'Marcus Bell', side: 'under', line: 30.5 },
            ],
            games: [
              { game: 'Kestrels @ Ironsides', league: 'football/nfl', espn_event_id: PARLAY_EVT.live, home: 'FDI', away: 'HRK', kick_ct: `${TODAY} 12:00` },
            ],
          },
        ],
        /**
         * B1/B6 — the 7-day form, from the Bookie's § Settled rows. Invented
         * here, exactly as the engine shapes it: W/L only (voids and pushes
         * never reach it), newest first, at most ten.
         *
         * The page renders this and recomputes none of it — its own live leans
         * must never feed the record, because the tile leans and the Bookie
         * settles.
         */
        form: {
          window_days: 7,
          since: addDays(TODAY, -6),
          record: '14-9',
          wins: 14,
          losses: 9,
          net_u: 4.71,
          win_pct: 61,
          streak: 'W5',
          last: [
            { r: 'W', u: 1.23, d: addDays(TODAY, -1), s: '⚽', label: 'Cross Harbor ML (reg. time)' },
            { r: 'W', u: 0.48, d: addDays(TODAY, -1), s: '⚾', label: 'Drays -1.5 run line' },
            { r: 'W', u: 0.91, d: addDays(TODAY, -2), s: '🏈', label: 'Kestrels team total over 24.5' },
            { r: 'W', u: 0.64, d: addDays(TODAY, -2), s: '🏀', label: 'Foremen -6.5' },
            { r: 'W', u: 0.71, d: addDays(TODAY, -3), s: '⚽', label: 'Riverbend both teams to score' },
            { r: 'L', u: -1.0, d: addDays(TODAY, -3), s: '🏈', label: 'Sentinels +3 (1H)' },
            { r: 'W', u: 0.45, d: addDays(TODAY, -4), s: '⚾', label: 'Under 8.5' },
            { r: 'L', u: -0.5, d: addDays(TODAY, -5), s: '🏀', label: 'Current ML' },
            { r: 'L', u: -0.75, d: addDays(TODAY, -5), s: '🏈', label: 'Vasquez anytime TD' },
            { r: 'W', u: 1.35, d: addDays(TODAY, -6), s: '⚽', label: 'Harbor Rovers ML' },
          ],
          /**
           * B10 — the last settled card, every ticket on it including the
           * ones that moved no money. The engine's record and net; the page
           * prints them and adds nothing up.
           */
          last_card: {
            date: addDays(TODAY, -1),
            record: '2-0',
            net_u: 1.71,
            tickets: [
              { s: '⚽', game: 'Cross Harbor v Millrace', final: 'CRH 2-0 MLR', label: 'Cross Harbor ML (reg. time)', stake_u: 1.0, r: 'W', u: 1.23 },
              { s: '⚾', game: 'Drays @ Current', final: 'DRY 6-2 CUR', label: 'Drays -1.5 run line', stake_u: 0.5, r: 'W', u: 0.48 },
              { s: '🏀', game: 'Foremen @ Sentinels', final: 'FOR 101-98 SEN', label: 'Foremen +3', stake_u: 0.5, r: 'PUSH', u: 0 },
              { s: '🏈', game: 'Kestrels @ Ironsides', final: 'postponed', label: 'Vasquez anytime TD', stake_u: 0.25, r: 'VOID', u: 0 },
            ],
          },
        },
        source: 'mock generator — invented tickets and an invented settled log',
      }),

      // The Ledger: the look-back, DAILY. Every figure here is the engine's —
      // records, nets, ROI, the curve, the streak, the reconcile gap. The page
      // lays them out and computes none of them, so the mock's job is to put
      // one of every SHAPE on the board: a curve that crosses 100 in both
      // directions, a class under the floor so `class_other` has something to
      // sum, all three price buckets, all six receipts, and a non-zero gap so
      // the sheet's reconcile line renders.
      bets_ledger: tile('DAILY', betsLedger()),

      // Today's Games: the engine publishes only the league list, the watch
      // map and the Central date. Every game comes from ESPN in the browser —
      // from docs/mock/espn-today.json under `?mock=1`. The two are generated
      // from the same file so the broadcast names hit this watch map.
      today_games: tile('LIVE', todayGamesPayload(TODAY)),

      // Weather: configuration plus ONE offline copy, exactly as the engine
      // publishes it (W2/W11). Every live number on the face comes from
      // api.weather.gov in the browser — and `?mock=1` reaches it not at all
      // (see app.js), so the mock lands on the fallback path by construction.
      weather: tile('LIVE', weatherPayload()),

      // The one agenda — invented events and countdowns (calendarPayload above).
      calendar: tile('DAILY', calendarPayload()),

      // Lake Country. Every village, venue, band and festival below is
      // invented; the shape is the engine's (L3/L5) and the links go nowhere.
      //
      // The week is built to exercise the module rather than to look tidy:
      // today and tomorrow are on the board, a three-day fest is pre-expanded
      // so days two and three earn their "cont." mark, one row has no time at
      // all (an all-day market), and the rest of the week sits behind "+N more".
      local_events: tile('DAILY', {
        title: 'Lake Country',
        window: { from: TODAY, to: addDays(TODAY, 7) },
        count: 8,
        days: [
          {
            date: TODAY,
            label: ctLabel(TODAY),
            events: [
              {
                date: TODAY,
                time: '05:30 PM - 08:30 PM',
                time_ct: '17:30',
                title: 'Bands on the Mock Beach — The Invented Tides',
                venue: 'Mock Lakefront Bandshell',
                address: '100 Made Up Ave, Mockville, WI 53000',
                link: 'https://example.com/mock/bands-on-the-beach',
                source: 'Visit Mockville',
                blurb: 'Invented copy. A made-up band plays a made-up bandshell; bring a chair that does not exist.',
                multi_day: false,
              },
              {
                date: TODAY,
                time: '06:00 PM - 09:00 PM',
                time_ct: '18:00',
                title: 'Village Green Beer Garden',
                venue: 'Mock Village Green',
                address: '7 Fictional St, Mockville, WI 53000',
                link: 'https://example.com/mock/beer-garden',
                source: 'City of Mockville',
                blurb: 'Invented copy. Rotating taps from breweries that do not exist, weather that also does not exist.',
                multi_day: false,
              },
            ],
          },
          {
            date: TOMORROW,
            label: ctLabel(TOMORROW),
            events: [
              {
                date: TOMORROW,
                time: '10:00 AM - 10:00 PM',
                time_ct: '10:00',
                title: 'Mock Harvest Fallfest',
                venue: 'Invented County Fairgrounds',
                address: 'W000 County Road Nowhere, Mockville, WI 53000',
                link: 'https://example.com/mock/fallfest',
                source: 'Visit Mockville',
                blurb: 'Invented copy. Three days of a festival nobody is holding, in a county nobody lives in.',
                multi_day: true,
              },
            ],
          },
          {
            date: addDays(TODAY, 2),
            label: ctLabel(addDays(TODAY, 2)),
            events: [
              {
                date: addDays(TODAY, 2),
                // No time: an all-day listing, which must not print a stray separator.
                time: '',
                time_ct: null,
                title: 'Summer Farmers Market',
                venue: '155 Fictional Ave',
                address: '155 Fictional Ave, Mockville, WI 53000',
                link: 'https://example.com/mock/farmers-market',
                source: 'City of Mockford',
                blurb: 'Invented copy. Produce, kettle corn, and a man selling birdhouses who is not real.',
                multi_day: false,
              },
              {
                date: addDays(TODAY, 2),
                time: '10:00 AM - 10:00 PM',
                time_ct: '10:00',
                title: 'Mock Harvest Fallfest',
                venue: 'Invented County Fairgrounds',
                address: 'W000 County Road Nowhere, Mockville, WI 53000',
                link: 'https://example.com/mock/fallfest',
                source: 'Visit Mockville',
                blurb: 'Invented copy. Day two: the carnival rides that do not exist open at noon.',
                multi_day: true,
              },
            ],
          },
          {
            date: addDays(TODAY, 3),
            label: ctLabel(addDays(TODAY, 3)),
            events: [
              {
                date: addDays(TODAY, 3),
                time: '11:00 AM - 06:00 PM',
                time_ct: '11:00',
                title: 'Mock Harvest Fallfest',
                venue: 'Invented County Fairgrounds',
                address: 'W000 County Road Nowhere, Mockville, WI 53000',
                link: 'https://example.com/mock/fallfest',
                source: 'Visit Mockville',
                blurb: 'Invented copy. Day three, and the parade of imaginary tractors closes it out.',
                multi_day: true,
              },
              {
                date: addDays(TODAY, 3),
                time: '01:00 PM - 03:00 PM',
                time_ct: '13:00',
                title: 'Rally for Made-Up Vets',
                venue: 'Mock Memorial Park',
                address: '1 Nonexistent Pkwy, Mockford, WI 53000',
                link: 'https://example.com/mock/rally',
                source: 'City of Mockford',
                blurb: 'Invented copy. A procession that is not happening, for a cause that is.',
                multi_day: false,
              },
            ],
          },
          {
            date: addDays(TODAY, 6),
            label: ctLabel(addDays(TODAY, 6)),
            events: [
              {
                date: addDays(TODAY, 6),
                time: '07:00 PM - 09:00 PM',
                time_ct: '19:00',
                title: 'Fireworks Over the Fictional Lake',
                venue: 'Mock Lakefront Bandshell',
                address: '100 Made Up Ave, Mockville, WI 53000',
                link: 'https://example.com/mock/fireworks',
                source: 'Visit Mockville',
                blurb: 'Invented copy. Best watched from a pier this generator also made up.',
                multi_day: false,
              },
            ],
          },
        ],
        sources: ['Visit Mockville', 'City of Mockville', 'City of Mockford'],
        errors: [],
      }),

      // Invented reminders, chosen to exercise every branch of the sort:
      // two misses, a today-with-a-time, a tomorrow, a next-week, and two
      // undated — flagged and unflagged, high priority and none.
      reminders: tile('DAILY', {
        count: 7,
        overdue: 2,
        due_soon: 4,
        source: 'mock generator',
        items: [
          { title: 'Nearest due date, should sort under the misses', list: 'Shop', due: TODAY, due_time: '16:30', days: 0, overdue: false, flagged: false, priority: 'none' },
          { title: 'No date at all, and flagged', list: 'Someday', due: null, due_time: null, days: null, overdue: false, flagged: true, priority: 'none' },
          { title: 'Badly overdue, high priority', list: 'Shop', due: addDays(TODAY, -9), due_time: null, days: -9, overdue: true, flagged: true, priority: 'high' },
          { title: 'Due next week', list: 'Home', due: addDays(TODAY, 6), due_time: null, days: 6, overdue: false, flagged: false, priority: 'none' },
          { title: 'Slipped yesterday', list: 'Home', due: addDays(TODAY, -1), due_time: '08:00', days: -1, overdue: true, flagged: false, priority: 'medium' },
          { title: 'Due tomorrow', list: 'Shop', due: addDays(TODAY, 1), due_time: '09:15', days: 1, overdue: false, flagged: false, priority: 'none' },
          { title: 'No date at all, not flagged', list: 'Someday', due: null, due_time: null, days: null, overdue: false, flagged: false, priority: null },
        ],
      }),

      // The morning brief. The payload is built by captainsLogPayload() below
      // — see its header for what each item in the default set is there to
      // exercise.
      captains_log: tile('DAILY', captainsLogPayload()),
      // Open items — invented rows and sentences (openItemsPayload above).
      open_items: tile('DAILY', openItemsPayload()),
      // Hunter's messages — invented words (hunterPayload above).
      hunter: tile('DAILY', hunterPayload()),
      // Health (`doc`) — invented readings and pace (docPayload above).
      doc: tile('DAILY', docPayload()),
      // 🥗 Nutrition — invented foods and figures (nutritionPayload above).
      nutrition: tile('DAILY', nutritionPayload()),

      // Dinner — invented meals and notes (dinnerPayload above); the calendar draws them.
      dinner: tile('DAILY', dinnerPayload()),

      // The Due Stack (producer rebuilt 2026-09-21). Every card, bill, balance
      // and masked tail below is invented; the SHAPE is the statement-ledger
      // producer's. It sweeps the rows the module has to get right: a manual
      // card whose reminder has already fired, a manual card whose reminder is
      // still ahead, two autopay cards, three fixed household bills, one row
      // with its amount withheld, and a `due` that is the PAY date rather than
      // a statement date. `days_out` is the count the engine made in Central —
      // the page prints it and never recomputes it.
      purser_due: tile('DAILY', {
        known_through: addDays(TODAY, -2),
        items: [
          { kind: 'bill', emoji: '🏠', name: 'Mortgage', full_name: 'Invented Savings Bank — mortgage', amount: 2184.0, amount_display: true, due: TODAY, days_out: 0, tone: 'fund', pay_mode: 'autopay', reminder: null },
          { kind: 'card', emoji: '🟦', name: 'Blue card', full_name: 'Made-Up Blue Cash (…6543)', amount: 412.88, amount_display: true, due: addDays(TODAY, 1), days_out: 1, tone: 'act', pay_mode: 'manual', reminder: addDays(TODAY, -1) },
          { kind: 'bill', emoji: '💡', name: 'Electric', full_name: 'Nowhere Power & Light', amount: 143.62, amount_display: true, due: addDays(TODAY, 4), days_out: 4, tone: 'fund', pay_mode: 'autopay', reminder: null },
          { kind: 'card', emoji: '🟩', name: 'Shop card', full_name: 'Pretend Rewards Visa (…2201)', amount: 1290.4, amount_display: false, due: addDays(TODAY, 9), days_out: 9, tone: 'act', pay_mode: 'manual', reminder: addDays(TODAY, 6) },
          { kind: 'bill', emoji: '📶', name: 'Internet', full_name: 'Fictional Fiber', amount: 89.99, amount_display: true, due: addDays(TODAY, 12), days_out: 12, tone: 'fund', pay_mode: 'autopay', reminder: null },
          { kind: 'card', emoji: '✈️', name: 'Travel card', full_name: 'Imaginary Skies Signature (…8812)', amount: 76.12, amount_display: true, due: addDays(TODAY, 23), days_out: 23, tone: 'fund', pay_mode: 'autopay', reminder: null },
          { kind: 'card', emoji: '🟪', name: 'Store card', full_name: 'Invented Hardware Co. card (…4470)', amount: 318.05, amount_display: true, due: addDays(TODAY, 41), days_out: 41, tone: 'act', pay_mode: 'manual', reminder: null },
        ],
        totals: {
          next_45d: 4514.96,
          next_14d: 4120.79,
          manual: 2021.33,
          auto: 2493.63,
        },
        ur_available: 148200,
        streak: { clean_statements: 31, since: '2024-02-01' },
        unscheduled: [
          { emoji: '🛡️', name: 'Umbrella policy', amount: 412.0, why: 'annual premium; no pay day in the config' },
          { emoji: '🧾', name: 'Village taxes', amount: 1877.4, why: 'billed twice a year; dates vary' },
        ],
      }),

      // Crew Tape. Every crew member, customer and serial below is invented —
      // the shape is the Fleet engine's (T2/T6) and nothing in it names anyone
      // real. Twelve items so the board's eight-row budget bites and "+4 more"
      // has something to open; one row carries a unit serial on a ticket, one
      // has lost its customer (a closed ticket), and the intake bot appears
      // under its own name.
      wss_traffic: tile('DAILY', wssTrafficPayload()),
      // Vendor Bills — invented vendors and amounts (wssApPayload above).
      wss_ap: tile('DAILY', wssApPayload()),
      // 📤 Invoices Out — invented customers and amounts (wssInvoicesPayload above).
      wss_invoices: tile('DAILY', wssInvoicesPayload()),
      // 📈 WSS — invented figures (wssGmPayload above).
      wss_gm: tile('DAILY', wssGmPayload()),
      wss_tape: tile('DAILY', {
        title: 'Crew Tape',
        date: TODAY,
        count: 12,
        by_actor: [
          { name: 'Rae', n: 5 },
          { name: 'Kit', n: 4 },
          { name: 'Odis', n: 3 },
        ],
        items: [
          { ts: agoIso(18), time_ct: '15:42', actor: 'Rae', action: 'ticket_update', kind: 'ticket', id: 'S1104', unit: null, who: 'Mock Chemical Co.', summary: 'stage IN-PROGRESS \u2192 NEEDS-QUOTE', evt: 'mk1a2b' },
          { ts: agoIso(55), time_ct: '15:05', actor: 'Kit', action: 'readiness', kind: 'unit', id: '148021', unit: null, who: 'Invented Floor Scrubber 2024', summary: 'readiness NEEDS-PREP \u2192 READY', evt: 'mk3c4d' },
          { ts: agoIso(63), time_ct: '14:57', actor: 'Rae', action: 'ticket_update', kind: 'ticket', id: 'S1098', unit: '112900', who: 'Fictional Foods', summary: 'stage WAITING-ON-CUSTOMER \u2192 IN-PROGRESS', evt: 'mk5e6f' },
          { ts: agoIso(150), time_ct: '13:30', actor: 'Odis', action: 'lead_update', kind: 'lead', id: 'L1077', unit: null, who: 'Nowhere Logistics', summary: 'value set; stage CONTACTED \u2192 QUOTED', evt: 'mk7g8h' },
          { ts: agoIso(199), time_ct: '12:41', actor: 'Kit', action: 'ticket_update', kind: 'ticket', id: 'S1101', unit: null, who: 'Made-Up Metal Works', summary: 'parts ordered; stage NEEDS-PARTS \u2192 WAITING-ON-PARTS', evt: 'mk9i0j' },
          { ts: agoIso(273), time_ct: '11:27', actor: 'Rae', action: 'ticket_close', kind: 'ticket', id: 'S1042', unit: null, who: '', summary: 'stage IN-PROGRESS \u2192 CLOSED', evt: 'mkak1l' },
          { ts: agoIso(302), time_ct: '10:58', actor: 'Odis', action: 'readiness', kind: 'unit', id: '146533', unit: null, who: 'Invented Ride-On Sweeper 2021', summary: 'readiness READY \u2192 IN-SERVICE', evt: 'mkbm2n' },
          { ts: agoIso(348), time_ct: '10:12', actor: 'Kit', action: 'ticket_update', kind: 'ticket', id: 'S1103', unit: null, who: 'Invented Plating', summary: 'note added; tech scheduled for the morning run', evt: 'mkco3p' },
          { ts: agoIso(376), time_ct: '09:44', actor: 'Rae', action: 'lead_update', kind: 'lead', id: 'L1074', unit: null, who: 'Pretend Packaging', summary: 'stage NEW \u2192 CONTACTED', evt: 'mkdq4r' },
          { ts: agoIso(417), time_ct: '09:03', actor: 'Odis', action: 'ticket_update', kind: 'ticket', id: 'S1099', unit: '113044', who: 'Mock Chemical Co.', summary: 'stage NEEDS-PARTS \u2192 IN-PROGRESS', evt: 'mkes5t' },
          { ts: agoIso(464), time_ct: '08:16', actor: 'Kit', action: 'ticket_open', kind: 'ticket', id: 'S1105', unit: null, who: 'Fictional Foods', summary: 'opened RECEIVED \u2014 brush drive noise', evt: 'mkfu6v' },
          { ts: agoIso(488), time_ct: '07:52', actor: 'Rae', action: 'other', kind: 'other', id: '\u2014', unit: null, who: '', summary: 'reserve set for the week', evt: 'mkgw7x' },
        ],
        yesterday: {
          date: addDays(TODAY, -1),
          count: 9,
          by_actor: [
            { name: 'Rae', n: 4 },
            { name: 'Kit', n: 3 },
            { name: 'Mission Control', n: 2 },
          ],
        },
        last_fleet_run_ct: '16:38',
        source: 'mock generator (applied lines only)',
      }),

      /**
       * The card desk: two faces, 🎯 Watching (`pc`) and 🏷️ Selling (`shop`).
       * Every player, price and seller below is invented; "eBay" is the real
       * service the engine pulls from and is named as such in `sources` and
       * in the footers, which is where the credit belongs. `watch` is null,
       * exactly as the engine publishes it since the buy-side hunt retired.
       */
      cards: tile('HOURLY', cardsPayload()),

      newsstand: tile('HOURLY', newsstandPayload(), 'ok', agoIso(23)),

      // Entertainment: a menu tile with two faces populated and two still
      // null, which is exactly the shape the engine ships today. Streaming
      // service names are real because the platform chip has to look like the
      // real thing; every show, episode, podcast and date below is invented.
      //
      // The rows are chosen to exercise the sheet: an episode landing today
      // (red chip), one in two days (amber), one months out (neutral), a show
      // with nothing scheduled at all, and a link that is not http(s) and must
      // render as inert text rather than becoming a live one.
      entertainment: tile('DAILY', {
        watching: {
          updated_at: agoIso(95),
          items: [
            {
              title: 'The Quiet Ledger',
              platform: 'Apple TV+',
              link: 'https://example.com/mock/quiet-ledger',
              tmdb_id: 900111,
              next: { season: 3, episode: 4, name: 'A Clerical Error', air_date: addDays(TODAY, 2) },
              last: aired(3, 3, 'The Missing Column', -5),
              days: 2,
              status_note: 'airing weekly',
            },
            {
              title: 'Harbour Lights',
              platform: 'Paramount+',
              link: 'https://example.com/mock/harbour-lights',
              tmdb_id: 900222,
              next: { season: 2, episode: 7, name: 'Slack Water', air_date: TODAY },
              last: aired(2, 6, 'Fog Signal', -7),
              days: 0,
              status_note: null,
            },
            {
              // Nothing scheduled, and the engine says why rather than guessing.
              title: 'Bell Foundry',
              platform: 'Max',
              link: 'https://example.com/mock/bell-foundry',
              tmdb_id: 900333,
              next: null,
              last: aired(1, 8, 'The Last Casting', -1),
              days: null,
              status_note: 'schedule not published',
            },
            {
              title: 'Northbound',
              platform: 'Netflix',
              link: 'javascript:alert(1)',
              tmdb_id: 900444,
              next: { season: 4, episode: 1, name: 'Season premiere', air_date: addDays(TODAY, 74) },
              last: aired(3, 10, 'Season finale', -190),
              days: 74,
              status_note: null,
            },
          ],
          errors: null,
        },

        // Invented shows, invented episodes. `published` is the Central
        // business date and `published_at` the instant — both, because the
        // tile compares the instant when it has one and the date when it does
        // not, and the mock has to exercise the pair.
        podcasts: {
          updated_at: agoIso(40),
          items: [
            { show: 'Mock Fork', title: 'The chatbot that filed its own taxes', published: TODAY, published_at: agoIso(3 * 60), duration_min: 58, url: 'https://example.com/mock/pod/fork-1', artwork: null },
            { show: 'The Long Docket', title: 'Case 114: the disappearing deposition', published: addDays(TODAY, -1), published_at: agoIso(26 * 60), duration_min: 71, url: 'https://example.com/mock/pod/docket-1', artwork: null },
            { show: 'Ledger & Lamp', title: 'A very small bank in a very large hurry', published: addDays(TODAY, -2), published_at: agoIso(2 * 1440 + 180), duration_min: 44, url: 'https://example.com/mock/pod/ledger-1', artwork: null },
            { show: 'Mock Fork', title: 'Everyone is building the same agent', published: addDays(TODAY, -3), published_at: agoIso(3 * 1440 + 90), duration_min: 63, url: 'https://example.com/mock/pod/fork-2', artwork: null },
            { show: 'Ledger & Lamp', title: 'The audit nobody asked for', published: addDays(TODAY, -9), published_at: agoIso(9 * 1440), duration_min: null, url: 'https://example.com/mock/pod/ledger-2', artwork: null },
            { show: 'Cold Open Radio', title: 'Twelve minutes of dead air, explained', published: addDays(TODAY, -12), published_at: agoIso(12 * 1440), duration_min: 12, url: 'https://example.com/mock/pod/cold-1', artwork: null },
          ],
          errors: null,
        },

        // Five invented films, already in rank order — the engine ranks them
        // and the page never re-sorts. Service names are real (the tile has to
        // prove a chip reading "Paramount+" fits); every title, blurb, rating
        // and id below is made up. Posters are null on purpose: the mock must
        // never reach out to image.tmdb.org, and the rank-numeral-alone row is
        // the one worth seeing here.
        top5: {
          updated_at: agoIso(11 * 60),
          week_of: mondayOf(TODAY),
          items: [
            {
              title: 'The Kerosene Clerk',
              year: 2025,
              genre: 'Thriller',
              provider: 'Paramount+',
              link: 'https://example.com/mock/film/kerosene-clerk',
              rating: 7.8,
              overview:
                'A records officer at a shuttered refinery notices that every fire report for the last decade was filed by the same hand, and starts pulling on the thread from the wrong end.',
              tmdb_id: 910111,
              poster: null,
            },
            {
              title: 'Nine Miles of Bad Road',
              year: 2024,
              genre: 'Thriller · Spy',
              provider: 'Netflix',
              link: 'https://example.com/mock/film/nine-miles',
              rating: 7.2,
              overview:
                'A courier with one delivery left discovers the address does not exist, and neither, on paper, does she.',
              tmdb_id: 910222,
              poster: null,
            },
            {
              title: 'Halyard',
              year: 2026,
              genre: 'Science Fiction',
              provider: 'Apple TV+',
              link: 'https://example.com/mock/film/halyard',
              rating: 8.1,
              overview:
                'The first crewed tether to geostationary orbit is a month from its ribbon-cutting when the engineer who built it asks for it to be cut instead.',
              tmdb_id: 910333,
              poster: null,
            },
            {
              // Rating absent: the star is hidden, never rendered as 0.0.
              title: 'Cold Harbour Provisional',
              year: 2025,
              genre: 'Spy',
              provider: 'Max',
              link: 'https://example.com/mock/film/cold-harbour',
              rating: null,
              overview:
                'Two retired handlers meet for lunch every Thursday for thirty years. On the last Thursday, only one of them orders.',
              tmdb_id: 910444,
              poster: null,
            },
            {
              // Half-missing on purpose — the row still has to lay out.
              title: 'The Long Quiet',
              year: null,
              genre: null,
              provider: 'Hulu',
              link: null,
              rating: 6.9,
              overview: null,
              tmdb_id: 910555,
              poster: null,
            },
          ],
          errors: null,
        },

        // Four invented books in four invented series. The rows exercise the
        // sheet: one already out (the "out now" pill instead of a countdown),
        // one close enough for the amber chip, one months away, and one
        // half-missing — no sequence, no author, no link — because a series
        // Audible numbers loosely is the normal case, not the odd one.
        // Sorted by release date ascending, the way the engine publishes it.
        listening: {
          updated_at: agoIso(13 * 60),
          week_of: mondayOf(TODAY),
          status: 'ok',
          series_checked: 17,
          items: [
            {
              series: 'The Salvage Fleet',
              sequence: '12',
              title: 'Deadweight Tonnage',
              author: 'R. J. Mockton',
              release_date: addDays(TODAY, -2),
              days: -2,
              just_out: true,
              asin: 'B0MOCK0001',
              link: 'https://example.com/mock/pd/B0MOCK0001',
              source: 'audible-catalog',
            },
            {
              series: 'Cartwright & Fen',
              sequence: null,
              title: 'The Second Tuesday',
              author: 'Imogen Pell',
              release_date: addDays(TODAY, 4),
              days: 4,
              just_out: false,
              asin: 'B0MOCK0002',
              link: 'https://example.com/mock/pd/B0MOCK0002',
              source: 'audible-catalog',
            },
            {
              series: 'Longwater',
              sequence: '4.5',
              title: 'A Short Passage',
              author: 'Dana Q. Hollis',
              release_date: addDays(TODAY, 81),
              days: 81,
              just_out: false,
              asin: 'B0MOCK0003',
              link: 'https://example.com/mock/pd/B0MOCK0003',
              source: 'audible-catalog',
            },
            {
              series: 'The Ninth Watch',
              sequence: '3',
              title: 'Dark Union Station',
              author: null,
              release_date: addDays(TODAY, 158),
              days: 158,
              just_out: false,
              asin: 'B0MOCK0004',
              link: null,
              source: null,
            },
          ],
          errors: null,
        },

        sources: { tv: 'TMDB', podcasts: 'RSS via iTunes Search', movies: 'TMDB discover + watch/providers', books: 'Audible catalog' },
        attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
      }),

      ship_status: tile('DAILY', {
        captains_log_today: true,
        captains_log_file: 'mock-log-2026-01-01.md',
        helm_last_run: '2026-01-01 06:00 CT (run-mock-0600)',
        drift_audit_updated: agoIso(30 * 60),
        ask_today_usd: 0.0048,
        ask_cap_usd: 3,
        pending_count: 2,
        worker_published_at: agoIso(8),
        spend: {
          today_usd: 0.0137,
          month_to_date_usd: 0.8421,
          all_time_usd: 4.2216,
          today_by_service: { newsstand: 0.0089, ask: 0.0048 },
          all_time_by_service: { newsstand: 3.1102, ask: 1.1114 },
          ask_cap_usd: 3,
          basis: 'invented figures from the mock generator — not a bill',
          ledger: 'mock/_runtime/spend-ledger.json',
        },
        // The subscription's weekly meters — NOT the API dollars above. Both
        // are invented; the severities are hand-set so the mock exercises a
        // normal bar and a warning one side by side.
        plan: {
          state: 'ok',
          plan: 'max',
          limits: [
            {
              kind: 'weekly_all',
              label: 'Weekly · all models',
              percent: 48,
              severity: 'normal',
              resets_at: aheadIso(4 * 24 * 60),
            },
            {
              kind: 'weekly_scoped',
              label: 'Weekly · Fable',
              percent: 81,
              severity: 'warning',
              resets_at: aheadIso(4 * 24 * 60),
            },
          ],
          fetched_at: agoIso(12),
          note: null,
          source: 'mock generator — invented percentages, not a real plan',
        },
        // The hull panel — an invented machine. The host name is made up
        // (rule 1); the com.lannyai.* labels are job names, not secrets.
        hull: hullPayload(),
        kill_switch: 'launchctl unload ~/Library/LaunchAgents/com.example.mock-helm.plist',
      }),

      // Deliberately degraded, so the page's graceful-degradation path is
      // exercised on mock data from day one.
      ask: {
        band: 'ASK',
        updated_at: agoIso(90),
        status: 'stale',
        error: 'no ask backend configured yet (M4)',
        data: {},
      },
    },
  };
}

/**
 * `ship_status.hull` — the Mac mini's launchd crew and five vitals. All
 * invented: seven jobs (ok ×4, stale, idle ×2), producers 15/15.
 */
function hullPayload() {
  const job = (id, label, over = {}) => ({
    id: `com.lannyai.${id}`,
    label,
    kind: 'timer',
    state: 'ok',
    tone: 'good',
    every: 'every 1h',
    last_exit: 0,
    pid: null,
    last_seen_at: agoIso(20),
    last_secs: null,
    last_line: `${id}: finished rc=0`,
    ...over,
  });
  return {
    state: 'ok',
    host: 'mock-mini',
    fetched_at: agoIso(6),
    note: null,
    crew: [
      job('helm-engine', 'Helm engine', { last_secs: 47, last_seen_at: agoIso(46), last_line: 'helm: finished rc=0 in 47s (full)' }),
      job('wss-fleet', 'Fleet tracker', { every: '13×/day 07:05–19:05', last_line: 'fleet: finished 18:05:11' }),
      job('newsstand', 'Newsstand', { every: 'every 2h', last_secs: 112 }),
      job('bookie', 'Bookie', { every: 'daily 06:30', last_secs: 9 }),
      job('purser', 'Purser', { state: 'stale', tone: 'warn', every: 'every 10m', last_seen_at: agoIso(95), last_line: 'purser: waiting on ledger lock' }),
      job('helm-tunnel', 'Helm tunnel', { state: 'idle', tone: 'neutral', every: 'on demand', last_seen_at: null, last_line: null }),
      job('vault-sweep', 'Vault sweep', { state: 'idle', tone: 'neutral', every: 'on demand', last_seen_at: null, last_line: null }),
    ],
    vitals: [
      { id: 'uptime', label: 'Uptime', value: '6h 54m', tone: 'neutral', since: agoIso(414) },
      { id: 'load', label: 'Load', value: '1.84', tone: 'neutral', detail: '1.84 · 1.78 · 1.68 on 12 cores' },
      { id: 'disk', label: 'Disk', value: '120 GB free', tone: 'good', percent_free: 49, detail: '49% of 245 GB free' },
      { id: 'backup', label: 'Time Machine', value: agoIso(47), tone: 'good' },
      { id: 'tailscale', label: 'Tailscale', value: 'online', tone: 'good', detail: 'mock-mini · Running' },
    ],
    producers: { ok: 15, total: 15, not_ok: [] },
    source: 'mock generator — an invented machine, not a real host',
  };
}

/**
 * Ship Status's other faces (Ship-Status-Feed-Spec). The default snapshot has
 * one job stale, two idle and a plan limit in warn. Every job is invented.
 */
const SHIP_FACES = ['clean', 'trouble', 'plan-warn', 'ask-near', 'no-hull', 'no-plan', 'shared'];
function shipSnapshot(kind) {
  const snap = snapshot();
  const d = snap.tiles.ship_status.data;
  const names = ['anchor-watch', 'bilge-pump', 'chart-sync', 'deck-lights', 'engine-room-telemetry-relay', 'fog-horn', 'galley-stock', 'harbor-poll', 'ice-watch', 'jib-trim', 'keel-audit', 'lantern'];
  d.hull.crew = names.map((id, i) => ({
    id: `com.lannyai.${id}`, label: id.replace(/-/g, ' '), kind: 'timer', state: 'ok', tone: 'good',
    every: ['every 1h', 'every 15m', 'daily 06:30', '13×/day 07:05–19:05'][i % 4], last_exit: 0, pid: null,
    last_seen_at: agoIso(3 + i * 7), last_secs: 2 + i * 5, last_line: `${id}: finished rc=0`,
  }));
  d.plan.limits[1] = { ...d.plan.limits[1], percent: 16, severity: 'normal' };
  if (kind === 'trouble') {
    Object.assign(d.hull.crew[4], { state: 'stale', tone: 'warn', last_line: 'relay: waiting on a lock' });
    Object.assign(d.hull.crew[9], { state: 'failed', tone: 'bad', last_exit: 1, last_line: 'jib-trim: traceback' });
    d.hull.producers = { ok: 14, total: 15, not_ok: ['newsstand'] };
  }
  if (kind === 'plan-warn') d.plan.limits[0] = { ...d.plan.limits[0], percent: 88, severity: 'warning' };
  if (kind === 'ask-near') {
    d.spend.today_usd = 2.95; // Ask's 2.87 and the newsstand's share: never the same figure (H2-15)
    d.spend.today_by_service.ask = d.ask_today_usd = 2.87;
  }
  if (kind === 'no-hull') delete d.hull;
  if (kind === 'no-plan') delete d.plan;
  if (kind === 'shared') for (const c of d.hull.crew.slice(0, 4)) c.last_seen_at = d.hull.crew[0].last_seen_at;
  return snap;
}

/**
 * The `cards` payload, on its own so the variants below can degrade the same
 * data rather than a second invented copy of it. Every figure is made up.
 *
 * `watch: null` — the Watch face is retired and the engine publishes null.
 * The payload keys are the engine's: `pc` feeds the face labelled Watching,
 * `shop` feeds the face labelled Selling (PC until v1.34.0).
 */
function cardsPayload() {
  return {
    watch: null,
    shop: cardsShop(),
    shop_footer:
      'Active listings and sold-detection. Watchers and pending offers live in the eBay app — see C6.',
    pc: cardsPc(),
    pc_footer: 'No book, no gate — a bookend is one of one by definition. Price is yours to judge.',
    keep: cardsKeep(),
    keep_footer: 'Keepers — not for sale. Booked at cost until a comp is written.',
    sources: { listings: 'eBay Browse API', shop: 'eBay Browse API' },
  };
}

/**
 * The PC face's payload — the keepers, off the Breaker's tracker. INVENTED
 * throughout: no player, set or price here is a card anyone owns.
 *
 * Five rows, one per branch: a true 1/1 (gold), a 001/N bookend (⬥), one with
 * no serial (no badge), one the Breaker has not booked (`no book`, book null
 * — and basis null too, which is what keeps the totals honest AND equal), and
 * one still listed (the faint delist note). `basis_total === book_total`, as
 * the Breaker books at cost today, so the default sheet draws no net cell.
 * `--cards-keep-net` books one card above cost and `--cards-keep-down` below it.
 */
function cardsKeep({ book = 140 } = {}) {
  const search = (q) => `https://example.com/mock/keep/search?q=${encodeURIComponent(q)}`;
  const cards = [
    {
      row: 4, sport: 'Football', player: 'Odessa Thorne', year: '2023', set: 'Prism Foundry Gold Wave', card_no: '334',
      serial: '1/1', grade: 'PSA 9', acquired: addDays(TODAY, -40), basis: 420, book: 420, book_state: 'booked',
      booked: addDays(TODAY, -12), still_listed: false, item_url: null, search_url: search('Odessa Thorne Prism Foundry 1/1'),
    },
    {
      row: 7, sport: 'Baseball', player: 'Bram Halvorsen', year: '2024', set: 'Ironsides Chrome Emerald', card_no: 'IC-21',
      serial: '001/150', grade: 'BGS 9.5', acquired: addDays(TODAY, -90), basis: 85, book: 85, book_state: 'booked',
      booked: addDays(TODAY, -30), still_listed: false, item_url: null, search_url: search('Bram Halvorsen Ironsides 001/150'),
    },
    {
      row: 9, sport: 'Basketball', player: 'Corwin Ashby', year: '2022', set: 'Lakeshore Rookie Debut', card_no: '18',
      serial: null, grade: 'PSA 10', acquired: null, basis: 60, book: 60, book_state: 'booked',
      booked: addDays(TODAY, -5), still_listed: false, item_url: null, search_url: search('Corwin Ashby Lakeshore 18 PSA 10'),
    },
    {
      row: 12, sport: 'Football', player: 'Delphine Okafor', year: '2024', set: 'Northwind Signatures', card_no: '7',
      serial: '12/25', grade: null, acquired: addDays(TODAY, -14), basis: 140, book,
      book_state: 'booked', booked: addDays(TODAY, -2), still_listed: true,
      item_url: 'https://example.com/mock/keep/item/NOT-RENDERED', search_url: search('Delphine Okafor Northwind 12/25'),
    },
    {
      row: 15, sport: 'Hockey', player: 'Ezra Lindqvist', year: '2021', set: 'Glacier Parallels', card_no: null,
      serial: '5/50', grade: null, acquired: null, basis: null, book: null, book_state: 'no book',
      booked: null, still_listed: false, item_url: null, search_url: search('Ezra Lindqvist Glacier 5/50'),
    },
  ];
  const sum = (k) => Math.round(cards.reduce((t, c) => t + (c[k] || 0), 0) * 100) / 100;
  return {
    updated_at: agoIso(25),
    count: cards.length,
    basis_total: sum('basis'),
    book_total: sum('book'),
    no_book: cards.filter((c) => c.book_state === 'no book').length,
    source: 'Breaker tracker (mock)',
    cards,
    errors: [],
  };
}

/**
 * The Shop face's payload — Matt's own storefront.
 *
 * INVENTED throughout: the cards, the players, the item ids. The service name
 * (eBay) is real because the footer credits it; nothing here is a listing
 * anyone has ever had up.
 *
 * The fixture exercises every branch the face has, so it carries on purpose:
 * four live listings — one AUCTION, two that take offers, one plain BIN —
 * with one whose `days_listed` never arrived (the days clause must vanish,
 * not print "null days"), one with no photo (the grey box, never a broken
 * img), and one that has been up most of a year (which must look exactly like
 * the three-day-old one: the age is never coloured). Plus two that have
 * dropped off the board, so the `No longer active` section has something to
 * say. `active` matches the list rather than being an independent number —
 * an honest mock is easier to read a bug out of.
 */
function cardsShop() {
  return {
    updated_at: agoIso(22),
    seller: 'mock_storefront',
    active: 4,
    ask_total: 306.5, // the engine's sum of the prices below (CT8)
    calls: 1,
    // Newest-listed first, as the engine delivers it. The page must not
    // re-sort, so the mock is deliberately not in price or age order.
    listings: [
      {
        item_id: '5512-0001',
        title: '2024 Prism Foundry Kestrel Vance Planetary Pursuit /99 PSA 9',
        price: 179,
        type: 'OBO',
        offers: true,
        listed: addDays(TODAY, -3),
        days_listed: 3,
        url: 'https://example.com/mock/shop/5512-0001',
        image: 'https://example.com/mock/shop/5512-0001.jpg',
      },
      {
        item_id: '5512-0002',
        // No age on this one: the engine could not date the listing, so the
        // row drops the clause entirely.
        title: 'Marisol Quint Ironsides Rookie Auto — no reserve',
        price: 61.5,
        type: 'AUCTION',
        offers: false,
        listed: null,
        days_listed: null,
        url: 'https://example.com/mock/shop/5512-0002',
        image: 'https://example.com/mock/shop/5512-0002.jpg',
      },
      {
        item_id: '5512-0003',
        // No photo: a grey box of the same size, never a broken img.
        title: 'Dov Ferreira Prism Foundry Sapphire Wave — corners sharp',
        price: 44,
        type: 'OBO',
        offers: true,
        listed: addDays(TODAY, -214),
        days_listed: 214,
        url: 'https://example.com/mock/shop/5512-0003',
        image: null,
      },
      {
        item_id: '5512-0004',
        title: 'Teo Brandt Ironsides Base RC — lot of 4',
        price: 22,
        type: 'BIN',
        offers: false,
        listed: addDays(TODAY, -31),
        days_listed: 31,
        url: 'https://example.com/mock/shop/5512-0004',
        image: 'https://example.com/mock/shop/5512-0004.jpg',
      },
    ],
    // Sold or expired — eBay's public data cannot say which, and neither
    // does the tile.
    gone: [
      {
        item_id: '5512-0091',
        title: 'Ines Okafor Prism Foundry Gold Wave /10 BGS 9.5',
        price: 410,
        listed: addDays(TODAY, -58),
        gone_since: addDays(TODAY, -2),
      },
      {
        item_id: '5512-0092',
        title: 'Sable Nkemdi Ironsides Emerald Parallel PSA 10',
        price: 96,
        listed: addDays(TODAY, -120),
        gone_since: addDays(TODAY, -6),
      },
    ],
    errors: [],
    note: 'active listings + sold-detection; watchers and offers need OAuth',
  };
}

/**
 * The `pc` payload — the net the page labels 🎯 Watching.
 *
 * INVENTED throughout: the players, the products, the sellers. Real service
 * name (eBay) and real eBay-ish shapes, because those are what the module
 * parses; nothing here is a card anyone owns.
 *
 * The fixture exists to exercise every branch the tile has, so it carries on
 * purpose: three first-of-run finds, all 1/N PSA as the engine now publishes
 * (C12a), one with unknown shipping, two
 * one-of-ones (a BIN and an auction closing in about forty minutes), one
 * arrival, one OBO, one with no photo — and a `counts.shown` deliberately
 * below `total_found`, so the "Showing X of Y" line has something to say.
 */
function cardsPc({ errors = [] } = {}) {
  return {
    updated_at: agoIso(18),
    players: 26,
    calls: 121,
    // UNCLIPPED totals: the caps are per class and per seller, so what the
    // net found and what it lists are two different numbers on purpose.
    total_found: 108,
    counts: { one_of_one: 29, bookend: 79, shown: 6 },
    finds: [
      // -- bookends: the target ------------------------------------------
      {
        item_id: '7731-0001',
        title: '2023 Prism Foundry #334 Kestrel Vance GOLD Wave 1/10',
        player: 'Kestrel Vance',
        serial: '1/10',
        num: 1,
        den: 10,
        one_of_one: false,
        grade: 'PSA 10',
        type: 'BIN',
        price: 650,
        ship: 4.99,
        all_in: 654.99,
        ends_ct: null,
        ends_utc: null,
        seller: 'cardvault_mn',
        seller_fb: 2410,
        listed: addDays(TODAY, -1),
        url: 'https://example.com/mock/pc/7731-0001',
        image: 'https://example.com/mock/pc/7731-0001.jpg',
        new: true,
      },
      {
        item_id: '7731-0002',
        title: 'Marisol Quint Ironsides Emerald Parallel — first card of the run',
        player: 'Marisol Quint',
        serial: '1/25',
        num: 1,
        den: 25,
        one_of_one: false,
        grade: 'PSA 9',
        type: 'OBO',
        price: 288,
        ship: 6.5,
        all_in: 294.5,
        ends_ct: null,
        ends_utc: null,
        seller: 'lakeside_slabs',
        seller_fb: 88,
        listed: addDays(TODAY, -4),
        url: 'https://example.com/mock/pc/7731-0002',
        image: 'https://example.com/mock/pc/7731-0002.jpg',
        new: false,
      },
      {
        item_id: '7731-0003',
        // Shipping the listing never stated: the row must say `+ ship?` and
        // stop, with no arrow pointing at a total nobody computed.
        title: 'Dov Ferreira Prism Foundry Sapphire 1/50',
        player: 'Dov Ferreira',
        serial: '1/50',
        num: 1,
        den: 50,
        one_of_one: false,
        grade: 'PSA 9',
        type: 'BIN',
        price: 175,
        ship: null,
        all_in: null,
        ends_ct: null,
        ends_utc: null,
        seller: 'attic_finds_wi',
        seller_fb: 41,
        listed: addDays(TODAY, -11),
        url: 'https://example.com/mock/pc/7731-0003',
        image: null,
        new: false,
      },
      // -- one of ones: the bonus class ----------------------------------
      {
        item_id: '7731-0101',
        title: 'Ines Okafor Ironsides Black Shield 1/1 — the only one printed',
        player: 'Ines Okafor',
        serial: '1/1',
        num: 1,
        den: 1,
        one_of_one: true,
        grade: 'PSA 9',
        type: 'BIN',
        price: 1450,
        ship: 12,
        all_in: 1462,
        ends_ct: null,
        ends_utc: null,
        seller: 'northport_cardworks',
        seller_fb: 1204,
        listed: addDays(TODAY, -2),
        url: 'https://example.com/mock/pc/7731-0101',
        image: 'https://example.com/mock/pc/7731-0101.jpg',
        new: false,
      },
      {
        item_id: '7731-0102',
        title: 'Teo Brandt Prism Foundry Superfractor 1/1 — no reserve',
        player: 'Teo Brandt',
        serial: '1/1',
        num: 1,
        den: 1,
        one_of_one: true,
        grade: 'BGS 9',
        type: 'AUCTION',
        price: 920,
        ship: 15,
        all_in: 935,
        // Inside forty minutes — and still not amber: nothing on this
        // sheet is, and the one-of-one gold is the only accent it wears.
        ends_ct: ctStampIn(40),
        ends_utc: utcStampIn(40),
        // The engine's live read of the bid, and when it made it.
        bids: 7,
        bid_at: agoIso(6),
        seller: 'bayfield_auctions',
        seller_fb: 5310,
        listed: addDays(TODAY, -6),
        url: 'https://example.com/mock/pc/7731-0102',
        image: 'https://example.com/mock/pc/7731-0102.jpg',
        new: false,
      },
      {
        item_id: '7731-0103',
        title: 'Sable Nkemdi Ironsides Printing Plate Cyan 1/1',
        player: 'Sable Nkemdi',
        serial: '1/1',
        num: 1,
        den: 1,
        one_of_one: true,
        grade: 'PSA 8',
        type: 'BIN',
        price: 410,
        ship: 5,
        all_in: 415,
        ends_ct: null,
        ends_utc: null,
        seller: 'cardvault_mn',
        seller_fb: 2410,
        listed: addDays(TODAY, -8),
        url: 'https://example.com/mock/pc/7731-0103',
        image: 'https://example.com/mock/pc/7731-0103.jpg',
        new: false,
      },
    ],
    errors,
  };
}

/**
 * The weather tile's payload — configuration + one offline copy (W2/W11).
 *
 * INVENTED: the place, the gridpoint, the station, the radar site. Real NWS
 * *shapes* and real token vocabulary, because those are what the module parses;
 * no real coordinates for a house, because this is a public repo.
 *
 * The radar `loop` points at docs/mock/radar-placeholder.svg — a local asset,
 * NEVER the live NWS URL. `?mock=1` must reach no origin at all, and a mock
 * that pulls a real 1 MB GIF off a federal server to render fake weather is
 * not a mock (W10 / rule 4).
 *
 * `alerts` decides which of the three tiers the fixture shows:
 *   []            the clean board
 *   [watch]       amber chip, inside the tile (the default snapshot)
 *   [warning]     red row AND the board banner, on the 60-second clock
 * and `fallback: null` is the only case that may say "feed unavailable".
 */
function weatherPayload({ alerts = [watchAlert()], fallback = true } = {}) {
  const data = {
    title: 'Weather',
    place: 'Mockton',
    point: { lat: 40.0, lon: -90.0 },
    grid: {
      office: 'MCK',
      x: 42,
      y: 17,
      forecast: 'https://api.weather.gov/gridpoints/MCK/42,17/forecast',
      hourly: 'https://api.weather.gov/gridpoints/MCK/42,17/forecast/hourly',
    },
    zone: 'XXZ000',
    county: 'XXC000',
    alerts_url: 'https://api.weather.gov/alerts/active?point=40.0000,-90.0000',
    station: { id: 'KMCK', name: 'Mockton Municipal Airport', obs: 'https://api.weather.gov/stations/KMCK/observations/latest' },
    radar: {
      site: 'KMCK',
      label: 'Mockton (KMCK)',
      // LOCAL. Never radar.weather.gov from the mock path.
      loop: './mock/radar-placeholder.svg',
      w: 600,
      h: 550,
      behind_min: 4,
    },
    sun: { date: TODAY, sunrise_ct: '06:38', sunset_ct: '18:57' },
    warn_events: [
      'Tornado Warning',
      'Severe Thunderstorm Warning',
      'Flash Flood Warning',
      'Flood Warning',
      'Winter Storm Warning',
      'Blizzard Warning',
      'Ice Storm Warning',
      'High Wind Warning',
    ],
    mute: ['Special Marine Warning', 'Beach Hazards Statement'],
    clock: { normal_s: 300, warned_s: 60, forecast_s: 1800 },
    fallback: null,
  };

  if (!fallback) return data;

  data.fallback = {
    as_of: agoIso(34),
    now: {
      source: 'KMCK',
      temp_f: 61,
      short: 'Light Rain and Fog/Mist',
      glyph_token: 'rain',
      wind: '9 mph E',
      rh: 100,
      dew_f: 61,
      obs_time_ct: '7:45 AM',
    },
    days: WX_DAYS.map((d, i) => ({
      date: addDays(TODAY, i),
      label: i === 0 ? 'Today' : ctLabel(addDays(TODAY, i)).split(' ')[0],
      ...d,
    })),
    alerts,
  };
  return data;
}

/** Seven invented days, in the shape the engine folds day/night into (W8). */
const WX_DAYS = [
  { glyph_token: 'tsra', hi_f: 69, lo_f: 59, pop: 83, short: 'Showers And Thunderstorms Likely',
    detail: 'Showers and thunderstorms likely before 9am, then a chance of showers and thunderstorms. Cloudy, with a high near 69. Southeast wind 5 to 10 mph. Chance of precipitation is 80%.' },
  { glyph_token: 'rain_showers', hi_f: 66, lo_f: 52, pop: 46, short: 'Chance Rain Showers then Cloudy',
    detail: 'A chance of rain showers before 10am. Cloudy, with a high near 66. Northeast wind 10 to 15 mph, with gusts as high as 30 mph.' },
  { glyph_token: 'bkn', hi_f: 62, lo_f: 48, pop: 7, short: 'Mostly Cloudy',
    detail: 'Mostly cloudy, with a high near 62. Northeast wind 10 to 15 mph.' },
  { glyph_token: 'bkn', hi_f: 61, lo_f: 47, pop: 7, short: 'Partly Sunny',
    detail: 'Partly sunny, with a high near 61. Northeast wind 5 to 15 mph.' },
  { glyph_token: 'sct', hi_f: 64, lo_f: 48, pop: 4, short: 'Mostly Sunny',
    detail: 'Mostly sunny, with a high near 64. Partly cloudy, with a low around 48.' },
  { glyph_token: 'sct', hi_f: 66, lo_f: 49, pop: 4, short: 'Mostly Sunny',
    detail: 'Mostly sunny, with a high near 66. Partly cloudy, with a low around 49.' },
  { glyph_token: 'skc', hi_f: 70, lo_f: 50, pop: 3, short: 'Sunny',
    detail: 'Sunny, with a high near 70. Partly cloudy, with a low around 50.' },
];

/** An invented Flood Watch — amber, inside the tile, no banner (W6). */
function watchAlert() {
  return {
    id: 'mock-alert-watch',
    event: 'Flood Watch',
    tier: 'watch',
    severity: 'Severe',
    headline: 'Flood Watch issued by NWS Mockton (invented)',
    description:
      '* WHAT...Flooding caused by excessive rainfall is possible.\n\n' +
      '* WHERE...Portions of invented county.\n\n' +
      '* WHEN...Through this evening.\n\n' +
      '* ADDITIONAL DETAILS...\n- This alert is fake. Every word of it was written by the mock generator.\n- http://example.com/mock/flood',
    instruction: 'You should monitor later forecasts and be alert for possible Flood Warnings.',
    areaDesc: 'Invented County, XX',
    onset: agoIso(300),
    ends: new Date(NOW + 5 * 3600 * 1000).toISOString(),
    url: 'https://api.weather.gov/alerts/urn:oid:0.0.0.0.mock.watch',
  };
}

/** An invented Tornado Warning — red, AND the board banner, AND the 60s clock. */
function warnAlert() {
  return {
    id: 'mock-alert-warn',
    event: 'Tornado Warning',
    tier: 'warn',
    severity: 'Extreme',
    headline: 'Tornado Warning issued by NWS Mockton (invented)',
    description:
      'The National Weather Service in Mockton has issued a Tornado Warning for invented county.\n\n' +
      'At 100 PM, a severe thunderstorm capable of producing a tornado was located over nowhere, moving northeast at 30 mph.\n\n' +
      'This alert is fake. Every word of it was written by the mock generator.',
    instruction: 'TAKE COVER NOW! Move to a basement or an interior room on the lowest floor of a sturdy building.',
    areaDesc: 'Invented County, XX',
    onset: agoIso(12),
    ends: new Date(NOW + 40 * 60000).toISOString(),
    url: 'https://api.weather.gov/alerts/urn:oid:0.0.0.0.mock.warn',
  };
}

/** An invented advisory — the grey line, the quietest of the three tiers. */
function advisoryAlert() {
  return {
    id: 'mock-alert-advisory',
    event: 'Dense Fog Advisory',
    tier: 'advisory',
    severity: 'Minor',
    headline: 'Dense Fog Advisory issued by NWS Mockton (invented)',
    description: 'Visibility one quarter mile or less in dense fog. This alert is fake.',
    instruction: 'If driving, slow down, use your low beams and leave plenty of distance ahead of you.',
    areaDesc: 'Invented County, XX',
    onset: agoIso(90),
    ends: new Date(NOW + 2 * 3600 * 1000).toISOString(),
    url: 'https://api.weather.gov/alerts/urn:oid:0.0.0.0.mock.advisory',
  };
}

/**
 * The three other weather fixtures, as whole snapshots (`?mock=weather-warn`
 * and friends). Only the weather tile differs; everything else on the board
 * stays exactly as the default mock, so what changed on screen is never in
 * doubt.
 */
function weatherSnapshot(payload) {
  const snap = snapshot();
  snap.tiles.weather = tile('LIVE', payload);
  return snap;
}

/** Two events shaped for POST /api/event. Pending is the Worker's business. */
function mockEvents() {
  return [
    { type: 'meal_verdict', payload: { date: TODAY, verdict: 'HIT' } },
    { type: 'mileage', payload: { odometer: 74812, kind: 'business', note: 'Cedar Ridge service call' } },
  ];
}

/**
 * The same two events as the Worker would hand back from /api/data — stamped
 * with {id, ts, actor}. This lets `?mock=1` exercise the pending badge and the
 * withdraw valve without a Worker, and without ever faking an *applied* write.
 */
function mockPending() {
  return mockEvents().map((e, i) => {
    const ts = new Date(NOW - (i + 1) * 9 * 60000).toISOString();
    return { id: `${ts}:mock0${i + 1}`, ts, actor: 'Matt', ...e };
  });
}

/**
 * The newsstand, as raw RSS (v2, 2026-09-19).
 *
 * The engine stopped curating: ~150 cards from ~40 feeds arrive newest-first
 * with `lens` always null and `synopsis` null whenever the feed did not
 * bother. The mock has to be that shape or `?mock=1` stops exercising the
 * tile it is there to exercise. Four things it must get right:
 *
 *   - INTERLEAVED. The payload is one list in time order, not a list grouped
 *     by category. That is the whole reason `by_category` exists, and a mock
 *     that happened to arrive grouped would let a first-mention-ordered menu
 *     pass by accident.
 *   - AGED ACROSS EVERY RUNG. The ages below fan out non-linearly — minutes
 *     at the head, then hours, yesterday, weekdays, and a tail past a week —
 *     so every rung of `ageChip()` is on screen at once. A few cards carry no
 *     `published_at` at all, which must render as no chip rather than a gap.
 *   - `n` AGREES WITH THE CARDS. `by_category` is the config's order, and
 *     its counts are derived here from the cards actually emitted rather than
 *     typed — a mock whose summary disagreed with its own body would teach
 *     the tile the wrong lesson.
 *   - ONE CARD WITH NO CATEGORY, so the trailing Uncategorised bucket is
 *     always on the board.
 *
 * Rule 1: every outlet, headline, URL and number below is invented. The
 * outlets are named in the house style of the rest of this file — Mock,
 * Invented, Fictional, Pretend, Nowhere — precisely so no one can mistake one
 * for a real masthead. Nothing here describes a real story.
 *
 * Deterministic: no Math.random, so regenerating the mock does not churn the
 * diff.
 */
const NEWS_FEED = [
  {
    name: 'Local News', emoji: '\u{1F3D9}️', n: 22,
    outlets: ['Mock Ledger', 'Nowhere Chronicle', 'Pretend Post'],
    subjects: ['The invented county board', 'A made-up village committee', 'The fictional water utility', 'Mock County planners', 'An imaginary school district'],
    predicates: ['approves the long-delayed riverfront plan', 'puts the levy question back on the ballot', 'signs off on a roundabout nobody wanted', 'delays the budget vote a third time', 'buys the old mill site for a dollar'],
    filler: 'The vote, the board and the parcel are all invented for this fixture.',
  },
  {
    name: 'Local Sports', emoji: '\u{1F3DF}️', n: 14,
    outlets: ['Mock Wire', 'Invented Dispatch'],
    subjects: ['The Lakeshore Current', 'Granite City Foremen', 'Cedar Valley Drays', 'North Pike Sentinels', 'Foundry Ironsides'],
    predicates: ['take the conference opener in overtime', 'lose their starting keeper for the season', 'name a first-year head coach', 'move their home dates to the new turf', 'run their unbeaten streak to nine'],
    filler: 'Every club, result and player in this card was made up by the generator.',
  },
  {
    name: 'National Politics', emoji: '\u{1F3DB}️', n: 16,
    outlets: ['The Made-Up Times', 'Pretend Post', 'Mock Ledger'],
    subjects: ['A fictional committee', 'The invented appropriations bill', 'An imaginary caucus', 'The made-up rules panel', 'A nonexistent working group'],
    predicates: ['clears its first procedural hurdle', 'stalls over a single line item', 'gets a markup date at last', 'loses two votes it was counting on', 'is rewritten a fourth time'],
    filler: 'No real body, bill or vote is described here.',
  },
  {
    name: 'Tech', emoji: '\u{1F4BB}', n: 19,
    outlets: ['Mock Review', 'Invented Dispatch', 'Fictional Gazette'],
    subjects: ['Small-shop automation', 'An invented file format', 'A made-up scheduling library', 'The fictional standards group', 'An imaginary handset maker'],
    predicates: ['is getting cheap faster than expected', 'ships a release nobody asked for', 'drops support for a decade-old runtime', 'wins an argument it started in 2019', 'quietly doubles its storage tier'],
    filler: 'Every product, version and company in this card is invented.',
  },
  {
    name: 'Business', emoji: '\u{1F4BC}', n: 13,
    outlets: ['Mock Wire', 'Fictional Gazette'],
    subjects: ['Regional freight rates', 'An invented equipment dealer', 'The made-up parts distributor', 'A fictional leasing arm', 'Nowhere Logistics'],
    predicates: ['flatten after a long climb', 'opens a third branch on a hunch', 'loses its largest account to a rival', 'raises prices and says so plainly', 'buys back a warehouse it sold in 2021'],
    filler: 'No real market, carrier, rate or company is described here.',
  },
  {
    name: 'Markets', emoji: '\u{1F4C8}', n: 11,
    outlets: ['Mock Wire', 'The Made-Up Times'],
    subjects: ['The invented index', 'A fictional commodity', 'The pretend bond desk', 'An imaginary sector fund', 'Made-up spot pricing'],
    predicates: ['closes flat for a fourth straight week', 'gives back a month in an afternoon', 'finds a floor nobody trusts', 'is being read as the top rather than a pause', 'ends the quarter roughly where it started'],
    filler: 'Every figure here was made up; money never moves from this page.',
  },
  {
    name: 'Soccer', emoji: '⚽', n: 15,
    outlets: ['Invented Dispatch', 'Mock Review'],
    subjects: ['A fictional second-division side', 'The invented cup holders', 'An imaginary promotion chase', 'The made-up derby', 'A pretend academy graduate'],
    predicates: ['goes down to ten and wins anyway', 'is decided by a goal in the ninth minute of added time', 'ends goalless and nobody minds', 'gets a replay after a floodlight failure', 'signs for a fee that is also invented'],
    filler: 'No real club, match or player appears in this card.',
  },
  {
    name: 'Science', emoji: '\u{1F52C}', n: 9,
    outlets: ['Mock Quarterly', 'Fictional Gazette'],
    subjects: ['An invented survey', 'A made-up replication attempt', 'The fictional field station', 'An imaginary instrument', 'A pretend long-run study'],
    predicates: ['finds rather less than the press release claimed', 'holds up on the third try', 'loses a decade of data to a bad tape', 'is cheaper than the thing it replaces', 'reaches its twentieth year quietly'],
    filler: 'No real study, result or institution is described here.',
  },
  {
    name: 'Space', emoji: '\u{1F680}', n: 8,
    outlets: ['Mock Quarterly', 'Invented Dispatch'],
    subjects: ['An invented launch window', 'A fictional lander', 'The made-up ground station', 'An imaginary constellation operator', 'A pretend sample return'],
    predicates: ['slips a fortnight for weather', 'phones home a day late', 'is retired after outliving its brief by years', 'files for a hundred more slots', 'comes back with less than hoped'],
    filler: 'Every mission, vehicle and date here is invented.',
  },
  {
    name: 'Gaming', emoji: '\u{1F3AE}', n: 10,
    outlets: ['Mock Review', 'Fictional Gazette'],
    subjects: ['An invented studio', 'A made-up remaster', 'The fictional handheld', 'An imaginary tournament', 'A pretend early-access title'],
    predicates: ['delays its sequel into next autumn', 'runs better on the old hardware', 'cuts its entry fee in half', 'ships without the mode it advertised', 'quietly becomes the best-selling thing they make'],
    filler: 'No real studio, title or platform is described here.',
  },
  {
    name: 'Books', emoji: '\u{1F4DA}', n: 7,
    outlets: ['Mock Quarterly', 'Pretend Post'],
    subjects: ['An invented novelist', 'A made-up translation', 'The fictional prize jury', 'An imaginary backlist', 'A pretend debut'],
    predicates: ['finishes a trilogy eleven years late', 'is better than the original and says so', 'shortlists nothing anyone expected', 'outsells the new releases again', 'arrives with no marketing at all'],
    filler: 'Every author, title and prize in this card is invented.',
  },
  {
    name: 'Odd Lots', emoji: '\u{1F3A9}', n: 6,
    outlets: ['Pretend Post', 'Nowhere Chronicle'],
    subjects: ['An invented auction house', 'A made-up hobbyist', 'The fictional museum basement', 'An imaginary estate sale', 'A pretend collector'],
    predicates: ['sells a filing cabinet for rather too much', 'catalogues nine thousand bottle caps', 'turns up a map nobody had missed', 'goes to a single bidder in four minutes', 'gives the lot away rather than split it'],
    filler: 'Nothing in this card happened.',
  },
];

/**
 * Minutes-old for the k-th card. Non-linear on purpose: k^1.9 puts the head of
 * the list minutes old, the middle in hours, and the tail past a week, so
 * every rung of the age chip — now / 12m / 3h / yesterday / Tue / 9/12 — is
 * visible in one screenshot.
 */
const newsAge = (k) => 5 + Math.round(Math.pow(k, 1.9));

const newsSlug = (s) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/**
 * The raw-RSS payload. `stale` swaps in a run where two feeds did not answer,
 * which is what the "38 of 40 sources answered" footer is for.
 */
function newsstandPayload({ stale = false } = {}) {
  // Build per category, then interleave by age — the engine publishes one
  // time-ordered list, not a grouped one.
  const built = [];
  for (const cat of NEWS_FEED) {
    for (let i = 0; i < cat.n; i++) {
      const subject = cat.subjects[i % cat.subjects.length];
      const predicate = cat.predicates[(i + Math.floor(i / cat.predicates.length)) % cat.predicates.length];
      const title = `${subject} ${predicate}`;
      built.push({
        title,
        outlet: cat.outlets[i % cat.outlets.length],
        category: cat.name,
        emoji: cat.emoji,
        filler: cat.filler,
        slug: newsSlug(title),
      });
    }
  }

  // One stable interleave: deal round-robin across the categories, which is
  // roughly what forty feeds polled at once produce.
  const byCat = new Map(NEWS_FEED.map((c) => [c.name, built.filter((b) => b.category === c.name)]));
  const order = [];
  for (let round = 0; order.length < built.length; round++) {
    for (const c of NEWS_FEED) {
      const list = byCat.get(c.name);
      if (round < list.length) order.push(list[round]);
    }
  }

  const cards = order.map((b, k) => ({
    title: b.title,
    // Roughly one feed in five publishes no description at all.
    synopsis: k % 5 === 3 ? null : `Invented copy. ${b.title}. ${b.filler} No real person, organisation or event is described, and every number in it was made up by tools/make-mock-data.js.`,
    source: b.outlet,
    url: `https://example.com/mock/news/${b.slug}`,
    // Raw RSS, no model: the lens is gone and stays gone.
    lens: null,
    category: b.category,
    emoji: b.emoji,
    // A handful of feeds send no date. No stamp must mean no chip.
    published_at: k % 23 === 11 ? null : agoIso(newsAge(k)),
  }));

  // The one card with no category at all, so the trailing Uncategorised
  // bucket is always on the board and the module never invents a glyph.
  cards.splice(4, 0, {
    title: 'A slow argument for keeping one analog habit',
    synopsis: 'Invented copy. A short essay, kept deliberately brief here so the clamp has a card that does not need it.',
    source: 'Mock Quarterly',
    url: 'https://example.com/mock/news/analog-habit',
    lens: null,
    category: null,
    emoji: null,
    published_at: agoIso(41),
  });

  // Counted off the cards that actually exist, never typed — a summary that
  // disagreed with its own body would teach the tile the wrong lesson.
  const by_category = NEWS_FEED.map((c) => ({
    name: c.name,
    emoji: c.emoji,
    n: cards.filter((x) => x.category === c.name).length,
  }));

  const failed = stale
    ? [
        'r/invented-subreddit: HTTP Error 429: Too Many Requests',
        'Nowhere Chronicle RSS: timed out after 10s',
      ]
    : [];

  return {
    cards,
    as_of: agoIso(23),
    count: cards.length,
    by_category,
    sources: { ok: 40 - failed.length, failed, total: 40 },
    refresh_note: null,
    source: 'mock generator — raw RSS shape, no model',
  };
}

/**
 * The same snapshot with two feeds down: `status: stale` plus the reason the
 * Worker would carry. The tile renders every card it does have and says
 * "38 OF 40 SOURCES" beside a ⚠︎ whose tooltip is the raw error, which must
 * NOT be printed on the board (the module owns that line; see app.js
 * `ownsErrorLine`). `?mock=newsstand-stale` is how that path gets looked at.
 */
function newsstandStaleSnapshot() {
  const snap = snapshot();
  snap.tiles.newsstand = {
    band: 'HOURLY',
    updated_at: agoIso(23),
    status: 'stale',
    error: 'r/invented-subreddit: HTTP Error 429: Too Many Requests',
    data: newsstandPayload({ stale: true }),
  };
  return snap;
}

/**
 * The same snapshot with the card desk half-broken: `status: stale` plus the
 * reason. The rows Matt DOES have are still real, so the tile renders them and
 * wears a ⚠︎ (rule 8) — `?mock=cards-stale` is how that path gets looked at
 * without waiting for eBay to rate-limit the engine for real.
 */
function cardsStaleSnapshot() {
  const snap = snapshot();
  const data = cardsPayload();
  data.pc.errors = ['eBay Browse API: 3 of 121 player searches rate-limited (429)'];
  // The Breaker's tracker could not be read: the PC button greys to "soon".
  data.keep = null;
  snap.tiles.cards = {
    band: 'HOURLY',
    updated_at: agoIso(96),
    status: 'stale',
    error: 'eBay Browse API rate-limited the 06:00 sweep — 118 of 121 player searches answered',
    data,
  };
  return snap;
}

/** `shop: null` — the engine degraded, and the face greyed back to "soon". */
function cardsNoShopSnapshot() {
  const snap = snapshot();
  const data = cardsPayload();
  data.shop = null;
  snap.tiles.cards = { band: 'HOURLY', updated_at: agoIso(18), status: 'ok', error: null, data };
  return snap;
}

/**
 * A quiet shop: nothing listed and nothing dropped off.
 *
 * The empty state has to say so rather than opening a blank sheet, and the
 * `No longer active` section has to be absent rather than headed over nothing.
 */
function cardsShopEmptySnapshot() {
  const snap = snapshot();
  const data = cardsPayload();
  data.shop = cardsShop();
  data.shop.listings = [];
  data.shop.gone = [];
  data.shop.active = 0;
  data.shop.ask_total = 0;
  snap.tiles.cards = { band: 'HOURLY', updated_at: agoIso(18), status: 'ok', error: null, data };
  return snap;
}

/** `pc: null` — the face greyed to "soon". */
function cardsNoPcSnapshot() {
  const snap = snapshot();
  const data = cardsPayload();
  data.pc = null;
  snap.tiles.cards = { band: 'HOURLY', updated_at: agoIso(18), status: 'ok', error: null, data };
  return snap;
}

/** One keeper booked off cost, so the PC sheet's net cell has a reason to draw. */
function cardsKeepNetSnapshot(book) {
  const snap = snapshot();
  const data = cardsPayload();
  data.keep = cardsKeep({ book });
  snap.tiles.cards = { band: 'HOURLY', updated_at: agoIso(18), status: 'ok', error: null, data };
  return snap;
}

/** A payload cached before the engine sent `ask_total` (CT8). */
function cardsNoAskSnapshot() {
  const snap = snapshot();
  delete snap.tiles.cards.data.shop.ask_total;
  return snap;
}

/** The net half-answered: the finds it DID get, and the reason for the rest. */
function cardsPcErrorsSnapshot() {
  const snap = snapshot();
  const data = cardsPayload();
  data.pc = cardsPc({
    errors: ['eBay Browse API: 6 of 121 player searches rate-limited (429)', 'grading lookup timed out for 2 listings'],
  });
  snap.tiles.cards = { band: 'HOURLY', updated_at: agoIso(18), status: 'stale', error: 'the 06:00 PC sweep did not finish', data };
  return snap;
}


/**
 * A settled-history payload, invented end to end (hard rule 1).
 *
 * LEDGER_CURVE crosses 100 twice on purpose: the sparkline's stroke colour is
 * the sign of net-since-slate, and a curve that only ever sat above the line
 * would never exercise the other half of that decision.
 */
// Net units from even (L11, 2026-10-05) — the slate starts at 0, not 100u.
const LEDGER_CURVE = [
  1.72, 2.21, 0.64, -0.82, -1.95, -0.58, 1.1, 3.36,
  2.48, 4.9, 6.11, 7.35, 5.02, 3.77, 4.58, 4.34,
];

function ledgerRec(record, net, staked, roi, winPct) {
  const [wins, losses] = record.split('-').map(Number);
  return {
    n: wins + losses,
    wins,
    losses,
    record,
    net_u: net,
    staked_u: staked,
    roi_pct: roi,
    win_pct: winPct,
  };
}

function betsLedger() {
  const slate = addDays(TODAY, -31);
  // One point per settled day, oldest first, ending yesterday.
  const curve = LEDGER_CURVE.map((u, i) => ({ d: addDays(TODAY, -(LEDGER_CURVE.length - i)), u }));
  return {
    as_of: TODAY,
    slate_day: slate,
    // The Bookie's ledger line, which is NOT the curve's last point — the two
    // disagree by the gap below, and L10 says the Bookie wins.
    net_u: 5.24,
    streak: 'L4',
    windows: {
      '7d': { ...ledgerRec('17-19', 0.96, 27.0, 3.6, 47), since: addDays(TODAY, -6) },
      '30d': { ...ledgerRec('32-33', 2.62, 45.25, 5.8, 49), since: addDays(TODAY, -29) },
      slate: { ...ledgerRec('33-33', 4.34, 46.25, 9.4, 50), since: slate },
    },
    curve,
    hwm: { d: curve[11].d, u: 7.35 },
    lwm: { d: curve[4].d, u: -1.95 },
    by_sport: [
      { s: '🏈', ...ledgerRec('8-4', 3.21, 9.0, 35.7, 67) },
      { s: '⚾', ...ledgerRec('4-3', 2.01, 5.5, 36.5, 57) },
      { s: '⚽', ...ledgerRec('21-26', -0.88, 31.75, -2.8, 45) },
    ],
    by_class: [
      { tag: 'user-independent-read', ...ledgerRec('4-0', 2.63, 2.75, 95.6, 100) },
      { tag: 'road-dog-rest-edge', ...ledgerRec('5-2', 1.44, 4.5, 32.0, 71) },
      { tag: 'first-half-under', ...ledgerRec('3-3', 0.21, 3.0, 7.0, 50) },
      { tag: 'total-fade-public', ...ledgerRec('4-6', -0.62, 5.0, -12.4, 40) },
      { tag: 'key-number-hook', ...ledgerRec('1-4', -2.18, 3.25, -67.1, 20) },
    ],
    class_min_n: 3,
    // A class at 2-0 is hiding in here until its third ticket — the floor
    // doing its job, and the reason this line exists at all.
    class_other: { classes: 24, ...ledgerRec('10-17', -1.84, 12.75, -14.4, 37) },
    price: {
      dog: ledgerRec('13-21', -1.24, 19.5, -6.4, 38),
      fav: ledgerRec('18-11', 4.33, 25.25, 17.1, 62),
      even: ledgerRec('2-0', 1.5, 1.5, 100.0, 100),
    },
    receipts: {
      best_ticket: {
        d: addDays(TODAY, -4),
        s: '⚽',
        label: 'UNDER 2.5 goals (reg. time)',
        game: 'Cross Harbor SC at Riverbend FC',
        u: 1.99,
      },
      worst_ticket: {
        d: addDays(TODAY, -2),
        s: '🏈',
        label: 'Sentinels -3.5 (1H)',
        game: 'Cedar Valley Drays at North Pike Sentinels',
        u: -1.5,
      },
      best_day: { d: addDays(TODAY, -4), net_u: 4.87, record: '4-0', n: 4 },
      worst_day: { d: addDays(TODAY, -2), net_u: -1.81, record: '3-6', n: 9 },
      longest_w: { n: 6, from: addDays(TODAY, -12), to: addDays(TODAY, -8) },
      // A skid that started and ended the same day — the row collapses to one
      // date rather than printing it twice.
      longest_l: { n: 5, from: addDays(TODAY, -3), to: addDays(TODAY, -3) },
      biggest_stake: { d: addDays(TODAY, -9), s: '🏀', label: 'Foremen ML', game: 'Lakeshore Current at Granite City Foremen', u: 1.03 },
    },
    passes: { '7d': 14, '30d': 20, slate: 23 },
    reconcile: {
      rows_net_u: 4.34,
      rows_record: '33-33',
      ledger_net_u: 5.24,
      ledger_record: '35-33',
      gap_u: 0.9,
    },
    voids: 3,
    rows: 66,
    source: 'mock generator — an invented settled log',
  };
}

/**
 * The thin log: a Ledger with barely anything in it.
 *
 * Two curve points (the fewest that can be a line), no class above the floor,
 * no receipts at all and a reconcile that agrees. Every optional block on this
 * tile is optional, and this is the fixture that proves the sections hide
 * rather than render empty frames (rule 9).
 */
function betsLedgerThin() {
  const slate = addDays(TODAY, -3);
  return {
    as_of: TODAY,
    slate_day: slate,
    net_u: 0.4,
    streak: null,
    windows: {
      '7d': { ...ledgerRec('1-1', 0.4, 1.0, null, 50), since: slate },
      slate: { ...ledgerRec('1-1', 0.4, 1.0, null, 50), since: slate },
    },
    curve: [
      { d: addDays(TODAY, -2), u: -0.5 },
      { d: addDays(TODAY, -1), u: 0.4 },
    ],
    hwm: null,
    lwm: null,
    by_sport: [],
    by_class: [],
    class_min_n: 3,
    class_other: null,
    price: { dog: null, fav: null, even: { n: 0, record: '0-0', net_u: 0 } },
    receipts: {
      best_ticket: null,
      worst_ticket: null,
      best_day: null,
      worst_day: null,
      longest_w: null,
      longest_l: null,
    },
    passes: { '7d': 0, '30d': 0, slate: 0 },
    reconcile: { rows_net_u: 0.4, rows_record: '1-1', ledger_net_u: 0.4, ledger_record: '1-1', gap_u: 0 },
    voids: 0,
    rows: 2,
    source: 'mock generator — a thin invented log',
  };
}

function ledgerThinSnapshot() {
  const snap = snapshot();
  snap.tiles.bets_ledger = tile('DAILY', betsLedgerThin());
  return snap;
}

/* ------------------------------------------------- captains_log — the brief
 *
 * The morning brief, invented end to end (hard rule 1). Every headline, body,
 * name and dollar figure below is made up; the SHAPE is the framework's.
 *
 * The default payload sweeps what the face has to get right in one go: two
 * note items with ordinals, five radar items so the "+ N more →" row has
 * something to hide, a tagged item in each section so both act chips light, a
 * resolved item that must be struck in the sheet and absent from the face and
 * from `live_count`, and — the trap — a headline with " — " INSIDE it. The
 * engine splits headline from body on the bold run, not on the dash, so an em
 * dash is a legitimate character in a headline and the tile must render it
 * whole rather than cutting the headline in half at the first one.
 *
 * `headline_exact: false` rides on one item and must be invisible: it renders
 * identically to a `true`, which is exactly what the class scan in
 * tools/test-tiles.js checks.
 */

const CLOG_NOTES = [
  {
    ordinal: 'One',
    emoji: '⚓',
    headline: 'The Fairhaven quote — the one you parked on Friday — needs a number today',
    body:
      'They asked twice and the second ask copied their operations lead, which is the tell that it has moved off the maybe pile. The machine list has not changed since the walkthrough, so the only open item is what you want the freight line to read. Nothing else in the inbox is waiting on you this morning.',
    tag: 'act / defer / drop',
    resolved: false,
    headline_exact: true,
  },
  {
    ordinal: 'Two',
    emoji: '🧭',
    headline: 'Three weeks of half-finished notes are all the same note',
    body:
      'The Tuesday captures keep circling the same decision and none of them ends in one. That is a signal about the decision, not about the note-taking: it has no owner and no date, so it regenerates every week. Give it either and it stops.',
    tag: 'act / defer / drop',
    resolved: false,
    headline_exact: false,
  },
];

const CLOG_RADAR = [
  {
    ordinal: null,
    emoji: '📞',
    headline: 'Kestrel Supply expects a call back before noon — they left a voicemail Friday and an email Sunday night',
    body: 'Second attempt. The voicemail names a delivery window, the email does not.',
    tag: 'act / defer / drop',
    resolved: false,
    headline_exact: true,
  },
  {
    ordinal: null,
    emoji: '📦',
    headline: 'The rebuilt pump ships Tuesday, which puts it on the dock the morning you are out',
    body: 'Nobody has been told to expect it.',
    tag: null,
    resolved: false,
    headline_exact: true,
  },
  {
    ordinal: null,
    emoji: '🗓️',
    headline: 'Two calendar items overlap at 2:00 and one of them is the one with four people on it',
    body: '',
    tag: null,
    resolved: false,
    headline_exact: true,
  },
  {
    ordinal: null,
    emoji: '🧾',
    headline: 'The Fairhaven invoice is thirty-one days out',
    body: 'First month past terms. No note in the thread about why.',
    // A menu with an option withheld — the brief offered no defer on this
    // one, so the chip must not grow one.
    tag: 'act / drop',
    resolved: false,
    headline_exact: true,
  },
  {
    ordinal: null,
    emoji: '🛠️',
    headline: 'The shop light over bay two is still out',
    body: 'Third morning it has come up. It is a ladder and a bulb.',
    tag: null,
    resolved: false,
    headline_exact: true,
  },
  // Sorted last by the engine, excluded from live_count, and struck in the
  // sheet. The face must not show it at all.
  {
    ordinal: null,
    emoji: '✅',
    headline: 'The Monroe paperwork went out Friday afternoon',
    body: 'Closed itself. Confirmation is in the thread.',
    tag: null,
    resolved: true,
    headline_exact: true,
  },
  // Live when the brief was written; the engine has since checked it and settled it.
  {
    ordinal: null,
    emoji: '🔌',
    headline: 'The label printer needs its new cable before the afternoon run',
    body: 'The cable was on the counter when this was written.',
    tag: 'act / drop',
    resolved: true,
    settled: true,
    headline_exact: true,
  },
];

/**
 * Ship State: the Log's eight status rows, invented. `emoji` is the row's
 * mark (✅ · ⚠️ · 🚨) and each value is the verdict, then its evidence after
 * the first ` · `. `clogShip()` with no argument is an all-clear morning; it
 * takes the rows that are not, by label, and writes Overall to match.
 */
function clogShip(flagged = {}) {
  const rows = [
    ['Automation', 'all 9 overnight jobs ran · 9/9 due since Sun 06:00 (mock-sweep ×5 · mock-landing · mock-hub-sync · mock-settle · mock-planner) · missed: none · next due: mock-sweep 09:30'],
    ['Security', "nothing went out that you didn't send · CLEAR (mail · ledger · signatures · chat · calendar)"],
    ['Crew mail', 'none waiting · 0 open · 0 read-not-closed'],
    ['Field notes', 'none waiting · 0 in the mock queue'],
    ['Architect to-dos', 'nothing stuck · proposals 0 open'],
    ['Filing', 'nothing new filed · last unattended sweep Sun: 0 filed · inbox 0'],
    ['Helm', 'all 17 tiles current · 17 tiles @ run-mock 05:49 · stale: none'],
  ].map(([label, value]) => ({ emoji: '✅', label, value, ...(flagged[label] || {}) }));
  const off = rows.filter((r) => r.emoji !== '✅');
  const overall = off.some((r) => r.emoji === '🚨') ? ['🚨', 'something left the Ship — see Security']
    : off.length ? ['⚠️', `${off.length} things want a look: ${off.map((r) => r.label).join(', ')}`]
      : ['✅', 'all clear, nothing needs you'];
  return [{ emoji: overall[0], label: 'Overall', value: overall[1] }, ...rows];
}
const CLOG_TWO = {
  'Crew mail': { emoji: '⚠️', value: '3 waiting, 1 unread 2+ business days, oldest unread 3 · 3 open (oldest mock-lane "an invented subject line", 3 bd) · 0 read-not-closed' },
  'Field notes': { emoji: '⚠️', value: '2 waiting since Mon 1/5 · 2 in the mock queue · oldest Mon 1/5 (3 bd)' },
};
// The third was not ✅ in the brief and has been settled by the engine since.
const CLOG_SHIP = clogShip({
  ...CLOG_TWO,
  'Architect to-dos': { value: 'settled since the brief · 1 stuck since Fri · proposals 1 open', settled: true },
});

function captainsLogPayload({
  notes = CLOG_NOTES,
  radar = CLOG_RADAR,
  omitted = [],
  isToday = true,
  date = TODAY,
  extraSections = [],
  ship = CLOG_SHIP,
  quietDay = false,
  freshness = { state: 'today', label: null },
} = {}) {
  const sections = [];
  if (notes.length) {
    sections.push({
      id: 'architects-note',
      title: "Architect's Note",
      kind: 'note',
      emitted: true,
      items: notes,
    });
  }
  if (radar.length) {
    sections.push({
      id: 'on-your-radar',
      title: 'On Your Radar Today',
      kind: 'radar',
      emitted: true,
      items: radar,
    });
  }
  for (const s of extraSections) sections.push(s);
  // C13: the status block rides in sections[] too, kind "state", in document
  // order (last), each row in the item shape — label as headline, value as body.
  if (ship) {
    sections.push({
      id: 'ship-state',
      title: 'Ship State',
      kind: 'state',
      emitted: true,
      items: ship.map((r) => ({
        ordinal: null, emoji: r.emoji, headline: r.label, body: r.value,
        tag: null, resolved: false, headline_exact: true,
      })),
    });
  }

  // The engine's own count: live items only, resolved excluded. Computed once
  // HERE, in the generator, so the tile has a number to print and never one
  // to derive.
  const live = sections.reduce(
    (n, s) => (s.kind === 'state' ? n : n + s.items.filter((i) => i.resolved !== true).length),
    0
  );

  const [, m, d] = date.split('-').map(Number);
  const weekday = WEEKDAYS_FULL[weekdayIndex(date)];

  return {
    brief_date: date,
    is_today: isToday,
    generated_at_ct: '06:11 CDT',
    framework_version: 'v2.9',
    run_mode: 'scheduled',
    weekday,
    live_count: live,
    settled_count: sections.reduce((n, s) => n + s.items.filter((i) => i.settled === true).length, 0),
    sections,
    ...(ship ? { ship_state: { rows: ship, quiet_day: quietDay } } : {}),
    ...(freshness ? { freshness } : {}),
    omitted,
    footer: `Generated by Captain's Log — ${weekday} ${m}/${d}, 06:02 fire · framework v2.9 · 75th consecutive morning`,
    source: `02-Personal/Daily/${date.slice(0, 7)}/${date}-Brief.md`,
  };
}

const WEEKDAYS_FULL = [
  'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
];

/**
 * The weekday of a 'YYYY-MM-DD' Central business date.
 *
 * Rule 7 even in the generator: the parts are split out and counted on a flat
 * UTC calendar, which is arithmetic rather than a timezone conversion. A mock
 * that named the wrong weekday would teach the tile — and its tests — a lie.
 */
function weekdayIndex(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Radar only: the framework skipped the Architect's Note this morning. */
function captainsLogOmittedSnapshot() {
  const snap = snapshot();
  snap.tiles.captains_log = tile(
    'DAILY',
    captainsLogPayload({
      notes: [],
      omitted: [{ id: 'architects-note', title: "Architect's Note" }],
      ship: null,
      freshness: null,
    })
  );
  return snap;
}

/**
 * Yesterday's brief, still on the board.
 *
 * Both signals at once, which is how the engine sends it: `status: stale` and
 * `is_today: false`. Its items are written in today-tense, so the face owes
 * its date and a tone — hard point 2, and the reason this fixture exists.
 */
function captainsLogStaleSnapshot() {
  const snap = snapshot();
  const yesterday = addDays(TODAY, -1);
  snap.tiles.captains_log = {
    band: 'DAILY',
    updated_at: agoIso(26 * 60),
    status: 'stale',
    error: `Log didn't fire today; showing ${yesterday}`,
    data: captainsLogPayload({
      isToday: false,
      date: yesterday,
      freshness: { state: 'not_fired', label: "Log didn't fire today" },
    }),
  };
  return snap;
}

/** C7: after 06:30, the Log's footprint shows a run today but no brief was written. */
function captainsLogFiredSnapshot() {
  const snap = snapshot();
  const yesterday = addDays(TODAY, -1);
  snap.tiles.captains_log = {
    band: 'DAILY',
    updated_at: agoIso(40),
    status: 'stale',
    error: `Log fired 06:04 — brief not written; showing ${yesterday}`,
    data: captainsLogPayload({
      isToday: false,
      date: yesterday,
      freshness: { state: 'fired_no_brief', label: 'Log fired 06:04 — brief not written' },
    }),
  };
  return snap;
}

/** C7: before 06:30 — yesterday's, labelled, status ok, and nothing amber. */
function captainsLogWaitingSnapshot() {
  const snap = snapshot();
  snap.tiles.captains_log = tile(
    'DAILY',
    captainsLogPayload({
      isToday: false,
      date: addDays(TODAY, -1),
      freshness: { state: 'waiting', label: "waiting for today's" },
    })
  );
  return snap;
}

/** Status rows and no narrative: all clear by default, or with the rows given flagged (AT5, AT6). */
function captainsLogStatusSnapshot(flagged = {}) {
  const snap = snapshot();
  snap.tiles.captains_log = tile(
    'DAILY',
    captainsLogPayload({
      notes: [],
      radar: [],
      ship: clogShip(flagged),
      quietDay: true,
      omitted: [
        { id: 'architects-note', title: "Architect's Note" },
        { id: 'on-your-radar', title: 'On Your Radar Today' },
      ],
    })
  );
  return snap;
}

/** The 06:02 fire did not happen. Rule 9's generic card, and the error line. */
function captainsLogErrorSnapshot() {
  const snap = snapshot();
  snap.tiles.captains_log = {
    band: 'DAILY',
    updated_at: agoIso(3 * 60),
    status: 'error',
    error: 'vault unreachable — no brief read this morning',
    data: {},
  };
  return snap;
}

/** AT12: neither lane has anything — the rule-9 card. */
function captainsLogBothGoneSnapshot() {
  const snap = captainsLogErrorSnapshot();
  snap.tiles.open_items = openItemsSnapshot('error').tiles.open_items;
  return snap;
}

/**
 * Hard point 8: the framework self-tunes weekly and WILL grow a section.
 *
 * An id and a kind this module has never heard of, carrying its own title.
 * It must render under that title, with generic rows, and must not need a
 * deploy the morning it appears.
 */
function captainsLogUnknownSnapshot() {
  const snap = snapshot();
  snap.tiles.captains_log = tile(
    'DAILY',
    captainsLogPayload({
      // The pre-C13 face: no Ship State, so the narrative sections ARE the face.
      ship: null,
      freshness: null,
      extraSections: [
        {
          id: 'weather-eye',
          title: 'Weather Eye',
          kind: 'forecastish',
          emitted: true,
          items: [
            {
              ordinal: null,
              emoji: '🌬️',
              headline: 'A section the page has never seen, published by a framework that tuned itself overnight',
              body: 'It renders under its own title, with generic rows, and nothing throws.',
              tag: null,
              resolved: false,
              headline_exact: true,
            },
            {
              ordinal: null,
              emoji: null,
              headline: 'And a second row, with no emoji at all',
              body: '',
              tag: 'act / defer / drop',
              resolved: false,
              headline_exact: true,
            },
          ],
        },
      ],
    })
  );
  return snap;
}

/**
 * A morning the Captain's Log withheld options.
 *
 * `tag` is the brief's own decision MENU, not a constant, and this is the
 * fixture that says so: a note offering only 'act', a radar section where
 * every row reads 'act / drop', and the word "defer" nowhere in the payload
 * at all. The tile must print those strings exactly and must never grow the
 * third option back — the menu is the brief's decision about what Matt gets
 * to decide, and a page that widened it would be answering a question the
 * Captain's Log deliberately did not ask.
 */
function captainsLogMenusSnapshot() {
  const snap = snapshot();
  snap.tiles.captains_log = tile(
    'DAILY',
    captainsLogPayload({
      // The pre-C13 face: no Ship State, so the narrative sections ARE the face.
      ship: null,
      freshness: null,
      notes: [
        {
          ordinal: 'One',
          emoji: '⚓',
          headline: 'The Fairhaven quote needs a number today — there is no version of this week where it does not',
          body: 'No option but to answer it. The brief says so by offering only the one.',
          tag: 'act',
          resolved: false,
          headline_exact: true,
        },
      ],
      radar: [
        {
          ordinal: null,
          emoji: '📞',
          headline: 'Kestrel Supply is on their second attempt',
          body: 'Call them or let it go; the brief is not offering to park it.',
          tag: 'act / drop',
          resolved: false,
          headline_exact: true,
        },
        {
          ordinal: null,
          emoji: '🧾',
          headline: 'The Fairhaven invoice is thirty-one days out',
          body: 'Same two options.',
          tag: 'act / drop',
          resolved: false,
          headline_exact: true,
        },
        {
          ordinal: null,
          emoji: '🛠️',
          headline: 'The shop light over bay two is still out',
          body: 'No menu on this one at all.',
          tag: null,
          resolved: false,
          headline_exact: true,
        },
      ],
    })
  );
  return snap;
}

/**
 * `top:latest` as the Worker would hold it (Newsstand N14) — for `?mock=1`'s
 * 🔥 Top Stories hero and sheet. Not a snapshot: the Worker owns this key.
 * Ten of the mock paper's own cards, at most three sports (N13), scores
 * falling; no model touched it. Deterministic.
 */
function mockTopLatest() {
  const SPORTS = new Set(['Local Sports', 'Soccer', 'Betting']);
  const picked = [];
  let sports = 0;
  for (const c of newsstandPayload().cards) {
    if (picked.length === 10) break;
    if (!c.url || !c.category) continue;
    if (SPORTS.has(c.category)) {
      if (sports === 3) continue;
      sports++;
    }
    picked.push(c);
  }
  return {
    ranked_at: agoIso(3 * 60),
    as_of: agoIso(20),
    model: 'claude-sonnet-5-5',
    usd: 0.0712,
    fresh: true,
    capped: false,
    error: null,
    cards: picked.map((c, k) => ({ rank: k + 1, score: Math.round((92 - k * 6.5) * 10) / 10, ...c })),
  };
}

/**
 * The engine's half of the days (WD1, WD2): each ticket's `day`, the entries
 * they add up to, and `open_u` as their total. The default snapshot carries
 * neither key: it is the older payload (WD11), as `--wager-book-old` is.
 */
function withBookDays(bets) {
  const days = new Map();
  for (const t of bets.tickets) {
    t.day = t.kick_ct.slice(0, 10);
    const [y, m, d] = t.day.split('-').map(Number);
    const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
    const day = days.get(t.day) || { date: t.day, label, n: 0, stake_u: 0 };
    day.n += 1;
    day.stake_u += t.stake_u;
    days.set(t.day, day);
  }
  bets.days = [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  bets.open_u = bets.days.reduce((sum, d) => sum + d.stake_u, 0);
}

/**
 * Central Wagering's other faces (CW9, CW10, CW12). The default snapshot's own
 * days carry a future day with games in two leagues and one with none.
 * `mock_feed` is for app.js's fake ESPN: leagues that answer empty today, or
 * do not answer.
 */
function wagerSnapshot(face) {
  const snap = snapshot();
  const { bets_live: bets, today_games: games } = snap.tiles;
  const drop = (id) => delete snap.tiles[id];
  if (face === 'sunday') {
    // Four leagues with games, seven without.
    const more = [['nfl', 'football/nfl', 'NFL', '🏈'], ['nba', 'basketball/nba', 'NBA', '🏀'], ['ucl', 'soccer/uefa.champions', 'Champions League', '🏆'], ['uel', 'soccer/uefa.europa', 'Europa League', '🏆'], ['seriea', 'soccer/ita.1', 'Serie A', '🇮🇹']];
    games.data.leagues = [...more.map(([id, slug, label, emoji]) => ({ id, slug, label, emoji })), ...games.data.leagues];
    snap.mock_feed = { empty: ['soccer/esp.1', 'football/college-football'] };
  }
  if (face === 'no-tickets') bets.data.tickets = [];
  if (face === 'no-games') snap.mock_feed = { empty: games.data.leagues.map((l) => l.slug) };
  if (face === 'failed') snap.mock_feed = { fail: ['baseball/mlb'] };
  if (face === 'no-days') delete games.data.days_ahead;
  if (face === 'no-board') drop('today_games');
  if (face === 'no-ledger') drop('bets_ledger');
  if (face === 'book-days' || face === 'book-later') {
    // One parlay on the day after tomorrow, on games the fake slate does not hold yet.
    const later = bets.data.tickets.find((t) => t.id === 'tkt-mock-007');
    const kick = `${addDays(TODAY, 2)} 12:00`;
    later.games = later.games.map((g, i) => ({ ...g, espn_event_id: `40199990${i}`, kick_ct: kick }));
    Object.assign(later, { kick_ct: kick, espn_event_id: later.games[0].espn_event_id });
  }
  if (face === 'book-later') bets.data.tickets = bets.data.tickets.filter((t) => !t.kick_ct.startsWith(TODAY));
  if (face !== 'book-old') withBookDays(bets.data);
  if (face === 'gone') {
    drop('today_games');
    drop('bets_ledger');
    Object.assign(bets, { status: 'error', error: 'mock: the bet log did not parse', data: null });
  }
  return snap;
}
const WAGER_FACES = ['sunday', 'no-tickets', 'no-games', 'failed', 'no-days', 'no-board', 'no-ledger', 'gone', 'book-days', 'book-later', 'book-old'];

/** Downlink's lane states (DL14): one payload gone, or both. The rest of its faces are device state. */
function downlinkSnapshot(face) {
  const snap = snapshot();
  const fail = (id, error) => Object.assign(snap.tiles[id], { status: 'error', error, data: null });
  if (face !== 'news-gone') fail('entertainment', 'mock: the listings did not answer');
  if (face !== 'ent-gone') fail('newsstand', 'mock: no feed answered');
  return snap;
}

const MODES = [
  ...WAGER_FACES.map((f) => [`--wager-${f}`, () => wagerSnapshot(f)]),
  ['--downlink-ent-gone', () => downlinkSnapshot('ent-gone')],
  ['--downlink-news-gone', () => downlinkSnapshot('news-gone')],
  ['--downlink-both-gone', () => downlinkSnapshot('both-gone')],
  ['--events', () => mockEvents()],
  ['--pending', () => mockPending()],
  ['--espn', () => slate(TODAY, TOMORROW, addDays(TODAY, 2))],
  ['--cards-stale', () => cardsStaleSnapshot()],
  ['--cards-no-pc', () => cardsNoPcSnapshot()],
  ['--cards-no-shop', () => cardsNoShopSnapshot()],
  ['--cards-shop-empty', () => cardsShopEmptySnapshot()],
  ['--cards-pc-errors', () => cardsPcErrorsSnapshot()],
  ['--cards-keep-net', () => cardsKeepNetSnapshot(190)],
  ['--cards-keep-down', () => cardsKeepNetSnapshot(95)],
  ['--cards-no-ask', () => cardsNoAskSnapshot()],
  ['--newsstand-stale', () => newsstandStaleSnapshot()],
  // Not a snapshot: the Worker's `top:latest`, for ?mock=1's Top Stories.
  ['--top', () => mockTopLatest()],
  // The Ledger with almost nothing settled: every optional block absent.
  ['--ledger-thin', () => ledgerThinSnapshot()],
  // The morning brief's other five faces. The default snapshot carries the
  // normal day — two notes, five radar items, one resolved.
  ['--clog-omitted', () => captainsLogOmittedSnapshot()],
  ['--clog-stale', () => captainsLogStaleSnapshot()],
  ['--clog-error', () => captainsLogErrorSnapshot()],
  ['--clog-unknown', () => captainsLogUnknownSnapshot()],
  // A morning with an option withheld: 'act / drop', and no defer anywhere.
  ['--clog-menus', () => captainsLogMenusSnapshot()],
  // C7 + C13 (v1.42.0): the fired-but-not-written amber, the before-06:30
  // wait, and a quiet day's status-only brief.
  ['--clog-fired', () => captainsLogFiredSnapshot()],
  ['--clog-waiting', () => captainsLogWaitingSnapshot()],
  ['--clog-quiet', () => captainsLogStatusSnapshot()],
  // Architect-Tile-Spec: two rows flagged, a 🚨, and neither lane readable.
  ['--clog-flagged', () => captainsLogStatusSnapshot(CLOG_TWO)],
  ['--clog-alert', () => captainsLogStatusSnapshot({ ...CLOG_TWO, Security: { emoji: '🚨', value: '1 thing went out — see Radar · mail 🚨 1' } })],
  ['--clog-both-gone', () => captainsLogBothGoneSnapshot()],
  // The weather tile's four faces (W6). The default snapshot carries the
  // Watch; these are the other three.
  // Site Pulse's other faces: Search Console down three days (S6 ⚫), the
  // script missed a morning (stale), and day one before it has run (empty).
  ['--pulse-gsc-down', () => wssTrafficSnapshot('gsc-down')],
  ['--pulse-stale', () => wssTrafficSnapshot('stale')],
  ['--pulse-empty', () => wssTrafficSnapshot('empty')],
  // The weekly scoreboard's other faces (SB7, SB8, SB11). The default carries all six rows toned.
  ['--pulse-null-row', () => wssTrafficSnapshot('null-row')],
  ['--pulse-ga4-gap', () => wssTrafficSnapshot('ga4-gap')],
  ['--pulse-no-weekly', () => wssTrafficSnapshot('no-weekly')],
  // Vendor Bills' other faces (AP3–AP5, AP7). The default snapshot carries the normal day.
  ['--ap-stuck', () => wssApSnapshot('stuck')],
  ['--ap-held', () => wssApSnapshot('held')],
  ['--ap-adopted', () => wssApSnapshot('adopted')],
  ['--ap-nulls', () => wssApSnapshot('nulls')],
  ['--ap-older', () => wssApSnapshot('older')],
  ['--ap-empty', () => wssApSnapshot('empty')],
  ['--ap-error', () => wssApSnapshot('error')],
  // 📌 Open Items' other faces (OI6, OI8, OI9, Acceptance 2). The default snapshot carries all three piles past two.
  // Hunter's messages (Hunter-Messages-Spec Part 3). The default snapshot carries three, the middle one text only.
  ['--hunter-none', () => hunterSnapshot('none')],
  ['--hunter-one', () => hunterSnapshot('one')],
  ['--hunter-text-only', () => hunterSnapshot('text-only')],
  // The agenda's other faces (Calendar-Agenda-Spec CA10, CA12, CA15). The default snapshot carries a busy day in all three lanes.
  ...AGENDA_KINDS.map((k) => [`--cal-${k}`, () => agendaSnapshot(k)]),
  ['--oi-one-empty', () => openItemsSnapshot('one-empty')],
  ['--oi-overdue', () => openItemsSnapshot('overdue')],
  ['--oi-untagged', () => openItemsSnapshot('untagged')],
  ['--oi-bad-tags', () => openItemsSnapshot('bad-tags')],
  ['--oi-empty', () => openItemsSnapshot('empty')],
  ['--oi-stale', () => openItemsSnapshot('stale')],
  ['--oi-error', () => openItemsSnapshot('error')],
  // 🥗 Nutrition's other faces (Page rules 1–4). The default snapshot carries a day with a bank.
  ['--nut-over', () => nutritionSnapshot('over')],
  ['--nut-warn', () => nutritionSnapshot('warn')],
  ['--nut-even', () => nutritionSnapshot('even')],
  ['--nut-saturday', () => nutritionSnapshot('saturday')],
  ['--nut-targets', () => nutritionSnapshot('targets')],
  ['--nut-waiting', () => nutritionSnapshot('waiting')],
  ['--nut-blank', () => nutritionSnapshot('blank')],
  ['--nut-fresh', () => nutritionSnapshot('fresh')],
  ['--nut-empty', () => nutritionSnapshot('empty')],
  ['--nut-error', () => nutritionSnapshot('error')],
  // 📤 Invoices Out's other faces (IO3–IO7, IO13). The default snapshot carries the normal board;
  // --inv-pending is a pending list (like --pending) with one Ignore filed on it.
  ['--inv-chips', () => wssInvoicesSnapshot('chips')],
  ['--inv-older', () => wssInvoicesSnapshot('older')],
  ['--inv-ignored', () => wssInvoicesSnapshot('ignored')],
  ['--inv-empty', () => wssInvoicesSnapshot('empty')],
  ['--inv-stale', () => wssInvoicesSnapshot('stale')],
  ['--inv-error', () => wssInvoicesSnapshot('error')],
  ['--inv-pending', () => invoicesPending()],
  // The Due Stack with the Purser's notes + money out (PM1–PM8). The default
  // snapshot carries neither key: that is the "notes absent" face.
  ['--purser-quiet', () => purserSnapshot('quiet')],
  ['--purser-urgent', () => purserSnapshot('urgent')],
  ['--purser-five', () => purserSnapshot('five')],
  ['--purser-problem', () => purserSnapshot('problem')],
  ['--purser-out', () => purserSnapshot('out')],
  ['--purser-out-old', () => purserSnapshot('out-old')],
  ['--purser-out-bare', () => purserSnapshot('out-bare')],
  ['--purser-desk', () => purserSnapshot('desk')],
  // Health's other faces (DT8, DT10, HP1–HP3). The default snapshot carries the full card and the pace line; --doc-problem is the one with a (retired) note.
  ['--doc-gaps', () => docSnapshot('gaps')],
  ['--doc-perfect', () => docSnapshot('perfect')],
  ['--doc-month-null', () => docSnapshot('month-null')],
  ['--doc-old', () => docSnapshot('old')],
  ['--doc-stale', () => docSnapshot('stale')],
  ['--doc-quiet', () => docSnapshot('quiet')],
  ['--doc-problem', () => docSnapshot('problem')],
  ['--doc-empty', () => docSnapshot('empty')],
  ['--doc-pace-good', () => docSnapshot('pace-good')],
  ['--doc-pace-onpace', () => docSnapshot('pace-onpace')],
  ['--doc-pace-lastweek', () => docSnapshot('pace-lastweek')],
  ['--doc-pace-null', () => docSnapshot('pace-null')],
  ['--doc-steps-good', () => docSnapshot('steps-good')],
  ['--doc-steps-warn', () => docSnapshot('steps-warn')],
  ['--doc-steps-bad', () => docSnapshot('steps-bad')],
  ['--doc-steps-onpace', () => docSnapshot('steps-onpace')],
  ['--doc-steps-null', () => docSnapshot('steps-null')],
  ['--doc-steps-only', () => docSnapshot('steps-only')],
  // The merged card (Health-Vitals-Spec). Its full day is --doc-steps-good; the fuel's own faces are the --nut- ones.
  ['--doc-no-steps-row', () => vitalsSnapshot('no-steps-row')],
  ['--doc-no-fuel', () => vitalsSnapshot('no-fuel')],
  ['--doc-both-gone', () => vitalsSnapshot('both-gone')],
  // 📈 WSS's other faces (K13, Page rules). The default snapshot carries a plan year mid-quarter with a note.
  ...WSS_FACES.map((f) => [`--wss-${f}`, () => wssSnapshot(f)]),
  ['--gm-noplan', () => wssGmSnapshot('noplan')],
  ['--gm-nullrow', () => wssGmSnapshot('nullrow')],
  ['--gm-stale', () => wssGmSnapshot('stale')],
  ['--gm-empty', () => wssGmSnapshot('empty')],
  ['--gm-longnote', () => wssGmSnapshot('longnote')],
  ['--gm-unmapped', () => wssGmSnapshot('unmapped')],
  ...SHIP_FACES.map((f) => [`--ship-${f}`, () => shipSnapshot(f)]),
  ['--weather-warn', () => weatherSnapshot(weatherPayload({ alerts: [warnAlert(), advisoryAlert()] }))],
  ['--weather-clear', () => weatherSnapshot(weatherPayload({ alerts: [] }))],
  // Live gone AND no offline copy: the ONLY case allowed to say "feed
  // unavailable" (W11).
  ['--weather-down', () => weatherSnapshot(weatherPayload({ fallback: false }))],
];

const chosen = MODES.find(([flag]) => process.argv.includes(flag));
const mode = chosen ? chosen[1]() : snapshot();
process.stdout.write(JSON.stringify(mode, null, 2) + '\n');
