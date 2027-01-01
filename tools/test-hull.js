#!/usr/bin/env node
/**
 * The Helm — ship_status as a data feed. Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-hull.js
 *
 * Ship-Status-Feed-Spec SF1–SF11 over the hull's older rulings:
 *
 *   SF7 failed then stale jobs lead and never fold; good and idle jobs follow and can.
 *   H5  tone is the engine's. The page maps `tone` to a class and weighs no
 *       number: not percent_free, not last_secs, not load, not an age.
 *   H8  the one exception — the heartbeat lamp is the age of
 *       `worker_published_at` through `freshnessTone(iso, 3, 12)`, because the
 *       engine cannot report its own absence.
 *
 * Held at the DOM and at the source, the same two ways as the plan meter.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { El, all } = require('./dom-shim.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const textOf = (node) => node.textContent;
const countOf = (node, cls) => node.querySelectorAll('.' + cls).length;
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const tap = (node) => node.listeners.click[0]({ stopPropagation() {} });
const face = (kind) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), `--ship-${kind}`], { encoding: 'utf8', maxBuffer: 1 << 26 })).tiles.ship_status.data;
const texts = (node, cls) => node.querySelectorAll('.' + cls).map((n) => n.textContent);
const has = (node, cls) => node.classList.contains(cls);
const isoAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

const job = (id, over = {}) => ({
  id: `com.lannyai.${id}`,
  label: id,
  kind: 'timer',
  state: 'ok',
  tone: 'good',
  every: 'every 1h',
  last_exit: 0,
  pid: null,
  last_seen_at: isoAgo(0.5),
  last_secs: 47,
  last_line: `${id}: finished rc=0`,
  ...over,
});

(async () => {
  const ship = await import('../docs/tiles/ship_status.js');
  const mock = JSON.parse(read('docs', 'mock', 'helm-data.json'));
  const CSS = read('docs', 'style.css');
  const BARE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...BARE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().split(/,\s*/), body: m[2].trim() }));
  const render = (data, readout, pending = [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }]) => {
    const root = new El('div');
    ship.render(root, { band: 'DAILY', status: 'ok', data }, { id: 'ship_status', actions: {}, readout, pending });
    return root;
  };
  const hullTile = (hull, extra = {}) => render({ worker_published_at: isoAgo(0.1), hull, ...extra });
  const jobs = (root) => root.querySelectorAll('.hull-job');
  const names = (root) => jobs(root).map((j) => j.querySelector('.hull-job-name').textContent);
  const details = (root) => texts(root, 'hull-detail').join('');
  const verdict = (root) => textOf(root.querySelector('.hull-verdict'));
  const feed = (root) => new Map(root.querySelectorAll('.ship-feed').map((r) => [r.querySelector('.ship-key').textContent, r.querySelector('.ship-fig')]));
  const heads = (root) => texts(root, 'ship-head');

  // -- the default fixture ---------------------------------------------------
  console.log('\nthe default fixture');
  const fixture = mock.tiles.ship_status.data;
  const readout = new El('span');
  const root = render(fixture, readout);
  check('the feed runs verdict, engine, fuel, processes, log, vitals', root.childNodes[0].querySelectorAll('.hull-verdict').length === 1 && heads(root).join('|') === 'Engine|Fuel|Processes|Log|Vitals', heads(root).join('|'));
  check('SF3: every section head is a readout', root.querySelectorAll('.ship-head').every((h) => has(h, 'readout')));
  check('SF4: the host and uptime sit in the head', textOf(readout) === 'mock-mini · up 6h 54m', textOf(readout));
  check('  and the uptime is not said twice', !/uptime/i.test(textOf(root)));
  check('SF7: trouble leads (failed, then stale), then the rest in payload order', names(root).join('|') === 'purser|helm-engine|wss-fleet|newsstand|bookie|helm-tunnel|vault-sweep', names(root).join('|'));
  check('a stale job is warn, dot and word', !!jobs(root)[0].querySelector('.hull-dot-warn') && textOf(jobs(root)[0].querySelector('.hull-tone-warn')) === 'stale');
  check('an idle job is neutral and says so', textOf(jobs(root)[names(root).indexOf('helm-tunnel')].querySelector('.hull-tone-neutral')) === 'idle');
  check('a row carries its cadence as sent', texts(jobs(root)[names(root).indexOf('wss-fleet')], 'hull-job-every')[0] === '13×/day 07:05–19:05');
  check('vitals in payload order, less the uptime', texts(root, 'hull-cell-label').join('|') === fixture.hull.vitals.slice(1).map((v) => v.label).join('|'));
  check('hull never lands in the extras row', !/Also reported/.test(textOf(root)));
  check('no "null", "undefined" or "Invalid Date" anywhere', !/\bnull\b|undefined|Invalid Date|NaN/.test(textOf(root)));
  check('there is one tile-foot, not two', countOf(root, 'tile-foot') === 1);

  // -- the verdict (SF4) -----------------------------------------------------
  console.log('\nthe verdict');
  const clean = render(face('clean'));
  check('all well: the head\'s own words and count, in good', verdict(clean) === '> every producer ok · 15/15 producers' && countOf(clean.querySelector('.hull-verdict'), 'hull-tone-good') === 2, verdict(clean));
  const trouble = render(face('trouble'));
  check('not well: it says what', verdict(trouble) === '> engine-room-telemetry-relay stale · jib-trim failed · not ok: newsstand · 14/15 producers', verdict(trouble));
  check('  each part in its own tone, none good', trouble.querySelectorAll('.hull-say').map((n) => n.className.split('hull-tone-')[1]).join() === 'warn,bad,warn');
  const chip = trouble.querySelector('.hull-chip');
  check('the count is warn and still opens', has(chip, 'hull-tone-warn') && trouble.querySelector('.hull-notok').textContent === '');
  tap(chip);
  check('  tap lists the ids', trouble.querySelector('.hull-notok').textContent === 'not ok: newsstand');
  tap(chip);
  check('  a second tap folds it', trouble.querySelector('.hull-notok').textContent === '');
  const beat = (hours) => hullTile({ state: 'ok', crew: [], vitals: [], producers: { ok: 15, total: 15, not_ok: [] } }, { worker_published_at: isoAgo(hours) }).querySelector('.hull-say');
  check('H8: 13 h old → bad, with the age', has(beat(13), 'hull-tone-bad') && textOf(beat(13)) === 'heartbeat 13h ago', textOf(beat(13)));
  check('H8: 5 h old → warn', has(beat(5), 'hull-tone-warn'));
  check('H8: fresh → nothing to say about it', textOf(beat(0.2)) === 'every producer ok');
  check('H8: never published → no heartbeat, neutral', textOf(hullTile({ state: 'ok' }, { worker_published_at: null }).querySelector('.hull-tone-neutral')) === 'no heartbeat');

  // -- the engine rows (SF5) -------------------------------------------------
  console.log('\nthe engine rows');
  const e = feed(root);
  const val = (rows, key) => rows.get(key).querySelector('.ship-val');
  check('every row the old face had', ['captains_log', 'helm_run', 'drift_audit', 'worker_publish', 'pending'].every((k) => e.has(k)), [...e.keys()].join());
  check('values sit in square brackets', ['captains_log', 'helm_run', 'drift_audit', 'worker_publish', 'pending'].every((k) => /^\[ .+ \]$/.test(textOf(val(e, k)))));
  check('the log written is good, and its file is printed', has(val(e, 'captains_log'), 'ship-val-good') && texts(root, 'ship-file')[0] === fixture.captains_log_file);
  check('not written is warn', has(val(feed(render({ captains_log_today: false })), 'captains_log'), 'ship-val-warn'));
  check('the run stamp is verbatim and untoned', textOf(val(e, 'helm_run')) === `[ ${fixture.helm_last_run} ]` && val(e, 'helm_run').className === 'ship-val');
  const drift = (days) => val(feed(render({ drift_audit_updated: isoAgo(days * 24 + 0.1) })), 'drift_audit').className;
  check('SF5: the drift audit is good at 6 days, warn at 8, bad at 10', /-good$/.test(drift(6)) && /-warn$/.test(drift(8)) && /-bad$/.test(drift(10)));
  const pub = (h) => val(feed(render({ worker_published_at: isoAgo(h) })), 'worker_publish').className;
  check('the publish is good, warn at 3 h, bad at 12 h', /-good$/.test(pub(0.2)) && /-warn$/.test(pub(3.1)) && /-bad$/.test(pub(12.1)));
  check('  with its clock beside it', /^\d{1,2}:\d{2} [AP]M CT \[ /.test(textOf(e.get('worker_publish'))), textOf(e.get('worker_publish')));
  check('pending writes keep the pending tone; none is quiet', has(val(e, 'pending'), 'ship-val-pending') && has(val(feed(render({ captains_log_today: true }, undefined, [])), 'pending'), 'ship-val-quiet'));
  check('H2-22: the count is the page\'s own list, not the payload\'s', textOf(val(feed(render({ pending_count: 9 })), 'pending')) === '[ 3 awaiting the engine ]' && textOf(val(feed(render({ pending_count: 9 }, undefined, [])), 'pending')) === '[ none — the engine is current ]');
  const leads = root.querySelectorAll('.ship-lead');
  check('the leader is drawn, not typed, and is hidden', leads.length > 5 && leads.every((n) => textOf(n) === '' && n.getAttribute('aria-hidden') === 'true') && !/\.\.\./.test(textOf(root)) && /\.ship-lead \{[^}]*dotted/.test(BARE));

  // -- the bars (SF6) --------------------------------------------------------
  console.log('\nthe bars');
  const plan = (percent, severity = 'normal') => render({ plan: { state: 'ok', plan: 'max', limits: [{ label: 'Weekly · all models', percent, severity }] } });
  const lit = (r) => countOf(r.querySelector('.ship-bar'), 'ship-cell-on');
  for (const [pct, n] of [[0, 0], [1, 1], [16, 3], [48, 8], [100, 16], [400, 16]]) {
    const r = plan(pct);
    check(`${pct}% lights ${n} of sixteen cells`, countOf(r, 'ship-cell') === 16 && lit(r) === n, String(lit(r)));
  }
  check('the cells are hidden, the figure is beside them', plan(48).querySelector('.ship-bar').getAttribute('aria-hidden') === 'true' && texts(plan(48), 'ship-plan-pct')[0] === '48%');
  check('a warned limit colours its bar', !!render(face('plan-warn')).querySelector('.ship-bar-warn'));
  const cap = (spent) => render({ spend: { today_usd: spent + 1.5, today_by_service: { ask: spent, newsstand: 1.5 }, ask_cap_usd: 3 } }).querySelector('.ship-meter');
  check('the Ask cap: good, warn at 80%, bad at the cap', !!cap(1).querySelector('.ship-bar-good') && !!cap(2.4).querySelector('.ship-bar-warn') && !!cap(3).querySelector('.ship-bar-bad'));
  check('  near full reads as today, and an empty day still shows a sliver', textOf(render(face('ask-near')).querySelector('.ship-meter-label')) === '$2.87 of $3.00' && lit(cap(0)) === 1);
  const label = (data) => textOf(render(data).querySelector('.ship-meter-label'));
  check('H2-15: the bar is Ask\'s own spend, never the day\'s total', fixture.spend.today_usd !== fixture.spend.today_by_service.ask && label({ ask_today_usd: 0.9, spend: { today_usd: 2.9, today_by_service: { ask: 0.4 }, ask_cap_usd: 3 } }) === '$0.40 of $3.00', label({ ask_today_usd: 0.9, spend: { today_usd: 2.9, today_by_service: { ask: 0.4 }, ask_cap_usd: 3 } }));
  check('  with no Ask row it is ask_today_usd', label({ ask_today_usd: 0.9, spend: { today_usd: 2.9, today_by_service: {}, ask_cap_usd: 3 } }) === '$0.90 of $3.00');
  const spend = ['spend.month_to_date', 'spend.all_time', 'today.newsstand', 'today.ask', 'all_time.newsstand', 'all_time.ask'];
  check('every spend figure is still there', spend.map((k) => textOf(e.get(k) || new El('i'))).join() === '$0.84,$4.22,$0.0089,$0.0048,$3.11,$1.11');

  // -- the table (SF7) -------------------------------------------------------
  console.log('\nthe process table');
  const table = (r) => r.querySelector('.hull-procs');
  const folded = (r) => jobs(r).filter((j) => has(j, 'hull-fold'));
  check('twelve good jobs: five shown, seven folded', jobs(clean).length === 12 && folded(clean).length === 7 && textOf(clean.querySelector('.hull-more')) === '+7 more ›');
  check('trouble: the failed job leads, then the stale one, then the rest', names(trouble).slice(0, 3).join() === 'jib-trim,engine-room-telemetry-relay,anchor-watch' && folded(trouble).length === 7, names(trouble).slice(0, 4).join() + ' folded ' + folded(trouble).length);
  const more = clean.querySelector('.hull-more');
  check('the fold is closed by the stylesheet', /\.hull-procs:not\(\.hull-procs-open\) \.hull-fold \{ display: none; \}/.test(BARE) && !has(table(clean), 'hull-procs-open'));
  tap(more);
  check('  a tap opens it in place', has(table(clean), 'hull-procs-open') && more.getAttribute('aria-expanded') === 'true');
  tap(more);
  check('  and closes it', !has(table(clean), 'hull-procs-open') && textOf(more) === '+7 more ›');
  const seven = hullTile({ state: 'ok', crew: [job('ok-1'), ...[1, 2, 3, 4, 5, 6].map((n) => job(`bad-${n}`, { state: 'failed', tone: 'bad' })), job('odd', { tone: 'purple' })] });
  check('a failed or stale job is never folded, however many; the rest can be', folded(seven).length === 2 && names(seven)[6] === 'ok-1' && names(seven)[7] === 'odd' && textOf(seven.querySelector('.hull-more')) === '+2 more ›');
  check('five or fewer: no fold', countOf(hullTile({ state: 'ok', crew: [job('a'), job('b')] }), 'hull-more') === 0);
  check('a job with no id goes by its label; an id keeps any other prefix', names(hullTile({ state: 'ok', crew: [job('x', { id: null, label: 'Spare pump' }), job('y', { id: 'org.other.pump' })] })).join() === 'Spare pump,org.other.pump');

  const failed = hullTile({ state: 'ok', crew: [job('broke', { state: 'failed', tone: 'bad', last_exit: 1, last_line: 'broke: traceback' }), job('fine')], vitals: [] });
  const [jBad, jFine] = jobs(failed);
  check('a detail starts empty', details(failed) === '');
  tap(jBad);
  check('tap → the log line, the sighting, the exit code', /^broke: traceback · last seen .+ · exit 1 · ran 47s$/.test(details(failed)), details(failed));
  tap(jFine);
  check('one open at a time, and a zero exit is not printed', jBad.getAttribute('aria-expanded') === 'false' && jFine.getAttribute('aria-expanded') === 'true' && /^fine: /.test(details(failed)) && !/exit/.test(details(failed)));
  tap(jFine);
  check('tapping the open job closes it', details(failed) === '');
  const never = hullTile({ state: 'ok', crew: [job('t', { last_line: null, last_seen_at: null, last_secs: null })] });
  tap(jobs(never)[0]);
  check('no line and no sighting reads "no run recorded"', details(never) === 'no run recorded');
  const hostile = hullTile({ state: 'ok', crew: [job('<img src=y>', { last_line: '<img src=x onerror=alert(1)>' })] });
  tap(jobs(hostile)[0]);
  check('a name and a log line are text, never markup', /<img src=x/.test(details(hostile)) && names(hostile)[0] === '<img src=y>' && countOf(hostile, 'img') === 0);
  let threw = null;
  let purple;
  try { purple = hullTile({ state: 'ok', crew: [job('odd', { tone: 'purple' })], vitals: [{ id: 'load', label: 'Load', value: '1', tone: 'purple' }] }); } catch (err) { threw = err; }
  check('an unknown tone renders neutral', !threw && countOf(jobs(purple)[0], 'hull-tone-neutral') === 1 && !all(purple).some((n) => /purple/.test(n.className)), threw && threw.message);

  // -- the log (SF8) ---------------------------------------------------------
  console.log('\nthe event log');
  const log = (r) => r.querySelectorAll('.hull-event').map((n) => n.querySelector('.hull-job-name').textContent);
  check('the five newest, newest first', log(clean).join() === 'anchor-watch,bilge-pump,chart-sync,deck-lights,engine-room-telemetry-relay', log(clean).join());
  const newest = hullTile({ state: 'ok', crew: [job('old', { last_seen_at: isoAgo(9) }), job('new', { last_seen_at: isoAgo(1) }), job('mid', { last_seen_at: isoAgo(4) })] });
  check('  whatever order they were sent in', log(newest).join() === 'new,mid,old', log(newest).join());
  const row1 = clean.querySelector('.hull-event');
  check('a row is the Central clock, the job, its state and its seconds', /^\d{1,2}:\d{2} [AP]M$/.test(texts(row1, 'hull-event-time')[0]) && texts(row1, 'hull-state')[0] === 'ok' && texts(row1, 'hull-event-secs')[0] === '2s');
  const fixed = hullTile({ state: 'ok', crew: [job('a', { last_seen_at: '2026-12-27T23:38:00Z' })] });
  check('  formatted from the instant, in Central', texts(fixed, 'hull-event-time')[0] === '5:38 PM');
  const shared = render(face('shared'));
  check('jobs sharing an instant print once, under the first\'s name', log(shared).join() === 'anchor-watch,engine-room-telemetry-relay,fog-horn,galley-stock,harbor-poll', log(shared).join());
  check('a job never seen is not an event', !log(root).includes('helm-tunnel') && log(root).length === 3);
  check('no job seen: no section', !heads(never).includes('Log') && countOf(never, 'hull-event') === 0);

  // -- vitals (SF9) ----------------------------------------------------------
  console.log('\nvitals');
  const cells = root.querySelectorAll('.hull-cell');
  const dotIn = (c) => c.querySelectorAll('.hull-dot').length;
  check('no dot on a neutral load or a good disk', dotIn(cells[0]) === 0 && dotIn(cells[1]) === 0);
  check('backup and tailscale always carry theirs', dotIn(cells[2]) === 1 && dotIn(cells[3]) === 1);
  check('detail rides on the title', cells[1].getAttribute('title') === '49% of 245 GB free');
  check('backup prints an age, not the instant', /ago$|just now/.test(textOf(cells[2])) && !/Z$/.test(textOf(cells[2])));
  check('other values are verbatim', texts(cells[1], 'hull-cell-value')[0] === '120 GB free');
  const warnVit = hullTile({ state: 'ok', crew: [], vitals: [{ id: 'disk', label: 'Disk', value: '4 GB free', tone: 'bad', percent_free: 2 }] });
  check('a bad disk gets a bad dot', countOf(warnVit, 'hull-dot-bad') === 1);
  const noteHead = new El('span');
  const noteVit = render({ worker_published_at: isoAgo(0.1), hull: { state: 'ok', host: null, crew: [], vitals: [
    { id: 'backup', label: 'Time Machine', value: null, tone: 'bad', note: 'tmutil did not answer' },
    { id: 'load', label: 'Load', value: '?', tone: 'neutral', note: 'sysctl refused' },
    { id: 'uptime', label: 'Uptime', value: null, tone: 'neutral' },
  ] } }, noteHead);
  const nText = textOf(noteVit.querySelector('.hull-vitals'));
  check('a note replaces a null and a "?" value', /tmutil did not answer/.test(nText) && /sysctl refused/.test(nText) && !/\?/.test(nText));
  check('and is muted', countOf(noteVit, 'hull-cell-note') === 3);
  check('an uptime with no value stays a vital, and the head says nothing', /Uptime —/.test(nText) && textOf(noteHead) === '');
  check('no "null" and no "Invalid Date"', !/null|Invalid Date|NaN|undefined/.test(nText), nText);

  // -- error, absent, hostile ------------------------------------------------
  console.log('\nerror, absent, hostile');
  const err = hullTile({ state: 'error', host: null, note: 'launchctl did not answer', crew: [job('a')], vitals: [{ id: 'load', label: 'Load', value: '1', tone: 'good' }] });
  check('error: no job, no event, no vital', ['hull-job', 'hull-event', 'hull-cell'].every((c) => countOf(err, c) === 0));
  check('error: the note is printed', err.querySelector('.hull-note').textContent === 'launchctl did not answer');
  const absentHead = new El('span');
  const absent = render(face('no-hull'), absentHead);
  check('no hull: no .hull-* element, nothing in the head, the rest still draws', !all(absent).some((n) => /(^|\s)hull/.test(n.className)) && textOf(absentHead) === '' && heads(absent).join() === 'Engine,Fuel');
  const noPlan = render(face('no-plan'));
  check('no plan: no plan row, the Ask cap still drawn', countOf(noPlan, 'ship-plan') === 0 && countOf(noPlan, 'ship-meter') === 1);
  check('an empty payload says so', /No status reported/.test(textOf(render({}))));
  for (const [label, bad] of [['a string', 'up'], ['an array', [1]], ['crew as a string', { state: 'ok', crew: 'x', vitals: null }], ['null entries', { state: 'ok', crew: [null, 3], vitals: [null] }], ['a job with nothing in it', { state: 'ok', crew: [{}], vitals: [{}] }], ['an instant that is not one', { state: 'ok', crew: [job('a', { last_seen_at: 'soon' })] }]]) {
    let t = null;
    try { hullTile(bad); } catch (x) { t = x; }
    check(`survives hull as ${label}`, !t, t && t.message);
  }

  // -- the stylesheet (SF1–SF3, SF10) ----------------------------------------
  console.log('\nthe stylesheet');
  const steel = rules.filter((r) => /--steel\b/.test(r.body));
  check('SF1: --steel is #9fb4c8, read only by this card', steel.length === 2 && steel[0].sel.join() === ':root' && /--steel: #9fb4c8;/.test(steel[0].body)
    && steel[1].sel.join() === '.card[data-tile="ship_status"]' && steel[1].body === '--lamp: var(--steel);');
  const lamps = rules.filter((r) => /var\(--lamp\)/.test(r.body)).flatMap((r) => r.sel).filter((x) => /ship|hull/.test(x));
  check('SF1: the lamp is on the brackets, the title and a good bar\'s cells alone', lamps.join() === '.card[data-tile="ship_status"]::before,.card[data-tile="ship_status"] .card-title,.ship-bar-good .ship-cell-on', lamps.join());
  check('SF2: a plain line at --r-sm, by the shared rule, one of twelve', rules.find((r) => r.sel.includes('.card[data-tile="ship_status"]') && /border/.test(r.body)).body === 'position: relative; border: 1px solid var(--line); border-radius: var(--r-sm);'
    && rules.find((r) => r.sel.includes('.card[data-tile="ship_status"]::before')).sel.length === 12);
  check('SF3: the body is the page\'s mono face', /\.card\[data-tile="ship_status"\] \.card-body \{ font: 12px\/1\.5 ui-monospace,/.test(BARE));
  const own = rules.filter((r) => r.sel.some((x) => /\.ship-|\.hull|data-tile="ship_status"/.test(x)) && !r.sel.includes('.card[data-tile="hunter"]::before'));
  check('no glow, gradient or colour literal', own.length > 40 && !own.some((r) => /gradient|shadow|filter|#[0-9a-f]{3,8}\b|rgba?\(/i.test(r.body)));
  check('SF10: one motion, the cursor, still under reduced motion', own.filter((r) => /animation|transition/.test(r.body)).map((r) => r.sel.join()).join() === '.ship-cursor,.ship-cursor'
    && /@media \(prefers-reduced-motion: reduce\) \{ \.ship-cursor \{ animation: none; \} \}/.test(BARE));
  const last = root.childNodes[root.childNodes.length - 1];
  check('  and it is the last line, hidden from a reader', textOf(last) === '> ' && countOf(last, 'ship-cursor') === 1 && last.getAttribute('aria-hidden') === 'true');

  // -- SOURCE SCAN (H5) ------------------------------------------------------
  console.log('\nhull — source scan');
  const SRC = read('docs', 'tiles', 'ship_status.js')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  const a = SRC.indexOf('const HULL_TONES');
  const b = SRC.indexOf('const PLAN_TONE');
  const REGION = a !== -1 && b > a ? SRC.slice(a, b) : '';
  check('the hull region is findable', REGION.length > 1000, String(REGION.length));
  const CLASSES = [...REGION.matchAll(/cls:\s*(?:[^,\n`]*\?\s*)?(`[^`]*`(?:\s*:\s*`[^`]*`)?|'[^']*'|[^,}\n]+)/g)].map((m) => m[0].trim());
  const interp = CLASSES.filter((c) => /\$\{/.test(c));
  check('the region emits interpolated classes', interp.length >= 4, interp.join(' | '));
  check('every interpolated class interpolates ${tone}, or the fold', interp.every((c) => [...c.matchAll(/\$\{([^}]+)\}/g)].every((m) => m[1] === 'tone' || m[1] === 'fold')), interp.join(' | '));
  check('the one page-derived tone is freshnessTone', (REGION.match(/freshnessTone\(/g) || []).length === 1 && /freshnessTone\(publishedAt, 3, 12\)/.test(REGION));
  const CMP = /(percent_free|last_secs|\bload\b|ago\([^)]*\)|Date\.parse|hoursSince)\s*(?:[<>]=?|[!=]==?)\s*\d|\d\s*(?:[<>]=?|[!=]==?)\s*(percent_free|last_secs|\bload\b)/;
  check('nothing compares percent_free / last_secs / load / an age to a number', !CMP.test(REGION), (REGION.match(CMP) || [''])[0]);
  check('no percent_free, load or since read at all', !/percent_free|\.load\b|\.since\b/.test(REGION));
  check('the region never parses a date itself', !/new Date|Date\.parse/.test(REGION));
  check('no innerHTML', !/innerHTML/.test(REGION));
  check('one sort, the log\'s', (REGION.match(/\.sort\(/g) || []).length === 1 && REGION.indexOf('.sort(') > REGION.indexOf('function hullLog('));
  check('hull is in KNOWN', /'hull',/.test(SRC.slice(SRC.indexOf('const KNOWN'), SRC.indexOf(']);'))));

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => {
  console.error('\ntest run crashed:', e && e.stack);
  process.exit(1);
});
