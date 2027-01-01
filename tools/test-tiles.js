#!/usr/bin/env node
/**
 * The Helm — tile render tests. Node, zero deps, no browser.
 *
 *   node tools/test-tiles.js
 *   HELM_SNAPSHOT=/path/to/a/snapshot.json node tools/test-tiles.js
 *
 * Render modules are the one part of the page with no coverage otherwise, and
 * the failure they have is always the same shape: the engine grows a payload,
 * a module reaches into a field that is not there, and one card turns into
 * "This tile failed to render" on a phone. So every module is rendered here
 * against the mock snapshot and against deliberately hostile payloads — empty,
 * half-missing, wrong-typed, and carrying fields no module has heard of.
 *
 * The DOM below is a shim, not jsdom: el() in lib/dom.js uses a small, fixed
 * slice of the DOM, and 60 lines of it beats a dependency (rule 3).
 *
 * With HELM_SNAPSHOT it renders a real snapshot instead — that file is Matt's
 * data, so the test prints pass/fail and node counts, never content.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

let pass = 0;
const failures = [];
// A46 (2026-10-30): with HELM_SNAPSHOT the file is Matt's real data, so a FAIL line never
// carries its detail — the header's "pass/fail and node counts, never content" promise
// held for ok lines only until now (45 FAILs printed bankroll, bill amounts, brief text).
const REAL = !!process.env.HELM_SNAPSHOT;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail && !REAL ? ` — ${detail}` : REAL && detail ? ' — (detail withheld: real snapshot)' : ''}`);
  }
}

// ----------------------------------------------------------------- DOM shim
//
// Shared with tools/test-weather.js — see tools/dom-shim.js. Requiring it
// installs `global.document`.

const { El, all, docListenerCount, fireDocEvent } = require('./dom-shim.js');

/**
 * A fake detail sheet. A tile's tap hands a
 * title and a body-builder to ctx.actions.openPanel, and the cards are drawn
 * into whatever body it is given. Here that body is just another shim node,
 * which is exactly what the real sheet's is.
 */
function fakePanel() {
  const calls = [];
  // The shell's half of the bargain (v1.6.0): a builder may hand back a
  // teardown, the previous one is always run before another sheet opens, and
  // closing runs it too. The cards sheet's auction clock depends on all
  // three, so the fake has to honour all three or the test would pass on a
  // shell that leaks intervals.
  let teardown = null;
  const down = () => {
    const fn = teardown;
    teardown = null;
    if (typeof fn === 'function') fn();
  };
  return {
    calls,
    get last() { return calls[calls.length - 1] || null; },
    close: down,
    actions: {
      openPanel(title, build) {
        down();
        const body = new El('div');
        teardown = build(body) || null;
        calls.push({ title, body, teardown });
      },
    },
  };
}

/**
 * A stand-in for setInterval that counts what is actually LIVE.
 *
 * The invariant the cards sheet promises is not "setInterval was called once"
 * — the cadence legitimately changes from 30s to 1s as the first lot comes
 * inside the hour, and that is a clear and a set. It is "at no moment does
 * more than one timer exist, and none survives the close". So the spy tracks
 * handles rather than calls, and exposes both numbers.
 */
function withTimers(fn) {
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  const live = new Set();
  const spy = { live, created: 0, peak: 0, beat() { for (const h of [...live]) h.fn(); } };
  globalThis.setInterval = (cb, ms) => {
    const h = { fn: cb, ms };
    live.add(h);
    spy.created++;
    spy.peak = Math.max(spy.peak, live.size);
    return h;
  };
  globalThis.clearInterval = (h) => { live.delete(h); };
  try { return fn(spy); } finally {
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  }
}

/** One of the mock's other faces, built here: only the default snapshot is in git. */
const built = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), flag], { encoding: 'utf8', maxBuffer: 1 << 26 }));

/** Every node's text, flattened — used only to assert that data ARRIVED. */
const textOf = (node) => node.textContent;
const countOf = (node, cls) => node.querySelectorAll('.' + cls).length;

// ------------------------------------------------------------------- tests

async function main() {
  console.log('The Helm — tile render tests\n');

  const REGISTRY_SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', '_registry.js'), 'utf8');
  const ids = [...REGISTRY_SRC.matchAll(/^\s{2}([a-z0-9_]+):\s*\{[^}]*module:\s*'\.\/(tiles\/[a-z0-9_]+\.js)'/gim)]
    .map((m) => ({ id: m[1], file: m[2] }))
    .filter((t) => t.id !== 'ask'); // the ask panel is a controller, not a tile

  const snapPath = process.env.HELM_SNAPSHOT || path.join(__dirname, '..', 'docs', 'mock', 'helm-data.json');
  const snapshot = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  console.log(`snapshot: ${process.env.HELM_SNAPSHOT ? 'REAL (content not printed)' : 'mock'}\n`);
  // A46: the three value-asserting sections (ledger, due stack, brief) are written against the
  // mock fixture's numbers and strings. In REAL mode they still read the fixture — the real
  // snapshot gets the shape/survival checks above and nothing that would print its values.
  const fixture = REAL ? JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'mock', 'helm-data.json'), 'utf8')) : snapshot;

  const mods = new Map();
  for (const { id, file } of ids) mods.set(id, await import('../docs/' + file));

  // -- every registered module renders the snapshot --------------------------
  console.log('renders the snapshot');
  for (const { id } of ids) {
    const tile = snapshot.tiles?.[id];
    if (!tile) { console.log(`  --   ${id} (not in this snapshot)`); continue; }
    const root = new El('div');
    let threw = null;
    try {
      mods.get(id).render(root, tile, { id, actions: {}, snapshot, pending: [], live: null });
    } catch (e) { threw = e; }
    check(`${id} renders`, !threw, threw && threw.message);
    check(`${id} puts something on the page`, !threw && root.childNodes.length > 0);
  }

  // -- hostile payloads: rule 9 in both directions ---------------------------
  console.log('\nhostile payloads (no module may throw)');
  const HOSTILE = [
    ['empty data', {}],
    ['null data', null],
    ['data is a string', 'nope'],
    ['data is an array', [1, 2, 3]],
    ['every value null', { cards: null, items: null, tickets: null, teams: null, days: null, lines: null, spend: null }],
    ['unknown extras only', { some_field_from_2027: 'x', nested: { a: 1 } }],
  ];
  for (const { id } of ids) {
    for (const [label, data] of HOSTILE) {
      const root = new El('div');
      let threw = null;
      try {
        mods.get(id).render(root, { band: 'DAILY', status: 'ok', data }, { id, actions: {} });
      } catch (e) { threw = e; }
      check(`${id} survives ${label}`, !threw, threw && threw.message);
    }
  }

  // -- ship_status specifics -------------------------------------------------
  console.log('\nship_status');
  const ship = mods.get('ship_status');
  if (ship) {
    const full = snapshot.tiles?.ship_status;
    if (full) {
      const root = new El('div');
      ship.render(root, full, { id: 'ship_status', actions: {} });
      check('a spend meter is drawn', countOf(root, 'ship-meter') === 1);
      check('and exactly one bar inside it', countOf(root.querySelector('.ship-meter'), 'ship-bar') === 1);
      check('the meter never renders an empty bar', countOf(root.querySelector('.ship-meter'), 'ship-cell-on') >= 1);
      check('the kill switch is printed, not run', countOf(root, 'ship-kill-cmd') === 1);
      check('the footer says display-only', /Display only/.test(textOf(root)));
    }

    // A field the engine adds tomorrow must surface, not vanish (rule 9).
    const grown = { band: 'DAILY', status: 'ok', data: { pending_count: 0, hull_integrity: 'nominal' } };
    const root2 = new El('div');
    ship.render(root2, grown, { id: 'ship_status', actions: {} });
    check('an unknown field is surfaced, not dropped', /hull_integrity/.test(textOf(root2)) && /nominal/.test(textOf(root2)));

    // Partial spend: the meter needs both numbers, the rest must still render.
    const partial = { band: 'DAILY', status: 'ok', data: { spend: { all_time_usd: 4.2 } } };
    const root3 = new El('div');
    ship.render(root3, partial, { id: 'ship_status', actions: {} });
    check('no cap number means no meter, not a broken one', countOf(root3, 'ship-bar') === 0);
    check('the totals it does have still render', /spend\.all_time/.test(textOf(root3)));

    // A missing boolean must not render as "not yet today".
    const noLog = { band: 'DAILY', status: 'ok', data: { pending_count: 1 } };
    const root4 = new El('div');
    ship.render(root4, noLog, { id: 'ship_status', actions: {} });
    check('an absent captains_log is omitted, not reported false', !/captain/i.test(textOf(root4)));
  }

  // -- ship_status: the plan meter -------------------------------------------
  //
  // `plan` is Matt's Claude MAX-plan weekly usage — the % meters off the
  // Usage page. It is NOT the `spend` block above it: spend is API dollars
  // the engine pays, plan is a subscription allowance. Both stay, one under
  // the other, and the tests below are mostly about not letting them blur.
  //
  // The ruling with teeth: TONE COMES OFF `severity` AND NOTHING ELSE. The
  // server owns its thresholds; the page re-deriving them from `percent`
  // would be a second opinion that drifts the day the server moves its line.
  // Same shape as purser_due.tone and cards.days_listed, and held the same
  // way — at the DOM and at the source, because one scan is one refactor
  // from gone.
  console.log('\nship_status — the plan meter');
  if (ship) {
    const SHIP_SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'ship_status.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const CSS = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');

    const planTile = (plan) => ({ band: 'DAILY', status: 'ok', data: { plan } });
    const limit = (over = {}) => ({
      kind: 'weekly_all',
      label: 'Weekly · all models',
      percent: 48,
      severity: 'normal',
      resets_at: '2026-09-25T14:59:59+00:00',
      ...over,
    });
    const planOf = (root) => root.querySelector('.ship-plan');
    const noteOf = (root) => (root.querySelector('.ship-plan-note') || { textContent: '' }).textContent;

    // -- two limits, fresh ----------------------------------------------------
    const fresh = new El('div');
    ship.render(fresh, planTile({
      state: 'ok',
      plan: 'max',
      limits: [limit(), limit({ kind: 'weekly_scoped', label: 'Weekly · Fable', percent: 81, severity: 'warning' })],
      fetched_at: '2026-09-21T20:41:00Z',
      note: null,
      source: 'test',
    }), { id: 'ship_status', actions: {} });

    check('two limits draw two bars', countOf(fresh, 'ship-plan-row') === 2, String(countOf(fresh, 'ship-plan-row')));
    check('of sixteen cells each', countOf(fresh, 'ship-bar') === 2 && countOf(fresh, 'ship-cell') === 32);
    check('the heading names the plan', /Claude · max/.test(textOf(planOf(fresh))));
    // Labels are the server's words as feed keys (SF6), the words as sent in the tooltip.
    const labels = fresh.querySelectorAll('.ship-plan-label');
    check('labels read as feed keys', labels.map((n) => n.textContent).join(' | ') === 'plan.all_models | plan.fable', labels.map((n) => n.textContent).join(' | '));
    check('and keep the server\'s words in the tooltip', labels.map((n) => n.getAttribute('title')).join(' | ') === 'Weekly · all models | Weekly · Fable');
    const pcts = fresh.querySelectorAll('.ship-plan-pct').map((n) => n.textContent);
    check('each percent is printed as given', pcts.join(' ') === '48% 81%', pcts.join(' '));
    // `percent` is already 0-100. A bar at 81 must be 81% wide, not 81/cap.
    const widths = fresh.querySelectorAll('.ship-bar').map((n) => countOf(n, 'ship-cell-on'));
    check('the bar is the percent itself, undivided', widths.join(' ') === '8 13', widths.join(' '));
    check('exactly one resets line', countOf(fresh, 'ship-plan-note') === 1);
    check('and it reads as a weekday and a clock', /^resets [A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M CT$/.test(noteOf(fresh)), noteOf(fresh));
    check('nothing is greyed while it is fresh', countOf(fresh, 'ship-plan-stale') === 0);

    // -- severity, and only severity ------------------------------------------
    check('the warning limit wears the warn tone', !!fresh.querySelectorAll('.ship-plan-warn').length);
    check('the normal limit wears the good tone', !!fresh.querySelectorAll('.ship-plan-good').length);
    const rowCls = fresh.querySelectorAll('.ship-plan-row').map((r) => r.querySelector('.ship-plan-pct').className);
    check('one row each, not both the same', rowCls[0] !== rowCls[1], rowCls.join(' | '));

    // The proof that percent is not the source: 96% at severity "normal" must
    // render the identical class set to 3% at severity "normal".
    const classSet = (plan) => {
      const r = new El('div');
      ship.render(r, planTile(plan), { id: 'ship_status', actions: {} });
      return all(r).map((n) => n.className).filter(Boolean).join(' ').replace(/ ship-cell-on/g, '');
    };
    const hot = classSet({ state: 'ok', plan: 'max', limits: [limit({ percent: 96 })] });
    const cool = classSet({ state: 'ok', plan: 'max', limits: [limit({ percent: 3 })] });
    check('a high percent at severity normal is styled as normal', hot === cool, `${hot}\n    vs ${cool}`);
    // And the converse: a LOW percent the server called a warning is amber.
    const lowWarn = new El('div');
    ship.render(lowWarn, planTile({ state: 'ok', plan: 'max', limits: [limit({ percent: 4, severity: 'warning' })] }), { id: 'ship_status', actions: {} });
    check('a low percent the server warned on is still amber', countOf(lowWarn, 'ship-plan-warn') === 1);
    // An unknown severity is not quietly a good one.
    const odd = new El('div');
    ship.render(odd, planTile({ state: 'ok', plan: 'max', limits: [limit({ severity: 'critical' })] }), { id: 'ship_status', actions: {} });
    check('an unrecognised severity is bad, not good', countOf(odd, 'ship-plan-bad') === 1 && countOf(odd, 'ship-plan-good') === 0);

    // -- SOURCE SCAN: no class is ever chosen from percent ---------------------
    const a = SHIP_SRC.indexOf('const PLAN_TONE');
    const b = SHIP_SRC.indexOf('function serviceRows(');
    const PLAN_REGION = a !== -1 && b > a ? SHIP_SRC.slice(a, b) : '';
    check('the plan section is findable in source', PLAN_REGION.length > 200, String(PLAN_REGION.length));
    const PLAN_CLASSES = [...PLAN_REGION.matchAll(/cls:\s*([^,}\n]+)/g)].map((m) => m[1].trim());
    check('the section emits classes', PLAN_CLASSES.length >= 4, PLAN_CLASSES.join(' | '));
    check('no class mentions percent', !PLAN_CLASSES.some((c) => /percent/.test(c)), PLAN_CLASSES.join(' | '));
    check('every interpolated class interpolates the tone and nothing else', PLAN_CLASSES.filter((c) => /\$\{/.test(c)).every((c) => /\$\{tone\b/.test(c)), PLAN_CLASSES.join(' | '));
    check('nothing compares percent to anything', !/percent\s*[<>=!]+|[<>=!]+\s*(?:limit\.)?percent/.test(PLAN_REGION), (PLAN_REGION.match(/.*percent.*/g) || []).join(' / '));
    check('the tone function reads severity alone', /function planTone\(severity\)/.test(PLAN_REGION) && /PLAN_TONE\[severity\]/.test(PLAN_REGION));
    check('there is exactly one tone function', (PLAN_REGION.match(/function planTone\(/g) || []).length === 1);
    check('percent meets a number in one place only', (PLAN_REGION.match(/function barWidth\(/g) || []).length === 1 && /Math\.min\(100/.test(PLAN_REGION));
    // Rule 7: the reset time is formatted through the fmt helpers, never
    // parsed here.
    check('the section never parses a date itself', !/new Date|Date\.parse/.test(PLAN_REGION));
    check('and takes the Central helpers instead', /ctWeekday\(/.test(PLAN_REGION) && /ctTime\(/.test(PLAN_REGION));
    // Rule 6 family: two bars, a heading, one line. Nothing to press.
    check('the section builds no button', !/el\(\s*'button'/.test(PLAN_REGION));
    check('and no link out', !/extLink|el\(\s*'a'/.test(PLAN_REGION));
    check('and fetches nothing', !/fetch\(/.test(PLAN_REGION));
    for (const phrase of ['running hot', 'on pace', 'projected', 'at this rate', 'you will']) {
      check(`it never says "${phrase}"`, !new RegExp(phrase, 'i').test(PLAN_REGION));
    }

    // -- the stylesheet --------------------------------------------------------
    check('the stale wash is a single modifier rule', (CSS.match(/\.ship-plan-stale\b/g) || []).length === 1);
    check('and the three tone rules are colour only', /\.ship-plan-good \{ color: var\(--good\); \}/.test(CSS) && /\.ship-plan-warn \{ color: var\(--warn\); \}/.test(CSS));

    // -- state "expired": cached bars, greyed, with their age ------------------
    const expired = new El('div');
    ship.render(expired, planTile({
      state: 'expired',
      plan: 'max',
      limits: [limit(), limit({ label: 'Weekly · Fable', percent: 81, severity: 'warning' })],
      fetched_at: new Date(Date.now() - 3 * 3600000).toISOString(),
      note: 'the session cookie expired',
      source: 'test',
    }), { id: 'ship_status', actions: {} });
    check('a cached reading still draws its bars', countOf(expired, 'ship-plan-row') === 2);
    check('the section is greyed', countOf(expired, 'ship-plan-stale') === 1);
    check('the age is on the line', /^as of 3h ago · the session cookie expired$/.test(noteOf(expired)), noteOf(expired));
    check('and the resets line is gone', !/resets/.test(textOf(planOf(expired))));

    // A stale reading with no stamp at all says why, and nothing more.
    const noStamp = new El('div');
    ship.render(noStamp, planTile({ state: 'error', plan: 'max', limits: [limit()], fetched_at: null, note: 'the usage page did not answer' }), { id: 'ship_status', actions: {} });
    check('no fetched_at means the note alone', noteOf(noStamp) === 'the usage page did not answer', noteOf(noStamp));

    // -- state "missing", no limits: the note line and nothing else ------------
    const missing = new El('div');
    ship.render(missing, planTile({
      state: 'missing',
      plan: null,
      limits: [],
      fetched_at: null,
      note: 'no Claude session on file',
      source: 'test',
    }), { id: 'ship_status', actions: {} });
    check('an empty reading draws no bars', countOf(missing, 'ship-plan-row') === 0);
    check('and no meter elements at all', countOf(missing, 'ship-bar') === 0);
    check('the note is what is left', noteOf(missing) === 'no Claude session on file', noteOf(missing));
    check('a null plan name drops the separator', /Claude$/.test(missing.querySelector('.ship-plan-name').textContent));

    // -- absent entirely: rule 9, in the quiet direction -----------------------
    const absent = new El('div');
    let threw = null;
    try {
      ship.render(absent, { band: 'DAILY', status: 'ok', data: { pending_count: 0 } }, { id: 'ship_status', actions: {} });
    } catch (e) { threw = e; }
    check('an absent plan does not throw', !threw, threw && threw.message);
    check('and renders no section', countOf(absent, 'ship-plan') === 0);
    check('nor a stray heading', !/Claude/.test(textOf(absent)));
    // KNOWN must carry it, or an older snapshot's plan lands in "also reported"
    // as a wall of JSON.
    const known = new El('div');
    ship.render(known, planTile({ state: 'ok', plan: 'max', limits: [limit()], fetched_at: null, note: null }), { id: 'ship_status', actions: {} });
    check('plan never lands in the extras row', !/Also reported/.test(textOf(known)) && !/"limits"/.test(textOf(known)));

    // -- hostile plans ---------------------------------------------------------
    for (const [label, bad] of [
      ['plan is a string', 'max'],
      ['plan is an array', [1, 2]],
      ['limits is null', { state: 'ok', limits: null }],
      ['limits is a string', { state: 'ok', limits: 'two' }],
      ['a limit is null', { state: 'ok', limits: [null, { label: 'x', percent: 5, severity: 'normal' }] }],
      ['percent is a string', { state: 'ok', limits: [{ label: 'x', percent: '48', severity: 'normal' }] }],
      ['resets_at is not an instant', { state: 'ok', limits: [{ label: 'x', percent: 5, severity: 'normal', resets_at: 'next Thursday' }] }],
    ]) {
      const r = new El('div');
      let t = null;
      try { ship.render(r, planTile(bad), { id: 'ship_status', actions: {} }); } catch (e) { t = e; }
      check(`survives ${label}`, !t, t && t.message);
    }
    // A percent that is not a number prints no figure rather than "NaN%".
    const nan = new El('div');
    ship.render(nan, planTile({ state: 'ok', limits: [{ label: 'x', percent: null, severity: 'normal' }] }), { id: 'ship_status', actions: {} });
    check('a missing percent prints no figure', countOf(nan, 'ship-plan-pct') === 0 && !/NaN/.test(textOf(nan)));
    // An unreadable reset stamp is printed verbatim, never guessed at.
    const rawReset = new El('div');
    ship.render(rawReset, planTile({ state: 'ok', limits: [limit({ resets_at: 'next Thursday' })] }), { id: 'ship_status', actions: {} });
    check('an unreadable reset stamp is printed as text', noteOf(rawReset) === 'resets next Thursday', noteOf(rawReset));
  }

  const tap = (btn) => btn.listeners.click[0]({ stopPropagation() {} });

  // -- entertainment: the four face bodies -----------------------------------
  //
  // The payload has no card of its own (DL1); Downlink places these bodies
  // under its Screen + Audio tab (tools/test-downlink.js).
  const ent = await import('../docs/tiles/entertainment.js');
  const faceBody = (face, data) => {
    const build = { watching: ent.watchingBody, podcasts: ent.podcastsBody, top5: ent.top5Body, listening: ent.listeningBody }[face];
    const body = new El('div');
    build(data[face], ent.items(data[face]), data.attribution)(body);
    return body;
  };

  // Central business dates, built from parts — the same arithmetic the mock
  // generator uses, and never `new Date('YYYY-MM-DD')`.
  const CT_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });
  const ctNow = CT_FMT.format(new Date());
  const ymd = (n) => {
    const [y, m, d] = ctNow.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
    const p = (v) => String(v).padStart(2, '0');
    return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
  };
  const daysAgoIso = (n) => new Date(Date.now() - n * 86400000).toISOString();
  const entTile = (data) => ({ band: 'DAILY', status: 'ok', data });

  {
    // -- the watching sheet ---------------------------------------------------
    console.log('\nentertainment — the Watching sheet');
    const watchTile = entTile({
      watching: {
        updated_at: daysAgoIso(40),
        items: [
          {
            title: 'The Quiet Ledger',
            platform: 'Apple TV+',
            link: 'https://example.com/quiet-ledger',
            next: { season: 3, episode: 4, name: 'A Clerical Error', air_date: '2026-03-01' },
            last: { season: 3, episode: 3, air_date: ymd(-5) },
            days: 2,
            status_note: 'airing weekly',
          },
          { title: 'Bell Foundry', platform: 'Max', link: 'https://example.com/bell', next: null, last: null, days: null, status_note: 'schedule not published' },
          { title: 'Northbound', platform: 'Netflix', link: 'javascript:alert(1)', next: { season: 4, episode: 1, name: 'Premiere', air_date: ymd(40) }, last: null, days: 40, status_note: null },
        ],
        errors: ['tmdb timed out for one title'],
      },
      podcasts: null,
      top5: null,
      listening: null,
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    });

    const wSheet = faceBody('watching', watchTile.data);
    const wText = textOf(wSheet);
    check('one row per show', countOf(wSheet, 'ent-row') === 3, String(countOf(wSheet, 'ent-row')));
    check('the next episode reads S{n}E{m} · {name}', /S3E4 · A Clerical Error/.test(wText));
    check('a show with nothing scheduled says so', /no episode scheduled/.test(wText));

    // RULE 7, the disqualifying bug. '2026-03-01' is a Sunday; parsed as an
    // instant it lands on Feb 28 for anyone in Central. The date on this row
    // is built from the parts, so it cannot move.
    check('an air date is rendered from its parts', /Sun Mar 1\b/.test(wText), 'expected "Sun Mar 1"');
    check('and never shifts a day under new Date()', !/Feb 28/.test(wText));

    // The chip is airLabel, not dueLabel: an episode is not owed, so it never
    // says "due". Tones are dueLabel's, so three days out looks the same
    // urgency here as it does on Purser.
    const wPills = wSheet.querySelectorAll('.pill');
    check(
      'the chip counts forward, and only where there is a count',
      wPills.map((x) => x.textContent).join('|') === 'in 2d|in 40d',
      wPills.map((x) => x.textContent).join('|')
    );
    check('and it carries the shared tone ladder', wPills[0].className.includes('pill-warn') && wPills[1].className.includes('pill-neutral'));
    check('nothing in the sheet says "due"', !/\bdue\b/i.test(wText));

    // The two wordings the chip exists for, on their own payload so the row
    // counts above stay readable.
    const soonSheet = faceBody('watching', {
      watching: {
        updated_at: daysAgoIso(1),
        items: [
          { title: 'Drops today', platform: 'Hulu', link: 'https://example.com/a', next: { season: 1, episode: 2, name: 'Tonight', air_date: ymd(0) }, days: 0 },
          { title: 'Drops tomorrow', platform: 'Hulu', link: 'https://example.com/b', next: { season: 1, episode: 3, name: 'Then', air_date: ymd(1) }, days: 1 },
        ],
      },
    });
    const soonPills = soonSheet.querySelectorAll('.pill');
    check('an episode landing today reads "airs today"', soonPills[0].textContent === 'airs today', soonPills[0].textContent);
    check('and is red, exactly as a bill due today is', soonPills[0].className.includes('pill-bad'));
    check('an episode landing tomorrow reads "tomorrow"', soonPills[1].textContent === 'tomorrow', soonPills[1].textContent);
    check('and is amber', soonPills[1].className.includes('pill-warn'));
    check('a platform chip is printed', countOf(wSheet, 'ent-platform') === 3 && /Apple TV\+/.test(wText));
    check('the status note is carried through', /airing weekly/.test(wText) && /schedule not published/.test(wText));
    check('a row is a link to the platform', wSheet.querySelectorAll('A').some((a) => a.getAttribute('href') === 'https://example.com/quiet-ledger'));
    check('and opens in a new tab, safely', wSheet.querySelectorAll('A').every((a) => a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel') || '')));
    check('a javascript: link is never a link', !wSheet.querySelectorAll('A').some((a) => /javascript/i.test(a.getAttribute('href') || '')));
    check('but that row still renders', /Northbound/.test(wText));
    check('a face error is reported, not swallowed', /tmdb timed out/.test(wText));
    check('TMDB is credited in the footer', /not endorsed or certified by TMDB/.test(wText));

    // -- the podcasts sheet ---------------------------------------------------
    console.log('\nentertainment — the Podcasts sheet');
    const podTile = entTile({
      watching: null,
      podcasts: {
        updated_at: daysAgoIso(30),
        items: [
          { show: 'Ledger & Lamp', title: 'older lamp', published: ymd(-9), published_at: daysAgoIso(9), duration_min: 44, url: 'https://example.com/lamp-2' },
          { show: 'Mock Fork', title: 'newest fork', published: '2026-03-01', published_at: daysAgoIso(0.04), duration_min: 58, url: 'https://example.com/fork-1' },
          { show: 'Ledger & Lamp', title: 'newer lamp', published: ymd(-2), published_at: daysAgoIso(2), duration_min: null, url: 'https://example.com/lamp-1' },
          { show: 'Mock Fork', title: 'older fork', published: ymd(-13), published_at: daysAgoIso(13), duration_min: 63, url: 'javascript:alert(1)' },
        ],
      },
      top5: null,
      listening: null,
    });

    const pSheet = faceBody('podcasts', podTile.data);
    const pText = textOf(pSheet);
    const heads = pSheet.querySelectorAll('.ent-group-head').map((h) => h.textContent);
    const titles = pSheet.querySelectorAll('.ent-row-title').map((t) => t.textContent);
    check('episodes are grouped by show', heads.join('|') === 'Mock Fork|Ledger & Lamp', heads.join('|'));
    check('shows are ordered by whichever dropped last', heads[0] === 'Mock Fork');
    check('and each show is newest-first inside', titles.join('|') === 'newest fork|older fork|newer lamp|older lamp', titles.join('|'));
    check('a duration is printed', /58 min/.test(pText));
    check('a missing duration is simply absent', !/null min|NaN/.test(pText));
    check('the published date is rendered from its parts', /Sun Mar 1\b/.test(pText));
    check('and never shifts a day', !/Feb 28/.test(pText));
    check('a row links to the episode', pSheet.querySelectorAll('A').some((a) => a.getAttribute('href') === 'https://example.com/fork-1'));
    check('a javascript: episode url is inert', !pSheet.querySelectorAll('A').some((a) => /javascript/i.test(a.getAttribute('href') || '')));
    check('there is no badge left to explain, so nothing says "new"', !/\bnew\b/i.test(pText.replace(/newe\w+/g, '')));

    // -- the top 5 sheet ------------------------------------------------------
    console.log('\nentertainment — the Top 5 sheet');
    //
    // The face the engine ranks and the page does not: five rows in payload
    // order, numbered 1..5, with every optional field missing on at least one
    // of them. `week_of` is the rule-7 trap — '2026-09-14' is a Monday, and
    // parsed as an instant it renders as Sunday the 13th for anyone Central.
    const top5Tile = entTile({
      watching: null,
      podcasts: null,
      top5: {
        updated_at: daysAgoIso(40),
        week_of: '2026-09-14',
        items: [
          {
            title: 'The Kerosene Clerk',
            year: 2025,
            genre: 'Thriller',
            provider: 'Paramount+',
            link: 'https://example.com/film/kerosene',
            rating: 7.8,
            overview: 'A records officer notices every fire report was filed by the same hand.',
            tmdb_id: 910111,
            poster: 'https://image.example.com/w185/kerosene.jpg',
          },
          { title: 'Nine Miles', year: 2024, genre: 'Spy', provider: 'Netflix', link: 'https://example.com/film/nine', rating: 7.2, overview: 'A courier with one delivery left.', poster: null },
          { title: 'Halyard', year: 2026, genre: 'Science Fiction', provider: 'Apple TV+', link: 'https://example.com/film/halyard', rating: 8.1, overview: 'A tether to geostationary orbit.', poster: 'javascript:alert(1)' },
          { title: 'Cold Harbour', year: 2025, genre: 'Spy', provider: 'Max', link: 'https://example.com/film/cold', rating: null, overview: 'Two retired handlers meet for lunch.', poster: null },
          { title: 'The Long Quiet', year: null, genre: null, provider: null, link: null, rating: 6.9, overview: null, poster: null },
        ],
        errors: null,
      },
      listening: null,
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    });

    const tSheet = faceBody('top5', top5Tile.data);
    const tText = textOf(tSheet);
    const tRows = tSheet.querySelectorAll('.ent-row');
    const ranks = tSheet.querySelectorAll('.ent-rank').map((n) => n.textContent);
    const tTitles = tSheet.querySelectorAll('.ent-row-title').map((n) => n.textContent);

    check('the Top 5 face has its own body now, not the generic card', !/tmdb_id:/.test(tText));
    check('five rows', tRows.length === 5, String(tRows.length));
    check('numbered 1 to 5', ranks.join('') === '12345', ranks.join('|'));
    check(
      'in the order the engine ranked them',
      tTitles.join('|') === 'The Kerosene Clerk|Nine Miles|Halyard|Cold Harbour|The Long Quiet',
      tTitles.join('|')
    );
    check('the year rides faint beside the title', /\(2025\)/.test(tText) && /\(2024\)/.test(tText));
    check('a film with no year simply has none', tSheet.querySelectorAll('.ent-year').length === 4, String(tSheet.querySelectorAll('.ent-year').length));
    check('the genre is a quiet second line', tSheet.querySelectorAll('.ent-genre').map((n) => n.textContent).join('|') === 'Thriller|Spy|Science Fiction|Spy');

    // The provider chip is the shared pill in the Watching face's tone.
    const tPills = tSheet.querySelectorAll('.pill');
    check('a provider chip per film that has one', tPills.length === 4, String(tPills.length));
    check('and it is the shared pill in the quiet tone', tPills.every((x) => x.className.includes('pill-neutral')));
    check('reading the service name verbatim', tPills.map((x) => x.textContent).join('|') === 'Paramount+|Netflix|Apple TV+|Max', tPills.map((x) => x.textContent).join('|'));

    // Rating: one decimal behind a star, and nothing at all when it is null —
    // never a confident 0.0 on a film the payload has no rating for.
    const tRatings = tSheet.querySelectorAll('.ent-rating').map((n) => n.textContent);
    check('a rating reads ★ 7.8', tRatings[0] === '★ 7.8', tRatings[0]);
    check('a null rating shows no star at all', tRatings.length === 4, tRatings.join('|'));
    check('and never renders as zero', !/★ 0/.test(tText));

    // The poster, under rule 4's carve-out only.
    const imgs = tSheet.querySelectorAll('IMG');
    check('a film with a poster gets one thumb', imgs.length === 1, String(imgs.length));
    check('lazily, with no referrer', imgs[0].getAttribute('loading') === 'lazy' && imgs[0].getAttribute('referrerpolicy') === 'no-referrer');
    check('and an empty alt, because the title is right there', imgs[0].getAttribute('alt') === '');
    check('at a fixed 40x60 box', imgs[0].getAttribute('width') === '40' && imgs[0].getAttribute('height') === '60');
    check('a javascript: poster is never drawn', !imgs.some((i) => /javascript/i.test(i.getAttribute('src') || '')));
    check('a row with no poster still has its numeral', tRows[1].querySelector('.ent-rank').textContent === '2' && !tRows[1].querySelector('IMG'));

    // The overview, clamped in CSS rather than cut in JS — the text stays whole
    // for Explain and for a copy-paste.
    const overs = tSheet.querySelectorAll('.ent-overview');
    check('an overview per film that has one', overs.length === 4, String(overs.length));
    check('carrying the two-line clamp class', overs[0].className.includes('ent-overview'));
    const CSS_SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');
    check('and the stylesheet actually clamps it', /\.ent-overview\s*\{[^}]*-webkit-line-clamp:\s*2/m.test(CSS_SRC));

    // RULE 7 again, on the footer. '2026-09-14' is a Monday; parsed as an
    // instant it is Sunday the 13th in Central.
    check('the week is rendered from its parts', /Week of Mon Sep 14/.test(tText), tText.slice(-200));
    check('and never slips to the day before', !/Sep 13/.test(tText));
    check('TMDB is credited on the same line', /Week of Mon Sep 14 · Data from TMDB/.test(tText));
    check('and the vault attribution sits under it', /not endorsed or certified by TMDB/.test(tText));

    // The whole row is the link, same mechanics as Watching.
    const tLinks = tSheet.querySelectorAll('A');
    check('each film with a link is a whole-row anchor', tLinks.length === 4, String(tLinks.length));
    check('opening in a new tab', tLinks.every((a) => a.getAttribute('target') === '_blank'));
    check('without handing the page a handle back', tLinks.every((a) => /noopener/.test(a.getAttribute('rel') || '')));
    check('a film with no link still renders as a row', /The Long Quiet/.test(tText) && tRows.length === 5);

    // A face with no picks at all: a plain message, and the credit still stands.
    const tEmpty = faceBody('top5', { top5: { updated_at: daysAgoIso(1), week_of: '2026-09-14', items: [] } });
    check('an empty Top 5 opens to a plain message', /No picks this week/.test(textOf(tEmpty)));
    check('and still credits TMDB', /Data from TMDB/.test(textOf(tEmpty)));
    check('and draws no rows', countOf(tEmpty, 'ent-row') === 0);

    // -- the listening sheet --------------------------------------------------
    console.log('\nentertainment — the Listening sheet');
    //
    // The last face to get a body. Books, not bills: the chip counts down in
    // entertainment's voice, and a book already out says so rather than
    // reporting a negative countdown. '2026-12-08' is the rule-7 trap — parsed
    // as an instant it is December 7th for anyone Central.
    const listenTile = entTile({
      watching: null,
      podcasts: null,
      top5: null,
      listening: {
        updated_at: daysAgoIso(40),
        week_of: '2026-09-14',
        status: 'ok',
        series_checked: 17,
        items: [
          {
            series: 'Expedition Nine',
            sequence: '20',
            title: 'Last Ride',
            author: 'Craig Mockson',
            release_date: '2026-12-08',
            days: 81,
            just_out: false,
            asin: 'B0TEST0001',
            link: 'https://example.com/pd/B0TEST0001',
            source: 'audible-catalog',
          },
          {
            series: 'The Grey Ledger',
            sequence: null,
            title: 'Dark Union',
            author: 'Imogen Pell',
            release_date: '2027-02-23',
            days: 158,
            just_out: false,
            asin: 'B0TEST0002',
            link: 'https://example.com/pd/B0TEST0002',
            source: 'audible-catalog',
          },
          {
            series: 'Terminal Watch',
            sequence: '8',
            title: 'State of Exile',
            author: 'Dana Q. Hollis',
            release_date: ymd(-3),
            days: -3,
            just_out: true,
            asin: 'B0TEST0003',
            link: 'https://example.com/pd/B0TEST0003',
            source: 'audible-catalog',
          },
          {
            // Half-missing, and a link that must never become one.
            series: null,
            sequence: null,
            title: 'Avalon Station',
            author: null,
            release_date: null,
            days: null,
            just_out: false,
            asin: null,
            link: 'javascript:alert(1)',
            source: null,
          },
        ],
        errors: null,
      },
      attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    });

    const lSheet = faceBody('listening', listenTile.data);
    const lText = textOf(lSheet);
    const lRows = lSheet.querySelectorAll('.ent-row');
    const lTitles = lSheet.querySelectorAll('.ent-row-title').map((n) => n.textContent);

    check('the Listening face has its own body now, not the generic card', !/asin:/.test(lText));
    check('one row per book', lRows.length === 4, String(lRows.length));
    check(
      'in the order the engine published them',
      lTitles.join('|') === 'Last Ride|Dark Union|State of Exile|Avalon Station',
      lTitles.join('|')
    );

    // The sequence is a label beside the title, and absent when the series
    // does not number that way.
    const seqs = lSheet.querySelectorAll('.ent-seq').map((n) => n.textContent);
    check('a numbered book wears its sequence', seqs[0] === '#20', seqs[0]);
    check('a book with no sequence has no hash at all', seqs.length === 2, seqs.join('|'));
    check('and the hash is never doubled', !/##/.test(lText));

    // Series and author, quiet under the title.
    check('the series is the quiet second line', lSheet.querySelectorAll('.ent-series').map((n) => n.textContent).join('|') === 'Expedition Nine|The Grey Ledger|Terminal Watch');
    check('with the author beside it', lSheet.querySelectorAll('.ent-author').map((n) => n.textContent).join('|') === 'Craig Mockson|Imogen Pell|Dana Q. Hollis');

    // The chip: airLabel's ladder for anything still coming, and the release
    // pill for a book already out — never 'aired 3d ago' about a novel.
    const lPills = lSheet.querySelectorAll('.pill').map((n) => n.textContent);
    check('a countdown chip per dated book', lPills.length === 3, lPills.join('|'));
    check('through the shared airLabel ladder', lPills[0] === 'in 81d' && lPills[1] === 'in 158d', lPills.join('|'));
    check('a just-out book says "out now" instead', lPills[2] === 'out now', lPills[2]);
    check('and never counts backwards at him', !/aired/.test(lText));
    check('the out-now pill reads as good news', lSheet.querySelectorAll('.pill')[2].className.includes('pill-good'));
    check('a book with no days count wears no chip', !lRows[3].querySelector('.pill'));

    // RULE 7. December 8th 2026 is a Tuesday; `new Date('2026-12-08')` is UTC
    // midnight, which is Monday the 7th in Central. Both probes read the fixed
    // book's own row: the just-out book's date is ymd(-3), which IS Dec 7 on
    // Dec 10 and Dec 8 on Dec 11, so a probe over the whole sheet ages.
    const lFixed = textOf(lRows[0].querySelector('.ent-release'));
    check('the release date is rendered from its parts', /Tue Dec 8/.test(lFixed), lFixed);
    check('and never slips to the day before', !/Dec 7/.test(lFixed), lFixed);
    check('a book with no date shows none', lSheet.querySelectorAll('.ent-release').length === 3);

    // The source chip: provenance, printed verbatim, and absent when unsaid.
    const lSources = lSheet.querySelectorAll('.ent-source').map((n) => n.textContent);
    check('each row carries its source chip', lSources.length === 3 && lSources.every((t) => t === 'audible-catalog'), lSources.join('|'));

    // The whole row is the Audible link, same mechanics as the other faces.
    const lLinks = lSheet.querySelectorAll('A');
    check('each book with a link is a whole-row anchor', lLinks.length === 3, String(lLinks.length));
    check('opening in a new tab', lLinks.every((a) => a.getAttribute('target') === '_blank'));
    check('without handing the page a handle back', lLinks.every((a) => (a.getAttribute('rel') || '') === 'noopener noreferrer'));
    check('a javascript: link is inert, never an anchor', !lLinks.some((a) => /javascript/i.test(a.getAttribute('href') || '')));
    check('and that book still renders as a row', /Avalon Station/.test(lText) && lRows.length === 4);

    // The footer credits the catalog it actually used, and nobody else.
    check('the footer counts the series watched', /17 series watched · Audible catalog/.test(lText), lText.slice(-120));
    check('and TMDB is not credited on a face with no TMDB in it', !/TMDB/.test(lText));

    // Nothing coming: a plain sentence, and the footer still stands.
    const lEmpty = faceBody('listening', { listening: { updated_at: daysAgoIso(1), status: 'ok', series_checked: 17, items: [] } });
    check('an empty Listening opens to a plain message', /Nothing upcoming in your series\./.test(textOf(lEmpty)));
    check('and still names the catalog', /17 series watched · Audible catalog/.test(textOf(lEmpty)));
    check('and draws no rows', countOf(lEmpty, 'ent-row') === 0);

    // -- empty ------------------------------------------------------------------
    console.log('\nentertainment — empty faces');
    const bareWatch = faceBody('watching', { watching: { items: [] } });
    const barePod = faceBody('podcasts', { podcasts: { items: [] } });
    check('an empty watching face is a plain message', /Nothing on the shelf/.test(textOf(bareWatch)));
    check('an empty podcasts face is a plain message', /No new episodes/.test(textOf(barePod)));
    check('and neither draws a row', countOf(bareWatch, 'ent-row') === 0 && countOf(barePod, 'ent-row') === 0);

    const ENT_SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'entertainment.js'), 'utf8');
    check('the module is builders only: no card, no storage', !/export function render|localStorage|ent-btn|ent-new-mark/.test(ENT_SRC));
  }

  // -- today_games: the board's chips, slates and strip ----------------------
  //
  // This tile renders almost nothing from the snapshot: the payload says WHICH
  // leagues, and every game comes from ESPN via ctx.live.today. So the games
  // below are the committed fake slate (tools/mock-espn.js) put through the
  // REAL normalizer — which means these assertions cover espn.js's broadcast
  // merge as well as the tile.
  //
  // Since v1.75.0 (CW1) the board is on Central Wagering: `tg.render` below
  // draws that card with `tile` as its `today_games` payload.
  console.log('\ntoday_games — the league chips');
  const tg = {
    ...(await import('../docs/tiles/today_games.js')),
    render: (root, tile, ctx) => {
      const tiles = { bets_live: { data: { tickets: [] } }, ...ctx.snapshot?.tiles, today_games: tile };
      return mods.get('bets_live').render(root, tiles.bets_live, { ...ctx, id: 'bets_live', snapshot: { tiles } });
    },
  };
  if (tg) {
    check('mke_board is gone from the registry', !/mke_board/.test(REGISTRY_SRC));
    check('CW1: today_games is data only', /today_games:\s*\{\s*band:\s*'LIVE',\s*dataOnly:\s*true\s*\}/.test(REGISTRY_SRC));
    check('and its module file is gone', !fs.existsSync(path.join(__dirname, '..', 'docs', 'tiles', 'mke_board.js')));

    const { normalizeEvent } = await import('../docs/live/espn.js');
    const { slate, todayGamesPayload } = require('./mock-espn.js');

    // FIXED dates, so kick times and the sheet headers are deterministic.
    // NEXT_CT is the first of the engine's `days_ahead`; AFTER_CT is the day the mock
    // hangs its out-of-range event on, which the filter must drop.
    const DATE_CT = '2026-09-17';
    const NEXT_CT = '2026-09-18';
    const AFTER_CT = '2026-09-19';
    const RAW = slate(DATE_CT, NEXT_CT, AFTER_CT);
    // The pre-v1.4 sections below run on the four pro leagues exactly as
    // they always have (C11: those rows must render byte-identical); the two
    // filtered college leagues get their own section further down.
    const FULL_PAYLOAD = todayGamesPayload(DATE_CT);
    const payload = { ...FULL_PAYLOAD, leagues: FULL_PAYLOAD.leagues.filter((l) => !l.filter) };

    const liveFor = (slugs, { ok = true, error = null } = {}) => ({
      games: new Map(),
      grades: new Map(),
      today: {
        date_ct: DATE_CT,
        leagues: new Map(
          slugs.map((slug) => [
            slug,
            { games: (RAW.leagues[slug] || []).map((e) => normalizeEvent(e, slug)).filter(Boolean), ok },
          ])
        ),
      },
      fetched_at: '2026-09-17T19:14:00Z',
      error,
    });

    const ALL = ['baseball/mlb', 'soccer/usa.1', 'soccer/eng.1', 'soccer/esp.1'];
    const tgBtns = (root) => root.querySelectorAll('.wager-chip');
    const LABELS = FULL_PAYLOAD.leagues.map((l) => l.label);
    const tgLabels = (root) => tgBtns(root).map((b) => b.childNodes.map((n) => n.textContent).find((t) => LABELS.includes(t)));
    const chipText = (btn) => btn.querySelector('.wager-count')?.textContent || '';
    const dayBtns = (root) => root.querySelectorAll('.wager-day');

    const panel = fakePanel();
    const root = new El('div');
    tg.render(root, { band: 'LIVE', status: 'ok', data: payload }, {
      id: 'today_games',
      actions: panel.actions,
      live: liveFor(ALL),
    });

    check('CW9: a chip per league with games, in payload order', tgLabels(root).join('|') === 'MLB|MLS|La Liga', tgLabels(root).join('|'));
    check('emoji, label, count', tgBtns(root)[2].textContent === '🇪🇸La Liga· 2', tgBtns(root)[2].textContent);
    check('CW9: a league that answered empty draws nothing', !/EPL/.test(textOf(root)));
    check('the count is that league’s games', tgBtns(root).map(chipText).join() === '· 3,· 2,· 2', tgBtns(root).map(chipText).join());
    // MLB has one in-progress game; MLS has one; La Liga is all final.
    check('a live dot leads the chip, only where a game is in play', tgBtns(root).map((b) => b.childNodes[0].className === 'tg-dot').join() === 'true,true,false');
    check('no chip is flagged when every league answered', countOf(root, 'wager-warn') === 0);
    check('no game rows on the card', countOf(root, 'tg-game') === 0);
    check('nothing on the board reads as undefined', !/undefined/.test(textOf(root)));

    // -- the sheet -----------------------------------------------------------
    console.log('\ntoday_games — the league sheet');
    tap(tgBtns(root)[0]); // MLB
    check('a tap opens the sheet', panel.calls.length === 1);
    check('titled with the emoji, the label and the date', panel.last.title === '⚾ MLB · Thu Sep 17', panel.last.title);

    const sheet = panel.last.body;
    const matchups = sheet.querySelectorAll('.tg-matchup').map((n) => n.textContent);
    check(
      'games are chronological by kick, not payload order',
      matchups.join(' | ') === 'Herons @ Ironsides | Loons @ Nine | Foremen @ Drays',
      matchups.join(' | ')
    );
    check('the matchup uses shortDisplayNames', /Herons @ Ironsides/.test(textOf(sheet)) && !/Harbor Herons/.test(textOf(sheet)));

    const rows = sheet.querySelectorAll('.tg-game');
    const statusOf = (r) => r.querySelector('.tg-status').textContent;
    check('a final row says Final and the score', statusOf(rows[0]) === 'Final  ·  HRN 6 – 5 FIS', statusOf(rows[0]));
    check('a live row says the score and the clock', statusOf(rows[1]) === 'LKL 2 – 4 CCN  ·  Top 7th', statusOf(rows[1]));
    check('a pre row says the kick time in Central', statusOf(rows[2]) === '9:40 PM', statusOf(rows[2]));
    check('the live row gets the green rail', rows[1].classList.contains('tg-game-in'));
    check('the final row greys', rows[0].classList.contains('tg-game-post'));

    // -- the watch chips (G4) ------------------------------------------------
    const chipsOf = (r) => r.querySelectorAll('.tg-chip').map((c) => c.textContent);
    check(
      'a mapped national channel gets a tick and the service',
      chipsOf(rows[1]).includes('✓ YouTube TV'),
      chipsOf(rows[1]).join()
    );
    check(
      'an RSN the map claims is his beats the regional rule',
      chipsOf(rows[1]).includes('✓ CreamCity.TV (regional, yours)'),
      chipsOf(rows[1]).join()
    );
    check(
      'an unmapped name is printed verbatim and unmarked',
      chipsOf(rows[0]).includes('MLB.TV') && !chipsOf(rows[0]).some((c) => /✓ MLB\.TV/.test(c)),
      chipsOf(rows[0]).join()
    );
    check(
      "another team's market feed says it will not be his",
      chipsOf(rows[0]).includes('regional — not yours'),
      chipsOf(rows[0]).join()
    );
    check('a mapped chip is classed mapped', rows[1].querySelectorAll('.tg-chip-mapped').length === 2);
    check('a regional chip is classed regional', rows[0].querySelectorAll('.tg-chip-regional').length === 1);
    check('an unmapped chip is classed raw', rows[0].querySelectorAll('.tg-chip-raw').length === 1);
    check(
      'a name ESPN sent twice is one chip, not two',
      chipsOf(rows[1]).length === 2,
      chipsOf(rows[1]).join()
    );
    check('national listings come first', chipsOf(rows[2])[0] === '✓ Peacock', chipsOf(rows[2]).join());
    check('no chip anywhere reads as undefined', !/undefined/.test(textOf(sheet)));

    // A game ESPN listed with no broadcast at all. It used to wear a "no
    // listing" chip; as of v1.1 it wears nothing. ESPN populates broadcasts
    // close to kick, so on the tomorrow sheet that chip would have been on
    // nearly every row, announcing that ESPN has not decided yet. Absence is
    // not news — and it was not news on today's sheet either.
    tap(tgBtns(root)[1]); // MLS
    const mlsRows = panel.last.body.querySelectorAll('.tg-game');
    check('a game with no broadcasts renders no chips at all', mlsRows[1].querySelectorAll('.tg-chip').length === 0);
    check('and no chip row to hold them', mlsRows[1].querySelectorAll('.tg-watch').length === 0);
    check('nothing anywhere still says "no listing"', !/no listing/.test(textOf(panel.last.body)));
    check('a row WITH a listing still draws its chips', mlsRows[0].querySelectorAll('.tg-chip').length === 1);
    check('a soccer clock renders as ESPN sent it', /63'/.test(textOf(panel.last.body)));

    // -- before the band has run ---------------------------------------------
    const cold = new El('div');
    tg.render(cold, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: panel.actions });
    check('CW9: before the first pass, one awaiting feed and no chip', /awaiting feed/.test(textOf(cold)) && tgBtns(cold).length === 0);
    check('a cold board never claims no games today', !/No games today/.test(textOf(cold)));
    check('and still carries its strip', dayBtns(cold).length === 7);

    const none = new El('div');
    tg.render(none, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: {}, live: { games: new Map(), today: { leagues: new Map(ALL.map((s) => [s, { games: [], ok: true }])) } } });
    check('CW9: every league empty says so once', (textOf(none).match(/No games today\./g) || []).length === 1 && tgBtns(none).length === 0);

    // -- a league whose feed died --------------------------------------------
    const sick = new El('div');
    const sickPanel = fakePanel();
    const sickLive = liveFor(ALL, { error: 'some feeds unavailable' });
    sickLive.today.leagues.get('baseball/mlb').ok = false;
    sickLive.today.leagues.set('soccer/eng.1', { games: [], ok: false });
    tg.render(sick, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: sickPanel.actions, live: sickLive });
    check('CW9: a failed league keeps its chip, even with no slate in hand', tgLabels(sick).join('|') === 'MLB|MLS|EPL|La Liga', tgLabels(sick).join('|'));
    check('the failed ones are flagged and no other', tgBtns(sick).map((b) => countOf(b, 'wager-warn')).join() === '1,0,1,0');
    check('a failed league with nothing in hand prints no 0', chipText(tgBtns(sick)[2]) === '' && chipText(tgBtns(sick)[0]) === '· 3');
    tap(tgBtns(sick)[0]);
    check('and its sheet says so, over the last slate it had', /MLB feed unavailable/.test(textOf(sickPanel.last.body)));
    check('the last slate is still rendered', sickPanel.last.body.querySelectorAll('.tg-game').length === 3);
    const down = new El('div');
    tg.render(down, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: {}, live: liveFor(ALL, { error: 'feed unavailable' }) });
    check('a whole feed down flags every league', tgBtns(down).length === 4 && countOf(down, 'wager-warn') === 4 && !/No games today/.test(textOf(down)));

    // -- schema growth and hostile shapes -----------------------------------
    const grown = new El('div');
    tg.render(grown, { band: 'LIVE', status: 'ok', data: {
      date_ct: DATE_CT,
      leagues: [{ id: 'ncaaf', slug: 'football/college-football' }, { slug: '' }, { id: 'dupe', slug: 'baseball/mlb', label: 'MLB' }, { id: 'dupe2', slug: 'baseball/mlb', label: 'again' }],
    } }, { id: 'today_games', actions: {}, live: liveFor(['baseball/mlb', 'football/college-football']) });
    check('a league with no label gets one from its slug', /COLLEGE-FOOTBALL/.test(textOf(grown)));
    check('a league with no slug is dropped', tgBtns(grown).length === 2, textOf(grown));
    check('a slug listed twice gets one chip', (textOf(grown).match(/MLB/g) || []).length === 1);
    check('a league with no emoji still renders', !/undefined/.test(textOf(grown)));

    const noLeagues = new El('div');
    tg.render(noLeagues, { band: 'LIVE', status: 'ok', data: { date_ct: DATE_CT, leagues: [] } }, { id: 'today_games', actions: {} });
    check('no leagues at all says so', /No leagues on the board\./.test(textOf(noLeagues)));

    // Rule 7: a date_ct that is not a plain date renders verbatim, unparsed.
    const oddDate = new El('div');
    tg.render(oddDate, { band: 'LIVE', status: 'ok', data: { ...payload, date_ct: '2026-9-7' } }, { id: 'today_games', actions: panel.actions, live: liveFor(ALL) });
    tap(tgBtns(oddDate)[0]);
    check('an off-shape date_ct is printed as text, never parsed', /2026-9-7/.test(panel.last.title));

    // A postponed game is not "pre" — it must not show a kick time.
    const dead = JSON.parse(JSON.stringify(RAW.leagues['baseball/mlb'][2]));
    dead.competitions[0].status.type = { state: 'pre', name: 'STATUS_POSTPONED', completed: false, detail: 'Postponed', shortDetail: 'Postponed' };
    const deadPanel = fakePanel();
    const deadRoot = new El('div');
    tg.render(deadRoot, { band: 'LIVE', status: 'ok', data: payload }, {
      id: 'today_games',
      actions: deadPanel.actions,
      live: {
        games: new Map(),
        grades: new Map(),
        today: { date_ct: DATE_CT, leagues: new Map([['baseball/mlb', { games: [normalizeEvent(dead, 'baseball/mlb')], ok: true }]]) },
        fetched_at: '2026-09-17T19:14:00Z',
        error: null,
      },
    });
    tap(tgBtns(deadRoot)[0]);
    check('a postponed game says postponed, not a kick time', /Postponed/.test(textOf(deadPanel.last.body)));
    check('and is not counted as live', countOf(deadRoot, 'tg-dot') === 0);

    // -- the board (v1.2, spec O1–O9) ------------------------------------------
    //
    // The odds object ESPN already sends in the scoreboard call, carried by the
    // normalizer as `game.odds` and printed under each row as three chips.
    // The mock boards below are the committed fake slate through the REAL
    // normalizer, so these cover live/espn.js's oddsOf() as well as the tile.
    console.log('\ntoday_games — the board (odds)');
    {
      const { oddsChips } = tg;
      const mlb = RAW.leagues['baseball/mlb'].map((e) => normalizeEvent(e, 'baseball/mlb'));
      const live = mlb[0]; // LKL @ CCN, in
      const fin = mlb[1]; // HRN 6 – 5 FIS, post
      const pre = mlb[2]; // GCF @ CVD, pre, the book moved
      const mls = normalizeEvent(RAW.leagues['soccer/usa.1'][0], 'soccer/usa.1');
      const noBook = normalizeEvent(RAW.leagues['soccer/usa.1'][1], 'soccer/usa.1');

      // (O2) the normalizer
      check('oddsChips is exported for the harness', typeof oddsChips === 'function');
      check('the normalizer carries odds off competitions[0].odds[0]', fin.odds && fin.odds.provider === 'DraftKings');
      check('a game ESPN sent no odds for carries null, not {}', noBook.odds === null);
      check('prices stay strings, as ESPN sent them', fin.odds.moneyline.home === '-130' && typeof fin.odds.moneyline.home === 'string');
      check('the total line loses its o/u letter', fin.odds.total.line === '8.5' && fin.odds.total.over === '-110');
      check('open and close are both carried', pre.odds.open.spread.home.line === '+1.5' && pre.odds.spread.home.line === '-1.5');
      check('a two-way book has an empty draw, not undefined', fin.odds.moneyline.draw === '' && mls.odds.moneyline.draw === '+240');

      // (O3) three chips, in order, away-first ML
      const texts = (g) => oddsChips(g).map((c) => c.text);
      const kinds = (g) => oddsChips(g).map((c) => c.kind).join();
      check('three chips: spread, total, moneyline', kinds(live) === 'spread,total,ml', kinds(live));
      check('the spread chip names the favourite, its line and price', texts(live)[0] === 'CCN -1.5 +140', texts(live)[0]);
      check('the total chip is O/U line over/under', texts(live)[1] === 'O/U 8 -105/-115', texts(live)[1]);
      check('the moneyline reads away first, like the matchup', texts(live)[2] === 'LKL +130 · CCN -150', texts(live)[2]);
      check('soccer carries the draw in the middle', texts(mls)[2] === 'CHS +230 · Draw +240 · RVB +115', texts(mls)[2]);
      check('and a goal line as its spread', texts(mls)[0] === 'RVB -0.5 -105', texts(mls)[0]);

      // (O4) a final says what the game did to the number
      check('a final spread says who covered', texts(fin)[0] === 'FIS -1.5 +150 · HRN covered', texts(fin)[0]);
      check('a final total says Over or Under', texts(fin)[1] === 'O/U 8.5 -110/-110 · Over', texts(fin)[1]);
      check('the moneyline on a final says nothing extra — the score already does', texts(fin)[2] === 'HRN +110 · FIS -130', texts(fin)[2]);
      check('a live game shows the board with no result on it', !/covered|Over|Under|push/.test(texts(live).join(' ')));
      {
        const push = JSON.parse(JSON.stringify(fin));
        push.home.score = 5; push.away.score = 6; // FIS -1.5: 5 - 6 - 1.5 = -2.5 → HRN covers; make it a push
        push.odds.spread.home.line = '+1'; push.odds.spread.away.line = '-1';
        push.odds.total.line = '11';
        check('a push is a push, on the spread', /· push$/.test(texts(push)[0]), texts(push)[0]);
        check('and on the total', texts(push)[1] === 'O/U 11 -110/-110 · push', texts(push)[1]);
        check('the away favourite is named on its own chip', /^HRN -1 /.test(texts(push)[0]), texts(push)[0]);
      }

      // (O5) movement on spread and total, never on the moneyline
      check('a moved spread says where it opened', texts(pre)[0] === 'CVD -1.5 +165 · was +1.5', texts(pre)[0]);
      check('a moved total says where it opened', texts(pre)[1] === 'O/U 7.5 -110/-110 · was 8', texts(pre)[1]);
      check('the moneyline moved too and says nothing', texts(pre)[2] === 'GCF +105 · CVD -125', texts(pre)[2]);
      check('an unmoved line carries no note', !/was/.test(texts(live).join(' ')));

      // (O6) absence is not news
      check('no odds → no chips', oddsChips(noBook).length === 0);
      check('a dead game shows no board', oddsChips(normalizeEvent(dead, 'baseball/mlb')).length === 0);
      check('null, undefined and junk never throw', oddsChips(null).length === 0 && oddsChips({ odds: 'x' }).length === 0 && oddsChips({ odds: { spread: 7, total: null, moneyline: [] } }).length === 0);
      {
        const legacy = { ...pre, odds: { provider: 'X', details: 'CVD -1.5', spread: {}, moneyline: {}, total: { line: '8.5', over: '', under: '' }, open: {} } };
        check('an older flat payload prints ESPN one-liners verbatim', texts(legacy).join(' | ') === 'CVD -1.5 | O/U 8.5', texts(legacy).join(' | '));
      }

      // in the DOM
      const oddsPanel = fakePanel();
      const oddsRoot = new El('div');
      tg.render(oddsRoot, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: oddsPanel.actions, live: liveFor(ALL) });
      tap(tgBtns(oddsRoot)[0]); // MLB
      const oRows = oddsPanel.last.body.querySelectorAll('.tg-game');
      check('every MLB row wears an odds row', oRows.every((r) => r.querySelectorAll('.tg-odds').length === 1));
      check('with three chips each', oRows.every((r) => r.querySelectorAll('.tg-odd').length === 3));
      check('the odds row sits under the watch chips, not beside the status', oRows[2].querySelector('.tg-game-main').querySelectorAll('.tg-odds').length === 1 && oRows[2].querySelector('.tg-side').querySelectorAll('.tg-odds').length === 0);
      check('chips are classed by market', oRows[0].querySelectorAll('.tg-odd-spread').length === 1 && oRows[0].querySelectorAll('.tg-odd-total').length === 1 && oRows[0].querySelectorAll('.tg-odd-ml').length === 1);
      check('nothing on the board reads undefined or null', !/undefined|null|NaN/.test(textOf(oddsPanel.last.body)));
      tap(tgBtns(oddsRoot)[1]); // MLS
      const mRows = oddsPanel.last.body.querySelectorAll('.tg-game');
      check('a game with no book has no odds row at all', mRows[1].querySelectorAll('.tg-odds').length === 0);
      check('while its neighbour does', mRows[0].querySelectorAll('.tg-odd').length === 3);
      // O8: the face is untouched.
      check('no odds anywhere on the face', countOf(oddsRoot, 'tg-odd') === 0);
      // The board has no tone: a chip is never coloured by its number.
      const css = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');
      const oddsCss = css.slice(css.indexOf('.tg-odds {'), css.indexOf('.tg-warn {'));
      check('the odds stylesheet block exists', oddsCss.length > 100);
      check('and names no tone token', !/--good|--bad|--warn|--brass/.test(oddsCss), oddsCss);
      check('the module never sets innerHTML', !/innerHTML/.test(fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'today_games.js'), 'utf8')));
    }

    // -- the ticket mark (v1.3, spec T1–T3) ------------------------------------
    console.log('\ntoday_games — the ticket mark');
    {
      const { ticketedGames } = tg;
      const snap = (tickets) => ({ tiles: { bets_live: { data: { tickets } } } });
      check('ticketedGames is exported for the harness', typeof ticketedGames === 'function');
      check('no snapshot → an empty map, not a throw', ticketedGames(null).size === 0 && ticketedGames({}).size === 0 && ticketedGames({ tiles: { bets_live: null } }).size === 0);
      const m = ticketedGames(snap([
        { id: 't1', espn_event_id: '401998201', label: 'CCN -1.5' },
        { id: 't2', espn_event_id: 401998201, label: 'O8' },
        { id: 'p1', market: 'parlay', espn_event_id: 'ignored', games: [{ espn_event_id: '742118' }, { espn_event_id: '' }, { espn_event_id: '401998203' }], label: '3-leg parlay' },
        { id: 'junk' },
        'not a ticket',
      ]));
      check('a single is keyed by its espn_event_id, as a string', m.get('401998201')?.length === 2, JSON.stringify([...m]));
      check('two tickets on one game keep both labels', m.get('401998201')?.join() === 'CCN -1.5,O8');
      check('a parlay names each of its games, not its own id', m.has('742118') && m.has('401998203') && !m.has('ignored'));
      check('a blank id is skipped, junk is skipped', !m.has('') && m.size === 3);

      const tkPanel = fakePanel();
      const tkRoot = new El('div');
      tg.render(tkRoot, { band: 'LIVE', status: 'ok', data: payload }, {
        id: 'today_games',
        actions: tkPanel.actions,
        live: liveFor(ALL),
        snapshot: snap([{ id: 't1', espn_event_id: '401998201', label: 'CCN -1.5' }, { id: 'p1', games: [{ espn_event_id: '401998211' }], label: 'parlay' }]),
      });
      check('T3: nothing on the face', countOf(tkRoot, 'tg-ticket') === 0);
      tap(tgBtns(tkRoot)[0]); // MLB
      const tkRows = tkPanel.last.body.querySelectorAll('.tg-game');
      const marks = (r) => r.querySelectorAll('.tg-ticket');
      check('the ticketed game wears one glyph', marks(tkRows[1]).length === 1 && marks(tkRows[1])[0].textContent === '🎟️');
      check('its labels ride the tooltip', marks(tkRows[1])[0].getAttribute('title') === 'CCN -1.5');
      check('and an aria-label says what it means', marks(tkRows[1])[0].getAttribute('aria-label') === 'ticket on this game');
      check('the other rows wear none', marks(tkRows[0]).length === 0 && marks(tkRows[2]).length === 0);
      check('the matchup text still reads as the matchup', /Loons @ Nine$/.test(tkRows[1].querySelector('.tg-matchup').textContent));
      // no snapshot at all: no marks, no throw
      const bare = new El('div');
      const barePanel = fakePanel();
      tg.render(bare, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: barePanel.actions, live: liveFor(ALL) });
      tap(tgBtns(bare)[0]);
      check('no snapshot → no marks anywhere', countOf(barePanel.last.body, 'tg-ticket') === 0);
    }

    // -- the fold (v1.3, spec S1–S6) --------------------------------------------
    console.log('\ntoday_games — the fold');
    {
      const { storyRows, lineScore, boardRows } = tg;
      const mlb = RAW.leagues['baseball/mlb'].map((e) => normalizeEvent(e, 'baseball/mlb'));
      const live = mlb[0];
      const fin = mlb[1];
      const pre = mlb[2];
      const mls = RAW.leagues['soccer/usa.1'].map((e) => normalizeEvent(e, 'soccer/usa.1'));
      const mlsLive = mls[1];

      // pure helpers
      const ls = lineScore(fin);
      check('a final carries a line score', ls && ls.innings.length === 9 && ls.away.total === 6 && ls.home.total === 5, JSON.stringify(ls));
      check('innings are labelled 1..n', ls.innings.join() === '1,2,3,4,5,6,7,8,9');
      check('runs come off the game, not a fetch', ls.away.runs.join() === '2,0,0,3,0,0,1,0,0');
      const lsLive = lineScore(live);
      check('a live game pads the unplayed innings with null, never 0', lsLive.innings.length === 7 && lsLive.home.runs[6] === 0 && lsLive.away.runs.length === 7);
      check('a pre game has no line score', lineScore(pre) === null);
      check('soccer has no line score', lineScore(mlsLive) === null);
      check('junk never throws', lineScore(null) === null && lineScore({}) === null);

      const mock = RAW.summaries['742119'];
      const story = storyRows(mock);
      check('keyEvents are filtered to goals and cards', story.length === 3, JSON.stringify(story));
      check('a goal reads clock, glyph, type, scorer, team', story[0].when === "23'" && story[0].text === '⚽ Goal · Tomas Ferrer (North Pike Sentinels)', story[0].text);
      check('a yellow card wears its glyph', story[1].text.startsWith('🟨 Yellow Card · Ike Bramble'), story[1].text);
      check('the substitution and the kickoff are dropped', !story.some((r) => /Substitution|Kickoff/.test(r.text)));
      const nfl = storyRows({ scoringPlays: [{ text: 'Bijan Robinson 59 Yd Rush (Nick Folk Kick)', period: { number: 1 }, clock: { displayValue: '13:34' }, team: { abbreviation: 'ATL' }, awayScore: 7, homeScore: 0 }, { text: '' }] });
      check('scoring plays read quarter, clock, team, text, score', nfl.length === 1 && nfl[0].when === 'Q1 13:34' && nfl[0].team === 'ATL' && nfl[0].score === '7–0', JSON.stringify(nfl));
      check('plays win over keyEvents when both exist', storyRows({ scoringPlays: nfl.length ? [{ text: 'x' }] : [], keyEvents: mock.keyEvents })[0].text === 'x');
      check('an empty or junk summary is no rows', storyRows(null).length === 0 && storyRows({}).length === 0 && storyRows({ keyEvents: 'x', scoringPlays: 5 }).length === 0);

      const br = boardRows(pre);
      check('the board lists spread (both sides), total, moneyline', br.map((r) => r.market).join('|') === 'Spread CVD|Spread GCF|Total|Moneyline', br.map((r) => r.market).join('|'));
      check('open and now are both carried', br[0].open === '+1.5 -190' && br[0].now === '-1.5 +165', JSON.stringify(br[0]));
      check('the total carries its prices', br[2].now === '7.5 -110/-110' && br[2].open === '8 -110/-110');
      check('the moneyline reads away-first', br[3].now === 'GCF +105 · CVD -125');
      check('no odds → no board rows', boardRows(mlsLive).length === 0 && boardRows(null).length === 0);

      // in the DOM: the fold opens under the row and fetches once
      const calls = [];
      let settleSummary = null;
      const fetchSummary = (league, id) => {
        calls.push(`${league}|${id}`);
        return new Promise((resolve) => { settleSummary = resolve; });
      };
      const fPanel = fakePanel();
      const fRoot = new El('div');
      tg.render(fRoot, { band: 'LIVE', status: 'ok', data: payload }, {
        id: 'today_games',
        actions: { ...fPanel.actions, fetchSummary },
        live: liveFor(ALL),
      });
      tap(tgBtns(fRoot)[0]); // MLB
      const items = fPanel.last.body.querySelectorAll('.tg-item');
      const rows = fPanel.last.body.querySelectorAll('.tg-game');
      check('every row sits in its own item', items.length === 3 && rows.length === 3);
      check('a row is a button', rows.every((r) => r.getAttribute('role') === 'button' && r.getAttribute('aria-expanded') === 'false'));
      check('nothing is folded open on arrival', countOf(fPanel.last.body, 'tg-fold') === 0);

      tap(rows[0]); // the final
      check('a tap opens a fold under that row', items[0].querySelectorAll('.tg-fold').length === 1 && countOf(fPanel.last.body, 'tg-fold') === 1);
      check('and marks the row expanded', rows[0].getAttribute('aria-expanded') === 'true');
      const fold0 = items[0].querySelector('.tg-fold');
      check('⚾ a final shows its line score', fold0.querySelectorAll('.tg-ls').length === 1);
      check('with the innings across the top', fold0.querySelector('.tg-ls-innings').querySelectorAll('.tg-ls-cell').map((c) => c.textContent).join() === ',1,2,3,4,5,6,7,8,9,R');
      check('and a row per side ending in its runs', fold0.querySelectorAll('.tg-ls-row')[1].querySelectorAll('.tg-ls-cell').map((c) => c.textContent).join() === 'HRN,2,0,0,3,0,0,1,0,0,6');
      check('⚾ never fetches a summary', calls.length === 0, calls.join());
      check('the board shows the line without an open column when nothing moved', fold0.querySelectorAll('.tg-board').length === 1 && fold0.querySelectorAll('.tg-board-open').length === 0);
      check('the venue is on the fold', /Foundry Field/.test(textOf(fold0)));
      tap(rows[0]);
      check('a second tap closes it', items[0].querySelectorAll('.tg-fold').length === 0 && rows[0].getAttribute('aria-expanded') === 'false');

      tap(rows[2]); // pre, the book moved
      const fold2 = items[2].querySelector('.tg-fold');
      check('a pre game has no line score and no story', fold2.querySelectorAll('.tg-ls').length === 0 && fold2.querySelectorAll('.tg-story').length === 0);
      check('a pre game fetches nothing', calls.length === 0);
      check('a moved board shows open → now', fold2.querySelectorAll('.tg-board-open').length === 5 && fold2.querySelector('.tg-board-head').querySelectorAll('span').map((s) => s.textContent).join('|') === '|open|now');
      check('the opening line is on the row', fold2.querySelectorAll('.tg-board-row')[1].querySelectorAll('span').map((s) => s.textContent).join('|') === 'Spread CVD|+1.5 -190|-1.5 +165');

      // soccer: the story fetch
      tap(tgBtns(fRoot)[1]); // MLS
      const mItems = fPanel.last.body.querySelectorAll('.tg-item');
      const mRows = fPanel.last.body.querySelectorAll('.tg-game');
      tap(mRows[1]); // live, no odds
      const mFold = mItems[1].querySelector('.tg-fold');
      check('⚽ a live game fetches its summary once, by league and id', calls.join() === 'soccer/usa.1|742119', calls.join());
      check('and says so while it waits', /Fetching the story/.test(textOf(mFold)));
      check('a game with no odds draws no board', mFold.querySelectorAll('.tg-board').length === 0);
      settleSummary(mock);
      await new Promise((r) => setTimeout(r, 0));
      const plays = mFold.querySelectorAll('.tg-play');
      check('the goals and cards arrive as rows', plays.length === 3, String(plays.length));
      check("the first reads 23' · ⚽ Goal · scorer (team)", plays[0].textContent === "23'⚽ Goal · Tomas Ferrer (North Pike Sentinels)", plays[0].textContent);
      check('no loading line is left behind', !/Fetching/.test(textOf(mFold)));
      check('nothing in the fold reads undefined or null', !/undefined|null|NaN/.test(textOf(fPanel.last.body)));

      // a failed summary says so; a closed fold ignores a late arrival
      const calls2 = [];
      const fPanel2 = fakePanel();
      const fRoot2 = new El('div');
      let reject2 = null;
      tg.render(fRoot2, { band: 'LIVE', status: 'ok', data: payload }, {
        id: 'today_games',
        actions: { ...fPanel2.actions, fetchSummary: (l, id) => { calls2.push(id); return new Promise((_, rej) => { reject2 = rej; }); } },
        live: liveFor(ALL),
      });
      tap(tgBtns(fRoot2)[1]);
      const r2 = fPanel2.last.body.querySelectorAll('.tg-game');
      const i2 = fPanel2.last.body.querySelectorAll('.tg-item');
      tap(r2[1]);
      const f2 = i2[1].querySelector('.tg-fold');
      reject2(new Error('espn http 500'));
      await new Promise((r) => setTimeout(r, 0));
      check('a failed summary is said, not blank', /story unavailable/.test(textOf(f2)), textOf(f2));
      check('and the raw error stays off the fold', !/http 500/.test(textOf(f2)));
      tap(r2[1]); // close
      tap(r2[1]); // reopen → second fetch
      const f2b = i2[1].querySelector('.tg-fold');
      tap(r2[1]); // close while in flight
      reject2(new Error('late'));
      await new Promise((r) => setTimeout(r, 0));
      check('reopening fetches again (the story moves while a game is live)', calls2.length === 2);
      check('a late answer never paints into a closed fold', f2b.querySelectorAll('.tg-play').length === 0 && !/story unavailable/.test(textOf(f2b)));

      // the tile never starts a clock for a fold, and rule 10 holds
      const srcRaw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'today_games.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      check('still no timers anywhere in the module', !/setInterval|setTimeout/.test(srcRaw));
      check('the fold stylesheet names no tone token', !/--good|--bad|--warn|--brass/.test((() => { const c = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8'); return c.slice(c.indexOf('.tg-ticket {'), c.indexOf('.tg-warn {')); })()));
    }


    // -- a day ahead (CW10; it was one line to tomorrow) ----------------------
    //
    // The same slate view pointed at one of `days_ahead`, reached by the strip. What is worth asserting is mostly what it does NOT do: no
    // count on a day, no clock behind the sheet, no day arithmetic
    // anywhere, and no league heading for a league with nothing on.
    console.log('\ntoday_games — the day strip');
    {
      // Comments stripped: this module's prose explains at length WHY it
      // never constructs a Date and never touches the band, and a scan that
      // counted those sentences would fail on the documentation of the thing
      // it is checking. (Same treatment as the Ledger's colour scan.)
      const TG_SRC = fs
        .readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'today_games.js'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      check('the source scan has something left to scan', TG_SRC.length > 3000 && /export function openSlate\(/.test(TG_SRC));

      // (1) RULE 7 at the source. Every day is the engine's answer, computed in
      //     Central, and this module must not have an opinion about it.
      check('the module never constructs a Date', !/new Date\(/.test(TG_SRC));
      check('nor reaches for a calendar day on one', !/(get|set)(UTC)?(Date|Month|FullYear)\(/.test(TG_SRC));
      check('no day arithmetic of any kind', !/86400|24 \* 60|addDays|\+ 1 day/.test(TG_SRC));
      check(
        'neither date string is ever parsed',
        !/Date\.parse\([^)]*(date_ct|dateCt|day)/.test(TG_SRC)
      );
      check(
        'the only thing it parses is an ESPN instant',
        (TG_SRC.match(/Date\.parse\(/g) || []).length === 1 && /Date\.parse\(game\?\.startDate\)/.test(TG_SRC)
      );
      check('and it never imports the band', !/live\/band\.js/.test(TG_SRC));

      check('CW10: `date_next_ct` is read nowhere in the page', ['app.js', 'live/band.js', 'live/espn.js', 'live/board-filter.js', 'tiles/today_games.js', 'tiles/bets_live.js', 'tiles/bets_ledger.js']
        .every((f) => !/date_next_ct/.test(fs.readFileSync(path.join(__dirname, '..', 'docs', f), 'utf8'))));

      // (2) the strip.
      const stripRoot = new El('div');
      tg.render(stripRoot, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: {}, live: liveFor(ALL) });
      const cells = dayBtns(stripRoot);
      check('seven cells, TODAY then the six days as sent', cells.map((c) => c.textContent).join() === ['TODAY', ...payload.days_ahead.map((d) => d.day)].join() && cells.length === 7);
      check('TODAY is the selected one', cells.map((c) => c.getAttribute('aria-pressed')).join() === 'true,false,false,false,false,false,false');
      check('each is a button in the readout style', cells.every((c) => c.tagName === 'BUTTON' && c.classList.contains('readout')));
      check('no count, badge or dot on a day', cells.every((c) => c.childNodes.length === 0 && !/\d/.test(c.textContent)));
      const odd = new El('div');
      tg.render(odd, { band: 'LIVE', status: 'ok', data: { ...payload, days_ahead: [{ date: '2026-09-18', day: 'XYZ', label: 'as sent' }] } }, { id: 'today_games', actions: {}, live: liveFor(ALL) });
      check('a day is printed as sent, never worked out', dayBtns(odd).map((c) => c.textContent).join() === 'TODAY,XYZ');

      // (3) no `days_ahead`: no strip, and the board intact.
      const { days_ahead: _drop, ...older } = payload;
      for (const [name, days] of [['no days_ahead', undefined], ['an empty one', []], ['a hostile one', 'x'], ['days it cannot fetch or name', [null, 5, { date: '2026-9-18', day: 'FRI' }, { date: '2026-09-18' }]]]) {
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: { ...older, days_ahead: days } }, { id: 'today_games', actions: {}, live: liveFor(ALL) });
        check(`${name}: no strip, and the chips still draw`, dayBtns(rt).length === 0 && tgBtns(rt).length === 3);
      }

      // (4) the sheet. A stub that, like ESPN, ignores `dates=` entirely and
      //     hands back whatever it has — so the FILTER is what decides.
      const NEXT = RAW.days['20260918'];
      const board = (buckets, fail = new Set()) => {
        const calls = [];
        return {
          calls,
          async fetchScoreboard(league, date) {
            calls.push(`${league}|${date}`);
            if (fail.has(league)) throw new Error('network down');
            return (buckets[league] || []).map((e) => normalizeEvent(e, league)).filter(Boolean);
          },
        };
      };
      const settle = () => new Promise((r) => setTimeout(r, 0));

      const openNext = async (buckets, fail) => {
        const b = board(buckets, fail);
        const pn = fakePanel();
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, {
          id: 'today_games',
          actions: { ...pn.actions, fetchScoreboard: b.fetchScoreboard },
          live: liveFor(ALL),
        });
        tap(dayBtns(rt)[1]);
        await settle();
        return { root: rt, panel: pn, board: b };
      };

      {
        const { panel: pn, board: b } = await openNext(NEXT);
        check('tapping a day opens a sheet', pn.calls.length === 1);
        check('titled with the day’s label, as sent', pn.last.title === 'Fri Sep 18', pn.last.title);
        check(
          'one call per league, in payload order',
          b.calls.join() === 'baseball/mlb|20260918,soccer/usa.1|20260918,soccer/eng.1|20260918,soccer/esp.1|20260918',
          b.calls.join()
        );
        check('every call is dated that day, dashes stripped', b.calls.every((c) => c.endsWith('|20260918')));

        const body = pn.last.body;
        const heads = body.querySelectorAll('.tg-league-head').map((n) => n.textContent);
        check('a heading per league that has games', heads.join(' | ') === '⚾ MLB | ⚽ MLS | 🇪🇸 La Liga', heads.join(' | '));
        check('a league with nothing on gets NO heading', !heads.some((h) => /EPL/.test(h)));
        check('and no "no games" line of its own', !/No EPL/.test(textOf(body)));
        check('headings are in payload order, not alphabetical', heads[0].includes('MLB') && heads[2].includes('La Liga'));

        // The mock's MLB bucket carries three events: two on the day and one
        // the day after, which ESPN really does attach to a thin date.
        const mlbRows = body.querySelectorAll('.tg-list')[0].querySelectorAll('.tg-game');
        check('the out-of-range event is dropped', mlbRows.length === 2, `${mlbRows.length} rows`);
        check('and it is gone by name, not just by count', !/Herons @ Drays/.test(textOf(body)));
        check(
          'rows within a league are in kick order',
          mlbRows.map((r) => r.querySelector('.tg-matchup').textContent).join(' | ') === 'Loons @ Ironsides | Foremen @ Nine',
          mlbRows.map((r) => r.querySelector('.tg-matchup').textContent).join(' | ')
        );
        check('every row is a pre row showing its Central kick', mlbRows.map((r) => r.querySelector('.tg-status').textContent).join() === '1:10 PM,6:40 PM',
          mlbRows.map((r) => r.querySelector('.tg-status').textContent).join());
        // O7: the same row builder, so a day ahead carries the board where ESPN has one.
        check('a game ahead with a book wears its odds row', mlbRows[1].querySelectorAll('.tg-odd').map((n) => n.textContent).join(' | ') === 'CCN -1.5 +120 | O/U 9 -110/-110 | GCF +145 · CCN -170',
          mlbRows[1].querySelectorAll('.tg-odd').map((n) => n.textContent).join(' | '));
        check('and one without has none', mlbRows[0].querySelectorAll('.tg-odds').length === 0);

        // Watch chips: identical rules, including the regional verdict.
        const chips = mlbRows.map((r) => r.querySelectorAll('.tg-chip').map((c) => c.textContent));
        check('a mapped national channel still gets its tick', chips[1].includes('✓ YouTube TV'), chips[1].join());
        check('an RSN the map claims is still his', chips[1].includes('✓ CreamCity.TV (regional, yours)'), chips[1].join());
        check("another team's feed is still not his", chips[0].join() === 'regional — not yours', chips[0].join());

        // A game ESPN has not listed yet — which a day ahead is full of.
        const mlsRow = body.querySelectorAll('.tg-list')[1].querySelectorAll('.tg-game')[0];
        check('a row with no broadcasts renders zero chips', mlsRow.querySelectorAll('.tg-chip').length === 0);
        check('and no empty chip row', mlsRow.querySelectorAll('.tg-watch').length === 0);
        check('it does not say TBD, or check back, or anything', !/TBD|check back|no listing/i.test(textOf(body)));
      }

      // (5) nobody plays that day.
      {
        const { panel: pn } = await openNext({});
        check('an all-empty day says so once', /No games Fri Sep 18\./.test(textOf(pn.last.body)));
        check('and draws no headings at all', countOf(pn.last.body, 'tg-league-head') === 0);
        check('nor any rows', countOf(pn.last.body, 'tg-game') === 0);
        check('it is one line under the strip', pn.last.body.childNodes[0].childNodes.map((n) => n.childNodes.length).join() === '7,1');
      }

      // Everything ESPN returned was on another day: still "no games", not a
      // heading with nothing under it.
      {
        const { panel: pn } = await openNext({ 'baseball/mlb': [NEXT['baseball/mlb'][2]] });
        check('a league left empty BY THE FILTER gets no heading', countOf(pn.last.body, 'tg-league-head') === 0);
        check('and the sheet reads as empty', /No games Fri Sep 18\./.test(textOf(pn.last.body)));
      }

      // (6) a league whose call died is not a league with nothing on (rule 8).
      {
        const { panel: pn } = await openNext(NEXT, new Set(['soccer/esp.1']));
        check('a dead league says the feed is down', /La Liga feed unavailable\./.test(textOf(pn.last.body)));
        check('it does not get a heading', !/La Liga/.test(pn.last.body.querySelectorAll('.tg-league-head').map((n) => n.textContent).join()));
        check('the healthy leagues still render', countOf(pn.last.body, 'tg-league-head') === 2);
        check('and nobody claims "no games"', !/No games Fri Sep 18/.test(textOf(pn.last.body)));
      }
      {
        const { panel: pn } = await openNext({}, new Set(['baseball/mlb', 'soccer/usa.1', 'soccer/eng.1', 'soccer/esp.1']));
        check('every league down says so four times', pn.last.body.querySelectorAll('.tg-warn').length === 4);
        check('and never invents an empty slate', !/No games Fri Sep 18/.test(textOf(pn.last.body)));
      }

      // (7) NO CLOCK. The whole design rests on this.
      {
        const b = board(NEXT);
        const before = docListenerCount('visibilitychange');
        const pn = fakePanel();
        const rt = new El('div');
        const stop = tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, {
          id: 'today_games',
          actions: { ...pn.actions, fetchScoreboard: b.fetchScoreboard },
          live: liveFor(ALL),
        });
        stop(); // the card's own "graded … ago" stamp (B14)
        const spy = withTimers((t) => {
          tap(dayBtns(rt)[1]);
          return t;
        });
        await settle();
        check('opening a day starts no interval', spy.created === 0, `${spy.created} created`);
        check('and leaves none alive', spy.live.size === 0);
        check('it registers no visibilitychange listener', docListenerCount('visibilitychange') === before);
        check('the module contains no timer call at all', !/setInterval|setTimeout|requestAnimationFrame/.test(TG_SRC));
      }

      // The today path's band state is READ, never written: the sheet must
      // not push a day's games into the map the LIVE clock is driving.
      {
        const lv = liveFor(ALL);
        const b = board(NEXT);
        const pn = fakePanel();
        const rt = new El('div');
        const beforeSize = lv.today.leagues.size;
        const beforeMlb = lv.today.leagues.get('baseball/mlb').games.length;
        tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, {
          id: 'today_games', actions: { ...pn.actions, fetchScoreboard: b.fetchScoreboard }, live: lv,
        });
        tap(dayBtns(rt)[1]);
        await settle();
        check('the band’s league map is untouched', lv.today.leagues.size === beforeSize);
        check('and today’s slate is exactly as it was', lv.today.leagues.get('baseball/mlb').games.length === beforeMlb);
        check('the band’s own date is unchanged', lv.today.date_ct === DATE_CT);
      }

      // (8) the URL, not a helper's return value. With no fetcher in ctx the
      //     tile falls back to live/espn.js, which is the production path —
      //     so this asserts the real request line.
      {
        const urls = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (url) => {
          urls.push(String(url));
          return { ok: true, json: async () => ({ events: [] }) };
        };
        try {
          const pn = fakePanel();
          const rt = new El('div');
          tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, {
            id: 'today_games', actions: pn.actions, live: liveFor(ALL),
          });
          tap(dayBtns(rt)[1]);
          await settle();
        } finally {
          globalThis.fetch = realFetch;
        }
        check('the real fetch path is used when ctx offers none', urls.length === 4, `${urls.length} urls`);
        check(
          'every requested URL carries dates= that day with the dashes stripped',
          urls.length === 4 && urls.every((u) => /[?&]dates=20260918(&|$)/.test(u)),
          urls.join(' ')
        );
        check('and none of them asks for today', !urls.some((u) => /dates=20260917/.test(u)), urls.join(' '));
        check('nor for a shifted day', !urls.some((u) => /dates=2026091[79]/.test(u)));
        check('they go to the leagues the payload named', urls.map((u) => /sports\/([^?]+)\/scoreboard/.exec(u)[1]).join() === 'baseball/mlb,soccer/usa.1,soccer/eng.1,soccer/esp.1');
      }

      // (9) a sheet closed mid-flight must not paint into a body the shell
      //     has moved on from. The teardown is a flag, not a clearInterval.
      {
        let release;
        const held = new Promise((r) => (release = r));
        const pn = fakePanel();
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, {
          id: 'today_games',
          actions: { ...pn.actions, fetchScoreboard: () => held.then(() => []) },
          live: liveFor(ALL),
        });
        tap(dayBtns(rt)[1]);
        const body = pn.last.body;
        check('the sheet says something while it waits', /Fetching Fri Sep 18/.test(textOf(body)));
        check('a teardown is handed back', typeof pn.last.teardown === 'function');
        pn.close();
        release();
        await settle();
        check('a closed sheet is never painted into', /Fetching Fri Sep 18/.test(textOf(body)) && !/No games Fri Sep 18/.test(textOf(body)));
      }

      // (10) no panel to open: inert, never broken.
      {
        const rt = new El('div');
        let boom = null;
        try {
          tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: {}, live: liveFor(ALL) });
          tap(dayBtns(rt)[1]);
        } catch (e) { boom = e; }
        check('a day tap with no sheet never reaches the page', !boom, boom && boom.message);
      }

      // (11) hopping between days: each asked for once per opening (CW10).
      {
        const b = board(NEXT);
        const pn = fakePanel();
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: { ...pn.actions, fetchScoreboard: b.fetchScoreboard }, live: liveFor(ALL) });
        const hop = async (n) => { tap(dayBtns(pn.last.body)[n]); await settle(); };
        tap(dayBtns(rt)[0]);
        check('TODAY opens the band’s slate and fetches nothing', b.calls.length === 0 && pn.last.title === 'Today · Thu Sep 17' && countOf(pn.last.body, 'tg-game') === 7, `${pn.last.title} ${countOf(pn.last.body, 'tg-game')}`);
        check('the strip leads the sheet', pn.last.body.childNodes[0].childNodes[0].className === 'wager-days');
        await hop(1);
        check('a day on the sheet’s strip swaps it: title, selection, slate', pn.last.title === 'Fri Sep 18' && dayBtns(pn.last.body)[1].getAttribute('aria-pressed') === 'true' && countOf(pn.last.body, 'tg-game') === 4, String(countOf(pn.last.body, 'tg-game')));
        await hop(2);
        check('the next day is its own four calls', b.calls.length === 8 && b.calls.slice(4).every((c) => c.endsWith('|20260919')), b.calls.join());
        await hop(1);
        await hop(0);
        await hop(2);
        check('and hopping back asks for nothing again', b.calls.length === 8, String(b.calls.length));
        tap(dayBtns(rt)[1]);
        await settle();
        check('a new opening asks again', b.calls.length === 12, String(b.calls.length));
      }
      {
        const pn = fakePanel();
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: pn.actions });
        tap(dayBtns(rt)[0]);
        check('TODAY before the first pass says awaiting feed', /awaiting feed/.test(textOf(pn.last.body)) && !/No games/.test(textOf(pn.last.body)));
      }
    }

    // -- v1.4: college, filtered in the band (C1–C12) ------------------------
    console.log('\ntoday_games v1.4 — college leagues, filtered');
    {
      const { COLLEGE_EVT } = require('./mock-espn.js');
      const { createLiveBand } = await import('../docs/live/band.js');
      const { boardFilter } = await import('../docs/live/board-filter.js');
      const CFB = FULL_PAYLOAD.leagues.find((l) => l.slug === 'football/college-football');
      const CBB = FULL_PAYLOAD.leagues.find((l) => l.slug === 'basketball/mens-college-basketball');
      check('C1: CFB and NCAAB follow the pro leagues, in that order', FULL_PAYLOAD.leagues.slice(-2).map((l) => `${l.emoji} ${l.label}`).join('|') === '🏈 CFB|🏀 NCAAB');
      check('tg.ticketedGames is the board-filter helper, re-exported', tg.ticketedGames === (await import('../docs/live/board-filter.js')).ticketedGames);

      // The real band, on the mock slate, with a ticket on the dropped-shape game.
      const ticket = { id: 'tc', league: CBB.slug, espn_event_id: COLLEGE_EVT.cbbPinned, kick_ct: `${DATE_CT} 12:00`, market: 'ml', side: 'away', label: 'Hollow Creek ML', stake_u: 1, to_win_u: 1.2 };
      const snap = { schema: 1, tiles: { bets_live: { band: 'DAILY', status: 'ok', data: { tickets: [ticket] } }, today_games: { band: 'LIVE', status: 'ok', data: FULL_PAYLOAD } } };
      const bandFetch = async (league, _date) => (RAW.leagues[league] || []).map((e) => normalizeEvent(e, league)).filter(Boolean);
      let live = null;
      await createLiveBand((x) => (live = x), { fetchScoreboard: bandFetch, fetchSummary: async () => ({}) }).runOnce(snap);

      const calls = [];
      const cPanel = fakePanel();
      const cRoot = new El('div');
      tg.render(cRoot, { band: 'LIVE', status: 'ok', data: FULL_PAYLOAD }, {
        id: 'today_games', snapshot: snap, live,
        actions: { ...cPanel.actions, fetchSummary: (l, id) => { calls.push(`${l}|${id}`); return Promise.resolve({}); } },
      });
      const btns = tgBtns(cRoot);
      check('the leagues with games — three pro + CFB + NCAAB', tgLabels(cRoot).join('|') === 'MLB|MLS|La Liga|CFB|NCAAB', tgLabels(cRoot).join('|'));
      check('the pro chips are unchanged by the filter', btns.slice(0, 3).map(chipText).join() === '· 3,· 2,· 2', btns.slice(0, 3).map(chipText).join());
      check('C8: CFB chip is the filtered count (2 of 3)', chipText(btns[3]) === '· 2', chipText(btns[3]));
      check('C8: NCAAB chip is filtered + the ticket (3 of 4)', chipText(btns[4]) === '· 3', chipText(btns[4]));
      check('CFB wears no live dot — its only live game was filtered out', !btns[3].querySelector('.tg-dot'));
      check('NCAAB wears one — the ranked game is live', !!btns[4].querySelector('.tg-dot'));
      check('no "filtered" vocabulary anywhere on the face', !/filter/i.test(textOf(cRoot)));

      // CFB sheet: the rank prefix.
      tap(btns[3]);
      const names = (body) => body.querySelectorAll('.tg-matchup').map((m) => { const sp = m.querySelectorAll('span'); return sp[sp.length - 1].textContent; });
      const cfbNames = names(cPanel.last.body);
      check('C6: a ranked side wears #n, an unranked one does not', cfbNames.includes('#12 Quarry St @ Bluffton'), cfbNames.join(' | '));
      check('C6: an unranked conference game reads as before', cfbNames.includes('Tamarack Tech @ Prairie'), cfbNames.join(' | '));
      check('the dropped mid-major is not in the sheet', !cfbNames.some((n) => /Marshland/.test(n)));
      check('the score text is unchanged — no # in the status', !cPanel.last.body.querySelectorAll('.tg-status').some((n) => /#/.test(n.textContent)));
      // 🏈 fold: one summary fetch for the final.
      const cfbRows = cPanel.last.body.querySelectorAll('.tg-game');
      const finIdx = cfbNames.indexOf('Tamarack Tech @ Prairie');
      tap(cfbRows[finIdx]);
      check('🏈 fold still makes one fetchSummary call', calls.length === 1 && calls[0] === `${CFB.slug}|${COLLEGE_EVT.cfbConf}`, calls.join());
      check('🏈 fold keeps the R header on its line score', cPanel.last.body.querySelectorAll('.tg-ls-innings').map((r) => { const c = r.querySelectorAll('.tg-ls-cell'); return c[c.length - 1].textContent; }).join() === 'R');

      // NCAAB sheet: both ranked, the pin, the 🏀 fold.
      calls.length = 0;
      tap(btns[4]);
      const body = cPanel.last.body;
      const cbbNames = names(body);
      check('C6: both ranks on the row — "#9 Alder @ #3 Copperline"', cbbNames.includes('#9 Alder @ #3 Copperline'), cbbNames.join(' | '));
      const pinned = body.querySelectorAll('.tg-matchup').find((m) => /Hollow Creek/.test(m.textContent));
      check('C5: the pinned-but-dropped game is on the sheet', !!pinned);
      check('…and wears tg-ticket', !!pinned && !!pinned.querySelector('.tg-ticket') && pinned.querySelector('.tg-ticket').getAttribute('title') === 'Hollow Creek ML');
      check('the dropped unpinned game is not', !cbbNames.some((n) => /Gully/.test(n)));
      const cbbRows = body.querySelectorAll('.tg-game');
      const liveIdx = cbbNames.indexOf('#9 Alder @ #3 Copperline');
      const pinIdx = cbbNames.findIndex((n) => /Hollow Creek/.test(n));
      tap(cbbRows[liveIdx]);
      tap(cbbRows[pinIdx]);
      check('🏀 fold renders the line score (.tg-ls*)', countOf(body, 'tg-ls') === 2 && countOf(body, 'tg-ls-row') === 6);
      check('🏀 fold makes zero fetchSummary calls, live or final', calls.length === 0, calls.join());
      check('🏀 fold draws no story block', countOf(body, 'tg-story') === 0);
      const heads = body.querySelectorAll('.tg-ls-innings').map((r) => r.querySelectorAll('.tg-ls-cell').map((c) => c.textContent).join(','));
      check('🏀 halves 1,2 and a T total', heads.includes(',1,2,T'), heads.join(' / '));
      check('🏀 an overtime column reads OT', heads.includes(',1,2,OT,T'), heads.join(' / '));
      const ls = tg.lineScore(normalizeEvent(RAW.leagues[CBB.slug][3], CBB.slug));
      check('lineScore: totals off the score, OT runs off linescores', ls.away.total === 71 && ls.away.runs.join() === '30,32,9' && ls.totalHead === 'T');
      check('lineScore: NBA regulation is four quarters', tg.lineScore({ league: 'basketball/nba', away: { linescores: [1, 2, 3, 4, 5, 6] }, home: { linescores: [1, 1, 1, 1, 1, 1] } }).innings.join() === '1,2,3,4,OT,2OT');
      check('lineScore: baseball keeps R and numbered innings', tg.lineScore(normalizeEvent(RAW.leagues['baseball/mlb'][1], 'baseball/mlb')).totalHead === 'R');

      // #n only when rank is 1–25.
      const rankRow = (awayRank, homeRank) => {
        const pn = fakePanel();
        const rt = new El('div');
        const g = { id: '1', league: CBB.slug, state: 'pre', startDate: null, away: { short: 'Away', abbr: 'AW', rank: awayRank }, home: { short: 'Home', abbr: 'HM', rank: homeRank }, broadcasts: [] };
        tg.render(rt, { band: 'LIVE', status: 'ok', data: { leagues: [CBB], date_ct: DATE_CT } }, { id: 'today_games', actions: pn.actions, live: { today: { date_ct: DATE_CT, leagues: new Map([[CBB.slug, { games: [g], ok: true }]]) } } });
        tap(tgBtns(rt)[0]);
        return pn.last.body.querySelector('.tg-matchup').textContent;
      };
      check('#n prefix: 1 and 25 print', rankRow(1, 25) === '#1 Away @ #25 Home', rankRow(1, 25));
      check('#n prefix: null, 0, 26, 99, a string print nothing', rankRow(null, 0) === 'Away @ Home' && rankRow(26, 99) === 'Away @ Home' && rankRow('7', undefined) === 'Away @ Home');

      // A slate that filters to nothing is a league with nothing on.
      {
        const mid = RAW.leagues[CBB.slug].filter((e) => [COLLEGE_EVT.cbbDrop].includes(e.id));
        let lv = null;
        await createLiveBand((x) => (lv = x), { fetchScoreboard: async (league) => (league === CBB.slug ? mid : []).map((e) => normalizeEvent(e, league)), fetchSummary: async () => ({}) })
          .runOnce({ tiles: { today_games: { data: { leagues: [CBB], date_ct: DATE_CT } } } });
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: { leagues: [CBB], date_ct: DATE_CT } }, { id: 'today_games', actions: fakePanel().actions, live: lv });
        check('C8: a slate that filters to nothing draws no chip', tgBtns(rt).length === 0 && /No games today\./.test(textOf(rt)));
      }

      // A day ahead gets the same filter (C4/C8).
      {
        const pn = fakePanel();
        const rt = new El('div');
        tg.render(rt, { band: 'LIVE', status: 'ok', data: { ...FULL_PAYLOAD, leagues: [CBB] } }, {
          id: 'today_games', live,
          actions: { ...pn.actions, fetchScoreboard: async (league) => (RAW.days['20260918'][league] || []).map((e) => normalizeEvent(e, league)) },
        });
        tap(dayBtns(rt)[1]);
        await new Promise((r) => setTimeout(r, 0));
        const tn = names(pn.last.body);
        check('A day ahead: the ranked game is kept with its #n', tn.join('|') === 'Fenwater Tech @ #3 Copperline', tn.join('|'));
        check('A day ahead: the mid-major game is dropped', !tn.some((n) => /Gully/.test(n)));
      }
      {
        // …and a ticket on that day's dropped game keeps it there too.
        const pn = fakePanel();
        const rt = new El('div');
        const tSnap = { tiles: { bets_live: { data: { tickets: [{ id: 'x', label: 'Gully ML', espn_event_id: COLLEGE_EVT.cbbNextDrop }] } } } };
        tg.render(rt, { band: 'LIVE', status: 'ok', data: { ...FULL_PAYLOAD, leagues: [CBB] } }, {
          id: 'today_games', live, snapshot: tSnap,
          actions: { ...pn.actions, fetchScoreboard: async (league) => (RAW.days['20260918'][league] || []).map((e) => normalizeEvent(e, league)) },
        });
        tap(dayBtns(rt)[1]);
        await new Promise((r) => setTimeout(r, 0));
        check('A day ahead: a ticketed game the filter would drop is kept, with 🎟️', names(pn.last.body).length === 2 && countOf(pn.last.body, 'tg-ticket') === 1);
      }

      // The pro rows are byte-identical: unfiltered leagues pass through boardFilter untouched.
      const mlbRaw = RAW.leagues['baseball/mlb'].map((e) => normalizeEvent(e, 'baseball/mlb'));
      check('a league with no filter keeps every game through boardFilter', boardFilter(mlbRaw, undefined, new Set()).length === mlbRaw.length);

      // Source scans.
      const strip = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs', ...f.split('/')), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const BF = strip('live/board-filter.js');
      check('board-filter.js is pure: no fetch, no DOM, no Date, no storage', !/fetch\(|document\.|new Date|Date\.parse|localStorage|innerHTML/.test(BF));
      const TG = strip('tiles/today_games.js');
      check('today_games.js still constructs no Date and sets no innerHTML', !/new Date\(/.test(TG) && !/innerHTML/.test(TG));
      check('today_games.js no longer defines ticketedGames itself', !/function ticketedGames/.test(TG));
      const SW = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
      check('the SW precaches live/board-filter.js', /live\/board-filter\.js/.test(SW));
    }

    // -- watchChips directly (G4), for the cases a row cannot reach ----------
    console.log('\ntoday_games — watch chips, case by case');
    {
      const game = (broadcasts, home = 'CCN', away = 'LKL') => ({
        home: { abbr: home }, away: { abbr: away }, broadcasts,
      });
      const chips = (bc, map = payload.watch_map, locals = payload.local_teams, slug = 'baseball/mlb') =>
        tg.watchChips(game(bc), map, locals, slug).map((c) => `${c.kind}:${c.text}`);

      check(
        'a local team\u2019s own feed that the map has NOT claimed is printed plainly',
        chips([{ name: 'Nine Sports', market: 'Home' }]).join() === 'raw:Nine Sports',
        chips([{ name: 'Nine Sports', market: 'Home' }]).join()
      );
      check(
        'the local-team check ignores abbreviation casing',
        chips([{ name: 'Nine Sports', market: 'Home' }], payload.watch_map, { 'baseball/mlb': ['ccn'] }).join() === 'raw:Nine Sports'
      );
      check(
        'a league with no local_teams entry treats every market feed as somebody else\u2019s',
        chips([{ name: 'Nine Sports', market: 'Home' }], payload.watch_map, {}).join() === 'regional:regional \u2014 not yours'
      );
      check(
        'two other-market feeds collapse into one regional chip',
        chips([{ name: 'A Sports', market: 'Home' }, { name: 'B Sports', market: 'Away' }], payload.watch_map, {}).length === 1
      );
      check(
        'a National market is never called regional, mapped or not',
        chips([{ name: 'Unknown Channel', market: 'National' }]).join() === 'raw:Unknown Channel'
      );
      check('a blank name is dropped rather than rendered empty', chips([{ name: '   ', market: 'National' }]).length === 0);
      check('a game with no broadcasts key at all yields no chips', tg.watchChips({}, {}, {}, 'x').length === 0);
      check('a null watch_map does not throw', tg.watchChips(game([{ name: 'FS1', market: 'National' }]), null, null, 'x').length === 1);
      check(
        'a watch_map value that is not a string is treated as unmapped',
        chips([{ name: 'FS1', market: 'National' }], { FS1: null }).join() === 'raw:FS1'
      );
      check('and the mapping is exact, not fuzzy', chips([{ name: 'fs1', market: 'National' }]).join() === 'raw:fs1');
    }

    // -- no sheet to open ----------------------------------------------------
    const inert = new El('div');
    let threw = null;
    try {
      tg.render(inert, { band: 'LIVE', status: 'ok', data: payload }, { id: 'today_games', actions: {}, live: liveFor(ALL) });
      tap(tgBtns(inert)[0]);
    } catch (e) { threw = e; }
    check('a tap with no panel action never reaches the page', !threw, threw && threw.message);
  }

  // calendar, reminders, local_events and dinner are one tile (v1.68.0, v1.72.0): tools/test-calendar.js.

  // -- wss_tape: the Crew Tape ----------------------------------------------
  //
  // The tile is a glance and a log at once: the chips have to agree with the
  // rows, the rows have to stay in the engine's order, and the five-row
  // budget has to hand everything it cut to the button. The accents are the
  // other half of the glance — one colour per actor, the same on the chip and
  // on every row that actor touched — so those are asserted as a relationship
  // rather than against a fixed palette slot.
  console.log('\nwss_tape — the Crew Tape');
  const tape = await import('../docs/tiles/wss_tape.js'); // data-only since v1.78.0: the WSS card's section (WH9)
  const tapeTap = (btn) => btn.listeners.click[0]({ stopPropagation() {} });
  const tapeRows = (node) => node.querySelectorAll('.tape-row');
  const tapeChips = (node) => node.querySelectorAll('.tape-chip');
  const tapeMore = (node) => node.querySelector('.tape-more');
  const accentOf = (node) => [...node.classList.set].find((c) => /^tape-a\d$/.test(c));
  // Every part but the first opens with its own separator dot (the dot wraps
  // with the part it introduces), so a part's text is read without it.
  const bare = (node) => node.textContent.replace(/^\u00b7/, '');

  if (tape) {
    // Invented crew, invented customers, invented serials (rule 1).
    const item = (time_ct, actor, extra = {}) => ({
      ts: daysAgoIso(0),
      time_ct,
      actor,
      action: 'ticket_update',
      kind: 'ticket',
      id: 'S1104',
      unit: null,
      who: 'Mock Chemical Co.',
      summary: 'stage IN-PROGRESS → NEEDS-QUOTE',
      evt: 'mk1a2b',
      ...extra,
    });
    const tapeTile = (data, status = 'ok', error = null) => ({ band: 'DAILY', status, error, data });

    // Twelve items, newest first, three actors — the shape the engine emits.
    const TIMES = ['15:42', '15:05', '14:57', '13:30', '12:41', '11:27', '10:58', '10:12', '09:44', '09:03', '08:16', '07:52'];
    const ACTORS = ['Rae', 'Kit', 'Rae', 'Odis', 'Kit', 'Rae', 'Odis', 'Kit', 'Rae', 'Odis', 'Kit', 'Rae'];
    const day = {
      title: 'Crew Tape',
      date: ymd(0),
      count: 12,
      by_actor: [{ name: 'Rae', n: 5 }, { name: 'Kit', n: 4 }, { name: 'Odis', n: 3 }],
      items: TIMES.map((t, i) => item(t, ACTORS[i], { id: `S11${String(i).padStart(2, '0')}` })),
      yesterday: { date: ymd(-1), count: 9, by_actor: [{ name: 'Rae', n: 4 }, { name: 'Kit', n: 3 }, { name: 'Mission Control', n: 2 }] },
      last_fleet_run_ct: '16:38',
      source: 'test',
    };

    const panel = fakePanel();
    const board = new El('div');
    tape.tapeFace(board, tapeTile(day), { id: 'wss_gm', actions: panel.actions });

    // -- the glance ----------------------------------------------------------
    check('one chip per actor, in the payload’s order', tapeChips(board).map((c) => c.querySelector('.tape-chip-name').textContent).join('|') === 'Rae|Kit|Odis', tapeChips(board).map((c) => c.textContent).join('|'));
    check('each chip carries that actor’s count', tapeChips(board).map((c) => c.querySelector('.tape-chip-n').textContent).join() === '5,4,3', tapeChips(board).map((c) => c.textContent).join());
    check('and reads as "name n"', tapeChips(board)[0].textContent === 'Rae 5', tapeChips(board)[0].textContent);

    // -- the five-row budget -------------------------------------------------
    check('five rows reach the board', tapeRows(board).length === 5, String(tapeRows(board).length));
    check('newest first, untouched', tapeRows(board).map((r) => r.querySelector('.tape-time').textContent).join() === TIMES.slice(0, 5).join(), tapeRows(board).map((r) => r.querySelector('.tape-time').textContent).join());
    check('the rest is behind one button', !!tapeMore(board));
    check('which counts every row it is hiding', tapeMore(board).textContent === '+7 MORE ›', tapeMore(board).textContent);

    // -- a row reads time · actor · id who · summary -------------------------
    const r0 = tapeRows(board)[0];
    check('a row reads time · actor · id who · summary', /15:42.*·.*Rae.*·.*S1100.*Mock Chemical Co\..*·.*NEEDS-QUOTE/.test(r0.textContent), r0.textContent);
    check('the clock string is printed verbatim', r0.querySelector('.tape-time').textContent === '15:42');

    // -- accents: one per actor, chip and row agree --------------------------
    const chipAccent = (name) => accentOf(tapeChips(board).find((c) => c.querySelector('.tape-chip-name').textContent === name));
    const rowAccents = tapeRows(board).map((r) => ({ actor: bare(r.querySelector('.tape-actor')), accent: accentOf(r.querySelector('.tape-actor')) }));
    check('every actor wears an accent', rowAccents.every((r) => !!r.accent) && tapeChips(board).every((c) => !!accentOf(c)));
    check('a row wears the same accent as its chip', rowAccents.every((r) => r.accent === chipAccent(r.actor)), JSON.stringify(rowAccents));
    check('two different actors are not the same colour by accident', new Set(['Rae', 'Kit', 'Odis'].map(chipAccent)).size === 3, ['Rae', 'Kit', 'Odis'].map(chipAccent).join());
    // The accent is a pure hash, so it must survive a second render unchanged.
    const again = new El('div');
    tape.tapeFace(again, tapeTile(day), { id: 'wss_gm', actions: {} });
    check('and the same name lands on the same accent every render', accentOf(again.querySelectorAll('.tape-chip')[0]) === chipAccent('Rae'));

    // -- the head's note ------------------------------------------------------
    check('the head says how fresh the tape is', tape.tapeAsOf(day) === 'as of 16:38 CT', tape.tapeAsOf(day));
    check('with no run time it says nothing', tape.tapeAsOf({ ...day, last_fleet_run_ct: null }) === '' && tape.tapeAsOf(null) === '');

    // -- the sheet -----------------------------------------------------------
    tapeTap(tapeMore(board));
    check('the button opens the shared sheet', panel.calls.length === 1);
    check('titled Crew Tape', panel.last.title === 'Crew Tape');
    const sheet = panel.last.body;
    check('the sheet holds the whole day, not just the remainder', tapeRows(sheet).length === 12, String(tapeRows(sheet).length));
    check('in the same order', tapeRows(sheet).map((r) => r.querySelector('.tape-time').textContent).join() === TIMES.join());
    check('with the same chips at the top of it', tapeChips(sheet).map((c) => c.textContent).join('|') === 'Rae 5|Kit 4|Odis 3', tapeChips(sheet).map((c) => c.textContent).join('|'));
    check('and how fresh it is at the foot', sheet.querySelector('.tape-asof').textContent === 'as of 16:38 CT');
    check('the board is unchanged by opening it', tapeRows(board).length === 5);

    // A day that fits needs no way into a sheet that would hold the same rows.
    const short = new El('div');
    tape.tapeFace(short, tapeTile({ ...day, count: 3, items: day.items.slice(0, 3) }), { id: 'wss_gm', actions: {} });
    check('a day that fits offers no button', !tapeMore(short) && tapeRows(short).length === 3);
    // Exactly five is still a day that fits.
    const five = new El('div');
    tape.tapeFace(five, tapeTile({ ...day, count: 5, items: day.items.slice(0, 5) }), { id: 'wss_gm', actions: {} });
    check('and neither does a day of exactly five', !tapeMore(five) && tapeRows(five).length === 5);

    // -- what a row does with a missing part ---------------------------------
    console.log('\nwss_tape — ragged rows');
    const ragged = new El('div');
    tape.tapeFace(ragged, tapeTile({
      ...day,
      count: 5,
      items: [
        item('14:57', 'Rae', { id: 'S1042', who: '', summary: 'stage IN-PROGRESS → CLOSED' }),
        item('13:30', 'Odis', { id: 'S1008', unit: '112900', who: 'Fictional Foods' }),
        item('12:41', 'Mission Control', { kind: 'lead', id: 'L1077', who: 'Nowhere Logistics', summary: 'opened NEW' }),
        item('11:27', '', { id: 'S1101', who: 'Invented Plating' }),
        item('', 'Kit', { id: '', who: '', summary: 'reserve set for the week' }),
      ],
    }), { id: 'wss_gm', actions: {} });
    const rr = tapeRows(ragged);
    check('a closed ticket renders its id alone', countOf(rr[0], 'tape-who') === 0 && rr[0].querySelector('.tape-id').textContent === 'S1042');
    check('and prints no empty slot where the customer was', bare(rr[0].querySelector('.tape-what')) === 'S1042', bare(rr[0].querySelector('.tape-what')));
    check('a ticket that names a serial wears it as a mono suffix', rr[1].querySelector('.tape-unit').textContent === '112900');
    check('after the id, before the customer', /S1008.*112900.*Fictional Foods/.test(rr[1].textContent), rr[1].textContent);
    check('a serial-less row grows no unit suffix', countOf(rr[0], 'tape-unit') === 0 && countOf(rr[2], 'tape-unit') === 0);
    check('the intake bot is an actor like any other', bare(rr[2].querySelector('.tape-actor')) === 'Mission Control' && !!accentOf(rr[2].querySelector('.tape-actor')));
    check('an actorless row prints no leading separator', !/^\s*·/.test(rr[3].textContent), rr[3].textContent);
    check('and a row with neither an id nor a customer still renders', countOf(rr[4], 'tape-what') === 0 && /reserve set for the week/.test(rr[4].textContent), rr[4].textContent);
    // An item with nothing to say is a timestamp on a blank line, not an event.
    const hollow = new El('div');
    tape.tapeFace(hollow, tapeTile({ ...day, count: 2, items: [item('09:00', 'Kit', { id: '', summary: '' }), item('08:00', 'Rae')] }), { id: 'wss_gm', actions: {} });
    check('an item with neither an id nor a summary is dropped', tapeRows(hollow).length === 1);

    // The engine caps a summary at 140 characters; the board cannot recover if
    // it ever does not, so the module holds the same line.
    const long = new El('div');
    tape.tapeFace(long, tapeTile({ ...day, count: 1, items: [item('09:00', 'Kit', { summary: 'x'.repeat(400) })] }), { id: 'wss_gm', actions: {} });
    check('a runaway summary is clipped rather than left to push the board', long.querySelector('.tape-summary').textContent.length <= 141, String(long.querySelector('.tape-summary').textContent.length));
    check('and says it was clipped', /…$/.test(long.querySelector('.tape-summary').textContent));

    // -- a quiet day ---------------------------------------------------------
    console.log('\nwss_tape — a quiet day');
    const quiet = new El('div');
    tape.tapeFace(quiet, tapeTile({ title: 'Crew Tape', date: ymd(0), count: 0, by_actor: [], items: [], yesterday: day.yesterday, last_fleet_run_ct: '06:10' }), { id: 'wss_gm', actions: {} });
    check('an empty day says so plainly', /quiet so far/.test(textOf(quiet)));
    check('and lays out no rows', tapeRows(quiet).length === 0 && !tapeMore(quiet));
    check('with one muted line of yesterday', quiet.querySelector('.tape-yesterday').textContent === 'yesterday: 9 · Rae 4 · Kit 3 · Mission Control 2', quiet.querySelector('.tape-yesterday').textContent);
    {
      const qs = new El('div');
      tape.tapeSheet(tapeTile({ count: 0, items: [], yesterday: day.yesterday })).build(qs);
      check('its sheet says the same', /quiet so far/.test(textOf(qs)) && countOf(qs, 'tape-yesterday') === 1);
    }

    for (const [label, yesterday] of [['a quiet yesterday too', { date: ymd(-1), count: 0, by_actor: [] }], ['no yesterday at all', undefined], ['a yesterday of junk', { count: 'lots' }]]) {
      const alone = new El('div');
      tape.tapeFace(alone, tapeTile({ count: 0, items: [], yesterday }), { id: 'wss_gm', actions: {} });
      check(`${label} leaves "quiet so far" standing alone`, /quiet so far/.test(textOf(alone)) && countOf(alone, 'tape-yesterday') === 0, textOf(alone));
    }
    // A count the parser got wrong must not out-vote the items themselves.
    const counted = new El('div');
    tape.tapeFace(counted, tapeTile({ ...day, count: 0 }), { id: 'wss_gm', actions: {} });
    check('a wrong count never hides rows the payload does carry', tapeRows(counted).length === 5 && !/quiet so far/.test(textOf(counted)));
    const uncounted = new El('div');
    tape.tapeFace(uncounted, tapeTile({ count: 12, items: [], yesterday: day.yesterday }), { id: 'wss_gm', actions: {} });
    check('and a count with no items still reads as quiet', /quiet so far/.test(textOf(uncounted)));

    // -- stale vs error ------------------------------------------------------
    console.log('\nwss_tape — stale vs error');
    const stale = new El('div');
    tape.tapeFace(stale, tapeTile(day, 'stale', 'the 16:38 run half-finished'), { id: 'wss_gm', actions: {} });
    check('a stale tape still renders its rows', tapeRows(stale).length === 5);
    check('with a small warning mark beside them', countOf(stale, 'tape-warn') === 1);
    check('whose tooltip is the reason', stale.querySelector('.tape-warn').getAttribute('title') === 'the 16:38 run half-finished');
    const stale2 = new El('div');
    tape.tapeFace(stale2, tapeTile(day, 'stale', null), { id: 'wss_gm', actions: {} });
    check('and with no reason given, the mark still explains itself', !!stale2.querySelector('.tape-warn').getAttribute('title'));

    // An errored or missing tape is the card's to say (WH10): tools/test-wss-gm.js.

    // -- rule 9: the payload is allowed to grow ------------------------------
    const grown = new El('div');
    tape.tapeFace(grown, tapeTile({
      ...day,
      count: 1,
      items: [{ ...item('14:57', 'Rae'), shift: 'second', applied_by_run: 'run-2026-09-17-1638' }],
      window: { from: ymd(0) },
      schema_note: 'v2 someday',
    }), { id: 'wss_gm', actions: {} });
    check('an unknown key on the payload changes nothing', tapeRows(grown).length === 1 && !/v2 someday/.test(textOf(grown)));
    check('and an unknown key on an item changes nothing', !/second|run-2026/.test(textOf(grown)), textOf(grown));

    // -- no sheet to open ----------------------------------------------------
    const inertTape = new El('div');
    let tapeThrew = null;
    try {
      tape.tapeFace(inertTape, tapeTile(day), { id: 'wss_gm', actions: {} });
      tapeTap(tapeMore(inertTape));
    } catch (e) { tapeThrew = e; }
    check('a tap with no panel action never reaches the page', !tapeThrew, tapeThrew && tapeThrew.message);

    // -- T7: nothing is remembered ------------------------------------------
    // A day's tape is not a backlog: no badges, no "new since opened", and no
    // storage to hold either. Comments stripped first — the header SAYS "no
    // localStorage", and a header saying so is the opposite of a violation.
    const TAPE_SRC = fs
      .readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'wss_tape.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    check('the module never touches localStorage', !/localStorage/.test(TAPE_SRC));
    check('and ships no badge or "new since opened" mark', !/new-mark|badge/.test(TAPE_SRC));
    check('and never parses a date string it was handed', !/new Date/.test(TAPE_SRC));
  }

  // -- bets_live: the marquee board -----------------------------------------
  //
  // v1.6.0's two load-bearing claims are that the header is the sum of the
  // rows (B5) and that a locked pill never regresses (B3, in test-graders).
  // The first is asserted here by adding up what the DOM actually prints,
  // rather than by calling the same function the tile called.
  console.log('\nbets_live — the header, the form line and the board');
  const bets = mods.get('bets_live');
  const betsTile = (data, status = 'ok') => ({ band: 'DAILY', updated_at: '2026-09-18T21:00:00.000Z', status, error: null, data });
  const statOf = (root, label) =>
    root.querySelectorAll('.stat').find((s) => s.querySelector('.stat-label').textContent === label);
  const statValue = (root, label) => statOf(root, label).querySelector('.stat-value').textContent;
  const unitsCells = (root) => root.querySelectorAll('.ticket-units').map((n) => n.textContent);

  /** What a printed figure contributes to the lean: unsigned figures do not. */
  const contribution = (text) => {
    const m = String(text).match(/^([+−])(\d+(?:\.\d+)?)u$/);
    if (!m) return 0;
    return (m[1] === '+' ? 1 : -1) * Number(m[2]);
  };

  const gameIn = (over = {}) => ({ state: 'in', dead: false, detail: 'Q3 4:12', period: 3, clock: '4:12', home: { abbr: 'FIS', score: 17 }, away: { abbr: 'HKS', score: 20 }, ...over });
  const gamePost = (over = {}) => gameIn({ state: 'post', detail: 'Final', ...over });
  const gamePre = (over = {}) => gameIn({ state: 'pre', detail: '', home: { abbr: 'FIS', score: 0 }, away: { abbr: 'HKS', score: 0 }, ...over });

  const tkt = (over = {}) => ({
    id: 'bt-1',
    league: 'football/nfl',
    espn_event_id: 'ev-live',
    game: 'Harbor Kestrels at Foundry Ironsides',
    kick_ct: '2026-09-18 15:25',
    market: 'spread',
    side: 'away',
    line: -3.5,
    player: null,
    label: 'Kestrels -3.5',
    stake_u: 0.5,
    price: 125,
    class: 'core',
    sport: '🏈',
    to_win_u: 0.62,
    ...over,
  });

  const FORM = {
    window_days: 7,
    since: '2026-09-12',
    record: '14-9',
    wins: 14,
    losses: 9,
    net_u: 4.71,
    win_pct: 61,
    streak: 'W5',
    last: [
      { r: 'W', u: 1.23, d: '2026-09-17', s: '⚽', label: 'Cross Harbor ML' },
      { r: 'L', u: -0.5, d: '2026-09-17', s: '🏈', label: 'Sentinels +3' },
      { r: 'W', u: 0.48, d: '2026-09-16', s: '⚾', label: 'Drays -1.5' },
      { r: 'W', u: 0.91, d: '2026-09-16', s: '🏈', label: 'Kestrels over 24.5' },
      { r: 'W', u: 0.64, d: '2026-09-15', s: '🏀', label: 'Foremen -6.5' },
      { r: 'L', u: -1.0, d: '2026-09-15', s: '⚽', label: 'Riverbend ML' },
      { r: 'W', u: 0.45, d: '2026-09-14', s: '⚾', label: 'Under 8.5' },
      { r: 'W', u: 0.71, d: '2026-09-13', s: '⚽', label: 'BTTS' },
      { r: 'L', u: -0.75, d: '2026-09-13', s: '🏈', label: 'Vasquez anytime TD' },
      { r: 'W', u: 1.35, d: '2026-09-12', s: '🏀', label: 'Current ML' },
    ],
  };

  if (bets) {
    // -- B5: the header is the sum of the rows -------------------------------
    //
    // A deliberately mixed board: a cover, a bust, a push, a game still to
    // come, a finished win, and one ticket the Bookie could not price.
    const MIXED = [
      tkt({ id: 'm-lead', to_win_u: 0.62, stake_u: 0.5 }),
      tkt({ id: 'm-trail', to_win_u: 0.95, stake_u: 1.0 }),
      tkt({ id: 'm-push', to_win_u: 0.48, stake_u: 0.5 }),
      tkt({ id: 'm-pre', espn_event_id: 'ev-pre', to_win_u: 1.35, stake_u: 1.0, kick_ct: '2026-09-18 19:15' }),
      tkt({ id: 'm-win', espn_event_id: 'ev-post', to_win_u: 1.82, stake_u: 2.0 }),
      tkt({ id: 'm-lose', espn_event_id: 'ev-post', to_win_u: 0.42, stake_u: 0.75 }),
      tkt({ id: 'm-nopdice', to_win_u: null, price: null, stake_u: 0.25 }),
    ];
    const MIXED_GRADES = new Map([
      ['m-lead', { state: 'lead', label: 'COVERING', why: 'by 3' }],
      ['m-trail', { state: 'trail', label: 'TRAILING', why: 'short by 1' }],
      ['m-push', { state: 'push', label: 'PUSH', why: 'on the number' }],
      ['m-pre', { state: 'pre', label: 'PRE', why: 'not started' }],
      ['m-win', { state: 'win', label: 'WIN', why: 'final' }],
      ['m-lose', { state: 'lose', label: 'LOSS', why: 'final' }],
      ['m-nopdice', { state: 'lead', label: 'COVERING', why: 'by 3' }],
    ]);
    const MIXED_GAMES = new Map([
      ['ev-live', gameIn()],
      ['ev-pre', gamePre()],
      ['ev-post', gamePost()],
    ]);

    const mixedRoot = new El('div');
    bets.render(mixedRoot, betsTile({ net_u: 4.5, open_u: 6, record: '11-9-1', tickets: MIXED, form: FORM }), {
      id: 'bets_live',
      actions: {},
      live: { grades: MIXED_GRADES, games: MIXED_GAMES, fetched_at: '2026-09-18T21:05:00.000Z', error: null },
    });

    const cells = unitsCells(mixedRoot);
    check('every ticket prints a units figure', cells.length === MIXED.length, cells.join('|'));
    const summed = cells.reduce((n, t) => n + contribution(t), 0);
    // +0.62 − 1.00 + 0 + 0 + 1.82 − 0.75 + 0 = +0.69
    check('the rows add up to what the header says (B5)', statValue(mixedRoot, 'lean now') === `+${summed.toFixed(2)}u`, `${statValue(mixedRoot, 'lean now')} vs ${summed}`);
    check('and that is the arithmetic, not just agreement', Math.abs(summed - 0.69) < 1e-9, String(summed));
    {
      // H2-20: through the real grader. 2–1 after extra time would have paid.
      const { gradeTicket } = await import('../docs/live/graders.js');
      const soccer = { league: 'soccer/usa.1', market: 'ml', side: 'home', line: null, stake_u: 1, to_win_u: 1.5 };
      const match = (period) => ({ id: `p${period}`, league: 'soccer/usa.1', state: 'post', dead: false, detail: 'FT', period, clock: '', home: { abbr: 'HRK', score: 2, linescores: [] }, away: { abbr: 'FND', score: 1, linescores: [] } });
      const board = (period) => {
        const t = tkt({ ...soccer, id: 'aet', espn_event_id: `p${period}` });
        const root = new El('div');
        bets.render(root, betsTile({ net_u: 0, open_u: 1, record: '0-0', tickets: [t] }), { id: 'bets_live', actions: {}, live: { grades: new Map([['aet', gradeTicket(t, match(period))]]), games: new Map([[`p${period}`, match(period)]]), fetched_at: '2026-09-18T21:05:00.000Z', error: null } });
        return root;
      };
      const aet = board(4);
      check('H2-20: after extra time the ticket says why and adds nothing to lean now', /settles on 90 minutes/.test(textOf(aet)) && statValue(aet, 'lean now') === '0.00u' && statValue(aet, 'closed') === '0.00u', `${statValue(aet, 'lean now')} ${statValue(aet, 'closed')}`);
      check('  the same score at 90 minutes is the win it was', statValue(board(2), 'lean now') === '+1.50u');
    }
    check('closed counts the finished games only', statValue(mixedRoot, 'closed') === '+1.07u', statValue(mixedRoot, 'closed'));
    check('the score is net units, signed (L11)', statValue(mixedRoot, 'net') === '+4.5u', statValue(mixedRoot, 'net'));
    check('and wears no colour (B9)', statOf(mixedRoot, 'net').className === 'stat');
    const evenRoot = new El('div');
    bets.render(evenRoot, betsTile({ net_u: 0, open_u: 0, record: '0-0', tickets: [] }), { id: 'bets_live', actions: {} });
    check('a score of zero reads "even", not "+0.0u"', statValue(evenRoot, 'net') === 'even', statValue(evenRoot, 'net'));
    const downRoot = new El('div');
    bets.render(downRoot, betsTile({ net_u: -2.14, open_u: 0, record: '0-1', tickets: [] }), { id: 'bets_live', actions: {} });
    check('a score below even carries a real minus and still no colour', statValue(downRoot, 'net') === '\u22122.1u' && statOf(downRoot, 'net').className === 'stat', statValue(downRoot, 'net'));
    check('no "bankroll" stat survives the 100u retirement', !statOf(mixedRoot, 'bankroll'));
    check('nothing on the tile editorialises about it', !/slow down|drawdown|careful/i.test(textOf(mixedRoot)));

    // -- B4: the figure per state -------------------------------------------
    // Rows are in BOARD order, not array order: the live card comes first
    // (B7), so the two finished tickets are last.
    check('a covering ticket shows what it returns, signed up', cells[0] === '+0.62u', cells[0]);
    check('a trailing ticket shows the stake at risk, signed down', cells[1] === '−1.00u', cells[1]);
    check('a push is exactly nothing', cells[2] === '0.00u', cells[2]);
    check('an unpriced ticket shows the stake even while leading (B4)', cells[3] === '0.25u', cells[3]);
    check('and therefore leans nowhere', contribution(cells[3]) === 0);
    check('a ticket yet to start shows its plain stake', cells[4] === '1.00u', cells[4]);
    check('a won ticket shows the return', cells[5] === '+1.82u', cells[5]);
    check('a lost ticket shows the stake', cells[6] === '−0.75u', cells[6]);
    const tones = mixedRoot.querySelectorAll('.ticket-units').map((n) => n.className);
    check('the winning side is green', tones[0].includes('ticket-units-good') && tones[5].includes('ticket-units-good'));
    check('the losing side is red', tones[1].includes('ticket-units-bad') && tones[6].includes('ticket-units-bad'));
    check('the undecided are neither', tones[2].includes('ticket-units-flat') && tones[4].includes('ticket-units-idle'));
    check('the stake and price line survives beside it', /0\.5u @ \+125/.test(textOf(mixedRoot)));
    check('and an unpriced ticket says so rather than printing undefined', / @ —/.test(textOf(mixedRoot)));
    check('no "undefined" anywhere on the board', !/undefined/.test(textOf(mixedRoot)));
    check('no "NaN" either', !/NaN/.test(textOf(mixedRoot)));
    check('the footer still says lean, not settlement', /This is a lean, not a settlement\./.test(textOf(mixedRoot)));
    check('and never says settled', !/settled/i.test(textOf(mixedRoot)));

    // -- B1/B6: the form line ------------------------------------------------
    console.log('\nbets_live — 7-day form (B1, B6)');
    const formEl = mixedRoot.querySelector('.bets-form');
    check('the form line is drawn', !!formEl);
    check('it reads window, record, net and rate', formEl.querySelector('.form-summary').textContent === '7d 14-9  ·  +4.71u  ·  61%', formEl.querySelector('.form-summary').textContent);
    check('the streak chip names the streak', formEl.querySelector('.form-streak').textContent.includes('W5'));
    check('a winning streak is hot', formEl.querySelector('.form-streak').className.includes('form-streak-hot'));
    check('and carries its glyph', /🔥/.test(formEl.textContent));
    const dots = mixedRoot.querySelectorAll('.form-dot');
    check('ten dots, one per settled ticket', dots.length === 10);
    check('newest first, in the engine\'s order', dots.map((d) => (d.className.includes('form-dot-w') ? 'W' : 'L')).join('') === 'WLWWWLWWLW', dots.map((d) => (d.className.includes('form-dot-w') ? 'W' : 'L')).join(''));
    check('each dot carries its own row in the tooltip', dots[0].getAttribute('title') === '2026-09-17 ⚽ Cross Harbor ML +1.23u', dots[0].getAttribute('title'));
    check('a loss reads as a loss', dots[1].getAttribute('title') === '2026-09-17 🏈 Sentinels +3 −0.50u', dots[1].getAttribute('title'));
    check('and says which it was to a screen reader', /^won —/.test(dots[0].getAttribute('aria-label')) && /^lost —/.test(dots[1].getAttribute('aria-label')));
    check('the date is printed verbatim, never reformatted (rule 7)', /2026-09-17/.test(dots[0].getAttribute('title')));

    const coldRoot = new El('div');
    bets.render(coldRoot, betsTile({ tickets: [], form: { ...FORM, streak: 'L3', net_u: -2.5, record: '4-9', win_pct: 31 } }), { id: 'bets_live', actions: {} });
    check('a losing streak is cold', coldRoot.querySelector('.form-streak').className.includes('form-streak-cold'));
    check('and carries the other glyph', /🧊/.test(textOf(coldRoot)) && /L3/.test(textOf(coldRoot)));
    check('a negative week is signed down', /−2.50u/.test(textOf(coldRoot)), textOf(coldRoot));

    for (const [label, form] of [['null', null], ['missing', undefined], ['a string', 'good week'], ['an array', []]]) {
      const noForm = new El('div');
      bets.render(noForm, betsTile({ tickets: [], form }), { id: 'bets_live', actions: {} });
      check(`form ${label} hides the whole line rather than showing zeros`, countOf(noForm, 'bets-form') === 0);
    }
    const partial = new El('div');
    bets.render(partial, betsTile({ tickets: [], form: { record: '3-1', last: [{ r: 'W', u: 1 }] } }), { id: 'bets_live', actions: {} });
    check('a form with no window still prints its record', /3-1/.test(textOf(partial)) && !/undefined/.test(textOf(partial)));
    check('and no streak chip it was not given', countOf(partial, 'form-streak') === 0);
    const oddStreak = new El('div');
    bets.render(oddStreak, betsTile({ tickets: [], form: { ...FORM, streak: 'S3' } }), { id: 'bets_live', actions: {} });
    check('a streak spelling this file cannot colour gets no chip', countOf(oddStreak, 'form-streak') === 0);
    const longForm = new El('div');
    bets.render(longForm, betsTile({ tickets: [], form: { ...FORM, last: [...FORM.last, ...FORM.last] } }), { id: 'bets_live', actions: {} });
    check('never more than ten dots, whatever the engine sends', countOf(longForm, 'form-dot') === 10);

    // -- B10: the last card --------------------------------------------------
    //
    // The morning report in one line. The record deliberately disagrees with
    // the tickets underneath it (4-1 over three rows): the page prints the
    // engine's numbers and adds nothing up, so a tile that recounted would
    // print 1-1 here and fail.
    console.log('\nbets_live — the last card (B10)');
    const LAST_CARD = {
      date: '2026-09-24',
      record: '4-1',
      net_u: 3.58,
      tickets: [
        { s: '🏈', game: 'Kestrels @ Ironsides', final: 'HKS 35-14 FIS', label: 'HKS +4.5', stake_u: 1.0, r: 'W', u: 1.04 },
        { s: '⚾', game: 'Drays @ Current', final: 'DRY 2-5 CUR', label: 'Drays ML', stake_u: 0.5, r: 'L', u: -0.5 },
        { s: '⚽', game: 'Rovers v Riverbend', final: 'postponed', label: 'Rovers ML', stake_u: 0.75, r: 'VOID', u: 0 },
        { s: '🏀', game: 'Foremen @ Sentinels', final: 'FOR 101-98 SEN', label: 'Foremen +3', stake_u: 0.5, r: 'PUSH', u: 0 },
        { s: '🏈', game: 'Kestrels @ Ironsides', final: '', label: 'Vasquez anytime TD', stake_u: 0.25, r: 'NO ACTION' },
      ],
    };
    const lcRoot = new El('div');
    bets.render(lcRoot, betsTile({ tickets: [], form: { ...FORM, last_card: LAST_CARD } }), { id: 'bets_live', actions: {} });
    const lcEl = lcRoot.querySelector('.bets-lastcard');
    check('the last card line is drawn', !!lcEl);
    const lcToggle = lcEl && lcEl.querySelector('.lastcard-toggle');
    check(
      'it reads date as weekday + M/D, the engine\'s record and its signed net',
      lcToggle && lcToggle.textContent === 'Last card  ·  Thu 9/24  ·  4-1  ·  +3.58u',
      lcToggle && lcToggle.textContent
    );
    check('it sits under the form line', (() => {
      const kids = lcRoot.childNodes.map((n) => n.className);
      return kids.indexOf('bets-lastcard') === kids.indexOf('bets-form') + 1;
    })());
    check('a winning card\'s net is green', lcEl.querySelector('.lastcard-net').className.includes('lastcard-net-good'));
    const lcList = lcEl.querySelector('.lastcard-tickets');
    check('collapsed by default', lcList.className.includes('hidden') && lcToggle.getAttribute('aria-expanded') === 'false');
    lcToggle.listeners.click[0]({ stopPropagation() {} });
    check('a tap opens it in place', !lcList.className.includes('hidden') && lcToggle.getAttribute('aria-expanded') === 'true');
    lcToggle.listeners.click[0]({ stopPropagation() {} });
    check('a second tap folds it again', lcList.className.includes('hidden') && lcToggle.getAttribute('aria-expanded') === 'false');

    const lcRows = lcList.querySelectorAll('.lastcard-row');
    check('one row per ticket, voids and no-action included', lcRows.length === LAST_CARD.tickets.length, String(lcRows.length));
    check(
      'in card order as given',
      lcRows.map((r) => r.querySelector('.lastcard-label').textContent).join('|') === LAST_CARD.tickets.map((t) => t.label).join('|')
    );
    const printedU = lcRows.map((r) => r.querySelector('.lastcard-units').textContent);
    const payloadU = LAST_CARD.tickets.map((t) => (t.u === undefined ? '0.00u' : t.u === 0 ? '0.00u' : `${t.u > 0 ? '+' : '−'}${Math.abs(t.u).toFixed(2)}u`));
    check('the units printed are the payload\'s, row for row', printedU.join('|') === payloadU.join('|'), printedU.join('|'));
    check('a row carries sport, label and final', /🏈/.test(lcRows[0].textContent) && lcRows[0].querySelector('.lastcard-final').textContent === 'HKS 35-14 FIS');
    check('the final is muted', lcRows[0].querySelector('.lastcard-final').className === 'lastcard-final');
    check('a W row is green', lcRows[0].querySelector('.lastcard-units').className.includes('lastcard-units-good'));
    check('an L row is red', lcRows[1].querySelector('.lastcard-units').className.includes('lastcard-units-bad'));
    const voidRow = lcRows[2];
    check('a VOID row renders muted', voidRow.className.includes('lastcard-flat') && voidRow.querySelector('.lastcard-units').className.includes('lastcard-units-flat'));
    check('and wears no win or loss colour', !/lastcard-(units-)?(good|bad)/.test(voidRow.className + ' ' + voidRow.querySelector('.lastcard-units').className));
    check('a VOID row reads 0.00u', voidRow.querySelector('.lastcard-units').textContent === '0.00u');
    check('a PUSH row is muted too', lcRows[3].className.includes('lastcard-flat'));
    check('NO ACTION with no units still reads 0.00u, muted', lcRows[4].className.includes('lastcard-flat') && lcRows[4].querySelector('.lastcard-units').textContent === '0.00u');
    check('a row with no final prints no empty final', lcRows[4].querySelectorAll('.lastcard-final').length === 0);

    const lcLosing = new El('div');
    bets.render(lcLosing, betsTile({ tickets: [], form: { ...FORM, last_card: { ...LAST_CARD, record: '1-4', net_u: -2.75 } } }), { id: 'bets_live', actions: {} });
    const lcLosingNet = lcLosing.querySelector('.lastcard-net');
    check('a losing card\'s net is red and signed', lcLosingNet.className.includes('lastcard-net-bad') && /−2\.75u/.test(lcLosingNet.textContent), lcLosingNet.textContent);

    for (const [label, form] of [
      ['last_card null', { ...FORM, last_card: null }],
      ['last_card missing (an older engine)', { ...FORM }],
      ['last_card an array', { ...FORM, last_card: [] }],
      ['form null', null],
    ]) {
      const noCard = new El('div');
      bets.render(noCard, betsTile({ tickets: [], form }), { id: 'bets_live', actions: {} });
      check(`${label} hides the line entirely`, countOf(noCard, 'bets-lastcard') === 0 && !/Last card/.test(textOf(noCard)));
    }

    // -- B2/B7: the game cards ----------------------------------------------
    console.log('\nbets_live — sport, and live-first order (B2, B7)');
    const ORDER = [
      tkt({ id: 'o-post', espn_event_id: 'ev-post', game: 'POST GAME', kick_ct: '2026-09-18 12:00' }),
      tkt({ id: 'o-late', espn_event_id: 'ev-late', game: 'LATE GAME', kick_ct: '2026-09-18 7:30 PM', sport: '🏀' }),
      tkt({ id: 'o-early', espn_event_id: 'ev-early', game: 'EARLY GAME', kick_ct: '2026-09-18 11:00 AM', sport: '⚾' }),
      tkt({ id: 'o-live', espn_event_id: 'ev-live', game: 'LIVE GAME', kick_ct: '2026-09-18 15:25' }),
      tkt({ id: 'o-dead', espn_event_id: 'ev-dead', game: 'DEAD GAME', kick_ct: '2026-09-18 09:00' }),
    ];
    const orderRoot = new El('div');
    bets.render(orderRoot, betsTile({ tickets: ORDER }), {
      id: 'bets_live',
      actions: {},
      live: {
        grades: new Map(ORDER.map((t) => [t.id, { state: 'pre', label: 'PRE', why: 'not started' }])),
        games: new Map([
          ['ev-post', gamePost()],
          ['ev-late', gamePre()],
          ['ev-early', gamePre()],
          ['ev-live', gameIn()],
          ['ev-dead', { ...gamePre(), dead: true, detail: 'Postponed' }],
        ]),
        fetched_at: null,
        error: null,
      },
    });
    const cardTitles = orderRoot.querySelectorAll('.game-title').map((t) => t.textContent);
    check(
      'in-play first, then upcoming by kick, then decided',
      cardTitles.map((t) => t.replace(/[^A-Z ]/g, '').trim()).join('|') === 'LIVE GAME|EARLY GAME|LATE GAME|POST GAME|DEAD GAME',
      cardTitles.join('|')
    );
    check('a 7:30 PM kick sorts after an 11:00 AM one', cardTitles[1].includes('EARLY') && cardTitles[2].includes('LATE'));
    check('the sport rides in front of the matchup', cardTitles[0].startsWith('🏈'), cardTitles[0]);
    check('each card wears its own sport', orderRoot.querySelectorAll('.game-sport').map((s) => s.textContent).join('') === '🏈⚾🏀🏈🏈', orderRoot.querySelectorAll('.game-sport').map((s) => s.textContent).join(''));
    const noSport = new El('div');
    bets.render(noSport, betsTile({ tickets: [tkt({ sport: undefined })] }), { id: 'bets_live', actions: {} });
    check('a ticket with no sport simply has none', countOf(noSport, 'game-sport') === 0 && /Harbor Kestrels/.test(textOf(noSport)));

    // Tickets under one card keep the log's order.
    const grouped = new El('div');
    bets.render(grouped, betsTile({ tickets: [tkt({ id: 'g1', label: 'FIRST' }), tkt({ id: 'g2', label: 'SECOND' }), tkt({ id: 'g3', label: 'THIRD' })] }), { id: 'bets_live', actions: {} });
    check('one card per game, not one per ticket', countOf(grouped, 'game') === 1);
    check('and its tickets keep snapshot order', grouped.querySelectorAll('.ticket-label').map((n) => n.textContent).join('|') === 'FIRST|SECOND|THIRD');

    // -- RC10: the receipt check ---------------------------------------------
    // The engine's string, verbatim, in the module's warning tone, on a single
    // ticket only. Every id, game and count here is invented.
    console.log('\nbets_live — the receipt check (RC10)');
    const receiptsOf = (root) => root.querySelectorAll('.ticket-receipt');
    const RECEIPT_TICKETS = [
      tkt({ id: 'rc-short', label: 'SHORT', receipt: { ok: false, text: 'src-5 stamped, 3 counted' } }),
      tkt({ id: 'rc-none', label: 'NONE', receipt: { ok: false, text: 'no tally' } }),
      tkt({ id: 'rc-pass', label: 'PASS' }),
    ];
    for (const live of [null, { grades: new Map(RECEIPT_TICKETS.map((t) => [t.id, { state: 'lead', label: 'LEADING', why: 'up 3' }])), games: new Map([['ev-live', gameIn()]]), fetched_at: null, error: null }]) {
      const rcRoot = new El('div');
      bets.render(rcRoot, betsTile({ tickets: RECEIPT_TICKETS }), { id: 'bets_live', actions: {}, live });
      const lines = receiptsOf(rcRoot);
      const when = live ? 'graded' : 'ungraded';
      check(`${when}: a failing ticket prints the engine's string`, lines.length === 2 && lines[0].textContent === '⚠ receipt: src-5 stamped, 3 counted', lines.map((n) => n.textContent).join(' | '));
      check(`${when}: \`no tally\` prints as given`, lines[1] && lines[1].textContent === '⚠ receipt: no tally');
      check(`${when}: in the module's warning tone`, lines.every((n) => n.classList.contains('warn-text')));
      const rows = rcRoot.querySelectorAll('.ticket');
      check(`${when}: the passing ticket draws no line`, rows.length === 3 && receiptsOf(rows[2]).length === 0 && receiptsOf(rows[0]).length === 1);
    }
    const HOSTILE_RECEIPTS = [undefined, null, true, 'src-5 stamped, 3 counted', ['no tally'], {}, { ok: true, text: 'no tally' }, { ok: 'false', text: 'no tally' },
      { ok: 0, text: 'no tally' }, { ok: false }, { ok: false, text: null }, { ok: false, text: 5 }, { ok: false, text: { a: 1 } }, { ok: false, text: '' }];
    for (const receipt of HOSTILE_RECEIPTS) {
      const hRoot = new El('div');
      let threw = null;
      try { bets.render(hRoot, betsTile({ tickets: [tkt({ id: 'rc-h', receipt })] }), { id: 'bets_live', actions: {} }); } catch (e) { threw = e; }
      check(`receipt ${JSON.stringify(receipt)} draws nothing and throws nothing`, !threw && receiptsOf(hRoot).length === 0 && countOf(hRoot, 'ticket') === 1, threw && threw.message);
    }
    const rcVerbatim = new El('div');
    bets.render(rcVerbatim, betsTile({ tickets: [tkt({ id: 'rc-v', receipt: { ok: false, text: '<b>src-9</b> stamped, 0 counted' } })] }), { id: 'bets_live', actions: {} });
    check('the text is text, never markup (rule 10)', receiptsOf(rcVerbatim)[0].textContent === '⚠ receipt: <b>src-9</b> stamped, 0 counted' && receiptsOf(rcVerbatim)[0].childNodes.length === 0);
    const rcParlay = new El('div');
    bets.render(rcParlay, betsTile({ tickets: [tkt({
      id: 'rc-parlay', market: 'parlay', game: '2-leg parlay · 3.1x', label: 'Okafor 50+ rush yds + Reyes 5+ rec', price: '3.1x', payout_x: 3.1, to_win_u: 2.1,
      receipt: { ok: false, text: 'src-5 stamped, 3 counted' },
      legs: [{ label: 'Okafor 50+ rush yds', market: 'player_rush_yds', player: 'Okafor', side: 'over', line: 49.5 }, { label: 'Reyes 5+ rec', market: 'player_rec', player: 'Reyes', side: 'over', line: 4.5 }],
      games: [{ game: 'HKS @ FIS', league: 'football/nfl', espn_event_id: 'ev-live', home: 'FIS', away: 'HKS', kick_ct: '2026-09-18 15:25' }],
    })] }), { id: 'bets_live', actions: {} });
    check('a parlay carrying a stray `receipt` draws nothing', countOf(rcParlay, 'game-parlay') === 1 && receiptsOf(rcParlay).length === 0 && !/receipt/.test(textOf(rcParlay)));
    {
      const src = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'bets_live.js'), 'utf8');
      check('the module composes no receipt wording of its own (RC10)', !/stamped|\d counted|no tally|src-\d|src-\$\{/.test(src));
    }

    // -- B8: the state-flip pulse -------------------------------------------
    console.log('\nbets_live — the state-flip pulse (B8)');
    const pulseTicket = tkt({ id: 'pulse-1' });
    const pass = (state) => {
      const root = new El('div');
      bets.render(root, betsTile({ tickets: [pulseTicket] }), {
        id: 'bets_live',
        actions: {},
        live: { grades: new Map([['pulse-1', { state, label: state.toUpperCase(), why: 'x' }]]), games: new Map([['ev-live', gameIn()]]), fetched_at: null, error: null },
      });
      return root.querySelector('.ticket').className;
    };
    check('the first sight of a ticket never flashes', !/flip-/.test(pass('lead')));
    check('the same state again does not flash either', !/flip-/.test(pass('lead')));
    check('a move toward the money glows green', /flip-up/.test(pass('win')));
    check('and only for one render', !/flip-/.test(pass('win')));
    check('a move away from it glows red', /flip-down/.test(pass('trail')));
    check('a further slide still glows red', /flip-down/.test(pass('lose')));
    const sideways = (() => {
      const root = new El('div');
      bets.render(root, betsTile({ tickets: [tkt({ id: 'pulse-2' })] }), { id: 'bets_live', actions: {}, live: { grades: new Map([['pulse-2', { state: 'pre', label: 'PRE', why: '' }]]), games: new Map(), fetched_at: null, error: null } });
      const second = new El('div');
      bets.render(second, betsTile({ tickets: [tkt({ id: 'pulse-2' })] }), { id: 'bets_live', actions: {}, live: { grades: new Map([['pulse-2', { state: 'push', label: 'PUSH', why: '' }]]), games: new Map(), fetched_at: null, error: null } });
      return second.querySelector('.ticket').className;
    })();
    check('pre to push is not a direction, so no glow', !/flip-/.test(sideways), sideways);
    // Losing the band and getting it back must not read as a state change.
    const forget = (() => {
      const root = new El('div');
      bets.render(root, betsTile({ tickets: [tkt({ id: 'pulse-3' })] }), { id: 'bets_live', actions: {}, live: { grades: new Map([['pulse-3', { state: 'lead', label: 'COVERING', why: '' }]]), games: new Map(), fetched_at: null, error: null } });
      const ungraded = new El('div');
      bets.render(ungraded, betsTile({ tickets: [tkt({ id: 'pulse-3' })] }), { id: 'bets_live', actions: {} });
      const back = new El('div');
      bets.render(back, betsTile({ tickets: [tkt({ id: 'pulse-3' })] }), { id: 'bets_live', actions: {}, live: { grades: new Map([['pulse-3', { state: 'win', label: 'WIN', why: '' }]]), games: new Map(), fetched_at: null, error: null } });
      return back.querySelector('.ticket').className;
    })();
    check('a grade arriving after an ungraded pass is not a flip', !/flip-/.test(forget), forget);
    const BETS_SRC = fs
      .readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'bets_live.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    check('the pulse is remembered in memory only, never stored', !/localStorage|sessionStorage/.test(BETS_SRC));

    // -- degradation ---------------------------------------------------------
    console.log('\nbets_live — no band, no tickets');
    const bare = new El('div');
    bets.render(bare, betsTile({ net_u: 4.5, open_u: 6, record: '11-9-1', tickets: [tkt({ id: 'bare-1' })] }), { id: 'bets_live', actions: {} });
    check('with no grader running, lean now is a dash', statValue(bare, 'lean now') === '—');
    check('and closed is too', statValue(bare, 'closed') === '—');
    check('the row says it is not graded yet', /not graded yet/.test(textOf(bare)));
    check('and still shows the stake', unitsCells(bare)[0] === '0.50u');
    const allPre = new El('div');
    bets.render(allPre, betsTile({ tickets: [tkt({ id: 'pre-only' })] }), {
      id: 'bets_live',
      actions: {},
      live: { grades: new Map([['pre-only', { state: 'pre', label: 'PRE', why: 'not started' }]]), games: new Map(), fetched_at: null, error: null },
    });
    check('a graded board that leans nowhere says 0.00u, not a dash', statValue(allPre, 'lean now') === '0.00u');
    // H-35: +0.1 + 0.2 − 0.3 is 5.6e-17 in floats. Both sums round to the cent before the sign and tone are read.
    {
      const noise = [
        tkt({ id: 'fz-1', espn_event_id: 'fz-g1', to_win_u: 0.1, stake_u: 0.1 }),
        tkt({ id: 'fz-2', espn_event_id: 'fz-g2', to_win_u: 0.2, stake_u: 0.2 }),
        tkt({ id: 'fz-3', espn_event_id: 'fz-g3', to_win_u: 0.3, stake_u: 0.3 }),
      ];
      const fin = (id) => [id, { id, state: 'post', home: { abbr: 'H', score: 1 }, away: { abbr: 'A', score: 0 }, period: 4, clock: '0:00', detail: 'Final' }];
      const zero = new El('div');
      bets.render(zero, betsTile({ tickets: noise }), {
        id: 'bets_live',
        actions: {},
        live: {
          grades: new Map([['fz-1', { state: 'win', label: 'WIN', why: '' }], ['fz-2', { state: 'win', label: 'WIN', why: '' }], ['fz-3', { state: 'lose', label: 'LOSS', why: '' }]]),
          games: new Map([fin('fz-g1'), fin('fz-g2'), fin('fz-g3')]),
          fetched_at: null,
          error: null,
        },
      });
      check('float noise in lean now prints a flat 0.00u (H-35)', statValue(zero, 'lean now') === '0.00u', statValue(zero, 'lean now'));
      check('and wears no tone', !/\b(good|bad)\b/.test(statOf(zero, 'lean now').className), statOf(zero, 'lean now').className);
      check('closed too: 0.00u, no tone', statValue(zero, 'closed') === '0.00u' && !/\b(good|bad)\b/.test(statOf(zero, 'closed').className), `${statValue(zero, 'closed')} ${statOf(zero, 'closed').className}`);
    }
    const none = new El('div');
    bets.render(none, betsTile({ tickets: [] }), { id: 'bets_live', actions: {} });
    check('an empty board says so', /No open tickets/.test(textOf(none)));
    check('and still carries its header', countOf(none, 'bets-stats') === 1);
    const downed = new El('div');
    bets.render(downed, betsTile({ tickets: [tkt({ id: 'down-1' })] }), { id: 'bets_live', actions: {}, live: { grades: new Map(), games: new Map(), fetched_at: null, error: 'espn http 503' } });
    check('a dead feed says so without blanking the board', /feed unavailable/.test(textOf(downed)) && countOf(downed, 'ticket') === 1);

    // -- B11–B13: the cover bar ----------------------------------------------
    //
    // One ticket per market at each state it can reach, on one live football
    // game at Q3 4:12 — (2 + (1 − 252/900)) / 4 = 0.68 played, so the track
    // is 32.0% of the row. Every grade carries the margin the grader would.
    // None of these tickets carries `p0`, so none is priced by the lean: since
    // B29 an unpriced single keeps its pill's tone over the notch alone (the
    // per-sport margin scale is retired), and locks and binaries are as before.
    console.log('\nbets_live — the cover bar (B11, B12, B13, B29)');
    const COVER_GAME = gameIn({ league: 'football/nfl', period: 3, clock: '4:12' });
    const CASES = [
      // id, market, state, margin, expected {tone, side, fill}
      ['sp-lead', 'spread', 'lead', 7, { tone: 'good', side: null }],
      ['sp-trail', 'spread', 'trail', -3.5, { tone: 'bad', side: null }],
      ['sp-big', 'spread', 'lead', 30, { tone: 'good', side: null }],
      ['sp-win', 'spread', 'win', 0.5, { tone: 'good', side: 'right', fill: '50.0%' }],
      ['sp-lose', 'spread', 'lose', -0.5, { tone: 'bad', side: 'left', fill: '50.0%' }],
      ['h1-lead', 'spread_1h', 'lead', 3.5, { tone: 'good', side: null }],
      ['ml-lead', 'ml', 'lead', 14, { tone: 'good', side: null }],
      ['ml-trail', 'ml', 'trail', -7, { tone: 'bad', side: null }],
      ['ov-trail', 'total_over', 'trail', -7, { tone: 'bad', side: null }],
      ['ov-win', 'total_over', 'win', 1.5, { tone: 'good', side: 'right', fill: '50.0%' }],
      ['un-lead', 'total_under', 'lead', 3.5, { tone: 'good', side: null }],
      ['un-lose', 'total_under', 'lose', -0.5, { tone: 'bad', side: 'left', fill: '50.0%' }],
      ['un-level', 'total_under', 'lead', 0, { tone: 'good', side: null }],
      ['td-trail', 'anytime_td', 'trail', null, { tone: 'bad', side: 'full', fill: '100.0%' }],
      ['td-win', 'anytime_td', 'win', null, { tone: 'good', side: 'full', fill: '100.0%' }],
      ['td-lose', 'anytime_td', 'lose', null, { tone: 'bad', side: 'full', fill: '100.0%' }],
      ['bt-trail', 'btts', 'trail', null, { tone: 'bad', side: 'full', fill: '100.0%' }],
      ['bt-win', 'btts', 'win', null, { tone: 'good', side: 'full', fill: '100.0%' }],
      ['sp-pre', 'spread', 'pre', null, { tone: 'muted', side: null }],
      ['sp-push', 'spread', 'push', 0, { tone: 'muted', side: null }],
      ['ml-even', 'ml', 'even', 0, { tone: 'muted', side: null }],
      ['sp-dead', 'spread', 'dead', null, { tone: 'muted', side: null }],
      ['ag-na', 'anytime_goal', 'unsupported', null, { tone: 'muted', side: null }],
    ];
    const coverTickets = CASES.map(([id, market]) => tkt({ id, market, player: /anytime/.test(market) ? 'D. Vasquez' : null }));
    const coverGrades = new Map(CASES.map(([id, , state, margin]) => [id, { state, label: state.toUpperCase(), why: 'w', margin }]));
    const coverRoot = new El('div');
    bets.render(coverRoot, betsTile({ tickets: coverTickets }), {
      id: 'bets_live',
      actions: {},
      live: { grades: coverGrades, games: new Map([['ev-live', COVER_GAME]]), fetched_at: null, error: null },
    });
    const rowsById = new Map(coverRoot.querySelectorAll('.ticket').map((row, i) => [coverTickets[i].id, row]));
    check('every row carries exactly one bar', coverRoot.querySelectorAll('.ticket').every((r) => countOf(r, 'cover-bar') === 1) && countOf(coverRoot, 'ticket') === CASES.length);
    check('the bar is the LAST thing in the row, under label/why/pill/units', coverRoot.querySelectorAll('.ticket').every((r) => r.childNodes[r.childNodes.length - 1].classList.contains('cover-bar')));
    check('every bar is aria-hidden', coverRoot.querySelectorAll('.cover-bar').every((b) => b.getAttribute('aria-hidden') === 'true'));
    check('and has no text of its own', coverRoot.querySelectorAll('.cover-bar').every((b) => b.textContent === ''));
    check('every bar has its centre notch', coverRoot.querySelectorAll('.cover-bar').every((b) => countOf(b, 'cover-notch') === 1));
    for (const [id, market, state, margin, want] of CASES) {
      const row = rowsById.get(id);
      const bar = row.querySelector('.cover-bar');
      const fill = bar.querySelector('.cover-fill');
      const tag = `${market} ${state} ${margin}`;
      check(`${tag}: tone ${want.tone}`, bar.classList.contains(`cover-${want.tone}`), bar.className);
      if (want.side === null) {
        check(`${tag}: no fill`, fill === null, fill && fill.className);
      } else {
        check(`${tag}: fill ${want.side} at ${want.fill}`, !!fill && fill.classList.contains(`cover-fill-${want.side}`) && fill.getAttribute('style') === `width:${want.fill}`, fill && `${fill.className} ${fill.getAttribute('style')}`);
      }
    }
    check('the track drains with the game: 32.0% left at Q3 4:12', coverRoot.querySelectorAll('.cover-track').every((t) => t.getAttribute('style') === 'width:32.0%'), coverRoot.querySelector('.cover-track').getAttribute('style'));

    // Tone follows the pill, never the number: a state the margin disagrees
    // with still wears the state's colour.
    const { coverBar } = bets;
    check('coverBar is exported for the tests', typeof coverBar === 'function');
    const ct = (market, state, margin, game = COVER_GAME, league = 'football/nfl') => coverBar(tkt({ market, league }), { state, margin }, game);
    check('a locked win on a tiny margin is FULL green', ct('spread', 'win', 0.5).fill === 0.5 && ct('spread', 'win', 0.5).tone === 'good' && ct('spread', 'win', 0.5).side === 'right');
    check('a locked loss on a tiny margin is FULL red', ct('total_under', 'lose', -0.5).fill === 0.5 && ct('total_under', 'lose', -0.5).tone === 'bad');
    check('tone is the pill\'s: an unpriced lead with an odd negative margin is still good', ct('spread', 'lead', -2).tone === 'good' && ct('spread', 'lead', -2).side === null);
    check('no fill when the margin is 0, whatever the state', ct('total_over', 'trail', 0).side === null && ct('total_under', 'lead', 0).fill === 0);
    check('B29: no per-sport margin scale survives — an unpriced single never fills', ['baseball/mlb', 'hockey/nhl', 'soccer/eng.1', 'basketball/nba', 'cricket/ipl'].every((lg) => ct('ml', 'lead', 3, { state: 'in', period: 2, clock: '10:00' }, lg).fill === 0));
    check('B29: COVER_SCALE and DEFAULT_SCALE are gone from the module', !/COVER_SCALE|DEFAULT_SCALE/.test(BETS_SRC));
    check('track: pre is full', ct('spread', 'pre', null, gamePre()).track === 1);
    check('track: no game matched is full', ct('spread', 'lead', 3, null).track === 1);
    check('track: an unknowable clock leaves it full', ct('spread', 'lead', 3, gameIn({ league: 'football/nfl', clock: 'Halftime' })).track === 1);
    check('track: post is gone', ct('spread', 'win', 3, gamePost({ league: 'football/nfl' })).track === 0);
    check('track: mid-game tracks gameProgress', Math.abs(ct('spread', 'lead', 3, gameIn({ league: 'football/nfl', period: 2, clock: '0:00' })).track - 0.5) < 1e-9);
    const postRoot = new El('div');
    bets.render(postRoot, betsTile({ tickets: [tkt({ id: 'post-bar', espn_event_id: 'ev-post' })] }), {
      id: 'bets_live', actions: {},
      live: { grades: new Map([['post-bar', { state: 'win', label: 'WIN', why: 'w', margin: 3 }]]), games: new Map([['ev-post', gamePost({ league: 'football/nfl' })]]), fetched_at: null, error: null },
    });
    check('at post the drained track is not drawn at all', countOf(postRoot, 'cover-track') === 0 && countOf(postRoot, 'cover-notch') === 1);
    const preRoot = new El('div');
    bets.render(preRoot, betsTile({ tickets: [tkt({ id: 'pre-bar', espn_event_id: 'ev-pre' })] }), {
      id: 'bets_live', actions: {},
      live: { grades: new Map([['pre-bar', { state: 'pre', label: 'PRE', why: 'not started', margin: null }]]), games: new Map([['ev-pre', gamePre({ league: 'football/nfl' })]]), fetched_at: null, error: null },
    });
    check('pre: notch only, muted, full track', countOf(preRoot, 'cover-fill') === 0 && countOf(preRoot, 'cover-muted') === 1 && preRoot.querySelector('.cover-track').getAttribute('style') === 'width:100.0%');
    check('an ungraded board still draws a muted bar', bare.querySelectorAll('.cover-bar').length === 1 && countOf(bare, 'cover-muted') === 1 && countOf(bare, 'cover-fill') === 0);
    // The bar is a picture, never a number: the B5 sum still reconciles.
    check('the cover bar adds no figure — lean-now still sums the rows', statValue(mixedRoot, 'lean now') === '+0.69u');

    // Colour discipline: only the tile's existing good / bad / muted.
    const CSS_ALL = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');
    const coverCss = CSS_ALL.slice(CSS_ALL.indexOf('/* B11–B13'), CSS_ALL.indexOf('/* B14 — the live pulse'));
    const pulseCss = CSS_ALL.slice(CSS_ALL.indexOf('/* B14 — the live pulse'));
    const tokensIn = (css) => [...new Set((css.match(/var\(--[a-z0-9-]+\)/g) || []))];
    const ALLOWED = new Set(['var(--good)', 'var(--bad)', 'var(--line-soft)', 'var(--text-dim)', 'var(--text-faint)']);
    check('the cover bar stylesheet block was found', coverCss.length > 100 && pulseCss.length > 50);
    check('the bar reaches for no colour token but good / bad / muted', tokensIn(coverCss + pulseCss).every((t) => ALLOWED.has(t)), tokensIn(coverCss + pulseCss).join(' '));
    check('and names no colour literal', !/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i.test(coverCss + pulseCss));
    const SRC_NC = BETS_SRC;
    check('the module picks no colour token itself', !/var\(--/.test(SRC_NC));
    const barCls = (SRC_NC.match(/cls: `cover-[^`]*`/g) || []);
    check('every bar class is cover-${tone} or cover-fill-${side} — no third palette', barCls.length === 2 && barCls.every((c) => /\$\{b\.(tone|side)\}/.test(c)), barCls.join(' | '));

    // -- B15: what is still not on this tile --------------------------------
    console.log('\nbets_live — B15 guard');
    check('no ESPN win probability anywhere', !/winProbability|win_prob|predictor|probability/i.test(SRC_NC));
    check('no pace or drawdown language', !/\bpace\b|drawdown|on track|projected/i.test(SRC_NC));
    check('the net stat still wears no tone', /stat\('net', netUnits\(data\.net_u\)\)/.test(SRC_NC));

    // -- B14: the live pulse -------------------------------------------------
    console.log('\nbets_live — the live pulse (B14)');
    const realNow = Date.now;
    try {
      Date.now = () => Date.parse('2026-09-28T20:00:12.000Z');
      withTimers((spy) => {
        const liveAt = (over = {}) => ({ grades: new Map(), games: new Map(), fetched_at: '2026-09-28T20:00:00.000Z', error: null, ...over });
        const a = new El('div');
        const teardownA = bets.render(a, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {}, live: liveAt() });
        const stampA = a.querySelector('.bets-graded');
        check('the stamp reads graded 12s ago from fetched_at', stampA && stampA.textContent === 'graded 12s ago', stampA && stampA.textContent);
        check('it sits in the header, straight after the stats', a.childNodes[0].classList.contains('bets-stats') && a.childNodes[1] === stampA);
        check('one interval, at 5 s', spy.live.size === 1 && [...spy.live][0].ms === 5000);
        Date.now = () => Date.parse('2026-09-28T20:00:17.000Z');
        spy.beat();
        check('the beat repaints the same node', stampA.textContent === 'graded 17s ago', stampA.textContent);
        Date.now = () => Date.parse('2026-09-28T20:02:05.000Z');
        spy.beat();
        check('past a minute it counts minutes', stampA.textContent === 'graded 2m ago', stampA.textContent);
        check('render hands the shell its teardown', typeof teardownA === 'function');

        const b = new El('div');
        bets.render(b, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {}, live: liveAt() });
        check('a second render leaves exactly one interval, never two', spy.live.size === 1 && spy.peak === 1, `live ${spy.live.size}, peak ${spy.peak}`);
        teardownA();
        check('the teardown stops it', spy.live.size === 0);
        teardownA();
        check('and is safe to call twice', spy.live.size === 0);

        const c = new El('div');
        bets.render(c, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {}, live: liveAt({ error: 'feed unavailable' }) });
        const stampC = c.querySelector('.bets-graded');
        check('the band\'s own error string wins over the age', stampC && stampC.textContent === 'feed unavailable', stampC && stampC.textContent);
        check('and an error stamp starts no clock', spy.live.size === 0);
        const c2 = new El('div');
        bets.render(c2, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {}, live: liveAt({ error: 'espn http 503' }) });
        check('whatever that string is', c2.querySelector('.bets-graded').textContent === 'espn http 503');

        const d = new El('div');
        bets.render(d, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {}, live: liveAt({ fetched_at: null }) });
        check('no fetched_at renders nothing at all', countOf(d, 'bets-graded') === 0 && spy.live.size === 0);
        const e = new El('div');
        bets.render(e, betsTile({ tickets: [tkt({ id: 'p-1' })] }), { id: 'bets_live', actions: {} });
        check('no band renders nothing at all', countOf(e, 'bets-graded') === 0 && spy.live.size === 0);
        const f = new El('div');
        const teardownF = bets.render(f, betsTile({ tickets: [] }), { id: 'bets_live', actions: {}, live: liveAt() });
        check('an empty board still stamps, and still hands back its teardown', countOf(f, 'bets-graded') === 1 && typeof teardownF === 'function');
        teardownF();
        check('no interval survives the suite', spy.live.size === 0);
      });
    } finally {
      Date.now = realNow;
    }
    check('the stamp is muted, not a tone', /\.bets-graded \{[^}]*color: var\(--text-faint\)/.test(CSS_ALL));
  }

  // -- cards: the desk ------------------------------------------------------
  //
  // Two faces since v1.25.0: 🎯 Watching (payload `data.pc`) and 🏷️ Selling
  // (payload `data.shop`). The labels and the keys do not match ON PURPOSE —
  // the engine contract kept its keys, the page relabelled the faces to what
  // they are to Matt. The old 🎯 Watch face (`data.watch`) is retired: the
  // module must ignore that key completely, populated, null or absent.
  console.log('\ncards — the desk menu');
  const cards = mods.get('cards');
  const cardsTap = (btn) => btn.listeners.click[0]({ stopPropagation() {} });
  const cardsTile = (data, status = 'ok', error = null) => ({
    band: 'HOURLY',
    updated_at: '2026-09-18T21:00:00.000Z',
    status,
    error,
    data,
  });

  /**
   * Freeze the clock for the length of one call. `new Date()` resolves the
   * global at call time, so replacing it reaches inside lib/fmt.js.
   */
  function withNow(iso, fn) {
    const Real = Date;
    class Frozen extends Real {
      constructor(...a) { super(...(a.length ? a : [iso])); }
      static now() { return Real.parse(iso); }
    }
    global.Date = Frozen;
    try { return fn(); } finally { global.Date = Real; }
  }
  /**
   * A clock that can be wound forward, and STAYS installed until it is put
   * back. `withNow` freezes an instant for the length of one call, which is
   * right for a render; a countdown has to be watched moving across several,
   * so this one is installed, advanced, and restored by hand.
   */
  function windClock(startIso) {
    const Real = Date;
    let t = Real.parse(startIso);
    class Wound extends Real {
      constructor(...a) { super(...(a.length ? a : [t])); }
      static now() { return t; }
    }
    global.Date = Wound;
    return {
      advance: (ms) => { t += ms; },
      restore: () => { global.Date = Real; },
    };
  }

  const NOW_UTC = '2026-09-18T22:30:00.000Z';

  /** One invented find on the Watching net. Everything the engine decides is passed in. */
  const find = (over = {}) => ({
    item_id: 'p1',
    title: 'PC-ONE',
    player: 'Invented Player',
    serial: '10/10',
    num: 10,
    den: 10,
    one_of_one: false,
    grade: 'PSA 10',
    type: 'BIN',
    price: 650,
    ship: 4.99,
    all_in: 654.99,
    ends_ct: null,
    ends_utc: null,
    seller: 'cardvault',
    seller_fb: 2410,
    listed: '2026-09-19',
    url: 'https://example.com/mock/pc/1',
    image: 'https://example.com/mock/pc/1.jpg',
    new: false,
    ...over,
  });

  const FINDS = [
    find({ item_id: 'b1', title: 'BOOK-ONE', serial: '1/25', num: 1, den: 25, new: true }),
    find({ item_id: 'b2', title: 'BOOK-TWO', serial: '1/5', num: 1, den: 5, type: 'OBO', grade: 'PSA 9' }),
    find({ item_id: 'b3', title: 'BOOK-THREE', serial: '1/50', num: 1, den: 50, ship: null, all_in: null, image: null }),
    find({ item_id: 'o1', title: 'ONE-ONE', serial: '1/1', num: 1, den: 1, one_of_one: true, grade: 'PSA 9' }),
    find({
      item_id: 'o2',
      title: 'ONE-TWO',
      serial: '1/1',
      num: 1,
      den: 1,
      one_of_one: true,
      type: 'AUCTION',
      price: 920,
      ship: 15,
      all_in: 935,
      ends_ct: '2026-09-20T13:40',
      ends_utc: '2026-09-20T18:40:00.000Z',
    }),
  ];

  const pcPayload = (over = {}) => ({
    updated_at: '2026-09-20T12:13:05Z',
    players: 26,
    calls: 121,
    total_found: 108,
    counts: { one_of_one: 29, bookend: 79, shown: 5 },
    finds: FINDS,
    errors: [],
    ...over,
  });
  const PC_FOOTER = 'No book, no gate — a bookend is one of one by definition. Price is yours to judge.';

  /** Watching lit, PC (shop) not — the Watching face on its own. */
  const pcData = (over = {}, rest = {}) => ({
    watch: null,
    shop: null,
    pc: pcPayload(over),
    pc_footer: PC_FOOTER,
    ...rest,
  });

  const shopItem = (over = {}) => ({
    item_id: 's1',
    title: '2031 Tidewater Chrome Barnaby Quill Lantern Series',
    price: 128,
    type: 'BIN',
    offers: false,
    listed: '2026-07-14',
    days_listed: 68,
    url: 'https://example.com/mock/shop/1',
    image: 'https://example.com/mock/shop/1.jpg',
    ...over,
  });

  const LISTINGS = [
    // Titles carry no format words on purpose: the chip assertions below
    // read the sheet's text, and a row called "SHOP-BIN" would answer them
    // for the wrong reason.
    shopItem({ item_id: 'l1', title: 'OFFERS-ONE', type: 'OBO', offers: true }),
    shopItem({ item_id: 'l2', title: 'LOT-AUCTION', type: 'AUCTION', price: 61.5, days_listed: 2 }),
    // No age at all, and no photo: two different fields the engine is
    // allowed not to have, on two different rows.
    shopItem({ item_id: 'l3', title: 'NO-DAYS', type: 'OBO', offers: true, listed: null, days_listed: null }),
    shopItem({ item_id: 'l4', title: 'PLAIN-ONE', price: 22, days_listed: 365, image: null }),
  ];
  const GONE = [
    { item_id: 'g1', title: 'GONE-ONE', price: 410, listed: '2026-07-24', gone_since: '2026-09-18' },
    { item_id: 'g2', title: 'GONE-TWO', price: 96, listed: '2026-05-23', gone_since: '2026-09-14' },
  ];
  const SHOP_FOOTER = 'Active listings and sold-detection. Watchers and pending offers live in the eBay app — see C6.';

  const shopPayload = (over = {}) => ({
    updated_at: '2026-09-20T12:04:00.000Z',
    seller: 'mock_storefront',
    active: 4,
    calls: 1,
    listings: LISTINGS,
    gone: GONE,
    errors: [],
    note: 'active listings + sold-detection',
    ...over,
  });

  /** PC (shop) lit, Watching not — the PC face on its own. */
  const shopData = (over = {}, rest = {}) => ({
    watch: null,
    pc: null,
    shop: shopPayload(over),
    shop_footer: SHOP_FOOTER,
    ...rest,
  });

  /** One invented keeper off the Breaker's tracker. */
  const keeper = (over = {}) => ({
    row: 1, sport: 'Football', player: 'Invented Keeper', year: '2023', set: 'Prism Foundry', card_no: '334',
    serial: '10/25', grade: null, acquired: null, basis: 100, book: 100, book_state: 'booked', booked: null,
    still_listed: false, item_url: null, search_url: 'https://example.com/mock/keep/search?q=k',
    ...over,
  });
  const KEEPERS = [
    keeper({ row: 4, player: 'KEEP-ONE', serial: '1/1', grade: 'PSA 9', basis: 420, book: 420, booked: '2026-09-23', search_url: 'https://example.com/mock/keep/search?q=1' }),
    keeper({ row: 7, player: 'KEEP-TWO', serial: '001/150', grade: 'BGS 9.5', year: '2024', set: 'Ironsides Chrome', card_no: 'IC-21', basis: 85, book: 85, search_url: 'https://example.com/mock/keep/search?q=2' }),
    keeper({ row: 9, player: 'KEEP-THREE', serial: null, grade: 'PSA 10', basis: 60, book: 60, search_url: 'https://example.com/mock/keep/search?q=3' }),
    keeper({ row: 12, player: 'KEEP-FOUR', serial: '12/25', basis: 140, book: 140, still_listed: true, item_url: 'https://example.com/mock/keep/item/NEVER-SHOWN', search_url: 'https://example.com/mock/keep/search?q=4' }),
    keeper({ row: 15, player: 'KEEP-FIVE', serial: '5/50', year: '2021', set: null, card_no: null, basis: null, book: null, book_state: 'no book', search_url: 'https://example.com/mock/keep/search?q=5' }),
  ];
  const KEEP_FOOTER = 'Keepers — not for sale. Booked at cost until a comp is written.';
  const keepPayload = (over = {}) => ({
    updated_at: '2026-09-20T12:25:00.000Z',
    count: 5,
    basis_total: 705,
    book_total: 705,
    no_book: 1,
    source: 'Breaker tracker (test)',
    cards: KEEPERS,
    errors: [],
    ...over,
  });

  /** Every face lit, exactly as the engine publishes today. */
  const deskData = (rest = {}) => ({
    watch: null,
    pc: pcPayload(),
    pc_footer: PC_FOOTER,
    shop: shopPayload(),
    shop_footer: SHOP_FOOTER,
    keep: keepPayload(),
    keep_footer: KEEP_FOOTER,
    sources: { listings: 'eBay Browse API', shop: 'eBay Browse API' },
    ...rest,
  });

  /**
   * A retired Watch payload, as a cached snapshot might still carry it — flags
   * under the gate, an auction ending inside two hours, targets, a footer.
   * Everything in it used to light something up; none of it may now.
   */
  const LEGACY_WATCH = {
    updated_at: '2026-09-18T21:42:00.000Z',
    targets: 14,
    booked: 12,
    fresh: 9,
    oldest_book_days: 30,
    calls: 26,
    flags: [
      { item_id: 'f1', title: 'FLAG-ONE', type: 'BIN', price: 129, ship: 4.99, all_in: 133.99, fmv: 260, pct_fmv: 0.51, max: 169, gate: 0.65, book_state: 'fresh', book_age_days: 3, new: true, url: 'https://example.com/mock/cards/1' },
    ],
    auctions: [
      { item_id: 'a1', title: 'AUCTION-ONE', type: 'AUCTION', price: 410, ends_ct: '2026-09-18T19:29', ends_utc: '2026-09-19T00:29:00.000Z', fmv: 900, pct_fmv: 0.47, book_state: 'fresh' },
    ],
    unbooked: [{ player: 'Unbooked One', rung: 'rookie auto', book_age_days: 61, cheapest_all_in: 88.25 }],
    errors: ['eBay Browse API: 3 of 14 searches rate-limited (429)'],
  };

  const cardBtns = (root) => root.querySelectorAll('.cards-btn');
  const cellsOf = (sheet) => sheet.querySelectorAll('.stat').map((c) => c.childNodes.map((n) => n.textContent).join(' ')).join('|');
  const labelsOf = (root) => cardBtns(root).map((b) => b.querySelector('.cards-btn-label').textContent);

  /** Tag, class, attributes and text of every node — a DOM, as one string. */
  const shape = (n) =>
    n && n.tagName
      ? `<${n.tagName} ${n.className} ${JSON.stringify(n.attrs)}>${n.childNodes.map(shape).join('')}${n.childNodes.length ? '' : n._text}</>`
      : String(n && n.textContent);

  if (cards) withTimers((timers) => {
    const panel = fakePanel();
    const root = withNow(NOW_UTC, () => {
      const r = new El('div');
      cards.render(r, cardsTile(deskData()), { id: 'cards', actions: panel.actions });
      return r;
    });

    check('three buttons, Watching then Selling then PC', labelsOf(root).join('|') === 'Watching|Selling|PC', labelsOf(root).join('|'));
    check('Watching wears 🎯, Selling wears 🏷️, PC wears 🎖️', cardBtns(root).map((b) => b.querySelector('.cards-emoji').textContent).join('|') === '🎯|🏷️|🎖️');
    check('all three live', countOf(root, 'cards-btn-soon') === 0);
    check('the board carries no listings of its own', countOf(root, 'pc-row') === 0 && countOf(root, 'shop-row') === 0);
    check('one faint line per face', countOf(root, 'tile-foot') === 2, String(countOf(root, 'tile-foot')));
    check('in the menu\'s order', /79 1\/N[\s\S]*4 listed/.test(textOf(root)), textOf(root));
    check('no amber dot anywhere on the board', countOf(root, 'cards-dot') === 0);
    check('no targets / fresh books / feed line', !/targets|fresh books|feed \d/.test(textOf(root)), textOf(root));

    // -- data.watch is ignored completely ------------------------------------
    //
    // A service worker can hand the page yesterday's snapshot, and before
    // run-20260930-181350 that snapshot carried a live Watch face. Populated,
    // null or absent, the board and both sheets must come out identical.
    console.log('\ncards — a retired watch key changes nothing');
    const variants = [
      ['watch: null', deskData()],
      ['watch populated', deskData({ watch: LEGACY_WATCH })],
      ['watch absent', (() => { const d = deskData(); delete d.watch; return d; })()],
      ['watch plus its old footer', deskData({ watch: LEGACY_WATCH, footer: 'lean, not an appraisal' })],
    ];
    const seen = variants.map(([label, data]) => {
      const pnl = fakePanel();
      const out = withNow(NOW_UTC, () => {
        const r = new El('div');
        cards.render(r, cardsTile(data), { id: 'cards', actions: pnl.actions });
        cardsTap(cardBtns(r)[0]);
        const watching = shape(pnl.last.body);
        cardsTap(cardBtns(r)[1]);
        const pcSheet = shape(pnl.last.body);
        cardsTap(cardBtns(r)[2]);
        const keepSheet = shape(pnl.last.body);
        return { label, board: shape(r), watching, pc: pcSheet, keep: keepSheet, titles: pnl.calls.map((c) => c.title).join('|') };
      });
      pnl.close();
      return out;
    });
    for (const v of seen.slice(1)) {
      check(`${v.label}: the board is identical to watch: null`, v.board === seen[0].board);
      check(`${v.label}: the Watching sheet is identical`, v.watching === seen[0].watching);
      check(`${v.label}: the PC sheet is identical`, v.pc === seen[0].pc);
      check(`${v.label}: the keepers sheet is identical`, v.keep === seen[0].keep);
      check(`${v.label}: the same three panel titles`, v.titles === seen[0].titles, v.titles);
    }
    const legacyBoard = withNow(NOW_UTC, () => {
      const r = new El('div');
      cards.render(r, cardsTile(deskData({ watch: LEGACY_WATCH })), { id: 'cards', actions: {} });
      return r;
    });
    check('a populated watch still renders exactly three buttons', cardBtns(legacyBoard).length === 3 && labelsOf(legacyBoard).join('|') === 'Watching|Selling|PC');
    check('and none of its words reach the board', !/Watch\b|FLAG-ONE|AUCTION-ONE|targets|fresh books/.test(textOf(legacyBoard)), textOf(legacyBoard));
    check('nor its amber dot', countOf(legacyBoard, 'cards-dot') === 0);
    const watchOnly = new El('div');
    cards.render(watchOnly, cardsTile({ watch: LEGACY_WATCH, pc: null, shop: null }), { id: 'cards', actions: {} });
    check('a snapshot with ONLY a populated watch is three soon buttons', countOf(watchOnly, 'cards-btn-soon') === 3 && cardBtns(watchOnly).length === 3);
    check('and not a word of the hunt', !/FLAG|AUCTION|targets|feed/.test(textOf(watchOnly)), textOf(watchOnly));
    // Staleness is the tile's and its two faces', never the retired key's.
    const staleWatchErr = new El('div');
    cards.render(staleWatchErr, cardsTile({ watch: LEGACY_WATCH, pc: pcPayload(), shop: shopPayload() }, 'stale', null), { id: 'cards', actions: {} });
    check('a stale mark never quotes the retired watch.errors', !/14 searches/.test(staleWatchErr.querySelector('.cards-warn').getAttribute('title')), staleWatchErr.querySelector('.cards-warn').getAttribute('title'));

    // -- the menu, degraded ---------------------------------------------------
    console.log('\ncards — empty, ragged and degraded');
    const allNull = new El('div');
    let allNullThrew = null;
    try {
      cards.render(allNull, cardsTile({ watch: null, shop: null, pc: null, keep: null }), { id: 'cards', actions: {} });
    } catch (e) { allNullThrew = e; }
    check('all four keys null never throws', !allNullThrew, allNullThrew && allNullThrew.message);
    check('all null is three soon buttons', cardBtns(allNull).length === 3 && countOf(allNull, 'cards-btn-soon') === 3);
    check('still labelled Watching, Selling, PC', labelsOf(allNull).join('|') === 'Watching|Selling|PC', labelsOf(allNull).join('|'));
    check('all inert', cardBtns(allNull).every((b) => b.getAttribute('disabled') === 'disabled'));
    check('and no faint line under them', countOf(allNull, 'tile-foot') === 0);
    const emptyDesk = new El('div');
    cards.render(emptyDesk, cardsTile({}), { id: 'cards', actions: {} });
    check('an empty payload is the same three soon buttons', countOf(emptyDesk, 'cards-btn-soon') === 3 && cardBtns(emptyDesk).length === 3);

    const bad = new El('div');
    cards.render(bad, cardsTile(deskData(), 'error', 'the listing pull failed outright'), { id: 'cards', actions: {} });
    check('an error tile lays out no desk of its own', cardBtns(bad).length === 0 && countOf(bad, 'pc-row') === 0);
    check('it falls back to the rule-9 generic card', countOf(bad, 'generic') === 1);

    // -- stale: the tile's status, the faces' errors and updated_at -----------
    const staleRoot = new El('div');
    cards.render(staleRoot, cardsTile(deskData(), 'stale', 'the 06:00 sweep did not finish'), { id: 'cards', actions: panel.actions });
    check('a stale desk still renders its menu', cardBtns(staleRoot).length === 3 && countOf(staleRoot, 'cards-btn-soon') === 0);
    check('with a small warning mark', countOf(staleRoot, 'cards-warn') === 1);
    check('whose tooltip is the tile\'s reason', staleRoot.querySelector('.cards-warn').getAttribute('title') === 'the 06:00 sweep did not finish');
    const faceErrs = new El('div');
    cards.render(faceErrs, cardsTile(deskData({ pc: pcPayload({ errors: ['6 of 121 searches rate-limited'] }), shop: shopPayload({ errors: ['storefront timed out'] }) }), 'stale', null), { id: 'cards', actions: {} });
    check('with no tile reason, the two faces\' errors explain it', faceErrs.querySelector('.cards-warn').getAttribute('title') === '6 of 121 searches rate-limited · storefront timed out', faceErrs.querySelector('.cards-warn').getAttribute('title'));
    const swept = new El('div');
    cards.render(swept, cardsTile(deskData(), 'stale', null), { id: 'cards', actions: {} });
    // 12:13Z and 12:04Z are 7:13 and 7:04 AM Central.
    check('with no errors either, it says when each face last swept', swept.querySelector('.cards-warn').getAttribute('title') === 'last sweep: Watching 7:13 AM · Selling 7:04 AM · PC 7:25 AM', swept.querySelector('.cards-warn').getAttribute('title'));
    const bare = new El('div');
    cards.render(bare, cardsTile({ pc: {}, shop: {} }, 'stale', null), { id: 'cards', actions: {} });
    check('and with nothing at all, the mark still explains itself', !!bare.querySelector('.cards-warn').getAttribute('title'));
    const fine = new El('div');
    cards.render(fine, cardsTile(deskData({ pc: pcPayload({ errors: ['x'] }) })), { id: 'cards', actions: {} });
    check('an ok tile wears no mark, whatever a face says', countOf(fine, 'cards-warn') === 0);

    // -- no sheet to open ----------------------------------------------------
    let cardsThrew = null;
    try {
      const inert = new El('div');
      cards.render(inert, cardsTile(deskData()), { id: 'cards', actions: {} });
      cardsTap(cardBtns(inert)[0]);
      cardsTap(cardBtns(inert)[1]);
    } catch (e) { cardsThrew = e; }
    check('a tap with no panel action never reaches the page', !cardsThrew, cardsThrew && cardsThrew.message);

    // -- the source ----------------------------------------------------------
    const CARDS_RAW = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'cards.js'), 'utf8');
    const CARDS_SRC = CARDS_RAW
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const CARDS_CSS = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');

    /**
     * One face's slice of the module, by the function that opens it and the
     * function that opens the next one.
     *
     * The region scans are only worth anything if the slice is really that
     * face. A raw `indexOf` pair cannot promise it: a missing END anchor
     * returns -1, `slice(start, -1)` runs to the end of the file, and a scan
     * over the whole module still passes — vacuously, and silently, exactly
     * when a refactor has just moved the thing it was guarding.
     *
     * So both anchors are checked by name first, and the slice is only taken
     * once both exist and are the right way round.
     */
    function faceRegion(label, from, to) {
      const a = CARDS_SRC.indexOf(from);
      const b = CARDS_SRC.indexOf(to);
      check(`the ${label} region's opening anchor still exists (${from})`, a !== -1);
      check(`and its closing anchor does too (${to})`, b !== -1);
      check(`and they bound a region, in that order`, a !== -1 && b !== -1 && b > a, `${a} -> ${b}`);
      return a !== -1 && b !== -1 && b > a ? CARDS_SRC.slice(a, b) : '';
    }

    check('the file opens by naming the key/label mismatch', /^\/\*\*[\s\S]{0,400}data\.pc[\s\S]{0,80}Watching[\s\S]{0,120}data\.shop[\s\S]{0,80}Selling/.test(CARDS_RAW));
    check('the module never reads data.watch', !/\.watch\b|\[['"]watch['"]\]/.test(CARDS_SRC));
    // The Watch face's machinery is gone from the whole module — not merely
    // absent from one face's region, because it no longer exists to borrow.
    for (const gone of ['listingRow', 'fmvChip', 'watchBody', 'WATCH_FACE', 'planUnbooked', 'unbookedRow', 'unbookedSection', 'endingSoon', 'SOON_MS', 'sellerLine']) {
      check(`${gone} no longer exists anywhere in the module`, !new RegExp(`\\b${gone}\\b`).test(CARDS_SRC));
    }
    for (const cls of ['cards-fmv', 'cards-check', 'cards-chip-max', 'cards-chip-band', 'cards-bookage', 'cards-dot', 'cards-ends-soon', 'cards-btn-hunt', 'cards-fold', 'cards-nb', 'cards-list', 'cards-marks', 'cards-seller', 'cards-rung']) {
      check(`the module emits no .${cls}`, !new RegExp(`${cls}\\b`).test(CARDS_SRC));
      check(`and the stylesheet defines no .${cls}`, !new RegExp(`\\.${cls}(?![\\w-])`).test(CARDS_CSS));
    }
    check('nor any hunt tone', !/\bhunt\b/.test(CARDS_SRC));
    check('nor Watch\'s gate-math footer', !/data\.footer\b/.test(CARDS_SRC));
    check('the module never parses a date string', !/new Date|Date\.parse/.test(CARDS_SRC));
    // The engine's arithmetic is the engine's.
    check('it never adds price and ship into an all-in', !/(price|ship)\s*\+\s*[a-z]*\.?(ship|price)/i.test(CARDS_SRC));
    check('and never reformats ends_ct', !/ends_ct[\s\S]{0,60}(ctKick|ctClock|prettyDate)/.test(CARDS_SRC));
    // The wall stamp is never handed to anything that reads a date. It is
    // printed raw on the one row that has nothing else, and that is all.
    check('nor hands endsCt to a date reader', !/(msUntil|ctTime|Date\.parse|new Date)\s*\(\s*[a-z]*\.?endsCt/i.test(CARDS_SRC));
    check('the end time is formatted off the instant', /ctTime\(\s*item\.endsUtc\s*\)/.test(CARDS_SRC));
    check('and the countdown counted off it too', /msUntil\(\s*item\.endsUtc\s*\)/.test(CARDS_SRC));
    check('CT6: the two storage keys are helm.cards.seen and helm.cards.track', (CARDS_SRC.match(/'helm\.[a-z.]+'/g) || []).join() === "'helm.cards.seen','helm.cards.track'");
    check('and the engine\'s `new` flag is read nowhere', !/\bf\.new\b|isNew/.test(CARDS_SRC));
    check('CT8: no price is ever summed', !/\.reduce\(|\+=/.test(CARDS_SRC));

    // -- the live countdown, on the Watching sheet ----------------------------
    //
    // The countdown is counted from `ends_utc`, a real instant with an offset
    // on it. `ends_ct` is the same moment written as Central wall text with NO
    // offset, and it stays text forever: a browser handed it would guess a
    // zone and guess the phone's, which is rule 7's disqualifying bug.
    console.log('\ncards — live auction countdowns');

    const MIN = 60000;
    const HOUR = 3600000;
    const CLOCK = '2026-09-20T18:00:00.000Z';
    // Relative to the wound clock as it stands, so a fixture written as
    // "90 minutes out" is still 90 minutes out after the clock has moved on.
    const at = (ms) => new Date(Date.now() + ms).toISOString();

    const clock = windClock(CLOCK);
    const opened = [];

    const auction = (label, ms, over = {}) =>
      find({
        item_id: label,
        title: label,
        type: 'AUCTION',
        // Deliberately not a clean stamp: the page prints this string, it
        // does not understand it, and the test should prove that.
        ends_ct: `2026-09-20T13:00 (${label})`,
        ends_utc: at(ms),
        ...over,
      });

    /**
     * Render the board, tap Watching, and hand back both halves.
     *
     * Every sheet opened before this one is shut first, because the shell
     * only ever has one panel up — and because a test that let three sheets
     * tick at once could not tell "one interval per sheet" from "three".
     */
    function openWatching(finds) {
      for (const v of opened) v.panel.close();
      const pnl = fakePanel();
      const board = new El('div');
      cards.render(board, cardsTile(pcData({ finds })), { id: 'cards', actions: pnl.actions });
      cardsTap(cardBtns(board)[0]);
      const view = { board, panel: pnl, get sheet() { return pnl.last.body; } };
      opened.push(view);
      return view;
    }

    const valuesOf = (sheet) => sheet.querySelectorAll('.cards-countdown-value').map((n) => n.textContent);
    const only = (view) => valuesOf(view.sheet)[0];

    try {
      // -- every rung of the ladder, and both sides of every boundary --------
      const LADDER = [
        ['25h', 25 * HOUR, '1d 1h'],
        ['24h', 24 * HOUR, '24h 00m'],
        ['3h07m', 3 * HOUR + 7 * MIN, '3h 07m'],
        ['59m', 59 * MIN, '59m'],
        ['15m', 15 * MIN, '15m'],
        ['14m59s', 14 * MIN + 59000, '14m 59s'],
        ['1s', 1000, '0m 01s'],
        ['zero', 0, 'ended'],
        ['negative', -90 * MIN, 'ended'],
      ];
      const ladder = openWatching(LADDER.map(([label, ms]) => auction(label, ms)));
      const rungs = valuesOf(ladder.sheet);
      check('every auction row carries a countdown', rungs.length === LADDER.length, String(rungs.length));
      LADDER.forEach(([label, , want], i) => {
        check(`${label} out reads "${want}"`, rungs[i] === want, rungs[i]);
      });

      // -- no amber, at any distance ----------------------------------------
      const inside = openWatching([auction('INSIDE', HOUR + 59 * MIN)]);
      check('1h59 out does not turn the row amber', countOf(inside.sheet, 'cards-ends-soon') === 0);
      check('and raises no dot on the board', countOf(inside.board, 'cards-dot') === 0);

      // -- zero: grey, "ended", and still on the page ------------------------
      //
      // The row leaves the board on the engine's next pass, never mid-scroll
      // under Matt's thumb.
      const done = openWatching([auction('DONE', -5 * MIN)]);
      check('a lot that has run out says "ended"', only(done) === 'ended', only(done));
      check('and is still in the DOM', countOf(done.sheet, 'pc-row') === 1 && /DONE/.test(textOf(done.sheet)));
      check('greyed', countOf(done.sheet, 'cards-ends-done') === 1 && countOf(done.sheet, 'cards-ends-soon') === 0);
      check('the whole row greys, not just its clock', countOf(done.sheet, 'cards-row-ended') === 1);

      // -- the displayed time comes off the instant, in Central --------------
      const stamps = openWatching([
        auction('S1', 90 * MIN),
        auction('S2', 3 * 24 * HOUR),
        auction('S3', -MIN),
        find({ item_id: 'S4', title: 'S4', type: 'AUCTION', ends_ct: '2026-09-20T19:48', ends_utc: null }),
      ]);
      check('every auction row keeps an end-time line', countOf(stamps.sheet, 'cards-ends') === 4);
      // CLOCK is 18:00Z, which is 1:00 PM Central; S1 is 90 minutes past it.
      check('a row with an instant prints Central clock time', /ends 2:30 PM/.test(textOf(stamps.sheet)), textOf(stamps.sheet).slice(0, 240));
      check('the fixtures\' raw wall stamps stay off the page', !textOf(stamps.sheet).includes('2026-09-20T13:00'));
      const withInstant = stamps.sheet.querySelectorAll('.cards-ends').slice(0, 3);
      for (const [i, line] of withInstant.entries()) {
        check(
          `row S${i + 1} renders no raw ISO string`,
          !/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(line.textContent),
          line.textContent
        );
      }
      check('and each of them reads as a clock time', withInstant.every((l) => /ends \d{1,2}:\d{2} (AM|PM)/.test(l.textContent)), withInstant.map((l) => l.textContent).join(' | '));
      // The one row that has no instant is the one place ends_ct still shows,
      // raw and unparsed — a pre-v1.6 payload must not lose its end time.
      check('the legacy row alone prints the raw wall stamp', textOf(stamps.sheet).includes('ends 2026-09-20T19:48'));

      // -- and the device's own timezone does not get a vote -----------------
      const zoned = (tz) => {
        const had = process.env.TZ;
        process.env.TZ = tz;
        try {
          const v = openWatching([auction('TZ', 90 * MIN)]);
          return v.sheet.querySelector('.cards-ends-at').textContent;
        } finally {
          if (had === undefined) delete process.env.TZ; else process.env.TZ = had;
        }
      };
      const central = zoned('America/Chicago');
      check('the end time reads Central at Matt\'s desk', central === 'ends 2:30 PM', central);
      for (const tz of ['Asia/Tokyo', 'UTC', 'Europe/Berlin', 'Pacific/Kiritimati']) {
        const seenTz = zoned(tz);
        check(`and identically with the device set to ${tz}`, seenTz === central, seenTz);
      }

      // -- a pre-v1.6 payload: the old line, and no breakage -----------------
      const legacy = openWatching([find({ item_id: 'OLD', title: 'OLD', type: 'AUCTION', ends_ct: '2026-09-20T19:48', ends_utc: null })]);
      check('a row with no instant renders the legacy ends line', /ends 2026-09-20T19:48/.test(textOf(legacy.sheet)));
      check('and no countdown at all', countOf(legacy.sheet, 'cards-countdown') === 0);
      let junkThrew = null;
      let junk = null;
      try {
        junk = openWatching([find({ item_id: 'JUNK', title: 'JUNK', type: 'AUCTION', ends_ct: '2026-09-20T19:48', ends_utc: 'tomorrow evening' })]);
      } catch (e) { junkThrew = e; }
      check('an unreadable ends_utc falls back rather than throwing', !junkThrew, junkThrew && junkThrew.message);
      check('and prints no countdown off it', !!junk && countOf(junk.sheet, 'cards-countdown') === 0);
      // The wall stamp is not an instant and must never be treated as one,
      // even by accident: a row given ONLY ends_ct counts from nothing.
      const wallOnly = openWatching([find({ item_id: 'WALL', title: 'WALL', type: 'AUCTION', ends_ct: '2026-09-20T13:30', ends_utc: '2026-09-20T13:30' })]);
      check('an offsetless ends_utc is refused like the wall stamp it is', countOf(wallOnly.sheet, 'cards-countdown') === 0);
      check('and the row falls back to printing it', /ends 2026-09-20T13:30/.test(textOf(wallOnly.sheet)));

      // -- one interval per sheet, and none after it closes ------------------
      const before = timers.created;
      const ticking = openWatching([auction('T1', 3 * 24 * HOUR), auction('T2', 4 * 24 * HOUR), auction('T3', 5 * 24 * HOUR)]);
      check('three rows share one interval', timers.created - before === 1, String(timers.created - before));
      check('and only one is live', timers.live.size === 1);
      check('it beats every 30s while everything is days out', [...timers.live][0].ms === 30000);
      check('the sheet listens for the tab coming back', docListenerCount('visibilitychange') === 1);
      ticking.panel.close();
      check('closing the sheet clears the interval', timers.live.size === 0);
      check('and lets go of the visibility listener', docListenerCount('visibilitychange') === 0);

      // A sheet with nothing to count starts no timer at all.
      const quietSheet = openWatching([find({ item_id: 'NOEND', title: 'NOEND', type: 'AUCTION' })]);
      check('a sheet with no live lot runs no clock', timers.live.size === 0);
      check('and registers no listener', docListenerCount('visibilitychange') === 0);
      quietSheet.panel.close();

      // Opening a second sheet must not leave the first one's clock behind.
      const first = openWatching([auction('X1', 3 * 24 * HOUR)]);
      check('an open sheet holds one timer', timers.live.size === 1);
      first.panel.actions.openPanel('again', (body) => { body.appendChild(new El('div')); });
      check('opening another sheet tears the first one down', timers.live.size === 0);
      check('and takes its listener with it', docListenerCount('visibilitychange') === 0);

      // -- the cadence: 1s inside the hour, 30s outside ----------------------
      const cadence = openWatching([auction('C1', 61 * MIN)]);
      check('an hour and one minute out beats every 30s', [...timers.live][0].ms === 30000);
      clock.advance(2 * MIN);
      timers.beat();
      check('crossing into the hour speeds it to 1s', [...timers.live][0].ms === 1000);
      check('still exactly one timer, never two', timers.live.size === 1);
      check('and the figure moved with the clock', only(cadence) === '59m', only(cadence));
      clock.advance(44 * MIN + 30000);
      timers.beat();
      check('inside the last quarter-hour the seconds appear', only(cadence) === '14m 30s', only(cadence));
      check('and the row never went amber on the way', countOf(cadence.sheet, 'cards-ends-soon') === 0);
      clock.advance(15 * MIN);
      timers.beat();
      check('past the hammer it reads ended', only(cadence) === 'ended', only(cadence));
      check('grey', countOf(cadence.sheet, 'cards-ends-done') === 1);
      check('and the row is still on the page', countOf(cadence.sheet, 'pc-row') === 1 && /C1/.test(textOf(cadence.sheet)));
      check('greyed whole', countOf(cadence.sheet, 'cards-row-ended') === 1);
      cadence.panel.close();

      // -- a phone that slept --------------------------------------------------
      const woken = openWatching([auction('W1', 4 * 24 * HOUR + 3 * HOUR)]);
      check('it starts where it should', only(woken) === '4d 3h', only(woken));
      clock.advance(24 * HOUR);
      check('a slept day leaves the figure stale until something fires', only(woken) === '4d 3h');
      fireDocEvent('visibilitychange');
      check('coming back repaints without waiting for the next beat', only(woken) === '3d 3h', only(woken));
      woken.panel.close();
      check('and the woken sheet leaves nothing behind', timers.live.size === 0 && docListenerCount('visibilitychange') === 0);

      // -- nothing anywhere reads as a bug -----------------------------------
      for (const [label, view] of [['the ladder', ladder], ['the stamps', stamps], ['the legacy row', legacy], ['a finished row', done]]) {
        const t = `${textOf(view.sheet)} ${textOf(view.board)}`;
        check(`no "undefined", "NaN" or "Invalid Date" in ${label}`, !/undefined|NaN|Invalid Date/.test(t), t.slice(0, 160));
      }
    } finally {
      for (const v of opened) v.panel.close();
      clock.restore();
    }

    check('every sheet opened in the countdown tests has been shut', timers.live.size === 0, String(timers.live.size));
    check('and no document listener outlives them', docListenerCount('visibilitychange') === 0);

    // -- rule 7, proven at runtime as well as by the source scan -------------
    //
    // Across a full render and sheet build, no Date anywhere underneath it —
    // lib/fmt.js included — was ever handed a value that came out of `ends_ct`.
    const CT_STAMPS = ['2026-09-20T19:48', '2026-09-20 19:48'];
    const SPY_END = at(90 * MIN);
    const spied = [];
    const spyPanel = fakePanel();
    (() => {
      const Real = Date;
      const fixed = Real.parse(CLOCK);
      class Spy extends Real {
        constructor(...a) { if (a.length) spied.push(a[0]); super(...(a.length ? a : [fixed])); }
        static now() { return fixed; }
        static parse(v) { spied.push(v); return Real.parse(v); }
      }
      global.Date = Spy;
      try {
        const r = new El('div');
        cards.render(r, cardsTile(pcData({
          finds: [
            find({ item_id: 'P1', title: 'P1', type: 'AUCTION', ends_ct: CT_STAMPS[0], ends_utc: SPY_END }),
            find({ item_id: 'P2', title: 'P2', type: 'AUCTION', ends_ct: CT_STAMPS[1], ends_utc: null }),
          ],
        })), { id: 'cards', actions: spyPanel.actions });
        cardsTap(cardBtns(r)[0]);
      } finally { global.Date = Real; }
    })();
    check(
      'no Date was ever constructed or parsed from an ends_ct value',
      !spied.some((v) => CT_STAMPS.includes(v)),
      JSON.stringify(spied.filter((v) => typeof v === 'string'))
    );
    check('the instant, on the other hand, was read', spied.includes(SPY_END), JSON.stringify(spied.filter((v) => typeof v === 'string')));
    spyPanel.close();

    panel.close();
    check('no interval survives this file', timers.live.size === 0, String(timers.live.size));
    check('and no document listener does either', docListenerCount('visibilitychange') === 0);

    // -- 🎯 Watching (data.pc): a net, not a gate -----------------------------
    //
    // Watching asks "does this exist". A first-of-run card has no
    // matched-grade tape behind it, so it has no FMV, no percentage and no
    // gate — and the most likely way to get this face wrong is to make a row
    // read like a cleared flag. Most of what is below is that: assertions
    // about what must NOT be on the screen.
    console.log('\ncards — 🎯 Watching (data.pc)');

    /**
     * Board + Watching sheet, on a wound clock. Shuts every sheet opened
     * before it, because the shell only ever has one panel up.
     */
    const pcOpened = [];
    function openPc(over = {}, rest = {}) {
      for (const v of pcOpened) v.panel.close();
      const pnl = fakePanel();
      const board = new El('div');
      cards.render(board, cardsTile(pcData(over, rest)), { id: 'cards', actions: pnl.actions });
      cardsTap(cardBtns(board)[0]);
      const view = { board, panel: pnl, sheet: pnl.last.body };
      pcOpened.push(view);
      return view;
    }

    const pcClock = windClock('2026-09-20T18:00:00.000Z');
    try {
      const pcView = openPc();
      const pcBoard = pcView.board;
      const pcSheet = pcView.sheet;

      // -- the board -------------------------------------------------------
      check('Watching is the first button', labelsOf(pcBoard).join('|') === 'Watching|Selling|PC', labelsOf(pcBoard).join('|'));
      check('and it opens its own sheet, titled Watching', pcView.panel.last.title === 'Watching', pcView.panel.last.title);
      check('CT6: `new: true` on a find raises no pill by itself', countOf(pcBoard, 'cards-count') === 0);
      check('the faint line counts the two classes', /79 1\/N/.test(textOf(pcBoard)) && /29 1\/1s/.test(textOf(pcBoard)), textOf(pcBoard));
      check('and the button is tappable without one', !cardBtns(pcBoard)[0].getAttribute('disabled'));
      const noFinds = new El('div');
      cards.render(noFinds, cardsTile(pcData({ finds: [] })), { id: 'cards', actions: {} });
      check('zero finds is the same: no chip, live button', countOf(noFinds, 'cards-count') === 0 && !cardBtns(noFinds)[0].getAttribute('disabled'));

      // -- pc: null ---------------------------------------------------------
      const noPc = new El('div');
      cards.render(noPc, cardsTile({ watch: null, shop: shopPayload(), pc: null }), { id: 'cards', actions: {} });
      check('pc: null greys the Watching button', /soon/.test(cardBtns(noPc)[0].textContent) && cardBtns(noPc)[0].className.includes('cards-btn-soon'));
      check('still labelled Watching', labelsOf(noPc)[0] === 'Watching');
      check('and that button is inert', cardBtns(noPc)[0].getAttribute('disabled') === 'disabled');
      check('while PC stays live', !cardBtns(noPc)[1].className.includes('cards-btn-soon'));
      check('with no Watching line under the menu', !/1\/N/.test(textOf(noPc)));

      // -- two sections, first-of-run first ----------------------------------
      const heads = pcSheet.querySelectorAll('.cards-head').map((h) => h.textContent);
      check('one list, no section heads', heads.length === 0, heads.join('|'));
      check('the word "Bookends" heads nothing', !heads.some((h) => /Bookends/i.test(h)));
      const pcTitles = pcSheet.querySelectorAll('.cards-title').map((t) => t.textContent);
      check('and the rows are in the order delivered', pcTitles.join('|') === 'BOOK-ONE|BOOK-TWO|BOOK-THREE|ONE-ONE|ONE-TWO', pcTitles.join('|'));
      const lists = pcSheet.querySelectorAll('.pc-list');
      check('every find is in the one list', lists.length === 1 && /BOOK-TWO/.test(lists[0].textContent) && /ONE-ONE/.test(lists[0].textContent));
      const mixed = new El('div');
      const mixedPnl = fakePanel();
      cards.render(mixed, cardsTile(pcData({ finds: [find({ item_id: 'm1', title: 'MIX-ONE', one_of_one: true }), find({ item_id: 'm2', title: 'MIX-TWO' }), find({ item_id: 'm3', title: 'MIX-THREE', one_of_one: true })] })), { id: 'cards', actions: mixedPnl.actions });
      cardsTap(cardBtns(mixed)[0]);
      check('a one-of-one delivered between two others stays there', mixedPnl.last.body.querySelectorAll('.cards-title').map((t) => t.textContent).join('|') === 'MIX-ONE|MIX-TWO|MIX-THREE');
      check('every find is a row', countOf(pcSheet, 'pc-row') === 5);

      // -- the badges: serial anchors, grade second --------------------------
      const serials = pcSheet.querySelectorAll('.pc-serial').map((n) => n.textContent);
      for (const f of FINDS) {
        check(`serial "${f.serial}" appears exactly as delivered`, serials.some((t) => t.includes(f.serial)), serials.join(' | '));
      }
      const grades = pcSheet.querySelectorAll('.pc-grade').map((n) => n.textContent);
      for (const f of FINDS) {
        check(`grade "${f.grade}" appears exactly as delivered`, grades.some((t) => t.includes(f.grade)), grades.join(' | '));
      }
      check('every row carries both badges', serials.length === 5 && grades.length === 5);
      check('a one-of-one wears the gold 1/1 badge', countOf(pcSheet, 'pc-one') === 2);
      check('and a 1/5 does not', !pcSheet.querySelectorAll('.pc-row').some((r) => /^BOOK-/.test(r.querySelector('.cards-title').textContent) && r.querySelector('.pc-one')));
      check('an OBO listing says so', countOf(pcSheet, 'cards-chip-obo') === 1);
      check('a BIN listing says nothing', countOf(pcSheet, 'cards-chip') === 1);
      const noGrade = openPc({ finds: [find({ item_id: 'ng', title: 'NO-GRADE', grade: null })] });
      check('a row with no grade still renders', /NO-GRADE/.test(textOf(noGrade.sheet)) && countOf(noGrade.sheet, 'pc-row') === 1);
      check('it just loses the chip', countOf(noGrade.sheet, 'pc-grade') === 0);
      check('and nothing invents a "raw" affordance', !/\braw\b/i.test(textOf(noGrade.sheet)));
      noGrade.panel.close();

      // -- a net, not a gate --------------------------------------------------
      //
      // The ruling, stated as a scan. A row that looked like a cleared gate
      // would be telling Matt the engine had an opinion about a price it has
      // never seen a comp for.
      for (const banned of ['cards-fmv', 'cards-fmv-good', 'cards-check', 'cards-chip-max', 'cards-chip-band', 'cards-bookage', 'cards-ends-soon']) {
        check(`no .${banned} anywhere in the Watching sheet`, countOf(pcSheet, banned) === 0);
      }
      // The rows and the section headers — everything the footer does not
      // say. The footer is the vault's own line and uses the word "gate" to
      // say there ISN'T one, which is the opposite of what this looks for.
      const pcRowsText = pcSheet.querySelectorAll('.pc-list, .cards-head').map((n) => n.textContent).join(' ');
      check('no ✓ on the rows', !/✓/.test(pcRowsText));
      check('no percentage of anything', !/%/.test(pcRowsText) && !/of FMV/i.test(pcRowsText));
      check('no MAX bid', !/\bMAX\b/.test(pcRowsText));
      check('and no gate language on the rows', !/\bgate\b/i.test(pcRowsText));
      check('nor anywhere but the vault\'s own footer line', !/\bgate\b/i.test(textOf(pcSheet).replace(pcSheet.querySelector('.cards-foot').textContent, '')));
      const nodesOf = (n) => n.childNodes.filter((c) => c.tagName).flatMap((c) => [c, ...nodesOf(c)]);
      check('nothing on the sheet is green', nodesOf(pcSheet).length > 20 && !nodesOf(pcSheet).some((n) => /good/.test(n.className)));
      check('the footer is the vault\'s line plus eBay\'s credit', pcSheet.querySelector('.cards-foot').textContent === `${PC_FOOTER} · eBay data via Browse API`, pcSheet.querySelector('.cards-foot').textContent);
      check('said exactly once', countOf(pcSheet, 'cards-foot') === 1);

      // -- no amber, even on a lot forty minutes out --------------------------
      check('the auction row never goes amber', countOf(pcSheet, 'cards-ends-soon') === 0);
      check('even though it is forty minutes out', /40m/.test(textOf(pcSheet)), textOf(pcSheet).slice(0, 400));
      check('and the board raises no auction dot', countOf(pcBoard, 'cards-dot') === 0);

      // -- money, and the shipping nobody stated -----------------------------
      const monies = pcSheet.querySelectorAll('.cards-money').map((n) => n.textContent);
      check('a known shipping cost reaches an all-in', /\$654\.99/.test(monies[0]), monies[0]);
      check('an unknown one says so', /\+ ship\?/.test(monies[2]), monies[2]);
      check('and stops there — no arrow, no invented total', !/→/.test(monies[2]) && !/—/.test(monies[2]), monies[2]);
      check('never printing null or NaN for it', !/null|NaN|undefined/i.test(monies[2]), monies[2]);
      check('an auction leads with the bid, not a price', /bid \$920\.00/.test(monies[4]), monies[4]);
      // all_in is printed, never derived: a payload whose all_in is NOT
      // price + ship must print the payload's figure.
      const oddAllIn = openPc({ finds: [find({ price: 100, ship: 5, all_in: 111.11 })] });
      check('all_in comes from the payload verbatim', /\$111\.11/.test(textOf(oddAllIn.sheet)) && !/\$105\.00/.test(textOf(oddAllIn.sheet)), textOf(oddAllIn.sheet).slice(0, 200));
      oddAllIn.panel.close();
      check('the seller line carries the listed date verbatim', /listed 2026-09-19/.test(textOf(pcSheet)));
      check('CT7: and `new: true` marks no row by itself', countOf(pcSheet, 'cards-new-mark') === 0);

      // -- photos, links -----------------------------------------------------
      const pcImgs = pcSheet.querySelectorAll('IMG');
      check('a photo is a photo', pcImgs.length === 4 && pcImgs[0].getAttribute('src') === 'https://example.com/mock/pc/1.jpg');
      check('its alt is the title, as text', pcImgs[0].getAttribute('alt') === 'BOOK-ONE');
      check('it leaks no referrer and waits to load', pcImgs.every((i) => i.getAttribute('referrerpolicy') === 'no-referrer' && i.getAttribute('loading') === 'lazy'));
      check('a find with no photo holds the space instead', countOf(pcSheet, 'cards-thumb-none') === 1);
      check('no broken img is emitted for it', pcImgs.every((i) => !!i.getAttribute('src')));
      const pcLinks = pcSheet.querySelectorAll('A');
      check('every row is a link', pcLinks.length === 5);
      check('opening a new tab, with no handle on this page', pcLinks.every((a) => a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel') || '')));
      const junkUrl = openPc({ finds: [find({ item_id: 'j', title: 'JUNK-URL', url: 'javascript:alert(1)' })] });
      check('a javascript: url is inert, and the row survives', junkUrl.sheet.querySelectorAll('A').length === 0 && /JUNK-URL/.test(textOf(junkUrl.sheet)));
      junkUrl.panel.close();

      // -- "Showing X of Y" ---------------------------------------------------
      check('the sheet says what the caps held back', /Showing 5 of 108/.test(textOf(pcSheet)), textOf(pcSheet).slice(0, 200));
      const allShown = openPc({ total_found: 5, counts: { one_of_one: 2, bookend: 3, shown: 5 } });
      check('and says nothing when it is showing everything', !/Showing/.test(textOf(allShown.sheet)));
      allShown.panel.close();
      const overShown = openPc({ total_found: 3, counts: { one_of_one: 2, bookend: 3, shown: 5 } });
      check('nor when the counts disagree the other way', !/Showing/.test(textOf(overShown.sheet)));
      overShown.panel.close();

      // -- empty, ragged, half-broken -----------------------------------------
      const emptyPc = openPc({ finds: [] });
      check('an empty net says "nothing new — 1/N PSA only"', /nothing new — 1\/N PSA only/.test(textOf(emptyPc.sheet)), textOf(emptyPc.sheet));
      check('and no longer promises N/N', !/N\/N/.test(textOf(emptyPc.sheet)));
      check('with no section headers over nothing', countOf(emptyPc.sheet, 'cards-head') === 0);
      check('and the footer still appears once', countOf(emptyPc.sheet, 'cards-foot') === 1);
      emptyPc.panel.close();

      const erroring = openPc({ errors: ['eBay Browse API: 6 of 121 searches rate-limited (429)'] });
      check('what the net could not reach is said at the top', /feed trouble: eBay Browse API: 6 of 121/.test(textOf(erroring.sheet)));
      check('and the finds it DID get still render', countOf(erroring.sheet, 'pc-row') === 5);
      erroring.panel.close();

      const stalePanel = fakePanel();
      const stalePcRoot = new El('div');
      cards.render(stalePcRoot, cardsTile(pcData({ errors: ['6 of 121 rate-limited'] }), 'stale', null), { id: 'cards', actions: stalePanel.actions });
      cardsTap(cardBtns(stalePcRoot)[0]);
      check('a stale Watching sheet wears the mark too', countOf(stalePanel.last.body, 'cards-warn') === 1);
      check('carrying this face\'s own errors', stalePanel.last.body.querySelector('.cards-warn').getAttribute('title') === '6 of 121 rate-limited');
      stalePanel.close();

      let raggedThrew = null;
      let raggedPc = null;
      try {
        raggedPc = openPc({ finds: [{ item_id: 'r' }, { title: 'HALF', price: 10 }, null, 'nope'], counts: null, total_found: null });
      } catch (e) { raggedThrew = e; }
      check('a half-missing payload never throws', !raggedThrew, raggedThrew && raggedThrew.message);
      check('every entry still lays out as a row', raggedPc && countOf(raggedPc.sheet, 'pc-row') === 4);
      check('a find with no title says so', /\(untitled listing\)/.test(textOf(raggedPc.sheet)));
      check('no "undefined" survives it', !/undefined/.test(textOf(raggedPc.sheet)));
      check('no "NaN" either', !/NaN/.test(textOf(raggedPc.sheet)));
      check('and no "null" printed as a word', !/\bnull\b/.test(textOf(raggedPc.sheet)));
      check('a missing amount reads as unknown, never as $0.00', !/\$0\.00/.test(textOf(raggedPc.sheet)));
      raggedPc.panel.close();

      // -- the countdown, on this face's own clock ------------------------------
      const ticking = openPc({ finds: [find({ item_id: 't', title: 'TICK', type: 'AUCTION', ends_ct: '2026-09-20T13:40', ends_utc: '2026-09-20T18:40:00.000Z', one_of_one: true, serial: '1/1', num: 1, den: 1 })] });
      const tickValue = () => ticking.sheet.querySelector('.cards-countdown-value').textContent;
      check('an auction here counts down', tickValue() === '40m', tickValue());
      check('and prints Central clock time beside it', /ends 1:40 PM/.test(textOf(ticking.sheet)), textOf(ticking.sheet).slice(0, 300));
      check('on one shared interval', timers.live.size === 1);
      pcClock.advance(26 * MIN);
      timers.beat();
      check('inside the last quarter-hour the seconds appear', tickValue() === '14m 00s', tickValue());
      check('still without a hint of amber', countOf(ticking.sheet, 'cards-ends-soon') === 0);
      pcClock.advance(15 * MIN);
      timers.beat();
      check('past the hammer it reads ended', tickValue() === 'ended', tickValue());
      check('greyed, and still on the page', countOf(ticking.sheet, 'cards-ends-done') === 1 && /TICK/.test(textOf(ticking.sheet)));
      ticking.panel.close();
      check('and the sheet lets its clock go', timers.live.size === 0);

      const pcText = `${textOf(pcSheet)} ${textOf(pcBoard)}`;
      check('no "undefined", "NaN" or "Invalid Date" on the Watching face', !/undefined|NaN|Invalid Date/.test(pcText), pcText.slice(0, 160));
    } finally {
      for (const v of pcOpened) v.panel.close();
      pcClock.restore();
    }
    check('no Watching sheet is left ticking', timers.live.size === 0, String(timers.live.size));
    check('and none is left listening', docListenerCount('visibilitychange') === 0);

    // -- the ruling, as a source scan ----------------------------------------
    check('the Watching sheet builds its own rows', /function pcRow\(/.test(CARDS_SRC));
    const PC_REGION = faceRegion('Watching', 'function planFind(', 'function planShopItem(');
    check('the Watching region is the net and nothing else', /function pcBody\(/.test(PC_REGION) && !/function shopRow\(/.test(PC_REGION) && !/function render\(/.test(PC_REGION));
    check('and carries no gate vocabulary', PC_REGION.length > 500 && !/fmv|pctFmv|\.gate\b|\.max\b|cards-chip-max/i.test(PC_REGION), String(PC_REGION.length));

    // The 1/1 badge's gold and the warn amber are two different tokens
    // holding two different values, and this is what keeps them that way.
    const warnToken = (CARDS_CSS.match(/--warn:\s*([^;]+);/) || [])[1];
    const pcOneToken = (CARDS_CSS.match(/--pc-one:\s*([^;]+);/) || [])[1];
    check('the 1/1 badge has a colour token of its own', !!pcOneToken, String(pcOneToken));
    check('and it is not the warn amber', !!warnToken && warnToken.trim() !== (pcOneToken || '').trim(), `${warnToken} vs ${pcOneToken}`);
    check('the badge never reaches for --warn', !/\.pc-one\b[^{]*\{[^}]*var\(--warn\)/.test(CARDS_CSS));

    // -- the seen marks (CT6, CT7) --------------------------------------------
    console.log('\ncards — what this device has not scrolled through');
    {
      const KEY = 'helm.cards.seen';
      const hadStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
      const setStore = (value) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
      const store = (seed) => {
        const kept = seed === undefined ? {} : { [KEY]: typeof seed === 'string' ? seed : JSON.stringify(seed) };
        return { kept, getItem: (k) => (k in kept ? kept[k] : null), setItem(k, v) { kept[k] = v; }, keys: () => JSON.parse(kept[KEY]) };
      };
      const watchers = [];
      globalThis.IntersectionObserver = class {
        constructor(cb, opts) { Object.assign(this, { cb, opts, on: [], live: true }); watchers.push(this); }
        observe(n) { this.on.push(n); }
        disconnect() { this.live = false; }
      };
      const show = (row, ratio) => watchers[watchers.length - 1].cb([{ target: row, intersectionRatio: ratio, isIntersecting: ratio > 0 }]);
      const board = (st, finds = FINDS) => {
        setStore(st);
        const pnl = fakePanel();
        const root = new El('div');
        cards.render(root, cardsTile(deskData({ pc: pcPayload({ finds }) })), { id: 'cards', actions: pnl.actions });
        return { root, pnl, tap() { cardsTap(cardBtns(root)[0]); return pnl.last.body; } };
      };
      const pill = (v) => v.root.querySelectorAll('.cards-count').map((n) => n.textContent).join('|');
      const marked = (sheet) => sheet.querySelectorAll('.pc-row').filter((r) => r.querySelector('.cards-new-mark')).map((r) => r.querySelector('.cards-title').textContent).join('|');
      try {
        const first = store();
        check('no key: every find is baselined and nothing is counted', pill(board(first)) === '' && first.keys().join() === 'b1,b2,b3,o1,o2', first.kept[KEY]);
        check('an unreadable key is baselined again', pill(board(store('{nope'))) === '');

        const some = store(['b1', 'o1', 'o2']);
        const v = board(some);
        check('the pill counts the unseen finds, whatever `new` says', pill(v) === '2 NEW', pill(v));
        check('it is on Watching alone', !!cardBtns(v.root)[0].querySelector('.cards-count') && countOf(v.root, 'cards-count') === 1);
        check('drawing the face marks nothing seen', some.keys().length === 3);
        const sheet = v.tap();
        const rows = sheet.querySelectorAll('.pc-row');
        check('CT7: the unseen rows wear the mark, order as delivered', marked(sheet) === 'BOOK-TWO|BOOK-THREE', marked(sheet));
        check('opening the sheet marks nothing by itself', some.keys().length === 3);
        show(rows[1], 0.6);
        check('a row partly in view is still unseen', some.keys().length === 3 && marked(sheet) === 'BOOK-TWO|BOOK-THREE');
        show(rows[1], 1);
        check('fully in view: stored, and its mark stays while the sheet is open', some.keys().includes('b2') && !some.keys().includes('b3') && marked(sheet) === 'BOOK-TWO|BOOK-THREE', marked(sheet));
        v.pnl.close();
        check('the pill is right after the sheet closes', pill(v) === '1 NEW', pill(v));
        check('and the watch is let go', !watchers[watchers.length - 1].live);
        const again = v.tap();
        check('the next opening draws a seen row without its mark', marked(again) === 'BOOK-THREE', marked(again));
        show(again.querySelectorAll('.pc-row')[2], 1);
        v.pnl.close();
        check('at zero there is no pill', pill(v) === '' && countOf(v.root, 'cards-count') === 0);

        // A snapshot landing while the sheet is open: the pill redraws on the board that is up now.
        const mid = store(['b1', 'b2', 'o1', 'o2']);
        const old = board(mid);
        const midSheet = old.tap();
        const fresh = board(mid);
        show(midSheet.querySelectorAll('.pc-row')[2], 1);
        old.pnl.close();
        check('a board rebuilt behind the sheet gets the new count', pill(fresh) === '', pill(fresh));

        const byUrl = [find({ item_id: null, url: 'https://example.com/mock/pc/u' }), find({ item_id: null, url: null })];
        check('no item_id: the url is the key; neither, and it is never unseen', pill(board(store([]), byUrl)) === '1 NEW');

        const long = store(Array.from({ length: 2060 }, (_, i) => `old${i}`));
        const trim = board(long);
        const trimSheet = trim.tap();
        show(trimSheet.querySelectorAll('.pc-row')[0], 1);
        trim.pnl.close();
        check('the trim: what is in the snapshot plus the newest 2,000 (H2-53)', long.keys().length === 2001 && long.keys()[0] === 'old60' && long.keys()[2000] === 'b1', `${long.keys().length} ${long.keys()[0]}`);

        const boom = () => { throw new Error('blocked'); };
        for (const [label, st] of [['reads throw', { getItem: boom, setItem: boom }], ['writes throw', { getItem: () => null, setItem: boom }], ['there is none', undefined]]) {
          let threw = null;
          let out = '';
          try { const b = board(st); out = pill(b) + marked(b.tap()); b.pnl.close(); } catch (e) { threw = e; }
          check(`storage: ${label} → no pill, no marks, no throw`, !threw && out === '', threw ? threw.message : out);
        }
        const full = store(['b1']);
        const f = board(full);
        const fSheet = f.tap();
        full.setItem = boom;
        show(fSheet.querySelectorAll('.pc-row')[1], 1);
        f.pnl.close();
        check('a write that fails mid-sheet drops the marks and the pill', marked(fSheet) === '' && pill(f) === '');

        check('CT5: Selling and PC carry no chip in any of these', [v, old, fresh, trim, f].every((b) => cardBtns(b.root).slice(1).every((n) => !n.querySelector('.cards-count'))));
        delete globalThis.IntersectionObserver;
        const bare = board(store(['b1']));
        check('a browser with no IntersectionObserver still opens the sheet', marked(bare.tap()) === 'BOOK-TWO|BOOK-THREE|ONE-ONE|ONE-TWO');
        bare.pnl.close();

        // -- tracking: a pin on an auction, kept on this device --------------
        const TKEY = 'helm.cards.track';
        const both = (seenSeed, trackSeed) => {
          const kept = { [KEY]: JSON.stringify(seenSeed) };
          if (trackSeed !== undefined) kept[TKEY] = typeof trackSeed === 'string' ? trackSeed : JSON.stringify(trackSeed);
          return { kept, getItem: (k) => (k in kept ? kept[k] : null), setItem(k, v) { kept[k] = v; }, pins: () => JSON.parse(kept[TKEY] || '[]') };
        };
        const AUCTIONS = [
          find({ item_id: 'f1', title: 'FIX-ONE' }),
          find({ item_id: 'a1', title: 'AUC-ONE', type: 'AUCTION', ends_utc: '2099-01-01T00:00:00.000Z', bids: 3 }),
          find({ item_id: 'a2', title: 'AUC-TWO', type: 'AUCTION', ends_utc: '2099-01-02T00:00:00.000Z', bids: 1, one_of_one: true }),
          find({ item_id: 'a3', title: 'AUC-THREE', type: 'AUCTION', ends_utc: '2099-01-03T00:00:00.000Z' }),
        ];
        const ALL = ['f1', 'a1', 'a2', 'a3'];
        const titles = (sheet) => sheet.querySelectorAll('.cards-title').map((n) => n.textContent).join('|');
        const headsOf = (sheet) => sheet.querySelectorAll('.cards-head').map((n) => n.textContent).join('|');
        const pinsOf = (sheet) => sheet.querySelectorAll('.pc-track');
        const press = (btn) => { const seenEvt = { prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } }; btn.listeners.click[0](seenEvt); return seenEvt; };
        const foot = (v) => v.root.querySelectorAll('.tile-foot').map((n) => n.textContent)[0] || '';

        {
          // H2-52: how old the engine's bid is, in Central, and only for an instant it sent.
          const aged = board(both([]), [
            { ...AUCTIONS[1], bid_at: '2027-01-02T01:48:00Z' },
            { ...AUCTIONS[2], bid_at: '2027-01-01T19:48' },
            AUCTIONS[3],
            { ...AUCTIONS[0], bid_at: '2027-01-02T01:48:00Z' },
          ]);
          const agedRows = aged.tap().querySelectorAll('.pc-row').map((r) => r.querySelector('.pc-foot-line'));
          check('H2-52: an auction prints its bid, then `as of` and the Central time', /^3 bids·as of 7:48 PM/.test(agedRows[0].textContent), agedRows[0].textContent);
          check('  in the readout style', agedRows[0].querySelectorAll('.readout').map((n) => n.textContent).join() === 'as of 7:48 PM');
          check('  no stamp, one with no offset, or not an auction: no age', agedRows.slice(1).every((n) => !/as of/.test(n.textContent)));
          aged.pnl.close();
        }
        const none = both(['f1', 'a1']);
        const t = board(none, AUCTIONS);
        const tSheet = t.tap();
        check('track: only auction rows carry a pin', pinsOf(tSheet).length === 3 && !tSheet.querySelectorAll('.pc-row')[0].querySelector('.pc-track'));
        check('track: nothing pinned is one list with no heads', headsOf(tSheet) === '' && titles(tSheet) === 'FIX-ONE|AUC-ONE|AUC-TWO|AUC-THREE');
        check('track: an unpinned pin reads Track, unpressed', pinsOf(tSheet)[0].textContent === 'Track' && pinsOf(tSheet)[0].getAttribute('aria-pressed') === 'false');
        const feet = tSheet.querySelectorAll('.pc-row').map((r) => r.querySelector('.pc-foot-line').textContent);
        check('track: the engine\'s bid count is printed, singular and plural, and absent when not sent', /^3 bids·/.test(feet[1]) && /^1 bid·/.test(feet[2]) && !/bid/.test(feet[3]) && !/bid/.test(feet[0]), feet.join(' || '));
        const evt = press(pinsOf(tSheet)[1]);
        check('track: a tap stores the key and never reaches the row\'s link', none.pins().join() === 'a2' && evt.prevented && evt.stopped);
        check('track: the pin reads Tracking, pressed, and the row stays where it is', pinsOf(tSheet)[1].textContent === 'Tracking' && pinsOf(tSheet)[1].getAttribute('aria-pressed') === 'true' && titles(tSheet) === 'FIX-ONE|AUC-ONE|AUC-TWO|AUC-THREE');
        check('track: a pin marks nothing seen', JSON.parse(none.kept[KEY]).join() === 'f1,a1', none.kept[KEY]);
        t.pnl.close();
        check('track: the face counts it once the sheet closes', /· 1 tracking$/.test(foot(t)), foot(t));
        const tAgain = t.tap();
        check('track: the next opening leads with it under its own head', headsOf(tAgain) === 'Tracking|Everything else' && titles(tAgain) === 'AUC-TWO|FIX-ONE|AUC-ONE|AUC-THREE', titles(tAgain));
        check('track: every find is still drawn once', tAgain.querySelectorAll('.pc-row').length === 4);
        press(pinsOf(tAgain)[0]);
        check('track: a second tap unpins', none.pins().length === 0 && pinsOf(tAgain)[0].textContent === 'Track');
        t.pnl.close();
        check('track: and the face stops counting it', !/tracking/.test(foot(t)), foot(t));

        const every = both(ALL, ['a1']);
        const e = board(every, [AUCTIONS[1]]);
        check('track: every find pinned draws no empty second section', headsOf(e.tap()) === 'Tracking' && e.pnl.last.body.querySelectorAll('.pc-list').length === 1);
        e.pnl.close();
        const twoTabs = both(ALL, []);
        const tab = board(twoTabs, AUCTIONS);
        const tabSheet = tab.tap();
        twoTabs.kept[TKEY] = JSON.stringify(['a3']);
        press(pinsOf(tabSheet)[0]);
        tab.pnl.close();
        check('track: a pin made in another tab survives a pin made here', twoTabs.pins().slice().sort().join() === 'a1,a3', twoTabs.pins().join());
        const mixedPin = both(['f1'], ['a1']);
        const mp = board(mixedPin, AUCTIONS);
        const mpSheet = mp.tap();
        check('track: an unseen find that is pinned wears its mark in the Tracking list', marked(mpSheet) === 'AUC-ONE|AUC-TWO|AUC-THREE' && titles(mpSheet).startsWith('AUC-ONE|'));
        mp.pnl.close();

        const seeded = both(ALL, ['zz-gone', 'a3', 'a1']);
        const s2 = board(seeded, AUCTIONS);
        check('track: the face counts only pins whose find is in the snapshot', /· 2 tracking$/.test(foot(s2)), foot(s2));
        check('track: pinned rows keep the delivered order', titles(s2.tap()) === 'AUC-ONE|AUC-THREE|FIX-ONE|AUC-TWO');
        s2.pnl.close();
        const opened = (st, list) => { const b = board(st, list); const sheet = b.tap(); b.pnl.close(); return sheet; };
        check('track: drawing and opening store nothing', seeded.pins().join() === 'zz-gone,a3,a1');
        const many = both(ALL, Array.from({ length: 70 }, (_, i) => `gone${i}`));
        const m = board(many, AUCTIONS);
        press(pinsOf(m.tap())[0]);
        m.pnl.close();
        check('track: the trim keeps the snapshot\'s pins plus the newest 50 others', many.pins().length === 51 && many.pins()[0] === 'gone20' && many.pins()[50] === 'a1', `${many.pins().length} ${many.pins()[0]}`);
        check('track: an unreadable key is nothing tracked, and the pins still draw', pinsOf(opened(both(ALL, '{nope'), AUCTIONS)).length === 3);
        check('track: a key that is not an array is nothing tracked', !/tracking/.test(foot(board(both(ALL, '{"a1":true}'), AUCTIONS))));
        const blocked = board({ getItem: () => { throw new Error('blocked'); }, setItem() {} }, AUCTIONS);
        check('track: storage that throws draws no pin and no count', pinsOf(blocked.tap()).length === 0 && !/tracking/.test(foot(blocked)));
        blocked.pnl.close();
        const full2 = both(ALL, []);
        const fb = board(full2, AUCTIONS);
        const fbSheet = fb.tap();
        full2.setItem = () => { throw new Error('full'); };
        let threwPin = null;
        try { press(pinsOf(fbSheet)[0]); } catch (e) { threwPin = e; }
        fb.pnl.close();
        check('track: a write that fails hides the pin and never throws', !threwPin && pinsOf(fbSheet)[0].getAttribute('hidden') === '' && !/tracking/.test(foot(fb)));
        check('track: no key, no url — no pin', pinsOf(opened(both([]), [find({ item_id: null, url: null, type: 'AUCTION', ends_utc: '2099-01-01T00:00:00.000Z' })])).length === 0);
      } finally {
        delete globalThis.IntersectionObserver;
        if (hadStorage) Object.defineProperty(globalThis, 'localStorage', hadStorage); else delete globalThis.localStorage;
      }
    }

    // -- 🏷️ Selling (data.shop): Matt's own storefront, and the ruling about age ---
    //
    // PC is neither a gate nor a hunt. Most of what is below is about what
    // must NOT be on the screen: no FMV, no ✓, no MAX, no serial, no grade —
    // and above all NO COLOUR ON THE AGE. Matt owns this board and has ruled
    // that it does not narrate his own shop back at him, so `days_listed` is
    // a plain grey number at three days and at three hundred.
    console.log('\ncards — 🏷️ Selling (data.shop)');

    const shopOpened = [];
    function openShop(over = {}, rest = {}) {
      for (const v of shopOpened) v.panel.close();
      const pnl = fakePanel();
      const board = new El('div');
      cards.render(board, cardsTile(shopData(over, rest)), { id: 'cards', actions: pnl.actions });
      cardsTap(cardBtns(board)[1]);
      const view = { board, panel: pnl, sheet: pnl.last.body };
      shopOpened.push(view);
      return view;
    }

    try {
      const shopView = openShop();
      const shopBoard = shopView.board;
      const shopSheet = shopView.sheet;

      // -- the board ---------------------------------------------------------
      check('Selling is the second button', labelsOf(shopBoard).join('|') === 'Watching|Selling|PC', labelsOf(shopBoard).join('|'));
      check('it is live, not greyed', !cardBtns(shopBoard)[1].className.includes('cards-btn-soon'));
      check('and it opens its own sheet, titled Selling', shopView.panel.last.title === 'Selling', shopView.panel.last.title);
      check('CT5: no chip on the button', countOf(shopBoard, 'cards-count') === 0);
      check('the faint line says what is listed', /4 listed/.test(textOf(shopBoard)), textOf(shopBoard));
      check('and what has dropped off', /2 dropped off/.test(textOf(shopBoard)), textOf(shopBoard));
      check('no amber dot on this face', countOf(shopBoard, 'cards-dot') === 0);

      const noneGone = openShop({ gone: [] });
      check('nothing dropped off says nothing, rather than "0 dropped off"', !/dropped off/.test(textOf(noneGone.board)), textOf(noneGone.board));
      check('but still says what is listed', /4 listed/.test(textOf(noneGone.board)));
      noneGone.panel.close();

      // -- shop: null --------------------------------------------------------
      const noShop = new El('div');
      cards.render(noShop, cardsTile({ watch: null, shop: null, pc: pcPayload() }), { id: 'cards', actions: {} });
      check('shop: null greys the PC button', /soon/.test(cardBtns(noShop)[1].textContent) && cardBtns(noShop)[1].className.includes('cards-btn-soon'));
      check('still labelled Selling', labelsOf(noShop)[1] === 'Selling');
      check('and that button is inert', cardBtns(noShop)[1].getAttribute('disabled') === 'disabled');
      check('while Watching stays live', !cardBtns(noShop)[0].className.includes('cards-btn-soon'));
      check('with no PC line under the menu', !/listed/.test(textOf(noShop)));

      // -- the totals (CT8) --------------------------------------------------
      check('a payload with no ask_total draws LISTED alone', cellsOf(shopSheet) === 'listed 4', cellsOf(shopSheet));
      const asking = openShop({ ask_total: 1234.5 });
      check('with one: LISTED and ASKING, the engine\'s figure and not the rows\' sum', cellsOf(asking.sheet) === 'listed 4|asking $1,234.50', cellsOf(asking.sheet));
      check('the cells come first', asking.sheet.childNodes[0].className === 'bets-stats');
      asking.panel.close();

      // -- the Listed section ------------------------------------------------
      const shopHeads = shopSheet.querySelectorAll('.cards-head').map((h) => h.textContent);
      check('two sections, listed then gone', shopHeads.join('|') === 'Listed|No longer active', shopHeads.join('|'));
      const shopTitles = shopSheet.querySelectorAll('.shop-row').map((r) => r.querySelector('.cards-title').textContent);
      check('every listing is a row, in the order delivered', shopTitles.join('|') === 'OFFERS-ONE|LOT-AUCTION|NO-DAYS|PLAIN-ONE', shopTitles.join('|'));
      const shopLines = shopSheet.querySelectorAll('.shop-line').map((n) => n.textContent);
      check('a row leads with its asking price', /\$128\.00/.test(shopLines[0]), shopLines[0]);

      // -- the chips ---------------------------------------------------------
      check('a listing that takes offers says OBO', countOf(shopSheet, 'cards-chip-obo') === 2, String(countOf(shopSheet, 'cards-chip-obo')));
      check('and an auction says AUCTION instead', /AUCTION/.test(shopLines[1]) && !/OBO/.test(shopLines[1]), shopLines[1]);
      check('the format chip is the neutral tone, never a ranked one', shopSheet.querySelectorAll('.cards-chip').every((c) => !/max|band/.test(c.className)));
      check('a plain BIN says neither', !/OBO|AUCTION/.test(shopLines[3]), shopLines[3]);
      check('and never spells out "BIN"', !/\bBIN\b/.test(textOf(shopSheet)));
      const noOffers = openShop({ listings: [shopItem({ type: 'OBO', offers: false })] });
      check('offers: false wears no OBO chip, whatever the type says', countOf(noOffers.sheet, 'cards-chip-obo') === 0);
      noOffers.panel.close();
      const auctionOffers = openShop({ listings: [shopItem({ type: 'AUCTION', offers: true })] });
      check('an auction that also takes offers still reads AUCTION', /AUCTION/.test(textOf(auctionOffers.sheet)) && countOf(auctionOffers.sheet, 'cards-chip-obo') === 0);
      auctionOffers.panel.close();

      // -- the age: a number, never a verdict --------------------------------
      check('a listing says how long it has been up', /68 days/.test(shopLines[0]), shopLines[0]);
      const oneDay = openShop({ listings: [shopItem({ days_listed: 1 })] });
      check('and one day up is not "1 days"', /\b1 day(?!s)/.test(oneDay.sheet.querySelector('.shop-line').textContent), oneDay.sheet.querySelector('.shop-line').textContent);
      oneDay.panel.close();
      const noDays = shopLines[2];
      check('a listing with no age drops the clause entirely', !/day/.test(noDays), noDays);
      check('printing no "null", "NaN" or "undefined" in its place', !/null|NaN|undefined/i.test(noDays), noDays);
      const ageBanned = ['warn', 'cards-warn', 'danger', 'bad', 'stale', 'cards-stale', 'shop-days-warn', 'shop-days-old', 'cards-ends-soon'];
      for (const cls of ageBanned) {
        check(`no .${cls} on any PC row, at any age`, countOf(shopSheet, cls) === 0);
      }
      const ancient = openShop({ listings: [shopItem({ item_id: 'old', title: 'ANCIENT', days_listed: 365 })] });
      check('a listing 365 days old still renders', /365 days/.test(textOf(ancient.sheet)));
      check('with the same class as a fresh one', ancient.sheet.querySelector('.shop-days').className === 'shop-days', ancient.sheet.querySelector('.shop-days').className);
      check('and no warning class anywhere on its row', ageBanned.every((c) => countOf(ancient.sheet, c) === 0));
      check('nor any word editorialising about it', !/\bstale\b|\bold\b|no offers|sitting/i.test(textOf(ancient.sheet)), textOf(ancient.sheet).slice(0, 200));
      ancient.panel.close();

      // -- photos and links ---------------------------------------------------
      const shopImgs = shopSheet.querySelectorAll('IMG');
      check('a photo is a photo', shopImgs.length === 3 && shopImgs[0].getAttribute('src') === 'https://example.com/mock/shop/1.jpg');
      check('and leaks no referrer', shopImgs.every((i) => i.getAttribute('referrerpolicy') === 'no-referrer'));
      check('a listing with no photo holds the space instead', countOf(shopSheet, 'cards-thumb-none') === 1);
      check('no broken img is emitted for it', shopImgs.every((i) => !!i.getAttribute('src')));
      const shopLinks = shopSheet.querySelectorAll('.shop-row');
      check('every live listing is tappable', shopLinks.length === 4 && shopLinks.every((r) => r.tagName === 'A'));
      check('opening a new tab, with no handle on this page', shopLinks.every((a) => a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel') || '')));
      const junkShop = openShop({ listings: [shopItem({ title: 'JUNK-URL', url: 'javascript:alert(1)' })] });
      check('a javascript: url is inert, and the row survives', junkShop.sheet.querySelectorAll('A').length === 0 && /JUNK-URL/.test(textOf(junkShop.sheet)));
      junkShop.panel.close();

      // -- No longer active ---------------------------------------------------
      check('the dropped-off section is headed "No longer active"', shopHeads.includes('No longer active'));
      check('and the word "Sold" is on no section header', !shopSheet.querySelectorAll('.cards-head').some((h) => /Sold/.test(h.textContent)), shopHeads.join('|'));
      check('the ambiguity is said out loud, once', countOf(shopSheet, 'shop-note') === 1 && /can't tell them apart/.test(textOf(shopSheet)));
      const goneRows = shopSheet.querySelectorAll('.shop-gone-row');
      check('every gone listing is a row', goneRows.length === 2);
      check('carrying its title', /GONE-ONE/.test(goneRows[0].textContent) && /GONE-TWO/.test(goneRows[1].textContent));
      check('its last asking price', /\$410\.00/.test(goneRows[0].textContent), goneRows[0].textContent);
      check('and how long it has been gone, verbatim', /since 2026-09-18/.test(goneRows[0].textContent), goneRows[0].textContent);
      check('a gone row is not a link', goneRows.every((r) => r.tagName === 'DIV'));
      check('and carries no click handler either', goneRows.every((r) => !r.listeners || !r.listeners.click));
      const goneLess = openShop({ gone: [] });
      check('nothing gone means no section at all', !/No longer active/.test(textOf(goneLess.sheet)));
      check('nor the muted line under it', countOf(goneLess.sheet, 'shop-note') === 0);
      check('nor an empty state pretending something is missing', countOf(goneLess.sheet, 'shop-gone-row') === 0);
      goneLess.panel.close();

      // -- NOTHING here may read as a gate or a Watching find ------------------
      for (const banned of [
        'cards-fmv', 'cards-fmv-good', 'cards-fmv-muted', 'cards-check', 'cards-chip-max',
        'cards-chip-band', 'cards-bookage', 'cards-row', 'cards-money', 'cards-allin',
        'cards-nb-row', 'cards-fold', 'cards-ends', 'cards-countdown',
        'pc-row', 'pc-list', 'pc-serial', 'pc-grade', 'pc-one', 'pc-line', 'pc-marks', 'pc-showing',
      ]) {
        check(`no .${banned} anywhere in the PC sheet`, countOf(shopSheet, banned) === 0);
      }
      const shopRowsText = shopSheet.querySelectorAll('.shop-list, .shop-gone, .cards-head').map((n) => n.textContent).join(' ');
      check('no ✓ on the rows', !/✓/.test(shopRowsText));
      check('no percentage of anything', !/%/.test(shopRowsText) && !/of FMV/i.test(shopRowsText));
      check('no MAX bid', !/\bMAX\b/.test(shopRowsText));
      check('no gate language', !/\bgate\b/i.test(textOf(shopSheet)));
      check('no serial and no grade', !/\bPSA \d|\bBGS \d|\bSGC \d/.test(shopRowsText) && !/⬥|◆|★/.test(shopRowsText));
      // Out of scope by ruling. The footer is excluded deliberately: it is
      // the vault's own line, and names watchers and offers to say they live
      // in the eBay app — the opposite of the affordance this looks for.
      check('no watchers on the rows', !/watcher/i.test(shopRowsText));
      check('no pending offers on the rows', !/pending offer/i.test(shopRowsText));
      check('and nothing promising either "soon"', !/soon|coming/i.test(shopRowsText));

      // -- the footer ---------------------------------------------------------
      check('one footer, at the bottom', countOf(shopSheet, 'cards-foot') === 1);
      check('the vault\'s words plus eBay\'s credit', shopSheet.querySelector('.cards-foot').textContent === `${SHOP_FOOTER} · eBay data via Browse API`, shopSheet.querySelector('.cards-foot').textContent);
      const noFooter = openShop({}, { shop_footer: null });
      check('a payload with no footer still credits eBay', noFooter.sheet.querySelector('.cards-foot').textContent === 'eBay data via Browse API');
      noFooter.panel.close();

      // -- empty, ragged, half-broken -----------------------------------------
      const emptyShop = openShop({ listings: [], gone: [], active: 0 });
      check('an empty shop says so rather than going blank', /Nothing listed right now/.test(textOf(emptyShop.sheet)));
      check('the section is still headed', emptyShop.sheet.querySelector('.cards-head').textContent === 'Listed');
      check('CT8: and zero is a figure', cellsOf(emptyShop.sheet) === 'listed 0', cellsOf(emptyShop.sheet));
      check('with no gone section over nothing', !/No longer active/.test(textOf(emptyShop.sheet)));
      check('and the footer still appears once', countOf(emptyShop.sheet, 'cards-foot') === 1);
      check('the board still says so on the faint line', /0 listed/.test(textOf(emptyShop.board)));
      emptyShop.panel.close();

      const shopErrors = openShop({ errors: ['eBay Browse API: the storefront sweep timed out'] });
      check('what the sweep could not reach is said at the top', /feed trouble: eBay Browse API: the storefront sweep timed out/.test(textOf(shopErrors.sheet)));
      check('and the listings it DID get still render', countOf(shopErrors.sheet, 'shop-row') === 4);
      shopErrors.panel.close();

      // A shop face carrying fields this page has never heard of, and none of
      // the ones it looks for: the sheet opens, says what it honestly knows,
      // and neither throws nor invents a storefront out of `queue` and `note`.
      const grown = openShop({ listings: undefined, gone: undefined, active: undefined, queue: 2, note: 'shipped' });
      check('a shop face of unknown shape still opens its own sheet', /Nothing listed right now/.test(textOf(grown.sheet)));
      check('without choking on fields it does not know', !/undefined|NaN/.test(textOf(grown.sheet)));
      grown.panel.close();

      let raggedShopThrew = null;
      let raggedShop = null;
      try {
        raggedShop = openShop({
          listings: [{ item_id: 'r' }, { title: 'HALF', price: 10 }, null, 'nope'],
          gone: [{ item_id: 'g' }, null],
          active: null,
        });
      } catch (e) { raggedShopThrew = e; }
      check('a half-missing payload never throws', !raggedShopThrew, raggedShopThrew && raggedShopThrew.message);
      check('every entry still lays out as a row', raggedShop && countOf(raggedShop.sheet, 'shop-row') === 4);
      check('a listing with no title says so', /\(untitled listing\)/.test(textOf(raggedShop.sheet)));
      check('a gone entry with nothing in it still lays out', countOf(raggedShop.sheet, 'shop-gone-row') === 2);
      check('no "undefined" survives it', !/undefined/.test(textOf(raggedShop.sheet)));
      check('no "NaN" either', !/NaN/.test(textOf(raggedShop.sheet)));
      check('and no "null" printed as a word', !/\bnull\b/.test(textOf(raggedShop.sheet)));
      check('CT8: a figure that never arrived draws no cell', cellsOf(raggedShop.sheet) === '');
      raggedShop.panel.close();

      // -- nothing ticks in here ----------------------------------------------
      check('the PC sheet starts no clock', timers.live.size === 0, String(timers.live.size));
      check('and registers no visibility listener', docListenerCount('visibilitychange') === 0);

      // -- both faces at once, and neither bleeds -----------------------------
      const bothPanel = fakePanel();
      const both = withNow(NOW_UTC, () => {
        const r = new El('div');
        cards.render(r, cardsTile(deskData()), { id: 'cards', actions: bothPanel.actions });
        return r;
      });
      check('three live buttons', labelsOf(both).join('|') === 'Watching|Selling|PC' && countOf(both, 'cards-btn-soon') === 0);
      withNow(NOW_UTC, () => cardsTap(cardBtns(both)[0]));
      const watchingAgain = bothPanel.last.body;
      check('the Watching sheet is untouched by the PC face', countOf(watchingAgain, 'pc-row') === 5 && countOf(watchingAgain, 'pc-serial') === 5);
      check('and carries no PC (shop) row', countOf(watchingAgain, 'shop-row') === 0 && countOf(watchingAgain, 'shop-gone-row') === 0);
      withNow(NOW_UTC, () => cardsTap(cardBtns(both)[1]));
      const pcAgain = bothPanel.last.body;
      check('the PC sheet is untouched too', countOf(pcAgain, 'shop-row') === 4 && countOf(pcAgain, 'shop-gone-row') === 2);
      check('and carries no Watching row', countOf(pcAgain, 'pc-row') === 0 && countOf(pcAgain, 'pc-serial') === 0);
      bothPanel.close();

      const shopText = `${textOf(shopSheet)} ${textOf(shopBoard)}`;
      check('no "undefined", "NaN" or "Invalid Date" on the PC face', !/undefined|NaN|Invalid Date/.test(shopText), shopText.slice(0, 160));
    } finally {
      for (const v of shopOpened) v.panel.close();
    }
    check('no PC sheet is left ticking', timers.live.size === 0, String(timers.live.size));
    check('and none is left listening', docListenerCount('visibilitychange') === 0);

    // -- the ruling, as a source scan ----------------------------------------
    check('the PC sheet builds its own rows', /function shopRow\(/.test(CARDS_SRC));
    const SHOP_REGION = faceRegion('Selling', 'function planShopItem(', 'function planKeeper(');
    check('the PC region is the storefront and nothing else', /function shopBody\(/.test(SHOP_REGION) && !/function pcRow\(/.test(SHOP_REGION) && !/function render\(/.test(SHOP_REGION));
    check('and never borrows the Watching row', SHOP_REGION.length > 500 && !/pcRow|serialBadge|gradeChip/.test(SHOP_REGION), String(SHOP_REGION.length));
    check('nor a countdown', !/msUntil|countdown|endsLine|startClock/.test(SHOP_REGION));
    // The age ruling, held at the source: there is no branch on `days` that
    // picks a class, and no warn token within reach of one.
    check('the age is never branched on for a class', !/days\s*[<>]=?|days_listed\s*[<>]=?/.test(SHOP_REGION), SHOP_REGION.slice(0, 80));
    const SHOP_CLASSES = [...SHOP_REGION.matchAll(/cls:\s*([^,}\n]+)/g)].map((m) => m[1].trim());
    check('every class it emits is a bare literal', SHOP_CLASSES.length > 5 && SHOP_CLASSES.every((c) => /^'[a-z0-9 -]+'$/.test(c)), SHOP_CLASSES.join(' | '));
    check('so no branch can pick a tone from an age', !/cards-warn|--warn|-danger|-stale|shop-days-/.test(SHOP_REGION));
    check('the stylesheet colours no age either', !/\.shop-days[^{]*\{[^}]*var\(--(warn|bad)\)/.test(CARDS_CSS));
    check('and defines exactly one rule for it', (CARDS_CSS.match(/\.shop-days\b/g) || []).length === 1, String((CARDS_CSS.match(/\.shop-days\b/g) || []).length));
    // Out of scope by ruling — not "later", not a stub.
    check('the module names no watcher affordance', !/watcher/i.test(CARDS_SRC));
    check('nor a pending-offer one', !/pending_offer|pendingOffer/i.test(CARDS_SRC));

    // -- 🎖️ PC (data.keep): the keepers, NOT for sale ------------------------
    //
    // PC is not a gate and not a store. The sheet prints basis and book and
    // nothing that asks Matt to buy, sell or list anything. `still_listed` is
    // a faint note that a delist is owed — muted, uncoloured, never a nag —
    // and `item_url` never reaches the DOM: the lookup is the search.
    console.log('\ncards — 🎖️ PC (data.keep)');

    const keepOpened = [];
    function openKeep(over = {}, rest = {}) {
      for (const v of keepOpened) v.panel.close();
      const pnl = fakePanel();
      const board = new El('div');
      cards.render(board, cardsTile(deskData({ keep: keepPayload(over), ...rest })), { id: 'cards', actions: pnl.actions });
      cardsTap(cardBtns(board)[2]);
      const view = { board, panel: pnl, sheet: pnl.last.body, teardown: pnl.last.teardown };
      keepOpened.push(view);
      return view;
    }

    try {
      const keepView = openKeep();
      const keepBoard = keepView.board;
      const keepSheet = keepView.sheet;

      // -- the board ---------------------------------------------------------
      check('PC is the third button', labelsOf(keepBoard)[2] === 'PC', labelsOf(keepBoard).join('|'));
      check('wearing 🎖️', cardBtns(keepBoard)[2].querySelector('.cards-emoji').textContent === '🎖️');
      check('in its own tone', cardBtns(keepBoard)[2].className.includes('cards-btn-keep'), cardBtns(keepBoard)[2].className);
      check('CT5: no chip on the button', countOf(keepBoard, 'cards-count') === 0);
      check('it opens its own sheet, titled PC', keepView.panel.last.title === 'PC', keepView.panel.last.title);
      check('and the builder hands back no teardown', keepView.teardown === null);
      check('the PC sheet starts no clock', timers.live.size === 0, String(timers.live.size));
      check('nor a visibility listener', docListenerCount('visibilitychange') === 0);

      // -- keep: null ---------------------------------------------------------
      const noKeep = new El('div');
      cards.render(noKeep, cardsTile(deskData({ keep: null })), { id: 'cards', actions: {} });
      check('keep: null greys the PC button to soon', /soon/.test(cardBtns(noKeep)[2].textContent) && cardBtns(noKeep)[2].className.includes('cards-btn-soon'));
      check('still three buttons, still labelled PC', cardBtns(noKeep).length === 3 && labelsOf(noKeep)[2] === 'PC');
      check('and that button is inert', cardBtns(noKeep)[2].getAttribute('disabled') === 'disabled');
      check('while the other two stay live', countOf(noKeep, 'cards-btn-soon') === 1);

      // -- the totals (CT9) ---------------------------------------------------
      const netCell = (v) => v.sheet.querySelectorAll('.stat').find((c) => c.childNodes[0].textContent === 'net');
      check('CARDS, BOOK, BASIS and NO BOOK; no NET when the two agree', cellsOf(keepSheet) === 'cards 5|book $705.00|basis $705.00|no book 1', cellsOf(keepSheet));
      check('the one-line board is gone', countOf(keepSheet, 'keep-board') === 0 && !/keep-board/.test(CARDS_CSS));
      const netView = openKeep({ book_total: 755 });
      check('a net up: signed, good, before NO BOOK', cellsOf(netView.sheet) === 'cards 5|book $755.00|basis $705.00|net +$50.00|no book 1' && netCell(netView).className === 'stat good', cellsOf(netView.sheet));
      const underView = openKeep({ book_total: 690, no_book: 0 });
      check('a net down: signed, bad; no_book 0 draws nothing', cellsOf(underView.sheet) === 'cards 5|book $690.00|basis $705.00|net -$15.00' && netCell(underView).className === 'stat bad', cellsOf(underView.sheet));
      check('float dust is not a net', !netCell(openKeep({ book_total: 705.0000001 })));
      for (const side of ['book_total', 'basis_total']) {
        const one = openKeep({ [side]: null });
        check(`no ${side}: neither its cell nor a net`, one.sheet.querySelectorAll('.stat').length === 3 && !netCell(one), cellsOf(one.sheet));
      }

      // -- the rows -------------------------------------------------------------
      const keepRows = keepSheet.querySelectorAll('.keep-row');
      check('one row per keeper, in payload order', keepRows.map((r) => r.querySelector('.keep-player').textContent).join('|') === 'KEEP-ONE|KEEP-TWO|KEEP-THREE|KEEP-FOUR|KEEP-FIVE');
      const sets = keepRows.map((r) => (r.querySelector('.keep-set') || { textContent: '' }).textContent);
      check('the set line is year set #card', sets[0] === '2023 Prism Foundry #334' && sets[1] === '2024 Ironsides Chrome #IC-21', sets.join('|'));
      check('missing parts are omitted cleanly — no "null", no stray "#"', sets[4] === '2021', sets[4]);
      const badgeOf = (r) => r.querySelector('.pc-serial');
      check('the 1/1 wears the gold badge and ★', badgeOf(keepRows[0]).className.includes('pc-one') && /★/.test(badgeOf(keepRows[0]).textContent) && /1\/1/.test(badgeOf(keepRows[0]).textContent));
      check('the 001/N is a plain ⬥ serial', !badgeOf(keepRows[1]).className.includes('pc-one') && /⬥/.test(badgeOf(keepRows[1]).textContent) && /001\/150/.test(badgeOf(keepRows[1]).textContent));
      check('gold on the 1/1 only', countOf(keepSheet, 'pc-one') === 1);
      check('no badge at all on the null-serial row', !badgeOf(keepRows[2]));
      check('a grade chip when graded', /PSA 9/.test(keepRows[0].textContent) && !!keepRows[2].querySelector('.pc-grade'));
      check('and none when not', !keepRows[3].querySelector('.pc-grade'));
      const moneyOf = (r) => r.querySelector('.keep-money').textContent;
      check('the money line is basis · book', moneyOf(keepRows[0]) === 'basis $420.00·book $420.00', moneyOf(keepRows[0]));
      check('no book reads "no book", muted', /no book/.test(moneyOf(keepRows[4])) && !!keepRows[4].querySelector('.keep-nobook'));
      check('and never a zero for that row', !/\$0\.00|\b0\b/.test(keepRows[4].textContent), keepRows[4].textContent);
      check('booked prints verbatim', /booked 2026-09-23/.test(keepRows[0].textContent), keepRows[0].textContent);
      const listed = keepSheet.querySelectorAll('.keep-listed');
      check('still listed marks exactly one row', listed.length === 1 && /still listed/.test(keepRows[3].textContent));
      check('carrying no class but its own', listed[0].className === 'keep-listed', listed[0].className);
      const tokensIn = (sel) => {
        const re = new RegExp(`${sel.replace('.', '\\.')}(?![\\w-])[^{]*\\{([^}]*)\\}`, 'g');
        return [...CARDS_CSS.matchAll(re)].flatMap((m) => [...m[1].matchAll(/var\((--[\w-]+)\)/g)].map((v) => v[1]));
      };
      const listedTokens = tokensIn('.keep-listed');
      check('the stylesheet gives still-listed only the muted text colour', listedTokens.length > 0 && listedTokens.every((t) => t === '--text-faint'), listedTokens.join(','));
      check('and the foot line it sits in is muted too', tokensIn('.keep-foot').every((t) => t === '--text-faint'), tokensIn('.keep-foot').join(','));
      check('the button carries no listed count', !/listed/.test(cardBtns(keepBoard)[2].textContent));
      check('every row is a link to its search', keepRows.every((r, i) => r.tagName === 'A' && r.getAttribute('href') === KEEPERS[i].search_url));
      check('in a new tab, with no handle on this page', keepRows.every((a) => a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel') || '')));
      check('item_url never reaches the DOM', !/NEVER-SHOWN|keep\/item/.test(shape(keepSheet)) && !/NEVER-SHOWN/.test(shape(keepBoard)));
      const junkKeep = openKeep({ cards: [keeper({ player: 'JUNK', search_url: 'javascript:alert(1)' })] });
      check('a junk search url is inert, and the row survives', junkKeep.sheet.querySelectorAll('A').length === 0 && /JUNK/.test(textOf(junkKeep.sheet)));

      // -- the footer -----------------------------------------------------------
      check('one footer: the vault\'s line and the source', countOf(keepSheet, 'cards-foot') === 1 && keepSheet.querySelector('.cards-foot').textContent === `${KEEP_FOOTER} · Breaker tracker (test)`, keepSheet.querySelector('.cards-foot').textContent);

      // -- not a gate, not a store ----------------------------------------------
      for (const banned of ['cards-fmv', 'cards-fmv-good', 'cards-check', 'cards-chip-max', 'cards-chip-band', 'cards-bookage', 'cards-ends-soon', 'shop-gone-row', 'shop-row']) {
        check(`no .${banned} anywhere in the PC sheet`, countOf(keepSheet, banned) === 0);
      }
      const footText = keepSheet.querySelector('.cards-foot').textContent;
      const keepText = textOf(keepSheet).replace(footText, '');
      for (const [label, re] of [['✓', /✓/], ['%', /%/], ['MAX', /\bMAX\b/], ['floor', /floor/i], ['gap', /\bgap\b/i], ['underwater', /underwater/i], ['list it', /list it/i], ['sell', /sell/i]]) {
        check(`no "${label}" on the PC sheet`, !re.test(keepText), keepText.slice(0, 120));
      }
      check('"for sale" only in the footer', !/for sale/i.test(keepText) && /not for sale/.test(footText));

      // -- errors, emptiness, ragged ---------------------------------------------
      const keepErr = openKeep({ errors: ['tracker row 22 unreadable'] });
      check('errors are one muted line at the top', countOf(keepErr.sheet, 'cards-errors') === 1 && keepErr.sheet.childNodes[0].className === 'cards-errors');
      check('and the keepers still render', countOf(keepErr.sheet, 'keep-row') === 5);
      const emptyKeep = openKeep({ cards: [], count: 0, basis_total: 0, book_total: 0, no_book: 0 });
      check('an empty PC says so', /No keepers on file/.test(textOf(emptyKeep.sheet)));
      let raggedThrew = null;
      let ragged = null;
      try {
        ragged = openKeep({ cards: [{}, null, 'nope', { player: 'HALF', basis: 'x' }], count: undefined, basis_total: null, book_total: undefined });
      } catch (e) { raggedThrew = e; }
      check('a ragged keep never throws', !raggedThrew, raggedThrew && raggedThrew.message);
      check('every entry lays out as a row', ragged && countOf(ragged.sheet, 'keep-row') === 4);
      check('figures that never arrived draw no cell', ragged && cellsOf(ragged.sheet) === 'no book 1', ragged && cellsOf(ragged.sheet));
      const allKeepText = [keepView, netView, underView, ragged, emptyKeep].map((v) => `${textOf(v.sheet)} ${textOf(v.board)}`).join(' ');
      check('no "undefined", "NaN" or "null" anywhere on the PC face', !/undefined|NaN|\bnull\b|Invalid Date/.test(allKeepText), (allKeepText.match(/.{0,40}(undefined|NaN|\bnull\b).{0,40}/) || [''])[0]);

      // -- the stale mark, per sheet --------------------------------------------
      const stalePanel = fakePanel();
      const staleKeepRoot = new El('div');
      cards.render(staleKeepRoot, cardsTile(deskData({ keep: keepPayload({ errors: ['tracker locked'] }) }), 'stale', null), { id: 'cards', actions: stalePanel.actions });
      cardsTap(cardBtns(staleKeepRoot)[2]);
      check('a stale PC sheet wears the mark, with its own errors', stalePanel.last.body.querySelector('.cards-warn').getAttribute('title') === 'tracker locked');
      stalePanel.close();
    } finally {
      for (const v of keepOpened) v.panel.close();
    }

    // -- the ruling, as a source scan ------------------------------------------
    const KEEP_REGION = faceRegion('PC', 'function planKeeper(', 'function soonButton(');
    check('the PC region builds the keepers', /function keeperRow\(/.test(KEEP_REGION) && /function planKeeper\(/.test(KEEP_REGION) && /function keepBody\(/.test(KEEP_REGION));
    for (const name of ['listingRow', 'fmvChip', 'shopRow', 'endsLine']) {
      check(`the PC region never reaches for ${name}`, KEEP_REGION.length > 500 && !new RegExp(`\\b${name}\\b`).test(KEEP_REGION));
    }
    check('nor a clock', !/msUntil|countdown|startClock|setInterval/.test(KEEP_REGION));
    check('nor item_url', !/item_url|itemUrl/.test(KEEP_REGION));
    check('nor parses booked', !/new Date|Date\.parse/.test(KEEP_REGION));
    check('the Selling region no longer reaches into the keepers', !/keeperRow|keepBody/.test(SHOP_REGION));
  });

  // -- bets_ledger: The Ledger ------------------------------------------------
  //
  // The look-back tile (vault spec `Bets-Ledger-Tile-Spec.md`, L1–L10). Three
  // things are worth more than all the layout assertions put together, and
  // they are the three this block spends most of its length on:
  //
  //   L2  the last sparkline label is the BOOKIE'S net, not the curve's
  //       last point. The curve is the sum of the settled rows; when the two
  //       disagree the Bookie wins, and the label is the one place on the face
  //       where that choice is visible.
  //   L9  colour is the sign of the number being printed and nothing else. No
  //       drawdown shading, no pace, no threshold, no amber. Held three ways:
  //       a class scan at the DOM, a source scan over every `cls:` in the
  //       module, and a scan of the tile's own stylesheet block.
  //   L8  passes are a count. No units, no "would have won", anywhere.
  console.log('\nbets_ledger — The Ledger');
  const ledger = await import('../docs/tiles/bets_ledger.js');
  if (ledger) {
    const LEDGER_SRC = fs
      .readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'bets_ledger.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const CSS_ALL = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');

    const thinSnap = built('--ledger-thin');
    const FULL = fixture.tiles?.bets_ledger?.data;   // A46: mock-value assertions read the fixture in both modes
    const THIN = thinSnap.tiles?.bets_ledger?.data;

    /** Draw the sheet: `root` is what the card's face drew, `sheet` the rest (CW7). */
    function openLedger(data) {
      const body = new El('div');
      ledger.ledgerSheet(data)(body);
      const [face, ...rest] = [...body.childNodes[0].childNodes];
      const root = new El('div');
      root.appendChild(face);
      const sheet = new El('div');
      for (const n of rest) sheet.appendChild(n);
      return { root, sheet };
    }
    const textsOf = (node, cls) => node.querySelectorAll('.' + cls).map((n) => n.textContent);
    /** Every class anywhere under a node — the L9 scan's raw material. */
    function classSet(node) {
      const out = new Set();
      for (const n of node.querySelectorAll('div, span, p, h3, svg, path, line, circle, text')) {
        for (const c of n.className.split(/\s+/)) if (c) out.add(c);
      }
      return out;
    }

    check('the mock snapshot carries a ledger to render', !!FULL);
    check('and the thin fixture carries one too', !!THIN);

    const full = openLedger(FULL);

    // -- the face: net units and streak (L11 — the score starts at even) -----
    check('the score is net units, signed, one decimal', textsOf(full.root, 'ledger-net')[0] === '+5.2u', textsOf(full.root, 'ledger-net')[0]);
    check('and carries no colour of its own (B9)', full.root.querySelector('.ledger-net').className === 'ledger-net');
    check('no bankroll figure is printed anywhere on the face', countOf(full.root, 'ledger-bankroll') === 0);
    const evenFace = openLedger({ ...FULL, net_u: 0 });
    check('a score of zero reads "even"', textsOf(evenFace.root, 'ledger-net')[0] === 'even', textsOf(evenFace.root, 'ledger-net')[0]);
    const nearEven = openLedger({ ...FULL, net_u: 0.04 });
    check('and so does one that rounds to zero — no "+0.0u"', textsOf(nearEven.root, 'ledger-net')[0] === 'even', textsOf(nearEven.root, 'ledger-net')[0]);
    const missing = openLedger({ ...FULL, net_u: null });
    check('a missing score is a dash, never "even"', textsOf(missing.root, 'ledger-net')[0] === '—');
    check('the streak wears the shared chip', countOf(full.root, 'form-streak') === 1);
    check('cold, because the payload says L4', countOf(full.root, 'form-streak-cold') === 1 && /🧊L4/.test(full.root.querySelector('.form-streak').textContent));
    const hot = openLedger({ ...FULL, streak: 'W5' });
    check('and hot when it says W5', countOf(hot.root, 'form-streak-hot') === 1);
    const noStreak = openLedger({ ...FULL, streak: null });
    check('no streak means no chip at all, not an empty one', countOf(noStreak.root, 'form-streak') === 0);
    const oddStreak = openLedger({ ...FULL, streak: 'S3' });
    check('a spelling the chip cannot read gets no colour either', countOf(oddStreak.root, 'form-streak') === 0);

    // -- the sparkline (L2) ---------------------------------------------------
    check('a sparkline is drawn', countOf(full.root, 'ledger-spark') === 1);
    const svg = full.root.querySelector('.ledger-spark');
    check('as an SVG, not a div', svg.tagName.toLowerCase() === 'svg');
    check('with a line and a fill under it', countOf(svg, 'ledger-spark-line') === 1 && countOf(svg, 'ledger-spark-fill') === 1);
    check('and a dotted even baseline', countOf(svg, 'ledger-spark-base') === 1 && /dash/.test(CSS_ALL.match(/\.ledger-spark-base\s*\{[^}]*\}/)[0]));
    check('the baseline is drawn at even (0u), not at the curve floor', (() => {
      const base = svg.querySelector('.ledger-spark-base');
      const y = Number(base.getAttribute('y1'));
      const pts = FULL.curve.map((p) => p.u);
      // 0 sits inside this curve's range, so the rule must sit inside the box.
      return Number.isFinite(y) && y > 0 && y < 56 && Math.min(...pts) < 0 && Math.max(...pts) > 0;
    })());
    check('the module no longer knows a 100u stack (L11)', !/\b100\b/.test(LEDGER_SRC.match(/const BASELINE = [^;]+;/)[0]) && /const BASELINE = 0;/.test(LEDGER_SRC));
    check('the title says what window it covers', /^since 2/.test(svg.querySelector('title').textContent) && /33-33/.test(svg.querySelector('title').textContent), svg.querySelector('title').textContent);
    check('and prints the slate day verbatim', svg.querySelector('title').textContent.includes(FULL.slate_day));

    // THE L2 ASSERTION. The curve ends at +4.34; the Bookie says +5.24. The
    // dot sits where the rows put it and the label says what the Bookie says.
    const sparkLabels = textsOf(svg, 'ledger-spark-label');
    check('the last point is labelled', sparkLabels.length === 3, sparkLabels.join('|'));
    check('with the BOOKIE’s net, signed', sparkLabels[sparkLabels.length - 1] === '+5.2', sparkLabels[sparkLabels.length - 1]);
    check('and not with the curve’s last point', sparkLabels[sparkLabels.length - 1] !== '+4.3');
    check('the marks are signed too', sparkLabels[0] === '⬆ +7.3' && sparkLabels[1] === '⬇ \u22121.9', sparkLabels.slice(0, 2).join('|'));
    check('the high-water mark is marked and labelled', /⬆/.test(sparkLabels[0]), sparkLabels[0]);
    check('the low-water mark too', /⬇/.test(sparkLabels[1]), sparkLabels[1]);
    check('both wear a dot', countOf(svg, 'ledger-spark-mark') === 2);
    check('and the last point wears its own', countOf(svg, 'ledger-spark-now') === 1);
    const noMarks = openLedger({ ...FULL, hwm: null, lwm: null });
    check('no marks published means no marks drawn', countOf(noMarks.root, 'ledger-spark-mark') === 0);
    check('but the net label survives', textsOf(noMarks.root, 'ledger-spark-label').length === 1);

    check('a curve above the line strokes green', svg.className.includes('ledger-spark-good'), svg.className);
    const under = openLedger({ ...FULL, curve: FULL.curve.map((p) => ({ ...p, u: p.u - 12 })), net_u: -6.76, hwm: null, lwm: null });
    check('and one below it strokes red', under.root.querySelector('.ledger-spark').className.includes('ledger-spark-bad'));
    const one = openLedger({ ...FULL, curve: [FULL.curve[0]] });
    check('one point is not a line, so nothing is drawn', countOf(one.root, 'ledger-spark') === 0);
    const none = openLedger({ ...FULL, curve: [] });
    check('nor is an empty curve', countOf(none.root, 'ledger-spark') === 0);
    check('and the rest of the face renders anyway (rule 9)', countOf(none.root, 'ledger-win') === 3);
    const junkCurve = openLedger({ ...FULL, curve: [{ d: 'x' }, { u: null }, 'nope', null] });
    check('a curve of unusable points draws nothing rather than NaN', countOf(junkCurve.root, 'ledger-spark') === 0);

    // -- the windows strip (L3) -----------------------------------------------
    check('three window cells', countOf(full.root, 'ledger-win') === 3);
    check('labelled 7d, 30d and slate in that order', textsOf(full.root, 'ledger-win-label').join() === '7d,30d,slate');
    check('each showing its record', textsOf(full.root, 'ledger-win-record').join() === '17-19,32-33,33-33');
    check('and its net', textsOf(full.root, 'ledger-win-net').join() === '+0.96u,+2.62u,+4.34u');
    check('with ROI in the small line', textsOf(full.root, 'ledger-win-roi').join() === 'ROI +3.6%,ROI +5.8%,ROI +9.4%');
    check('a null ROI drops the line entirely', (() => {
      const r = openLedger({ ...FULL, windows: { '7d': { ...FULL.windows['7d'], roi_pct: null } } });
      return countOf(r.root, 'ledger-win') === 1 && countOf(r.root, 'ledger-win-roi') === 0;
    })());
    check('printing no "null" in its place', !/null|NaN|undefined/i.test(textOf(full.root)), textOf(full.root).slice(0, 120));
    check('a window the engine did not send is simply absent', (() => {
      const r = openLedger({ ...FULL, windows: { slate: FULL.windows.slate } });
      return countOf(r.root, 'ledger-win') === 1 && textsOf(r.root, 'ledger-win-label')[0] === 'slate';
    })());
    check('the cells are not tappable in v1', full.root.querySelectorAll('.ledger-win').every((c) => !c.listeners.click));
    const negWin = openLedger({ ...FULL, windows: { '7d': { ...FULL.windows['7d'], net_u: -3.2, roi_pct: -11.4 } } });
    check('a losing window’s net goes red', negWin.root.querySelector('.ledger-win-net').className.includes('ledger-bad'));
    check('and its ROI carries the sign', textsOf(negWin.root, 'ledger-win-roi')[0] === 'ROI −11.4%', textsOf(negWin.root, 'ledger-win-roi')[0]);
    const flatWin = openLedger({ ...FULL, windows: { '7d': { ...FULL.windows['7d'], net_u: 0 } } });
    check('a dead-level window is neither', flatWin.root.querySelector('.ledger-win-net').className.includes('ledger-flat'));

    // -- the footer chips (L8) ------------------------------------------------
    const chips = textsOf(full.root, 'ledger-chip');
    check('two footer chips', chips.length === 2, chips.join(' | '));
    // L8, as an exact string. A count and nothing else.
    check('the passes chip is a count and nothing more', chips[0] === '🤚 14 passes this week', chips[0]);
    check('carrying no units', !/u\b/.test(chips[0]));
    check('and no hypothetical', !/would|could|missed|left/i.test(chips[0]));
    check('one pass is not "1 passes"', (() => {
      const r = openLedger({ ...FULL, passes: { '7d': 1 } });
      return textsOf(r.root, 'ledger-chip')[0] === '🤚 1 pass this week';
    })());
    check('zero passes still says so', (() => {
      const r = openLedger({ ...FULL, passes: { '7d': 0 } });
      return textsOf(r.root, 'ledger-chip')[0] === '🤚 0 passes this week';
    })());
    check('no passes block means no chip, not a zero', (() => {
      const r = openLedger({ ...FULL, passes: null });
      return textsOf(r.root, 'ledger-chip').length === 1;
    })());
    check('the ticket chip counts rows since the slate', chips[1] === `66 tickets since ${FULL.slate_day}`, chips[1]);
    check('printing the slate day verbatim (rule 7)', chips[1].includes(FULL.slate_day));

    // -- the sheet: by sport (L4) ---------------------------------------------
    const sheet = full.sheet;
    check('one row per sport', countOf(sheet, 'ledger-sport') === 3);
    check('each led by its own emoji', textsOf(sheet, 'ledger-sport-emoji').join() === '🏈,⚾,⚽');
    check('with the record and the net beside it', textsOf(sheet, 'ledger-sport-rec').join() === '8-4,4-3,21-26' && textsOf(sheet, 'ledger-sport-net').join() === '+3.21u,+2.01u,−0.88u');
    const bars = sheet.querySelectorAll('.ledger-bar-fill');
    check('and a bar under each', bars.length === 3);
    check('the biggest net fills its whole half', bars[0].getAttribute('style') === 'width:50.0%', bars[0].getAttribute('style'));
    check('the others in proportion to it', (() => {
      const w = (i) => Number(bars[i].getAttribute('style').match(/([\d.]+)%/)[1]);
      return Math.abs(w(1) - (2.01 / 3.21) * 50) < 0.2 && Math.abs(w(2) - (0.88 / 3.21) * 50) < 0.2;
    })(), bars.map((b) => b.getAttribute('style')).join(' '));
    check('a winning sport grows right of the rule', bars[0].className.includes('ledger-fill-good'));
    check('a losing one grows left', bars[2].className.includes('ledger-fill-bad'));
    check('every bar has a centre rule to grow from', countOf(sheet, 'ledger-bar-rule') === 3);
    check('a sport at exactly zero draws a flat bar, not a red one', (() => {
      const r = openLedger({ ...FULL, by_sport: [{ s: '🏒', record: '2-2', net_u: 0 }] });
      return r.sheet.querySelector('.ledger-bar-fill').className.includes('ledger-fill-flat');
    })());

    // -- the sheet: angles (L5) -----------------------------------------------
    check('one row per published class', countOf(sheet, 'ledger-class') === 6);
    check('tags render in the monospace face', /monospace/.test(CSS_ALL.match(/\.ledger-tag\s*\{[^}]*\}/)[0]));
    check('the first row is crowned', textsOf(sheet, 'ledger-class-mark')[0] === '🏆');
    check('the last published class is buried', textsOf(sheet, 'ledger-class-mark')[4] === '💀');
    check('and nothing between them is marked', textsOf(sheet, 'ledger-class-mark').slice(1, 4).join('') === '');
    check('the tag is the engine’s, verbatim', textsOf(sheet, 'ledger-tag')[0] === 'user-independent-read');
    check('the under-floor classes are summed into one muted row', countOf(sheet, 'ledger-class-other') === 1 && /other \(24 classes\)/.test(textOf(sheet)));
    check('and that row carries no trophy or skull', textsOf(sheet, 'ledger-class-mark')[5] === '');
    check('one class alone is neither best nor worst', (() => {
      const r = openLedger({ ...FULL, by_class: [FULL.by_class[0]], class_other: null });
      return textsOf(r.sheet, 'ledger-class-mark').join('') === '';
    })());
    check('an empty leaderboard hides the whole section', (() => {
      const r = openLedger({ ...FULL, by_class: [] });
      return countOf(r.sheet, 'ledger-class') === 0 && !/Angles/.test(textOf(r.sheet));
    })());
    check('even when class_other still has something in it', (() => {
      const r = openLedger({ ...FULL, by_class: [] });
      return !/other \(/.test(textOf(r.sheet));
    })());

    // -- the sheet: dogs vs favorites (L6) ------------------------------------
    check('two price cells, plus the even footnote', countOf(sheet, 'ledger-price-cell') === 3);
    check('the dog first', /🐕/.test(sheet.querySelectorAll('.ledger-price-cell')[0].textContent));
    check('the favorite second', /🏦/.test(sheet.querySelectorAll('.ledger-price-cell')[1].textContent));
    check('each with record, net and win rate', textsOf(sheet, 'ledger-price-rec').slice(0, 2).join() === '13-21,18-11' && textsOf(sheet, 'ledger-price-pct').slice(0, 2).join() === '38%,62%');
    check('the dog’s losing net is red', sheet.querySelectorAll('.ledger-price-net')[0].className.includes('ledger-bad'));
    check('the favorite’s winning net is green', sheet.querySelectorAll('.ledger-price-net')[1].className.includes('ledger-good'));
    check('the even cell is the small one', countOf(sheet, 'ledger-price-even') === 1);
    check('and appears only when there were any', (() => {
      const r = openLedger({ ...FULL, price: { ...FULL.price, even: { n: 0, record: '0-0', net_u: 0 } } });
      return countOf(r.sheet, 'ledger-price-even') === 0 && countOf(r.sheet, 'ledger-price-cell') === 2;
    })());
    check('a missing even block is simply absent', (() => {
      const r = openLedger({ ...FULL, price: { dog: FULL.price.dog, fav: FULL.price.fav } });
      return countOf(r.sheet, 'ledger-price-cell') === 2;
    })());
    check('no price block hides the section', (() => {
      const r = openLedger({ ...FULL, price: null });
      return countOf(r.sheet, 'ledger-price-cell') === 0 && !/Dogs vs/.test(textOf(r.sheet));
    })());

    // -- the sheet: receipts (L7) ---------------------------------------------
    const receipts = sheet.querySelectorAll('.ledger-receipt');
    check('six receipts', receipts.length === 6);
    check('in the ruled order', textsOf(sheet, 'ledger-receipt-emoji').join('') === '💰🩸📈📉🔥🧊');
    check('the biggest cash names its ticket and its game', /UNDER 2.5 goals/.test(receipts[0].textContent) && /Cross Harbor SC at Riverbend FC/.test(receipts[0].textContent));
    check('and its date, verbatim', receipts[0].textContent.includes(FULL.receipts.best_ticket.d));
    check('with the units in green', receipts[0].querySelector('.ledger-receipt-net').className.includes('ledger-good') && receipts[0].querySelector('.ledger-receipt-net').textContent === '+1.99u');
    check('the worst beat in red', receipts[1].querySelector('.ledger-receipt-net').className.includes('ledger-bad') && receipts[1].querySelector('.ledger-receipt-net').textContent === '−1.50u');
    check('the best day carries its record and count', /4-0/.test(receipts[2].textContent) && /4 tickets/.test(receipts[2].textContent));
    check('a streak row reads length then span', /W6\s*·\s*\d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}/.test(receipts[4].textContent.replace(/\s+/g, ' ')), receipts[4].textContent);
    check('a one-day skid prints one date, not the same one twice', (() => {
      const t = receipts[5].textContent;
      return /L5/.test(t) && !/→/.test(t) && (t.match(/\d{4}-\d{2}-\d{2}/g) || []).length === 1;
    })(), receipts[5].textContent);
    check('a streak row carries no invented units', !receipts[4].querySelector('.ledger-receipt-net') && !receipts[5].querySelector('.ledger-receipt-net'));
    check('a null receipt is skipped, not printed empty', (() => {
      const r = openLedger({ ...FULL, receipts: { ...FULL.receipts, best_ticket: null, longest_l: null } });
      return r.sheet.querySelectorAll('.ledger-receipt').length === 4;
    })());
    check('no receipts at all hides the section', (() => {
      const r = openLedger({ ...FULL, receipts: null });
      return countOf(r.sheet, 'ledger-receipt') === 0 && !/Receipts/.test(textOf(r.sheet));
    })());

    // -- the sheet footer (L10) -----------------------------------------------
    const foot = sheet.querySelectorAll('.tile-foot')[0].textContent;
    check('the footer says settled rows only', /^settled rows only/.test(foot), foot);
    check('and counts the voids', /voids 3/.test(foot));
    check('the reconcile line appears when the gap is open', /rows 33-33 \+4\.34u/.test(foot) && /Bet-Log 35-33 \+5\.24u/.test(foot), foot);
    check('and vanishes when it is closed', (() => {
      const r = openLedger({ ...FULL, reconcile: { ...FULL.reconcile, gap_u: 0 } });
      const f = r.sheet.querySelectorAll('.tile-foot')[0].textContent;
      return /settled rows only/.test(f) && !/Bet-Log/.test(f);
    })());
    check('a missing reconcile block is not a gap', (() => {
      const r = openLedger({ ...FULL, reconcile: null });
      return !/Bet-Log/.test(r.sheet.querySelectorAll('.tile-foot')[0].textContent);
    })());
    // The wording rule, in reverse. `bets_live` must say "lean, not
    // settlement" under every board; this tile must NOT, because nothing on
    // it is a lean — everything here has already been settled by the Bookie.
    check('the tile never calls any of this a lean', !/lean/i.test(`${textOf(full.root)} ${textOf(sheet)}`));
    check('nor does the module source', !/\blean\b/i.test(LEDGER_SRC));

    // -- the thin log: every optional block absent (rule 9) --------------------
    console.log('\nbets_ledger — a thin log');
    const thin = openLedger(THIN);
    check('a two-point curve still draws a line', countOf(thin.root, 'ledger-spark') === 1);
    check('with no marks it was not given', countOf(thin.root, 'ledger-spark-mark') === 0);
    check('and the net label alone', textsOf(thin.root, 'ledger-spark-label').join() === '+0.4');
    check('two windows render as two cells', countOf(thin.root, 'ledger-win') === 2);
    check('with no ROI, since nothing was staked to have one', countOf(thin.root, 'ledger-win-roi') === 0);
    check('no streak, no chip', countOf(thin.root, 'form-streak') === 0);
    check('the sheet hides by-sport', !/By sport/.test(textOf(thin.sheet)));
    check('hides the leaderboard', !/Angles/.test(textOf(thin.sheet)));
    check('hides dogs vs favorites', !/Dogs vs/.test(textOf(thin.sheet)));
    check('hides the receipts', !/Receipts/.test(textOf(thin.sheet)));
    check('and says so once rather than showing four empty frames', /Nothing settled yet/.test(textOf(thin.sheet)));
    check('its footer keeps the voids and drops the reconcile', /voids 0/.test(textOf(thin.sheet)) && !/Bet-Log/.test(textOf(thin.sheet)));
    check('nothing on the thin face reads as a bug', !/undefined|NaN|Invalid Date/.test(`${textOf(thin.root)} ${textOf(thin.sheet)}`));

    // -- degradation ----------------------------------------------------------
    const bare = openLedger({});
    check('an empty payload renders a card, not a throw', countOf(bare.root, 'ledger-face') === 1);
    check('and says there is nothing settled', /Nothing settled/.test(textOf(bare.root)));
    let shapeThrew = null;
    try {
      for (const junk of [null, 'x', 7, [], { curve: 'x', windows: 5, by_sport: {}, by_class: 'x', price: [], receipts: 3, passes: 'x', reconcile: 1 }]) openLedger(junk);
    } catch (e) { shapeThrew = e; }
    check('no shape of payload throws', !shapeThrew, shapeThrew && shapeThrew.message);

    // -- RULE 7 ---------------------------------------------------------------
    check('the module never parses a date', !/new Date|Date\.parse/.test(LEDGER_SRC));
    check('nor reaches for a date formatter', !/ctKick|ctClock|prettyDate|dayLabel|ctToday|msUntil/.test(LEDGER_SRC));
    check('every date it prints is the engine’s string, character for character', (() => {
      const all = `${textOf(full.root)} ${textOf(sheet)}`;
      const wanted = [FULL.slate_day, FULL.receipts.best_ticket.d, FULL.receipts.worst_day.d, FULL.receipts.longest_w.from, FULL.receipts.longest_w.to];
      return wanted.every((d) => all.includes(d));
    })());
    check('and no date is reformatted on the way out', !/[A-Z][a-z]{2} [A-Z][a-z]{2} \d/.test(`${textOf(full.root)} ${textOf(sheet)}`));

    // -- RULE 10 / L1: the page computes nothing -------------------------------
    check('it holds no state between renders', !/localStorage|sessionStorage/.test(LEDGER_SRC));
    check('and starts no clocks', !/setInterval|setTimeout/.test(LEDGER_SRC));
    check('no record is assembled from wins and losses here', !/wins[\s\S]{0,20}[-+][\s\S]{0,20}losses/.test(LEDGER_SRC));
    check('no ROI is divided out here', !/net_u\s*\/|staked_u\s*\)?\s*\*/.test(LEDGER_SRC));

    // -- L9: colour is the sign of the printed number, and nothing else --------
    //
    // Same shape as the cards `days_listed` neutrality test. Three scans,
    // because the mistake this guards against is a year away and will look
    // reasonable: someone adds an amber for "down more than 5u" and every
    // layout assertion above still passes.
    console.log('\nbets_ledger — colour is a sign, never a threshold (L9)');

    // (1) at the DOM. A tile deep in drawdown must carry the SAME classes as
    //     one in profit, tone aside. Nothing new appears as the number worsens.
    const deep = openLedger({
      ...FULL,
      net_u: -34.76,
      streak: 'L11',
      curve: FULL.curve.map((p) => ({ ...p, u: p.u - 40 })),
      hwm: { d: FULL.hwm.d, u: -32.65 },
      lwm: { d: FULL.lwm.d, u: -41.95 },
      windows: Object.fromEntries(
        Object.entries(FULL.windows).map(([k, w]) => [k, { ...w, net_u: -Math.abs(w.net_u) - 9, roi_pct: -41.2 }])
      ),
      by_sport: FULL.by_sport.map((s) => ({ ...s, net_u: -Math.abs(s.net_u) })),
      by_class: FULL.by_class.map((c) => ({ ...c, net_u: -Math.abs(c.net_u) })),
      price: {
        dog: { ...FULL.price.dog, net_u: -9.9 },
        fav: { ...FULL.price.fav, net_u: -12.4 },
        even: FULL.price.even,
      },
    });
    const TONES = /^(ledger-(good|bad|flat)|ledger-spark-(good|bad|flat)|ledger-fill-(good|bad|flat)|form-streak-(hot|cold))$/;
    const strip = (set) => [...set].filter((c) => !TONES.test(c)).sort().join(',');
    check(
      'a score 40u under water carries exactly the classes a winning one does',
      strip(classSet(deep.root)) === strip(classSet(full.root)),
      `${strip(classSet(deep.root))}\n    vs ${strip(classSet(full.root))}`
    );
    check(
      'and so does its sheet',
      strip(classSet(deep.sheet)) === strip(classSet(full.sheet))
    );
    const BANNED = ['warn', 'ledger-warn', 'ledger-danger', 'danger', 'bad', 'stale', 'ledger-stale', 'ledger-drawdown', 'ledger-tilt', 'ledger-pace', 'ledger-alert', 'cards-warn'];
    for (const cls of BANNED) {
      check(`no .${cls} anywhere on the tile, at any score`, countOf(deep.root, cls) === 0 && countOf(deep.sheet, cls) === 0 && countOf(full.root, cls) === 0);
    }
    check('and nothing editorialises about being down', !/drawdown|tilt|slow down|discipline|careful|cold streak|on pace|chasing/i.test(`${textOf(deep.root)} ${textOf(deep.sheet)}`));
    check('the score is still a plain number down there', deep.root.querySelector('.ledger-net').className === 'ledger-net' && deep.root.querySelector('.ledger-net').textContent === '\u221234.8u', deep.root.querySelector('.ledger-net').textContent);

    // (2) at the source. Every class this module emits is either a bare
    //     literal or a template whose ONLY interpolation is `tone(…)` — so
    //     there is no branch anywhere that could pick a colour from anything
    //     but a sign.
    // The whole literal or template, braces and all — a lazier capture stops
    // at the first `}` and truncates the very interpolation under test.
    const LEDGER_CLASSES = [...LEDGER_SRC.matchAll(/cls:\s*(`[^`]*`|'[^']*'|[A-Za-z_$][\w$]*)/g)].map((m) => m[1].trim());
    check('the module emits classes at all', LEDGER_CLASSES.length > 20, String(LEDGER_CLASSES.length));
    check(
      'every one is a bare literal or a tone() template',
      LEDGER_CLASSES.every((c) => /^'[a-z0-9 -]+'$/.test(c) || /^`[a-z0-9 -]*\$\{tone\([^`]*\)\}`$/.test(c)),
      LEDGER_CLASSES.filter((c) => !/^'[a-z0-9 -]+'$/.test(c) && !/^`[a-z0-9 -]*\$\{tone\([^`]*\)\}`$/.test(c)).join(' | ')
    );
    check('there is exactly one tone function', (LEDGER_SRC.match(/function tone\(/g) || []).length === 1);
    const TONE_FN = LEDGER_SRC.slice(LEDGER_SRC.indexOf('function tone('), LEDGER_SRC.indexOf('function roiText('));
    check('and it is bounded by the next function', TONE_FN.length > 40 && TONE_FN.length < 400, String(TONE_FN.length));
    check(
      'it compares against zero and nothing else',
      (TONE_FN.match(/[<>]=?\s*-?[\d.]+/g) || []).length === 2 && (TONE_FN.match(/[<>]=?\s*-?[\d.]+/g) || []).every((c) => /0$/.test(c)),
      (TONE_FN.match(/[<>]=?\s*-?[\d.]+/g) || []).join(' ')
    );
    check('no amber token is within reach of this tile', !/--warn|-warn|danger|drawdown|tilt/.test(LEDGER_SRC));

    // (3) at the stylesheet. The tile's own block must not name the amber
    //     token at all — `var(--warn)` means "a threshold was crossed"
    //     everywhere else on this board, and here no threshold exists.
    const cssFrom = CSS_ALL.indexOf('/* ------------------------------------------------------------ bets_ledger');
    const cssTo = CSS_ALL.indexOf('/* ------------------------------------------------------------- today_games */');
    check('the ledger stylesheet block is where it says it is', cssFrom !== -1 && cssTo !== -1 && cssTo > cssFrom, `${cssFrom} -> ${cssTo}`);
    // Comments stripped: the block's own prose explains WHY it never reaches
    // for `var(--warn)`, and a scan that counted that sentence as a rule
    // would fail on the documentation of the thing it is checking.
    const LEDGER_CSS =
      cssFrom !== -1 && cssTo > cssFrom ? CSS_ALL.slice(cssFrom, cssTo).replace(/\/\*[\s\S]*?\*\//g, '') : '';
    check('it is the ledger block and nothing else', /\.ledger-face/.test(LEDGER_CSS) && !/\.news-|\.cards-/.test(LEDGER_CSS));
    check('and it never names the amber token', !/var\(--warn\)/.test(LEDGER_CSS));
    check('nor any other tile’s warning colour', !/--pc-one|--info\)/.test(LEDGER_CSS));
    check('the only coloured tones it defines are good, bad and flat', (() => {
      const rules = [...LEDGER_CSS.matchAll(/\.ledger-[a-z-]*(good|bad|flat)\b/g)].map((m) => m[1]);
      return rules.length >= 6 && rules.every((r) => ['good', 'bad', 'flat'].includes(r));
    })());

    // -- L8: passes, at the source --------------------------------------------
    const passFrom = LEDGER_SRC.indexOf('function passesChip(');
    const passTo = LEDGER_SRC.indexOf('function rowsChip(');
    check('the passes chip has its own function', passFrom !== -1);
    check('bounded by the next one', passTo !== -1 && passTo > passFrom, `${passFrom} -> ${passTo}`);
    const PASS_REGION = passFrom !== -1 && passTo > passFrom ? LEDGER_SRC.slice(passFrom, passTo) : '';
    check('and it reaches for no units formatter', PASS_REGION.length > 100 && !/signedUnits|exactUnits|units\(|\bu\b/.test(PASS_REGION), PASS_REGION.slice(0, 120));
    check('the module never says "would have" anywhere', !/would have|would've|hypothetical|missed out/i.test(LEDGER_SRC));
    check('and never puts units beside a pass count', !/passes[\s\S]{0,200}signedUnits/.test(LEDGER_SRC));

    // -- the registry ---------------------------------------------------------
    check('CW1: data only, on the DAILY band', /bets_ledger:\s*\{\s*band:\s*'DAILY',\s*dataOnly:\s*true\s*\}/.test(REGISTRY_SRC));
    check('the streak chip is shared, not copied', (() => {
      const live = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'bets_live.js'), 'utf8');
      return /from '\.\.\/lib\/bets\.js'/.test(live) && /from '\.\.\/lib\/bets\.js'/.test(LEDGER_SRC) && !/function streakChip/.test(live) && !/function streakChip/.test(LEDGER_SRC);
    })());
  }


  // -- purser_due: The Due Stack ---------------------------------------------
  //
  // Everything leaving Matt's accounts in the next 45 days, one row each,
  // soonest first, coloured by what it asks OF HIM. The producer was rebuilt
  // 2026-09-21 and the payload shares nothing with the old
  // `{card, autopay, reminder_armed}` shape, so these are new assertions
  // rather than adapted ones.
  //
  // Three of them are rulings rather than preferences, and they are held the
  // way the cards tile holds its own — at the DOM, at the source, and in the
  // stylesheet, because a ruling that only one scan protects is one refactor
  // from being gone:
  //
  //   the two tones   colour carries manual-vs-autopay and nothing else, and
  //                   `act` and `fund` must resolve to two DIFFERENT colours —
  //                   read out of style.css, not assumed from two token names.
  //   the days count  never coloured, bolded or badged at ANY value. A class
  //                   scan sweeps 0 → 45 and the class string must not move.
  //   no actions,     no pay button, no mark-paid, no advice, no runway, no
  //   no opinions     count of bills unpaid. Charter, not taste.
  console.log('\npurser_due — The Due Stack');
  const purser = mods.get('purser_due');
  if (purser) {
    const PURSER_SRC_RAW = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'purser_due.js'), 'utf8');
    // Comments stripped for every scan below. This file's own header spells
    // out what it must never do — "no runway", "no pay button" — and a scan
    // that counted the documentation of a ruling as a breach of it would fail
    // on the wrong thing.
    const PURSER_SRC = PURSER_SRC_RAW
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const CSS_FILE = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');

    // The tile's own block, bounded by its opening header and the next
    // section header that is NOT one of its own — the block carries a
    // sub-header for the sheet, and stopping at the first `/* ---` would
    // quietly leave half the rules unscanned, which is exactly the shape of
    // failure these scans exist to prevent.
    const HEADERS = [...CSS_FILE.matchAll(/\/\* -+ ([^*]+?) -*\*\//g)];
    const pOpen = HEADERS.find((h) => /purser_due — The Due Stack/.test(h[1]));
    const pNext = pOpen
      ? HEADERS.find((h) => h.index > pOpen.index && !/due stack/i.test(h[1]) && !/purser/i.test(h[1]))
      : null;
    check('the stylesheet still has a purser section header', !!pOpen);
    check('and a section after it to bound the scan', !!pNext, pNext && pNext[1]);
    // Comments stripped: the block documents its own ruling by name, and a
    // scan that counted the documentation as a rule would fail on the prose.
    const PURSER_CSS =
      pOpen && pNext ? CSS_FILE.slice(pOpen.index, pNext.index).replace(/\/\*[\s\S]*?\*\//g, '') : '';

    const purserTile = (data) => ({ band: 'DAILY', status: 'ok', data });
    const item = (over = {}) => ({
      kind: 'card',
      emoji: '🟦',
      name: 'Blue card',
      full_name: 'Made-Up Blue Cash (…6543)',
      amount: 412.88,
      amount_display: true,
      due: '2026-09-24',
      days_out: 3,
      tone: 'act',
      pay_mode: 'manual',
      reminder: null,
      ...over,
    });

    /** Render, and open the sheet if the tile offered one. */
    function openPurser(data) {
      const panel = fakePanel();
      const root = new El('div');
      purser.render(root, purserTile(data), { id: 'purser_due', actions: panel.actions });
      const face = root.querySelector('.purser-face');
      if (face && face.listeners.click) face.listeners.click[0]();
      return { root, panel, sheet: panel.last ? panel.last.body : null };
    }
    const draw = (data) => {
      const root = new El('div');
      purser.render(root, purserTile(data), { id: 'purser_due', actions: {} });
      return root;
    };
    const textsOf = (node, cls) => node.querySelectorAll('.' + cls).map((n) => n.textContent);
    /** Every class anywhere under a node. */
    function classSet(node) {
      const out = new Set();
      for (const n of node.querySelectorAll('div, span, p, h3')) {
        for (const c of n.className.split(/\s+/)) if (c) out.add(c);
      }
      return out;
    }

    const FULL = fixture.tiles?.purser_due?.data;   // A46: mock-value assertions read the fixture in both modes
    check('the mock snapshot carries a due stack to render', !!FULL && Array.isArray(FULL.items) && FULL.items.length > 3);

    // -- the face -------------------------------------------------------------
    const board = draw(FULL || {});
    check('one row per item', countOf(board, 'purser-row') === (FULL ? FULL.items.length : 0), String(countOf(board, 'purser-row')));
    check('each row wears its emoji', countOf(board, 'purser-emoji') === (FULL ? FULL.items.length : 0));
    check('each row wears a tone dot', countOf(board, 'purser-dot') === (FULL ? FULL.items.length : 0));
    check('the name is the face, not the full name', /Blue card/.test(textOf(board)) && !/6543/.test(textOf(board)), textOf(board).slice(0, 120));
    check('the masked tail rides along as the row title', (FULL ? board.querySelectorAll('.purser-row')[1].getAttribute('title') : '') === 'Made-Up Blue Cash (…6543)');
    check('nothing reads as a bug', !/undefined|NaN|Invalid Date/.test(textOf(board)), textOf(board).slice(0, 160));

    // ORDER IS THE ENGINE'S. It sorted soonest-first, ties by amount
    // descending, in Central — a count this page cannot make as well. So the
    // fixture below is deliberately NOT in any order the page could have
    // produced, and the DOM has to come back in exactly that order.
    const scrambled = draw({
      known_through: '2026-09-19',
      items: [
        item({ name: 'Third', days_out: 30, due: '2026-10-21' }),
        item({ name: 'First', days_out: 0, due: '2026-09-21' }),
        item({ name: 'Second', days_out: 9, due: '2026-09-30' }),
      ],
    });
    check('rows render in payload order, never re-sorted', textsOf(scrambled, 'purser-name').join('|') === 'Third|First|Second', textsOf(scrambled, 'purser-name').join('|'));
    check('the module does not sort at all', !/\.sort\(/.test(PURSER_SRC));

    // -- the date and the days count -----------------------------------------
    const dated = draw({ known_through: '2026-09-19', items: [item({ due: '2026-10-07', days_out: 16 })] });
    check('the pay date renders as M/D', /10\/7/.test(textOf(dated)), textOf(dated));
    check('and never as a parsed, localised date', !/Oct 7, 2026|2026-10-07/.test(textOf(dated)));
    const dayText = (n) => textOf(draw({ known_through: '2026-09-19', items: [item({ days_out: n })] }));
    check('day 0 reads "today"', /today/.test(dayText(0)) && !/in 0 days/.test(dayText(0)));
    check('day 1 reads "tomorrow"', /tomorrow/.test(dayText(1)));
    check('day 9 reads "in 9 days"', /in 9 days/.test(dayText(9)));

    // -- THE RULING: the days count is never coloured -------------------------
    //
    // Same standing ruling as `cards.days_listed`. The number is information;
    // a colour would be an opinion, and Matt has a standing ruling against the
    // board narrating his own money back at him.
    const SWEEP = [0, 1, 2, 3, 7, 30, 45];
    const dayClasses = SWEEP.map((n) => {
      const node = draw({ known_through: '2026-09-19', items: [item({ days_out: n })] }).querySelector('.purser-days');
      return node ? node.className : '(missing)';
    });
    check('a days-out element exists at every value', dayClasses.every((c) => c === 'purser-days'), dayClasses.join(' | '));
    check('and its class string is identical at 0, 1, 2, 3, 7, 30 and 45', new Set(dayClasses).size === 1, dayClasses.join(' | '));
    // The row around it must not move either — a bold name at day 0 would be
    // the same opinion wearing different clothes.
    const rowClassesBySweep = SWEEP.map((n) => [...classSet(draw({ known_through: '2026-09-19', items: [item({ days_out: n })] }))].sort().join(' '));
    check('nor does any other class on the row', new Set(rowClassesBySweep).size === 1, rowClassesBySweep.join('\n'));
    check('and no urgency word creeps in at zero', !/overdue|urgent|due soon|late|act now/i.test(dayText(0)), dayText(0));

    // -- THE RULING: two tones, and they are the two the payload names --------
    const actDot = draw({ items: [item({ tone: 'act', pay_mode: 'manual' })] }).querySelector('.purser-dot');
    const fundDot = draw({ items: [item({ tone: 'fund', pay_mode: 'autopay' })] }).querySelector('.purser-dot');
    check('a manual row wears the act tone', actDot.className === 'purser-dot purser-dot-act', actDot.className);
    check('an autopay row wears the fund tone', fundDot.className === 'purser-dot purser-dot-fund', fundDot.className);
    // `tone` is the single source. A payload whose `pay_mode` disagrees with
    // its `tone` must follow `tone`, because branching on both is how a face
    // ends up disagreeing with itself.
    const crossed = draw({ items: [item({ tone: 'fund', pay_mode: 'manual' })] }).querySelector('.purser-dot');
    check('tone wins over pay_mode, because pay_mode is never read', crossed.className === 'purser-dot purser-dot-fund', crossed.className);
    check('the module never mentions pay_mode at all', !/pay_mode/.test(PURSER_SRC));
    const toneless = draw({ items: [item({ tone: null })] }).querySelector('.purser-dot');
    check('a payload with no tone gets the absence of one, not a third state', toneless.className === 'purser-dot purser-dot-none', toneless.className);

    /** A class's background colour, resolved one level through :root. */
    function cssColour(cls) {
      const rule = CSS_FILE.match(new RegExp('\\.' + cls + '\\s*\\{([^}]*)\\}'));
      if (!rule) return null;
      const bg = rule[1].match(/background:\s*([^;]+);/);
      if (!bg) return null;
      const value = bg[1].trim();
      const token = value.match(/^var\((--[a-z0-9-]+)\)$/);
      if (!token) return value;
      const root = CSS_FILE.match(/:root\s*\{([\s\S]*?)\n\}/);
      const found = root && root[1].match(new RegExp(token[1] + ':\\s*([^;]+);'));
      return found ? found[1].trim() : null;
    }
    const actColour = cssColour('purser-dot-act');
    const fundColour = cssColour('purser-dot-fund');
    check('the act tone resolves to a real colour', !!actColour && /^#[0-9a-f]{3,8}$/i.test(actColour), String(actColour));
    check('the fund tone does too', !!fundColour && /^#[0-9a-f]{3,8}$/i.test(fundColour), String(fundColour));
    // Two token NAMES differing proves nothing — they could both resolve to
    // the same hex and the face would be one colour on the phone.
    check('and they are two different colours on the glass', actColour !== fundColour, `${actColour} vs ${fundColour}`);

    // -- the reminder escalates INSIDE the act tone ---------------------------
    const CT_YMD_T = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' });
    const TODAY_CT = CT_YMD_T.format(new Date());
    const shift = (ymd, n) => {
      const [y, m, d] = ymd.split('-').map(Number);
      const t = new Date(Date.UTC(y, m - 1, d) + n * 86400000);
      const p = (v) => String(v).padStart(2, '0');
      return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
    };
    const fired = draw({ items: [item({ tone: 'act', reminder: shift(TODAY_CT, -2) })] });
    check('a reminder already due raises a chip', countOf(fired, 'purser-alarm') === 1);
    check('and the row is STILL the act tone, not a new one', fired.querySelector('.purser-dot').className === 'purser-dot purser-dot-act', fired.querySelector('.purser-dot').className);
    const today0 = draw({ items: [item({ tone: 'act', reminder: TODAY_CT })] });
    check('a reminder due today counts as fired', countOf(today0, 'purser-alarm') === 1);
    const ahead = draw({ items: [item({ tone: 'act', reminder: shift(TODAY_CT, 4) })] });
    check('a reminder still ahead raises nothing', countOf(ahead, 'purser-alarm') === 0);
    const none = draw({ items: [item({ tone: 'act', reminder: null })] });
    check('and a row with no reminder raises nothing', countOf(none, 'purser-alarm') === 0);
    // The escalation is within ACT. An autopay line needs cash, not a nudge.
    const fundFired = draw({ items: [item({ tone: 'fund', reminder: shift(TODAY_CT, -2) })] });
    check('a fund row never escalates', countOf(fundFired, 'purser-alarm') === 0);
    check('the reminder is compared as text, never parsed', !/new Date|Date\.parse/.test(PURSER_SRC));

    // -- amount_display: withheld means withheld ------------------------------
    const shown = draw({ items: [item({ amount: 412.88, amount_display: true })] });
    check('a shown amount is a dollar figure', textsOf(shown, 'purser-amount').join('') === '$412.88', textsOf(shown, 'purser-amount').join(''));
    const hidden = draw({ items: [item({ amount: 1290.4, amount_display: false })] });
    check('a withheld amount renders no element at all', countOf(hidden, 'purser-amount') === 0);
    check('not a dash', !/\$—|—/.test(textOf(hidden)), textOf(hidden));
    check('not a blur, not a zero', !/•••|\*\*\*|\$0\.00/.test(textOf(hidden)), textOf(hidden));
    check('and the figure itself never reaches the page', !/1290|1,290/.test(textOf(hidden)), textOf(hidden));
    check('the rest of the row still renders', /Blue card/.test(textOf(hidden)) && countOf(hidden, 'purser-dot') === 1);

    // -- one row shape, not two -----------------------------------------------
    //
    // A fixed household bill and a credit card are the same thing to Matt:
    // money leaving on a date. So they go through one builder, and `kind` is
    // not branched on anywhere.
    const billRow = draw({ items: [item({ kind: 'bill', emoji: '💡', name: 'Electric', full_name: 'Nowhere Power & Light', tone: 'fund' })] });
    const cardRow = draw({ items: [item({ kind: 'card', tone: 'fund' })] });
    check('a bill and a card render the same class set', [...classSet(billRow)].sort().join(' ') === [...classSet(cardRow)].sort().join(' '), `${[...classSet(billRow)].sort().join(' ')}\n${[...classSet(cardRow)].sort().join(' ')}`);
    check('and the same shape of row', countOf(billRow, 'purser-row') === 1 && countOf(cardRow, 'purser-row') === 1);
    // v1.49.0: the Purser's notes carry a `kind` of their own — a word he
    // chose, printed on a chip. That region is cut out here and held on its
    // own in tools/test-purser-notes.js; the due stack still never reads kind.
    const NOTES_A = PURSER_SRC.indexOf('const FACE_NOTES');
    const NOTES_B = PURSER_SRC.indexOf('function money(');
    const STACK_SRC = NOTES_A !== -1 && NOTES_B > NOTES_A ? PURSER_SRC.slice(0, NOTES_A) + PURSER_SRC.slice(NOTES_B) : PURSER_SRC;
    check('the notes region is found, so the cut is real', NOTES_A !== -1 && NOTES_B > NOTES_A);
    check('the module never branches on kind', !/\bkind\b/.test(STACK_SRC), (STACK_SRC.match(/.*\bkind\b.*/) || [''])[0]);
    check('there is exactly one row builder', (PURSER_SRC.match(/function itemRow\(/g) || []).length === 1);

    // -- the honest line ------------------------------------------------------
    //
    // Not decoration. A card whose next statement the Purser has not logged is
    // simply absent from the rows, and this is the only thing on the tile that
    // says how far the ledger actually reaches.
    check('the ledger line is on the face', /ledger current through 2026-09-19/.test(textOf(draw({ known_through: '2026-09-19', items: [item()] }))));
    check('a null date says so rather than going quiet', /ledger date unknown/.test(textOf(draw({ known_through: null, items: [item()] }))));
    check('and a missing key too', /ledger date unknown/.test(textOf(draw({ items: [item()] }))));
    check('the date is printed verbatim', /2026-09-19/.test(textOf(draw({ known_through: '2026-09-19', items: [] }))));

    // -- the empty stack is quiet ---------------------------------------------
    const emptyStack = draw({ known_through: '2026-09-19', items: [] });
    check('no rows', countOf(emptyStack, 'purser-row') === 0);
    check('the ledger line and nothing else', emptyStack.querySelector('.purser-face').childNodes.length === 1, String(emptyStack.querySelector('.purser-face').childNodes.length));
    check('no "all clear"', !/all clear|nothing due|you.re good|caught up|clear/i.test(textOf(emptyStack)), textOf(emptyStack));
    check('no celebration', !/🎉|✅|✓|nice work|well done/.test(textOf(emptyStack)), textOf(emptyStack));
    check('and no empty-state filler at all', countOf(emptyStack, 'empty') === 0);

    // -- the sheet ------------------------------------------------------------
    const full = openPurser(FULL || {});
    check('tapping the face opens a sheet', !!full.sheet);
    check('titled plainly', full.panel.last.title === 'Money', String(full.panel.last && full.panel.last.title));
    check('the totals are labelled in words', /next 45 days/.test(textOf(full.sheet)) && /next 14 days/.test(textOf(full.sheet)));
    check('with the manual and autopay split', /manual/.test(textOf(full.sheet)) && /autopay/.test(textOf(full.sheet)));
    check('and the figures beside them', textsOf(full.sheet, 'purser-total-value').every((t) => /^\$[\d,]+\.\d\d$/.test(t)), textsOf(full.sheet, 'purser-total-value').join(' | '));
    check('no commentary on any of them', !/heavy|big month|tight|comfortable|runway|cutting it/i.test(textOf(full.sheet)));
    check('the UR chip reads as a count of points', /💎 148,200 UR available/.test(textOf(full.sheet)), textOf(full.sheet).slice(0, 200));
    check('the streak chip carries its date verbatim', /🔥 31 statements · \$0 interest · since 2024-02-01/.test(textOf(full.sheet)));
    check('the unscheduled bills are listed', countOf(full.sheet, 'purser-uns-row') === 2);
    check('each with the engine’s own reason, verbatim', /annual premium; no pay day in the config/.test(textOf(full.sheet)));
    check('and their amounts', /\$412\.00/.test(textOf(full.sheet)) && /\$1,877\.40/.test(textOf(full.sheet)));
    check('the ledger line closes the sheet too', /ledger current through/.test(textOf(full.sheet)));
    full.panel.close();

    // A number the producer grows tomorrow must surface, not vanish (rule 9).
    const grownTotals = openPurser({ known_through: '2026-09-19', items: [], totals: { next_45d: 100, quarterly_escrow: 42.5 } });
    check('an unknown total is surfaced under its own key', /quarterly_escrow/.test(textOf(grownTotals.sheet)) && /\$42\.50/.test(textOf(grownTotals.sheet)));
    grownTotals.panel.close();

    // -- chips drop rather than render a zero ---------------------------------
    const noUr = openPurser({ known_through: '2026-09-19', items: [], ur_available: null, streak: { clean_statements: 31, since: '2024-02-01' } });
    check('ur_available null drops the chip', !/UR available/.test(textOf(noUr.sheet)) && !/💎/.test(textOf(noUr.sheet)));
    check('rather than rendering a zero', !/0 UR/.test(textOf(noUr.sheet)));
    check('and the streak beside it is untouched', /🔥 31 statements/.test(textOf(noUr.sheet)));
    noUr.panel.close();

    const noStreak = openPurser({ known_through: '2026-09-19', items: [], ur_available: 1000, streak: { clean_statements: 0, since: '2024-02-01' } });
    check('a zero-statement streak drops its chip', !/🔥/.test(textOf(noStreak.sheet)) && !/statements/.test(textOf(noStreak.sheet)));
    check('rather than announcing a run of none', !/0 statements/.test(textOf(noStreak.sheet)));
    check('and the UR chip beside it is untouched', /💎 1,000 UR available/.test(textOf(noStreak.sheet)));
    noStreak.panel.close();

    const noSince = openPurser({ known_through: '2026-09-19', items: [], streak: { clean_statements: 12, since: null } });
    check('a streak with no start date drops too', !/🔥/.test(textOf(noSince.sheet)), textOf(noSince.sheet));
    check('rather than printing "since null"', !/since null|since undefined|since —/.test(textOf(noSince.sheet)));
    noSince.panel.close();

    const noUns = openPurser({ known_through: '2026-09-19', items: [], unscheduled: [] });
    check('an empty unscheduled list raises no section', countOf(noUns.sheet, 'purser-sec') === 0 && !/No pay day set/.test(textOf(noUns.sheet)));
    noUns.panel.close();

    const bareSheet = openPurser({ known_through: '2026-09-19', items: [] });
    check('a sheet with nothing in it is still honest', /ledger current through 2026-09-19/.test(textOf(bareSheet.sheet)));
    check('and says nothing else', bareSheet.sheet.childNodes.length === 1, String(bareSheet.sheet.childNodes.length));
    bareSheet.panel.close();

    // -- ragged payloads ------------------------------------------------------
    let raggedThrew = null;
    let ragged = null;
    try {
      ragged = draw({
        known_through: '2026-09-19',
        items: [{}, null, 'nope', item({ amount: null, amount_display: true, due: null, days_out: null, name: null })],
      });
    } catch (e) { raggedThrew = e; }
    check('a half-missing payload never throws', !raggedThrew, raggedThrew && raggedThrew.message);
    check('every entry still lays out as a row', ragged && countOf(ragged, 'purser-row') === 4, ragged && String(countOf(ragged, 'purser-row')));
    check('a nameless row says so', ragged && /—/.test(textOf(ragged)));
    check('no "undefined", "NaN" or "Invalid Date"', ragged && !/undefined|NaN|Invalid Date/.test(textOf(ragged)), ragged && textOf(ragged));
    check('and no "null" printed as a word', ragged && !/\bnull\b/.test(textOf(ragged)));

    // -- THE CHARTER: nothing here acts ---------------------------------------
    //
    // Hard rule 6 and the Purser's own charter. Money never moves from the
    // Helm, and this tile does not even pretend to be where it might.
    const acted = openPurser(FULL || {});
    check('the face carries no button element', countOf(board, 'purser-row') > 0 && board.querySelectorAll('button').length === 0);
    check('nor does the sheet', acted.sheet.querySelectorAll('button').length === 0);
    for (const word of ['pay now', 'mark paid', 'mark as paid', 'dismiss', 'undo', 'snooze', 'schedule']) {
      check(`no "${word}" affordance anywhere`, !new RegExp(word, 'i').test(`${textOf(board)} ${textOf(acted.sheet)}`));
    }
    acted.panel.close();
    check('the module posts no event', !/postEvent|fileEvent|api\/event|\bfetch\(/.test(PURSER_SRC));
    check('and builds no button', !/el\(\s*'button'|createElement\(\s*'button'/.test(PURSER_SRC));
    check('the only interaction it registers is the sheet', (PURSER_SRC.match(/addEventListener/g) || []).length === 2, String((PURSER_SRC.match(/addEventListener/g) || []).length));

    // -- THE CHARTER: nothing here has an opinion -----------------------------
    for (const phrase of ['runway', 'days of cash', 'big month', 'cutting it close', 'bills unpaid', 'on track', 'over budget']) {
      check(`the module never says "${phrase}"`, !new RegExp(phrase.replace(/ /g, '[ -]?'), 'i').test(PURSER_SRC));
    }
    check('it counts nothing up for him', !/\.length\s*\}|\$\{[^}]*\.length/.test(PURSER_SRC));
    check('and sums nothing', !/reduce\(/.test(PURSER_SRC));

    // -- the rulings, at the source -------------------------------------------
    //
    // The DOM scans above catch a days count that HAS a colour today. This
    // catches the likelier mistake a year from now: a branch that could give
    // it one. Every class this module emits is either a bare literal or the
    // one tone template, so there is nowhere for a colour to come from but
    // `item.tone`.
    const CLASSES = [...PURSER_SRC.matchAll(/cls:\s*(`[^`]*`|'[^']*')/g)].map((m) => m[1]);
    check('every class it emits was found', CLASSES.length > 15, String(CLASSES.length));
    const TONE_TEMPLATE = '`purser-dot purser-dot-${tone}`';
    check(
      'and each is a bare literal, or the one tone template',
      CLASSES.every((c) => /^'[a-z0-9 -]+'$/.test(c) || c === TONE_TEMPLATE),
      CLASSES.filter((c) => !/^'[a-z0-9 -]+'$/.test(c) && c !== TONE_TEMPLATE).join(' | ')
    );
    check('exactly one of them is the template', CLASSES.filter((c) => c === TONE_TEMPLATE).length === 1);
    check('no class is ever picked by a ternary', !/cls:\s*[^,\n]*\?/.test(PURSER_SRC));
    check('nothing compares days_out to anything', !/days_out\s*[<>=!]|\bdays\s*[<>]=?\s*\d/.test(PURSER_SRC), (PURSER_SRC.match(/.*days_out.*/g) || []).join(' / '));
    check('nor amount to a threshold', !/amount\s*[<>]=?\s*\d/.test(PURSER_SRC));
    check('the tone comes off the item and nowhere else', /function toneOf\(item\)/.test(PURSER_SRC) && (PURSER_SRC.match(/item\.tone|\.tone\)/g) || []).length > 0);
    check('there is exactly one tone function', (PURSER_SRC.match(/function toneOf\(/g) || []).length === 1);
    check('and it reads nothing but tone', (() => {
      const a = PURSER_SRC.indexOf('function toneOf(');
      const b = PURSER_SRC.indexOf('function reminderDue(');
      const region = a !== -1 && b > a ? PURSER_SRC.slice(a, b) : '';
      return region.length > 60 && !/days_out|amount|pay_mode|kind/.test(region);
    })());
    check('it never reaches for dueLabel', !/dueLabel/.test(PURSER_SRC));
    check('and takes the colourless days formatter instead', /daysOutText/.test(PURSER_SRC));

    // -- the ruling, in the stylesheet ----------------------------------------
    check('the tile has its own stylesheet block', PURSER_CSS.length > 400 && /\.purser-row/.test(PURSER_CSS), String(PURSER_CSS.length));
    check('and it is the purser block and nothing else', !/\.ledger-|\.cards-|\.news-/.test(PURSER_CSS));
    check('the days count gets exactly one rule', (PURSER_CSS.match(/\.purser-days\b/g) || []).length === 1, String((PURSER_CSS.match(/\.purser-days\b/g) || []).length));
    check('and that rule names no tone colour', !/\.purser-days[^{]*\{[^}]*var\(--(warn|bad|good|info)\)/.test(PURSER_CSS));
    check('nor does it bold anything', !/\.purser-days[^{]*\{[^}]*font-weight/.test(PURSER_CSS));
    // Only the two tone dots may carry a tone colour. Anything else reaching
    // for --warn or --good in this block is a second colour story starting.
    const tonedRules = [...PURSER_CSS.matchAll(/(\.purser-[a-z-]+)[^{]*\{[^}]*var\(--(warn|good|bad|info)\)/g)].map((m) => m[1]);
    // v1.49.0 (PM5/PM6): two more rules may reach for a tone, and both are
    // the act dot's own — the urgent note mark and the unreadable-file line.
    // No third colour: each must name exactly the token the act dot names.
    check(
      'only the two dots, the urgent note mark and the problem line are coloured by tone',
      tonedRules.slice().sort().join(' ') === '.purser-dot-act .purser-dot-fund .purser-note-mark-urgent .purser-problem',
      tonedRules.join(' | ')
    );
    const toneTokenOf = (sel) => {
      const m = PURSER_CSS.match(new RegExp(sel.replace(/[.-]/g, '\\$&') + '\\s*\\{[^}]*var\\(--(warn|good|bad|info)\\)'));
      return m ? m[1] : null;
    };
    check('the act dot is --warn', toneTokenOf('.purser-dot-act') === 'warn', toneTokenOf('.purser-dot-act'));
    check('the urgent note mark is the act dot’s token', toneTokenOf('.purser-note-mark-urgent') === toneTokenOf('.purser-dot-act'), toneTokenOf('.purser-note-mark-urgent'));
    check('the problem line is the act dot’s token', toneTokenOf('.purser-problem') === toneTokenOf('.purser-dot-act'), toneTokenOf('.purser-problem'));

    // -- the registry ---------------------------------------------------------
    check('the tile points at the new module', /purser_due:[^}]*module:\s*'\.\/tiles\/purser_due\.js'/.test(REGISTRY_SRC));
    check('still at position 120', /purser_due:\s*\{\s*band:\s*'DAILY',\s*position:\s*120/.test(REGISTRY_SRC));
    check('on the DAILY band', /purser_due:\s*\{\s*band:\s*'DAILY'/.test(REGISTRY_SRC));
  }

  // -- captains_log: the morning brief --------------------------------------
  //
  // The brief another system writes at 06:02. The tile renders it and does
  // nothing else — no summarizing, no truncating of meaning, no counters of
  // its own. Most of what follows is the negative space: what this tile must
  // never do to Matt's morning.
  //
  // The rulings held here, and how:
  //
  //   rule 7        `brief_date` is a Central date STRING. A source scan for
  //                 `new Date` / `Date.parse`, and a Date spy over a full
  //                 face-and-sheet render that must record nothing at all.
  //   stale         a brief that is not today's carries its own date and a
  //                 tone. Both signals — `status: stale` and `is_today:
  //                 false` — are tested on their own, because either one
  //                 alone is the engine saying it.
  //   counts        resolved items are out of `live_count`, so they are out
  //                 of the face. `live_count` itself is PRINTED, never
  //                 recomputed — checked with a payload whose count
  //                 deliberately disagrees with its own arrays.
  //   headline_exact  invisible. Two renders, one true and one false, and
  //                 their class sets and their text must be identical.
  //   no buttons    no element, no event, no fetch, anywhere.
  console.log('\ncaptains_log — the morning brief');
  const clog = mods.get('captains_log');
  if (clog) {
    const CLOG_SRC_RAW = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'captains_log.js'), 'utf8');
    // Comments stripped for every scan below. This file's own header spells
    // out what it must never do — "no urgency", "headline_exact" — and a scan
    // that counted the documentation of a ruling as a breach of it would fail
    // on the wrong thing.
    const CLOG_SRC = CLOG_SRC_RAW
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const CSS_ALL = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8');
    // The block is bounded by its own opening line and the next tile's, which
    // is how the multi-line section headers in this stylesheet have to be
    // read — they do not close on the line they open.
    const cOpen = CSS_ALL.indexOf('captains_log — the morning brief');
    const cNext = CSS_ALL.indexOf('purser_due — The Due Stack', cOpen + 1);
    check('the stylesheet has a captains_log block', cOpen !== -1);
    check('and a section after it to bound the scan', cNext > cOpen);
    const CLOG_CSS =
      cOpen !== -1 && cNext > cOpen ? CSS_ALL.slice(cOpen, cNext).replace(/\/\*[\s\S]*?\*\//g, '') : '';

    // A46: mock-value assertions read the fixture in both modes.
    // The open items this card also draws are held by tools/test-architect.js;
    // every render here has no snapshot, so that lane reads as gone.
    // SHIP is the brief as the engine publishes it since v1.42.0. FULL is the same brief with the status block taken
    // off — the PRE-C13 face an older snapshot still gets — and every check
    // written before C13 keeps running against it unchanged.
    const SHIP = fixture.tiles?.captains_log?.data;
    const FULL = SHIP && (() => {
      const { ship_state, freshness, ...rest } = SHIP;
      return { ...rest, sections: (SHIP.sections || []).filter((x) => x.kind !== 'state') };
    })();
    const clogTile = (data, over = {}) => ({ band: 'DAILY', status: 'ok', error: null, data, ...over });

    const drawClog = (data, over = {}) => {
      const root = new El('div');
      clog.render(root, clogTile(data, over), { id: 'captains_log', actions: {} });
      return root;
    };
    /** Render, then tap the face open, the way a thumb does. */
    function openClog(data, over = {}) {
      const panel = fakePanel();
      const root = new El('div');
      clog.render(root, clogTile(data, over), { id: 'captains_log', actions: panel.actions });
      const face = root.querySelector('.clog-face');
      if (face && face.listeners.click) face.listeners.click[0]();
      return { root, panel, face, sheet: panel.last ? panel.last.body : null, title: panel.last ? panel.last.title : '' };
    }
    const clogTexts = (node, cls) => node.querySelectorAll('.' + cls).map((n) => n.textContent);
    /** Every class anywhere under a node — the class scan's raw material. */
    function clogClasses(node) {
      const out = [];
      for (const n of node.querySelectorAll('div, span, p, h3')) out.push(n.className);
      return out;
    }

    check('the mock snapshot carries a brief to render', !!FULL && Array.isArray(FULL.sections) && FULL.sections.length === 2);

    // -- the face -------------------------------------------------------------
    const board = drawClog(FULL || {});
    check('the face renders', !!board.querySelector('.clog-face'));
    check('with no status rows the readout is the time as sent, and no verdict', clogTexts(board, 'clog-readout').join('') === FULL.generated_at_ct, clogTexts(board, 'clog-readout').join(''));
    check('two sections on the face', countOf(board, 'clog-sec') === 2, String(countOf(board, 'clog-sec')));
    check(
      'each under the title the engine gave it',
      clogTexts(board, 'clog-sec-title').join(' | ') === "Architect's Note | On Your Radar Today",
      clogTexts(board, 'clog-sec-title').join(' | ')
    );

    // -- the two kinds of row -------------------------------------------------
    //
    // A note is one of at most two and it is the point of the brief, so its
    // headline is never clamped. A radar item is a glance: two lines, three
    // rows, and the rest one tap away.
    const secs = board.querySelectorAll('.clog-sec');
    const noteSec = secs[0];
    const radarSec = secs[1];
    check('both notes are on the face', countOf(noteSec, 'clog-item') === 2, String(countOf(noteSec, 'clog-item')));
    check('and neither headline is clamped', countOf(noteSec, 'clog-clamp') === 0);
    check('the radar shows three rows and no more', countOf(radarSec, 'clog-item') === 3, String(countOf(radarSec, 'clog-item')));
    check('every one of them clamped to two lines', countOf(radarSec, 'clog-clamp') === 3);
    check('and the rest are behind one more-row', clogTexts(radarSec, 'clog-more').join('') === '+ 2 more →', clogTexts(radarSec, 'clog-more').join(''));
    check('a note section needs no more-row', countOf(noteSec, 'clog-more') === 0);

    // THE EM-DASH TRAP. The engine splits headline from body on the bold run,
    // so a headline legitimately contains " — " and must arrive whole. A tile
    // that split on the dash would land the second half in the body, or lose
    // it; either way the first thing Matt reads would be wrong.
    const dashed = clogTexts(noteSec, 'clog-headline')[0];
    check(
      'a headline containing an em dash renders whole',
      dashed === 'The Fairhaven quote — the one you parked on Friday — needs a number today',
      dashed
    );
    check('and the tile never splits a string on one', !/split\(\s*['"`][^'"`]*—/.test(CLOG_SRC));

    // -- counts: live only, and live_count is the engine's --------------------
    check(
      'each section counts its LIVE items',
      clogTexts(board, 'clog-count').join(' ') === '2 5',
      clogTexts(board, 'clog-count').join(' ')
    );
    check(
      'the resolved item is nowhere on the face',
      !/Monroe paperwork/.test(textOf(board)),
      textOf(board).slice(0, 80)
    );
    // The ruling, stated as a payload that lies: the tile prints the engine's
    // number even when it disagrees with the arrays beside it, because a
    // disagreement the page silently papered over is a disagreement nobody
    // ever sees.
    const doctored = openClog({ ...FULL, live_count: 99 });
    check('the sheet prints live_count as published', /· 99 items/.test(textOf(doctored.sheet)), textOf(doctored.sheet).slice(0, 120));
    check('the one sum in the module is the pile counts (AT8)', (CLOG_SRC.match(/reduce\(/g) || []).length === 1 && /reduce\(\(sum, p\) => sum \+ p\.n, 0\)/.test(CLOG_SRC));
    doctored.panel.close();
    const one = openClog({ ...FULL, live_count: 1 });
    check('one item is an item, not items', /· 1 item(?!s)/.test(textOf(one.sheet)));
    one.panel.close();

    // The other half of the ruling, at the source: exactly ONE length is ever
    // printed by this module, and it is a section's live items. The brief's
    // own count has to come off `live_count` or the face and the sheet could
    // disagree about the same brief.
    const PRINTED_LENGTHS = [...CLOG_SRC.matchAll(/text:\s*String\(([^)]*\.length[^)]*)\)/g)].map((m) => m[1].trim());
    check('exactly one length is ever printed', PRINTED_LENGTHS.length === 1, PRINTED_LENGTHS.join(' | '));
    check("and it is the section's live items", PRINTED_LENGTHS[0] === 'live.length', PRINTED_LENGTHS[0]);
    check('the brief-level count is read, never counted', /Number\(data\.live_count\)/.test(CLOG_SRC));

    // -- headline_exact is invisible (hard point 4) ---------------------------
    //
    // It is an engine-internal quality flag. Matt must never be able to see
    // it — not as a mark, not as a tone, not as a title attribute — so the two
    // renders have to be indistinguishable in both class and text.
    const exactItem = (exact) => ({
      sections: [{
        id: 'architects-note', title: "Architect's Note", kind: 'note', emitted: true,
        items: [{ ordinal: 'One', emoji: '⚓', headline: 'Same headline either way', body: 'Same body.', tag: 'act', resolved: false, headline_exact: exact }],
      }],
      omitted: [], live_count: 1,
    });
    const exactT = openClog(exactItem(true));
    const exactF = openClog(exactItem(false));
    check(
      'a headline the engine flagged inexact wears the same classes',
      clogClasses(exactF.root).join('|') === clogClasses(exactT.root).join('|'),
      clogClasses(exactF.root).join('|')
    );
    check('and reads identically', textOf(exactF.root) === textOf(exactT.root), textOf(exactF.root));
    check('its sheet, too', textOf(exactF.sheet) === textOf(exactT.sheet));
    check('and the same classes in the sheet', clogClasses(exactF.sheet).join('|') === clogClasses(exactT.sheet).join('|'));
    check('the word never appears in the rendered page', !/headline_exact/.test(`${textOf(exactF.root)} ${textOf(exactF.sheet)}`));
    check('because the module never reads it', !/headline_exact/.test(CLOG_SRC));
    exactT.panel.close();
    exactF.panel.close();

    // -- the decision menu ----------------------------------------------------
    //
    // `tag` IS THE MENU and it is not a constant: the Captain's Log writes the
    // options it is offering, and on a morning it withholds one it writes
    // 'act / drop' or plain 'act'. The chip is that string, verbatim, and the
    // tile must never display an option the brief did not offer.
    const tagless = (tag) => ({
      sections: [{
        id: 'on-your-radar', title: 'On Your Radar Today', kind: 'radar', emitted: true,
        items: [{ ordinal: null, emoji: '📞', headline: 'One row', body: '', tag, resolved: false }],
      }],
      omitted: [], live_count: 1,
    });
    check(
      'the chips are the menus the brief wrote',
      clogTexts(board, 'clog-menu').join(' | ') === 'act / defer / drop | act / defer / drop | act / drop',
      clogTexts(board, 'clog-menu').join(' | ')
    );
    check('a section on one menu wears it once, not once per row', countOf(secs[0], 'clog-menu') === 1, String(countOf(secs[0], 'clog-menu')));
    check(
      'and a section whose rows disagree wears both',
      countOf(secs[1], 'clog-menu') === 2,
      clogTexts(secs[1], 'clog-menu').join(' | ')
    );
    check('a tagged section raises one', countOf(drawClog(tagless('act / defer')), 'clog-menu') === 1);
    check('reading exactly what it was given', clogTexts(drawClog(tagless('act / defer')), 'clog-menu').join('') === 'act / defer');
    check('an untagged one raises none', countOf(drawClog(tagless(null)), 'clog-menu') === 0);
    check('and neither does an empty tag', countOf(drawClog(tagless('')), 'clog-menu') === 0);
    check('nor one that is only whitespace', countOf(drawClog(tagless('   ')), 'clog-menu') === 0);

    // THE RULING: the tile must never display an option the brief withheld.
    // A morning offering 'act / drop' and, on the note, only 'act' — and the
    // word "defer" is not in that payload at all.
    const menuSnap = built('--clog-menus');
    const menuData = menuSnap.tiles.captains_log.data;
    check('the fixture withholds an option', !JSON.stringify(menuData).includes('defer'));
    const menus = openClog(menuData);
    const menuSecs = menus.root.querySelectorAll('.clog-sec');
    check(
      'a note offered one option shows exactly that one',
      clogTexts(menuSecs[0], 'clog-menu').join(' | ') === 'act',
      clogTexts(menuSecs[0], 'clog-menu').join(' | ')
    );
    check(
      'and a section offered two shows exactly those two words',
      clogTexts(menuSecs[1], 'clog-menu').join(' | ') === 'act / drop',
      clogTexts(menuSecs[1], 'clog-menu').join(' | ')
    );
    check(
      'the withheld option appears NOWHERE on the face',
      !/defer/i.test(textOf(menus.root)),
      textOf(menus.root)
    );
    check('nor anywhere in the sheet', !/defer/i.test(textOf(menus.sheet)));
    check(
      'and the sheet chips are the same strings, per row',
      clogTexts(menus.sheet, 'clog-tag').join(' | ') === 'act | act / drop | act / drop',
      clogTexts(menus.sheet, 'clog-tag').join(' | ')
    );
    check('a row the brief gave no menu wears no chip', countOf(menuSecs[1], 'clog-menu') === 1 && countOf(menuSecs[1], 'clog-item') === 3);
    menus.panel.close();

    // At the source: the module cannot compose a menu, because it does not
    // know the words. Not one of them appears in it — the only way a chip can
    // read 'defer' is if the brief said 'defer'.
    for (const word of ['act', 'defer', 'drop']) {
      check(
        `the module contains no literal '${word}'`,
        !new RegExp(`['\"\`][^'\"\`]*\\b${word}\\b[^'\"\`]*['\"\`]`, 'i').test(CLOG_SRC),
        (CLOG_SRC.match(new RegExp(`.*\\b${word}\\b.*`, 'i')) || [''])[0].trim()
      );
    }
    check('and it joins nothing with a slash', !/join\(\s*['\"`][^'\"`]*\/'/.test(CLOG_SRC));

    // -- the sheet ------------------------------------------------------------
    const full = openClog(FULL || {});
    check('tapping the face opens the sheet', !!full.sheet);
    check(
      'headed Architect, the run line leading with the weekday and the date, verbatim',
      full.title === 'Architect' && clogTexts(full.sheet, 'clog-meta').join('').startsWith(`${FULL && FULL.weekday} ${FULL && FULL.brief_date} · `),
      `${full.title} / ${clogTexts(full.sheet, 'clog-meta').join('')}`
    );
    check(
      'with the run line under it',
      /06:11 CDT · v2\.9 · scheduled · 7 items/.test(textOf(full.sheet)),
      clogTexts(full.sheet, 'clog-meta').join('')
    );
    // Counted off the payload, so an item added to the mock is not a failure here.
    const fullItems = ((FULL && FULL.sections) || []).filter((x) => x.kind !== 'state').flatMap((x) => x.items || []);
    const fullTags = fullItems.filter((i) => i.tag).map((i) => i.tag);
    check('every item is in it, resolved ones included', fullItems.length > 0 && countOf(full.sheet, 'clog-entry') === fullItems.length, String(countOf(full.sheet, 'clog-entry')));
    check('bodies and all', countOf(full.sheet, 'clog-entry-body') === fullItems.filter((i) => i.body).length, String(countOf(full.sheet, 'clog-entry-body')));
    check('an empty body draws no element', /Two calendar items overlap/.test(textOf(full.sheet)));
    check('the tags ride as chips', fullTags.length > 0 && countOf(full.sheet, 'clog-tag') === fullTags.length, String(countOf(full.sheet, 'clog-tag')));
    check(
      'and they are the menus themselves, not a verdict on them',
      clogTexts(full.sheet, 'clog-tag').join(' | ') === fullTags.join(' | '),
      clogTexts(full.sheet, 'clog-tag').join(' | ')
    );
    check('the ordinals are printed where the engine set them', clogTexts(full.sheet, 'clog-ord').join(' ') === 'One Two', clogTexts(full.sheet, 'clog-ord').join(' '));
    check(
      'the resolved row is struck',
      fullItems.some((i) => i.settled) && countOf(full.sheet, 'clog-entry-resolved') === fullItems.filter((i) => i.resolved).length
    );
    check(
      'and it is LAST, exactly where the payload put it',
      full.sheet.querySelectorAll('.clog-entry').slice(-1)[0].classList.contains('clog-entry-resolved')
    );
    check('nothing in the module re-sorts anything', !/\.sort\(/.test(CLOG_SRC));

    // The footer is the brief's own bookkeeping, not an item of it.
    check('the footer is in the sheet', countOf(full.sheet, 'clog-footer-text') === 1);
    check('under a rule of its own', /\.clog-footer\b[^{]*\{[^}]*border-top/.test(CLOG_CSS));
    check('it closes the brief: only the open items come after it (AT11)', full.sheet.childNodes.slice(-2).map((n) => n.className).join() === 'clog-footer,clog-open-sheet');
    check('the source path is in it', countOf(full.sheet, 'clog-source') === 1 && textOf(full.sheet).includes(`${FULL && FULL.brief_date}-Brief.md`));
    check('and it is set in mono', /\.clog-source\b[^{]*\{[^}]*font-family:[^;]*monospace/.test(CLOG_CSS));
    check('the footer never reaches the face', !/75th consecutive morning/.test(textOf(board)));
    check('nor does the source path', !/02-Personal/.test(textOf(board)));
    check('no search box, no filter, no collapse', full.sheet.querySelectorAll('input, select, button').length === 0);
    full.panel.close();

    // -- rule 7: the date is a string, and stays one --------------------------
    check('no new Date anywhere in the module', !/new Date\(/.test(CLOG_SRC));
    check('and no Date.parse', !/Date\.parse/.test(CLOG_SRC));
    check('and no clock at all', !/Date\.now|performance\.now/.test(CLOG_SRC));
    check('it never imports one either', !/lib\/fmt\.js/.test(CLOG_SRC));

    // The scan above catches the spelling. This catches the behaviour, three
    // layers down: lib/fmt.js included, nothing underneath this tile may
    // construct or parse a Date while it renders.
    const dateSeen = [];
    const spyPanel = fakePanel();
    (() => {
      const Real = Date;
      class Spy extends Real {
        constructor(...a) { dateSeen.push(a.length ? a[0] : '<now>'); super(...a); }
        static now() { dateSeen.push('<now>'); return Real.now(); }
        static parse(v) { dateSeen.push(v); return Real.parse(v); }
      }
      global.Date = Spy;
      try {
        const r = new El('div');
        clog.render(r, clogTile(FULL || {}), { id: 'captains_log', actions: spyPanel.actions });
        const f = r.querySelector('.clog-face');
        if (f && f.listeners.click) f.listeners.click[0]();
      } finally { global.Date = Real; }
    })();
    check('no Date was constructed, parsed or read while the brief rendered', dateSeen.length === 0, JSON.stringify(dateSeen).slice(0, 200));
    spyPanel.close();

    // -- stale: a brief that is not today's (hard point 2) --------------------
    //
    // Its items are written in today-tense. Passing yesterday's off as this
    // morning's is worse than an empty tile, so the face owes its date and a
    // tone — and each of the engine's two signals is enough on its own.
    const staleSnap = built('--clog-stale');
    const staleTile = staleSnap.tiles.captains_log;
    const staleRoot = new El('div');
    clog.render(staleRoot, staleTile, { id: 'captains_log', actions: {} });
    check('a stale brief marks its whole face', !!staleRoot.querySelector('.clog-face-stale'));
    check('and says so in a line of its own', countOf(staleRoot, 'clog-not-today') === 1);
    check(
      'carrying the date it is actually showing',
      textOf(staleRoot.querySelector('.clog-not-today')).includes(staleTile.data.brief_date),
      textOf(staleRoot.querySelector('.clog-not-today'))
    );
    check('and the weekday with it', /Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday/.test(textOf(staleRoot.querySelector('.clog-not-today'))));
    check('the flagged rows still render', countOf(staleRoot, 'clog-ship-row') === 2, String(countOf(staleRoot, 'clog-ship-row')));
    check(
      "C7: the amber line is the engine's label, then the date it is showing",
      textOf(staleRoot.querySelector('.clog-not-today')) === `⚠︎Log didn't fire today · showing ${staleTile.data.weekday} ${staleTile.data.brief_date}`,
      textOf(staleRoot.querySelector('.clog-not-today'))
    );
    check('the stale line is the one amber thing in the block', /\.clog-not-today\b[^{]*\{[^}]*var\(--warn\)/.test(CLOG_CSS));
    // The engine's own reason line is the SHELL's to print, for every tile
    // alike — so this module must not claim it.
    check('the module does not take the error line off the shell', !/ownsErrorLine/.test(CLOG_SRC_RAW));

    // Either signal alone. `status: stale` with no `is_today`, and
    // `is_today: false` on a tile the engine still called ok.
    const byStatus = drawClog({ ...FULL, is_today: undefined }, { status: 'stale' });
    check('status alone is enough', countOf(byStatus, 'clog-not-today') === 1);
    const byFlag = drawClog({ ...FULL, is_today: false });
    check('and is_today alone is enough', countOf(byFlag, 'clog-not-today') === 1);
    check("today's brief says nothing about it", countOf(board, 'clog-not-today') === 0 && countOf(board, 'clog-face-stale') === 0);

    // -- Ship State: the flagged rows on the face, all of it in the sheet ------
    //
    // AT6 (vault Architect-Tile-Spec): a ✅ row and Overall are never on the
    // face. The Log's own strings, no colour on a row, no class chosen by a
    // value, nothing rewritten; the sheet is status-first (C13).
    console.log('\ncaptains_log — Ship State + C7 freshness');
    const SHIP_ROWS = (SHIP && SHIP.ship_state && SHIP.ship_state.rows) || [];
    const FLAGGED = SHIP_ROWS.filter((r) => r.emoji !== '✅' && r.label !== 'Overall');
    check('the mock brief carries eight status rows, two of them flagged', SHIP_ROWS.length === 8 && FLAGGED.length === 2, `${SHIP_ROWS.length} ${FLAGGED.length}`);
    check('and the ship-state section, kind state, in sections[]', !!(SHIP && SHIP.sections.find((x) => x.id === 'ship-state' && x.kind === 'state')));
    const shipBoard = drawClog(SHIP || {});
    check('the face is the flagged rows, in payload order, labels verbatim',
      clogTexts(shipBoard, 'clog-ship-label').join('|') === FLAGGED.map((r) => r.label).join('|'),
      clogTexts(shipBoard, 'clog-ship-label').join('|'));
    check('each value is the Log\'s string, whole in the DOM (the cut is CSS)',
      clogTexts(shipBoard, 'clog-ship-value').join('|') === FLAGGED.map((r) => r.value).join('|'));
    check('and its full text rides in the title',
      shipBoard.querySelectorAll('.clog-ship-text').every((n, i) => n.getAttribute('title') === FLAGGED[i].value));
    check('mark, label, a dash, the verdict', shipBoard.querySelectorAll('.clog-ship-row').every((n, i) => textOf(n).replace(/\s+/g, ' ').trim() === `${FLAGGED[i].emoji}${FLAGGED[i].label} — ${FLAGGED[i].value}`.replace(/\s+/g, ' ').trim()), textOf(shipBoard.querySelector('.clog-ship-row')));
    check('two lines: the row wears the clamp', shipBoard.querySelectorAll('.clog-ship-text').every((n) => n.classList.contains('clog-clamp')) && /\.clog-clamp\b[^{]*\{[^}]*-webkit-line-clamp:\s*2/.test(CLOG_CSS));
    check('AT7: the narrative sections draw under them, tags verbatim',
      clogTexts(shipBoard, 'clog-sec-title').join(' | ') === "Architect's Note | On Your Radar Today"
      && clogTexts(shipBoard, 'clog-menu').join(' | ') === 'act / defer / drop | act / defer / drop | act / drop',
      clogTexts(shipBoard, 'clog-sec-title').join(' | '));
    check('no omitted lines on the face', countOf(drawClog({ ...SHIP, omitted: [{ id: 'x', title: 'X' }] }), 'clog-omitted') === 0);
    const allResolved = drawClog({ ...SHIP, sections: SHIP.sections.map((x) => (x.kind === 'state' ? x : { ...x, items: x.items.map((i) => ({ ...i, resolved: true })) })) });
    check('no live narrative → no section', countOf(allResolved, 'clog-sec') === 0);
    check('no tone token in the Ship State styles',
      !/var\(--(warn|good|bad|info)\)/.test((CLOG_CSS.match(/\.clog-(ship|waiting)[^{]*\{[^}]*\}/g) || []).join('\n')));
    check('no text-transform on the Log\'s words',
      !/text-transform/.test((CLOG_CSS.match(/\.clog-(ship|waiting)[^{]*\{[^}]*\}/g) || []).join('\n')));
    check('the module chooses no class from a value', !/cls:\s*`[^`]*\$\{[^}]*value/.test(CLOG_SRC));
    // A row the SKILL grows is drawn, and a row with no label or mark still renders.
    const ten = drawClog({ ...SHIP, ship_state: { ...SHIP.ship_state, rows: [...SHIP_ROWS, { label: 'Lab', emoji: '🧪', value: 'a ninth row' }, { label: null, emoji: null, value: 'an unshaped row' }] } });
    check('a new row, and an unshaped one, are drawn, not dropped', countOf(ten, 'clog-ship-row') === 4 && /a ninth row/.test(textOf(ten)) && /an unshaped row/.test(textOf(ten)));
    // Hostile shapes: never throws.
    let shipThrew = null;
    try {
      for (const bad of [{ rows: 'x' }, { rows: [null, 3, 'x', {}] }, [], 'x', { rows: [] }]) drawClog({ ...SHIP, ship_state: bad });
    } catch (e) { shipThrew = e; }
    check('hostile ship_state shapes do not throw', !shipThrew, String(shipThrew));

    // Quiet day.
    const quietSnap = built('--clog-quiet');
    const quiet = openClog(quietSnap.tiles.captains_log.data);
    check('quiet day: no row, no section, no omitted line', ['clog-ship-row', 'clog-sec', 'clog-omitted'].every((c) => countOf(quiet.root, c) === 0));
    check('the quiet sheet still lists all eight rows and both omitted sections', countOf(quiet.sheet, 'clog-ship-entry') === 8 && countOf(quiet.sheet, 'clog-omitted') === 2);
    quiet.panel.close();

    // The sheet, status first.
    const shipOpen = openClog(SHIP || {});
    const sheetKids = shipOpen.sheet.childNodes;
    check('sheet: the run line, then Ship State', sheetKids[0].classList.contains('clog-meta') && sheetKids[1].classList.contains('clog-ship-sheet'));
    check('every row in full, wrapping', clogTexts(shipOpen.sheet, 'clog-ship-full').join('|') === SHIP_ROWS.map((r) => r.value).join('|'));
    check('then the narrative sections, in payload order',
      clogTexts(shipOpen.sheet, 'clog-sec-title').join(' | ') === "Ship State | Architect's Note | On Your Radar Today | Open items",
      clogTexts(shipOpen.sheet, 'clog-sec-title').join(' | '));
    check('Ship State appears once, not twice', clogTexts(shipOpen.sheet, 'clog-sec-title').filter((t) => t === 'Ship State').length === 1);
    check('the footer still closes the brief', sheetKids.slice(-2)[0].classList.contains('clog-footer'));
    check('live_count is printed, status rows not in it', /· 7 items/.test(textOf(shipOpen.sheet)));
    shipOpen.panel.close();
    const legacyState = openClog({ ...FULL, sections: [...FULL.sections, SHIP.sections.find((x) => x.kind === 'state')] });
    check('no ship_state but a state section → it still leads the sheet', legacyState.sheet.childNodes[1].textContent.startsWith('Ship State'));
    legacyState.panel.close();

    // C7: the four freshness faces, each off the engine's label.
    check('today: no amber, no waiting line', countOf(shipBoard, 'clog-not-today') === 0 && countOf(shipBoard, 'clog-waiting') === 0 && countOf(shipBoard, 'clog-face-stale') === 0);
    const waitSnap = built('--clog-waiting');
    const waitRoot = new El('div');
    clog.render(waitRoot, waitSnap.tiles.captains_log, { id: 'captains_log', actions: {} });
    const wd = waitSnap.tiles.captains_log.data;
    check('before 06:30 (status ok, is_today false): NO amber', countOf(waitRoot, 'clog-not-today') === 0 && countOf(waitRoot, 'clog-face-stale') === 0);
    check("  a dim line: the date it shows · waiting for today's",
      clogTexts(waitRoot, 'clog-waiting').join('') === `${wd.weekday} ${wd.brief_date} · waiting for today's`,
      clogTexts(waitRoot, 'clog-waiting').join(''));
    check('  the waiting line carries no warn tone', !/\.clog-waiting\b[^{]*\{[^}]*var\(--warn\)/.test(CLOG_CSS));
    check('  yesterday\'s flagged rows still show', countOf(waitRoot, 'clog-ship-row') === 2);
    const firedSnap = built('--clog-fired');
    const firedRoot = new El('div');
    clog.render(firedRoot, firedSnap.tiles.captains_log, { id: 'captains_log', actions: {} });
    const fd = firedSnap.tiles.captains_log.data;
    check('fired, no brief: amber',
      countOf(firedRoot, 'clog-not-today') === 1 && countOf(firedRoot, 'clog-face-stale') === 1);
    check("  'Log fired 06:04 — brief not written · showing {weekday} {date}'",
      textOf(firedRoot.querySelector('.clog-not-today')) === `⚠︎Log fired 06:04 — brief not written · showing ${fd.weekday} ${fd.brief_date}`,
      textOf(firedRoot.querySelector('.clog-not-today')));
    check("didn't fire: amber, its own label (the stale fixture)", /Log didn't fire today/.test(textOf(staleRoot)));
    check('the two amber labels differ', textOf(firedRoot.querySelector('.clog-not-today')) !== textOf(staleRoot.querySelector('.clog-not-today')));
    // freshness rules over the old union: a mismatch-stale tile showing TODAY's brief is not "not today's".
    check('freshness today + status stale (a C2 mismatch) → no not-today line', countOf(drawClog(SHIP, { status: 'stale' }), 'clog-not-today') === 0);
    check('the module never decides freshness itself (no 06:30, no hour)', !/06:30|6:30|getHours|\bhour\b/.test(CLOG_SRC));

    // -- omitted, and error ---------------------------------------------------
    const omitSnap = built('--clog-omitted');
    const omitOpen = openClog(omitSnap.tiles.captains_log.data);
    check(
      'an omitted section is one dim line',
      clogTexts(omitOpen.root, 'clog-omitted').join('') === "Architect's Note — omitted today",
      clogTexts(omitOpen.root, 'clog-omitted').join('')
    );
    check('and no empty section frame above it', countOf(omitOpen.root, 'clog-sec') === 1);
    check('it is named in the sheet too', /omitted today/.test(textOf(omitOpen.sheet)));
    omitOpen.panel.close();

    const errSnap = built('--clog-error');
    const errRoot = new El('div');
    let errThrew = null;
    try { clog.render(errRoot, errSnap.tiles.captains_log, { id: 'captains_log', actions: {}, snapshot: errSnap }); } catch (e) { errThrew = e; }
    check('a morning the brief never fired renders', !errThrew, errThrew && errThrew.message);
    check('and says so rather than standing blank', /No brief\./.test(textOf(errRoot)));
    check('it invents no date for a brief that does not exist', !/\d{4}-\d{2}-\d{2}/.test(textOf(errRoot)), textOf(errRoot));

    // -- hard point 8: the framework grows a section --------------------------
    //
    // It self-tunes weekly and WILL. An id and a kind this module has never
    // heard of must render under its own title, with generic rows, on a board
    // that gets no deploy that morning.
    const unkSnap = built('--clog-unknown');
    const unk = openClog(unkSnap.tiles.captains_log.data);
    check('an unknown section renders', countOf(unk.root, 'clog-sec') === 3, String(countOf(unk.root, 'clog-sec')));
    check('under its own title', clogTexts(unk.root, 'clog-sec-title').includes('Weather Eye'));
    check('with its rows', /framework that tuned itself overnight/.test(textOf(unk.root)));
    check('and its count', clogTexts(unk.root, 'clog-count').slice(-1)[0] === '2', clogTexts(unk.root, 'clog-count').join(' '));
    check('it is in the sheet in full', /renders under its own title/.test(textOf(unk.sheet)));
    check('a row with no emoji still lines up', /And a second row, with no emoji at all/.test(textOf(unk.root)));
    check('nothing in the module switches on a section id', !/architects-note|on-your-radar/.test(CLOG_SRC), (CLOG_SRC.match(/.*radar.*/gi) || []).slice(0, 2).join(' / '));
    unk.panel.close();

    // A section shape the engine has never sent and never will — every field
    // the wrong type at once. Rule 9 says it renders or it renders nothing;
    // either way it does not throw.
    let ragged = null;
    let ragThrew = null;
    try {
      ragged = drawClog({
        brief_date: 12345, weekday: null, generated_at_ct: null, live_count: 'seven',
        sections: [
          null,
          'a string',
          { id: 'x', title: null, kind: 'note', items: 'not an array' },
          { id: 'y', title: 'Y', kind: 'radar', items: [null, 7, { headline: null, body: null, emoji: null, tag: 7 }] },
        ],
        omitted: [null, { title: null }],
      });
    } catch (e) { ragThrew = e; }
    check('a ragged payload does not throw', !ragThrew, ragThrew && ragThrew.message);
    check('and prints no "undefined", "NaN" or "[object Object]"', ragged && !/undefined|NaN|\[object Object\]/.test(textOf(ragged)), ragged && textOf(ragged));
    check('nor "null" as a word', ragged && !/\bnull\b/.test(textOf(ragged)));

    // -- hard point 5: no buttons, no writes ----------------------------------
    const acted = openClog(FULL || {});
    check('the face carries no button element', board.querySelectorAll('button').length === 0);
    check('nor does the sheet', acted.sheet.querySelectorAll('button').length === 0);
    check('the module builds none', !/el\(\s*'button'|createElement\(\s*'button'/.test(CLOG_SRC));
    check('it posts no event', !/postEvent|fileEvent|api\/event|\bfetch\(/.test(CLOG_SRC));
    check('and knows nothing about the event types', !/build_request|field_note|meal_verdict|mileage/.test(CLOG_SRC));
    for (const word of ['act on it', 'mark done', 'dismiss', 'snooze', 'defer this', 'file as']) {
      check(`no "${word}" affordance anywhere`, !new RegExp(word, 'i').test(`${textOf(board)} ${textOf(acted.sheet)}`));
    }
    check('the only interaction it registers is the sheet', (CLOG_SRC.match(/addEventListener/g) || []).length === 2, String((CLOG_SRC.match(/addEventListener/g) || []).length));
    check('the more-row is not a second tap target of its own', !/clog-more[\s\S]{0,200}on:\s*\{/.test(CLOG_SRC));
    acted.panel.close();

    // -- hard point 6: no money the tile composes -----------------------------
    //
    // Dollar figures inside a `body` sentence are the brief's own words and
    // stay. What must not exist is a chip, a total or a summary this tile
    // built out of them.
    check('the module formats no currency', !/\busd\(|toLocaleString\([^)]*currency/.test(CLOG_SRC));
    check('and composes no dollar string', !/\$\{[^}]*\}\s*(?:usd|dollars)|['"`]\$['"`]/.test(CLOG_SRC));

    // -- hard point 9: no urgency the tile invents ----------------------------
    for (const phrase of ['still open', 'day 3', 'days old', 'urgent', 'needs attention', 'stale for']) {
      check(`the module never says "${phrase}"`, !new RegExp(phrase.replace(/ /g, '[ -]?'), 'i').test(CLOG_SRC));
    }
    check('`overdue` is the engine\'s flag, never worked out', /it\.overdue === true/.test(CLOG_SRC) && (CLOG_SRC.match(/overdue/g) || []).length === 2);
    check('it imports no age helper', !/\bago\b|ageChip|dueLabel|airLabel|daysBetween/.test(CLOG_SRC));
    check('and the stylesheet paints nothing by age', !/\.clog-(count|more|omitted|stamp)\b[^{]*\{[^}]*var\(--(warn|bad|good)\)/.test(CLOG_CSS));
    check('the block is the captains_log block and nothing else', !/\.purser-|\.ledger-|\.news-|\.cards-/.test(CLOG_CSS));

    // -- rule 10 --------------------------------------------------------------
    check('nothing is ever set as markup', !/innerHTML|insertAdjacentHTML|outerHTML/.test(CLOG_SRC_RAW));
    check('every string goes through el()', /import \{ el, empty, genericCard \} from '\.\.\/lib\/dom\.js'/.test(CLOG_SRC));

    // -- the registry ---------------------------------------------------------
    check('the tile points at the module', /captains_log:[^}]*module:\s*'\.\/tiles\/captains_log\.js'/.test(REGISTRY_SRC));
    check('at position 25, after calendar', /captains_log:\s*\{\s*band:\s*'DAILY',\s*position:\s*25/.test(REGISTRY_SRC));
    check('on the DAILY band', /captains_log:\s*\{\s*band:\s*'DAILY'/.test(REGISTRY_SRC));
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
}

main().catch((e) => { console.error('\ntest run crashed:', e && e.stack); process.exit(1); });
