#!/usr/bin/env node
/**
 * The Helm — wss_invoices ("📤 Invoices Out"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-wss-invoices.js
 *
 * Vault spec `Invoices-Out-Tile-Spec.md`, IO1–IO14. The rulings with teeth:
 *
 *   IO1  wss_invoices, DAILY, position 135, 📤 Invoices Out, no feed.
 *   IO3  "Needs you": the headline `{n} to send` (warn), `{k} bounced` (bad).
 *   IO4  the ONE write: Ignore posts `invoice_ignore` {txn_id, doc} through the
 *        shell's shared event path and nothing else; pending = dimmed, no
 *        button, `ignoring… · Undo`; never drawn as ignored by the page.
 *   IO6  the day list and its chips; IO7 Viewed is a word, no time.
 *   IO11 no arithmetic on money; a total that is not a number prints nothing.
 *   IO13 stale greys with the data still there; a quiet day never greys.
 *   rule 7 / 9 / 10 — no clock, hostile shapes never throw, textContent only.
 *   Acceptance 4 (the Worker's shape check) runs here too, through the
 *   exported `eventShapeError`, so `npm test` holds it without a wrangler.
 *
 * Fixtures come straight from tools/make-mock-data.js (invented data), run
 * here per flag so they always carry Central today.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { El } = require('./dom-shim.js');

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

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const gen = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' }));
const mock = (flag) => gen(flag).tiles.wss_invoices;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const has = (n, c) => !!n && n.classList.contains(c);
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  const mod = await import('../docs/tiles/wss_invoices.js');
  const { usd } = await import('../docs/lib/fmt.js');
  const { eventShapeError } = await import('../worker/worker.js');
  const SRC = read('docs', 'tiles', 'wss_invoices.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const CSS = read('docs', 'style.css');

  /**
   * Render a tile with recording actions. Returns {root, calls, sheet()} —
   * sheet() taps the face and builds the panel body.
   */
  function render(tile, { pending = [], submit, withdraw } = {}) {
    const root = new El('div');
    const calls = [];
    const opened = [];
    const actions = {
      openPanel: (title, build) => opened.push({ title, build }),
      submitEvent: async (ev, opts) => {
        calls.push(['submitEvent', ev, opts]);
        if (submit) return submit(ev);
        return { id: '2026-12-01T00:00:00.000Z:test01', ts: '2026-12-01T00:00:00.000Z', actor: 'Matt', ...ev };
      },
      withdrawEvent: async (id, opts) => {
        calls.push(['withdrawEvent', id, opts]);
        if (withdraw) return withdraw(id);
      },
    };
    // Every other action a tile could reach is a tripwire: the Ignore tap must use none of them.
    for (const k of ['ask', 'draft', 'top', 'fetchScoreboard', 'fetchSummary', 'refresh']) actions[k] = (...a) => calls.push([k, ...a]);
    mod.render(root, tile, { id: 'wss_invoices', pending, actions });
    return {
      root,
      calls,
      opened,
      sheet() {
        const face = root.querySelector('.inv-face');
        face.listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  const tileOf = (data, status = 'ok') => ({ band: 'DAILY', status, error: null, data });
  const secOf = (body, key) => body.querySelector('.inv-sec-' + key);
  const needRows = (body) => body.querySelectorAll('.inv-row-need');
  const buttons = (n, label) => n.querySelectorAll('button').filter((b) => !label || b.textContent === label);

  // -- the registry + ship -------------------------------------------------------
  console.log('\nregistry + ship (IO1)');
  const REG = read('docs', 'tiles', '_registry.js');
  check(
    'IO1: wss_invoices, DAILY, position 135, 📤 Invoices Out, no feed',
    /wss_invoices:\s*\{\s*band:\s*'DAILY',\s*position:\s*135,\s*module:\s*'\.\/tiles\/wss_invoices\.js',\s*title:\s*'📤 Invoices Out'\s*\}/.test(REG)
  );
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  check('Vendor Bills 134 and 📈 WSS 136 did not move', REGISTRY.wss_ap.position === 134 && REGISTRY.wss_gm.position === 136);
  check('no other tile sits at 135', Object.entries(REGISTRY).filter(([, e]) => e.position === 135).length === 1);
  check('the SW precaches the module', /'\.\/tiles\/wss_invoices\.js'/.test(read('docs', 'sw.js')));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v89', cv >= 89, String(cv));
    check('APP_VERSION is at least 1.54.0', av[0] > 1 || (av[0] === 1 && av[1] >= 54), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-wss-invoices\.js/.test(read('package.json')));
  check('the default mock snapshot carries the tile', !!gen().tiles.wss_invoices);

  // -- Acceptance 4: the Worker's shape check -------------------------------------
  console.log('\nthe Worker takes invoice_ignore — and only its shape (Acceptance 4)');
  check('a good payload is accepted', eventShapeError('invoice_ignore', { txn_id: '90002', doc: 'R9002-7' }) === null);
  check('12 digits is the ceiling, 1 the floor', eventShapeError('invoice_ignore', { txn_id: '123456789012', doc: 'P1' }) === null && eventShapeError('invoice_ignore', { txn_id: '7', doc: 'P1' }) === null);
  for (const [name, p] of [
    ['a txn_id with letters', { txn_id: 'R9002', doc: 'R9002-7' }],
    ['a numeric txn_id (must be a string)', { txn_id: 90002, doc: 'R9002-7' }],
    ['13 digits', { txn_id: '1234567890123', doc: 'P1' }],
    ['a trailing newline', { txn_id: '90002\n', doc: 'P1' }],
    ['an empty txn_id', { txn_id: '', doc: 'P1' }],
    ['a missing doc', { txn_id: '90002' }],
    ['a blank doc', { txn_id: '90002', doc: '   ' }],
    ['a 41-character doc', { txn_id: '90002', doc: 'x'.repeat(41) }],
    ['an extra payload key', { txn_id: '90002', doc: 'R9002-7', note: 'mailed it' }],
    ['no payload', undefined],
    ['an array payload', ['90002', 'R9002-7']],
  ]) {
    check(`400 on ${name}`, typeof eventShapeError('invoice_ignore', p) === 'string');
  }
  check('the six types before it still stand', ['meal_verdict', 'build_request', 'field_note', 'mileage', 'wren_answer', 'wren_note'].every((t) => /must|one of/.test(String(eventShapeError(t, {}))) ));

  // -- the face, a normal board ---------------------------------------------------------
  console.log('\nthe face — a normal board');
  const normal = mock();
  const N = normal.data;
  const { root, opened, calls, sheet } = render(normal);
  const face = root.querySelector('.inv-face');
  check('one face, a role=button div (not a <button> — long-press still reaches the shell)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('no <button> or <input> anywhere on the face', root.querySelectorAll('button').length === 0 && root.querySelectorAll('input').length === 0);
  const num = root.querySelector('.inv-head-num');
  check('IO3: the headline is `{n} to send`, n the needs the engine sent', text(num) === `${N.needs.length} to send` && N.needs.length === 4, text(num));
  check('the headline wears the warn mark', has(num, 'inv-num-warn'));
  const bounced = root.querySelector('.inv-head-mark');
  check('a bounced need adds `1 bounced` in the bad mark', text(bounced) === '1 bounced' && has(bounced, 'inv-num-bad'), text(bounced));
  const faceRows = root.querySelectorAll('.inv-face-row');
  check('up to three rows under it, in the order sent', faceRows.length === 3 && faceRows.map((r) => text(r.querySelector('.inv-doc'))).join(' ') === N.needs.slice(0, 3).map((n) => n.doc).join(' '));
  check('a row is customer · doc · total, the total through usd()',
    text(faceRows[0].querySelector('.inv-cust')) === N.needs[0].customer && text(faceRows[0].querySelector('.inv-amt')) === usd(N.needs[0].total) && usd(N.needs[0].total) === '$2,810.00');
  const last = root.querySelector('.inv-line-last');
  check('last_day: `{label} · 3 invoices · 2 out · 1 not sent`', text(last) === `${N.last_day.label} · 3 invoices · 2 out · 1 not sent`, text(last));
  check('the not-sent part alone wears warn', text(last.querySelector('.inv-line-warn')) === '1 not sent' && !has(last.querySelector('.inv-line-text'), 'inv-line-warn'));
  const today = root.querySelector('.inv-line-today');
  check('today: `Today · 2 invoices · 1 not sent`', text(today) === 'Today · 2 invoices · 1 not sent', text(today));
  const kids = face.childNodes;
  check('always last, faint: `checked {checked_label}`', has(kids[kids.length - 1], 'inv-checked') && text(kids[kids.length - 1]) === `checked ${N.checked_label}`);
  check('no older line when needs_older is 0', !root.querySelector('.inv-older'));
  check('the card does not grey on a normal board', mod.greys(normal) === false);
  check('a render files nothing', calls.length === 0);

  // all out
  {
    const t = clone(normal);
    t.data.last_day = { ...t.data.last_day, count: 6, out: 6, not_out: 0 };
    t.data.today_so_far = { count: 1, out: 1, not_out: 0 };
    const r = render(t).root;
    check('a day with nothing unsent reads `· all out`, no warn', text(r.querySelector('.inv-line-last')) === `${N.last_day.label} · 6 invoices · all out` && !r.querySelector('.inv-line-last').querySelector('.inv-line-warn'));
    check('today the same: `Today · 1 invoice · all out`', text(r.querySelector('.inv-line-today')) === 'Today · 1 invoice · all out', text(r.querySelector('.inv-line-today')));
  }

  // -- the sheet -------------------------------------------------------------------
  console.log('\nthe sheet');
  const body = sheet();
  check('the tap opens the panel titled 📤 Invoices Out', opened.length === 1 && opened[0].title === '📤 Invoices Out');
  const secs = body.querySelectorAll('.inv-sec').map((s) => s.className.match(/inv-sec-(\w+)/)[1]);
  check('sections in order: Needs you → each day → Ignored', secs.join(' ') === 'needs day day ignored', secs.join(' '));
  const needs = secOf(body, 'needs');
  check('Needs you heads its section', text(needs.querySelector('.inv-sec-head')) === 'Needs you');
  const rowsN = needRows(body);
  check('every need is a row, in the order sent', rowsN.length === 4 && rowsN.map((r) => text(r.querySelector('.inv-doc'))).join(' ') === N.needs.map((n) => n.doc).join(' '));
  const k0 = rowsN[0].querySelector('.inv-kind');
  const k1 = rowsN[1].querySelector('.inv-kind');
  check('Bounced in bad, Not sent in warn', text(k0) === 'Bounced' && has(k0, 'inv-tone-bad') && text(k1) === 'Not sent' && has(k1, 'inv-tone-warn'));
  check('`built {built_label}` and the bill-to email', text(rowsN[1].querySelector('.inv-built')) === `built ${N.needs[1].built_label}` && text(rowsN[1].querySelector('.inv-email')) === N.needs[1].email);
  check('no email → `no email on file`, faint', text(rowsN[2].querySelector('.inv-email')) === 'no email on file' && has(rowsN[2].querySelector('.inv-email'), 'inv-faint'));
  check('a send_note rides its row, faint', text(rowsN[2].querySelector('.inv-note')) === N.needs[2].send_note && has(rowsN[2].querySelector('.inv-note'), 'inv-faint'));
  const a0 = rowsN[0].querySelector('a');
  check('one QuickBooks anchor, new tab, noopener', a0 && text(a0) === 'QuickBooks' && a0.getAttribute('href') === N.needs[0].qbo_url && a0.getAttribute('target') === '_blank' && /noopener/.test(a0.getAttribute('rel')));
  check('a javascript: qbo_url gets no anchor at all', rowsN[2].querySelectorAll('a').length === 0 && !rowsN[2].querySelector('.inv-link'));
  check('one Ignore button on every need row, a real <button>', rowsN.every((r) => buttons(r, 'Ignore').length === 1 && buttons(r).length === 1));
  const days = body.querySelectorAll('.inv-sec-day');
  check('a day heads `{label} · {count} invoices`', text(days[0].querySelector('.inv-sec-head')) === `${N.days[0].label} · 2 invoices` && text(days[1].querySelector('.inv-sec-head')) === `${N.days[1].label} · 3 invoices`);
  check('the day rows carry no button', days.every((d) => d.querySelectorAll('button').length === 0));
  const ign = secOf(body, 'ignored');
  check('Ignored, last 30 days: faint `doc · customer · ignored {at_label}`, no button',
    text(ign.querySelector('.inv-sec-head')) === 'Ignored, last 30 days' &&
      text(ign.querySelector('.inv-row-ignored')) === `R9002-7 · Pretend Woodworks · ignored ${N.ignored[0].at_label}` &&
      has(ign.querySelector('.inv-row-ignored'), 'inv-faint') && ign.querySelectorAll('button').length === 0);

  // -- the Ignore tap (IO4) -----------------------------------------------------------
  console.log('\nthe Ignore tap (IO4, rule 5)');
  {
    const r = render(mock());
    const b = r.sheet();
    const target = needRows(b)[1];
    await buttons(target, 'Ignore')[0].listeners.click[0]({});
    await tick();
    const sub = r.calls.filter((c) => c[0] === 'submitEvent');
    check('one tap files exactly one event', sub.length === 1, JSON.stringify(r.calls));
    check('…an invoice_ignore with exactly {txn_id, doc}', JSON.stringify(sub[0][1]) === JSON.stringify({ type: 'invoice_ignore', payload: { txn_id: '90003', doc: 'P0103' } }), JSON.stringify(sub[0][1]));
    check('…quietly (a full repaint would close the sheet)', sub[0][2] && sub[0][2].quiet === true);
    check('…and nothing else is called', r.calls.every((c) => c[0] === 'submitEvent'));
    const after = needRows(b)[1];
    check('the row is now dimmed, its Ignore button gone', has(after, 'inv-row-pending') && buttons(after, 'Ignore').length === 0);
    check('it reads `ignoring… · Undo`', text(after.querySelector('.inv-marks')).endsWith('ignoring… · Undo'), text(after.querySelector('.inv-marks')));
    check('it is still a need — never drawn as ignored (rule 5)', text(after.querySelector('.inv-kind')) === 'Not sent' && !secOf(b, 'ignored').querySelectorAll('.inv-row-ignored').some((x) => /P0103/.test(text(x))));
    check('the other rows keep their buttons', needRows(b).filter((x) => x !== after).every((x) => buttons(x, 'Ignore').length === 1));
    // reopen inside the same board: the filed event is remembered
    const again = r.sheet();
    check('a sheet reopened before the next board still shows it pending', has(needRows(again)[1], 'inv-row-pending'));
    // Undo
    await buttons(needRows(again)[1], 'Undo')[0].listeners.click[0]({});
    await tick();
    const wd = r.calls.filter((c) => c[0] === 'withdrawEvent');
    check('Undo withdraws that event by id, quietly', wd.length === 1 && wd[0][1] === '2026-12-01T00:00:00.000Z:test01' && wd[0][2].quiet === true, JSON.stringify(wd));
    check('…and the row is back, with its Ignore button', !has(needRows(again)[1], 'inv-row-pending') && buttons(needRows(again)[1], 'Ignore').length === 1);
  }
  {
    const pend = gen('--inv-pending');
    const r = render(mock(), { pending: pend });
    const b = r.sheet();
    const row = needRows(b).find((x) => text(x.querySelector('.inv-doc')) === 'P0103');
    check('a pending event from the shell dims its row on open', has(row, 'inv-row-pending') && buttons(row, 'Ignore').length === 0 && buttons(row, 'Undo').length === 1);
    check('the unrelated pending events (other types) dim nothing', needRows(b).filter((x) => has(x, 'inv-row-pending')).length === 1);
    await buttons(row, 'Undo')[0].listeners.click[0]({});
    await tick();
    const ivId = pend.find((e) => e.type === 'invoice_ignore').id;
    check('its Undo withdraws the shell\'s event id', r.calls.some((c) => c[0] === 'withdrawEvent' && c[1] === ivId));
  }
  {
    const r = render(mock(), { submit: async () => { throw new Error('mock mode — events are not sent'); } });
    const b = r.sheet();
    const target = needRows(b)[0];
    const btn = buttons(target, 'Ignore')[0];
    await btn.listeners.click[0]({});
    await tick();
    const say = secOf(b, 'needs').querySelector('.inv-status');
    check('a failed filing says so and leaves the row as it was', !has(needRows(b)[0], 'inv-row-pending') && btn.disabled === false && /couldn’t send that — mock mode/.test(text(say)) && !has(say, 'hidden'));
  }
  {
    const r = render(mock(), { pending: gen('--inv-pending'), withdraw: async () => { throw new Error('404'); } });
    const b = r.sheet();
    const row = needRows(b).find((x) => text(x.querySelector('.inv-doc')) === 'P0103');
    const u = buttons(row, 'Undo')[0];
    await u.listeners.click[0]({});
    await tick();
    check('a failed Undo says it may have landed and keeps the row dimmed', text(u) === 'undo failed — it may have landed' && has(needRows(b).find((x) => text(x.querySelector('.inv-doc')) === 'P0103'), 'inv-row-pending'));
  }
  {
    const t = clone(normal);
    t.data.needs[0].doc = null;
    t.data.needs[1].txn_id = 'ABC';
    t.data.needs[2].doc = 'x'.repeat(41);
    const b = render(t).sheet();
    check('a row the Worker would refuse (no doc, a non-digit id, a 41-char doc) shows no Ignore', needRows(b).slice(0, 3).every((x) => buttons(x).length === 0) && buttons(needRows(b)[3], 'Ignore').length === 1);
  }

  // -- every chip in one day (IO6, IO7) ---------------------------------------------------
  console.log('\nthe day chips (IO6, IO7)');
  {
    const t = mock('--inv-chips');
    const b = render(t).sheet();
    const day = b.querySelectorAll('.inv-sec-day')[0];
    check('the day heads `{label} · 6 invoices`', text(day.querySelector('.inv-sec-head')) === `${t.data.days[0].label} · 6 invoices`);
    const chips = day.querySelectorAll('.inv-chip');
    const got = chips.map((c) => [text(c), (c.className.match(/inv-tone-(\w+)/) || [])[1] || null]);
    const sentWhen = t.data.days[0].rows[1].when_label;
    check('Viewed (good) · Sent {when} · Not sent (warn) · Bounced (bad) · Paid · Ignored (faint)',
      JSON.stringify(got) === JSON.stringify([['Viewed', 'good'], [`Sent ${sentWhen}`, null], ['Not sent', 'warn'], ['Bounced', 'bad'], ['Paid', null], ['Ignored', 'faint']]), JSON.stringify(got));
    check('IO7: Viewed is the word alone, never a time', text(chips[0]) === 'Viewed');
    check('every day row has its QuickBooks anchor', day.querySelectorAll('.inv-row-day').every((r) => r.querySelectorAll('a').length === 1));
    const f = render(t).root;
    check('the chips face: `2 to send · 1 bounced`', text(f.querySelector('.inv-head-num')) === '2 to send' && text(f.querySelector('.inv-head-mark')) === '1 bounced');
  }

  // -- the other faces ------------------------------------------------------------------
  console.log('\nthe other faces');
  {
    const t = mock('--inv-older');
    const r = render(t).root;
    const older = r.querySelector('.inv-older');
    check('needs_older only: one faint `2 unsent, older than 120 days`', text(older) === '2 unsent, older than 120 days' && has(older, 'inv-faint'));
    check('…and no headline, no rows', !r.querySelector('.inv-head') && r.querySelectorAll('.inv-face-row').length === 0);
    check('…and no tap (no section has rows)', r.querySelector('.inv-face').getAttribute('role') === undefined);
  }
  {
    const t = mock('--inv-empty');
    const r = render(t).root;
    const face = r.querySelector('.inv-face');
    check('status empty: exactly `Nothing to review.` plus the checked line', face.childNodes.length === 2 && text(face.childNodes[0]) === 'Nothing to review.' && text(face.childNodes[1]) === `checked ${t.data.checked_label}`, face.childNodes.map(text).join(' | '));
    check('the card does not grey on a quiet day', mod.greys(t) === false);
    check('nothing to open', face.getAttribute('role') === undefined);
  }
  {
    const t = mock('--inv-ignored');
    const r = render(t);
    const face = r.root.querySelector('.inv-face');
    check('ignored list only: the face is still `Nothing to review.` + checked', face.childNodes.length === 2 && text(face.childNodes[0]) === 'Nothing to review.');
    check('…but the tap opens the Ignored list', face.getAttribute('role') === 'button');
    const b = r.sheet();
    check('…and the sheet is that list alone, faint, no button', b.querySelectorAll('.inv-sec').length === 1 && !!secOf(b, 'ignored') && b.querySelectorAll('button').length === 0);
    check('an ignored invoice gone from the ledger prints doc + when, no blank parts', text(b.querySelectorAll('.inv-row-ignored')[1]) === `R9077-1 · ignored ${t.data.ignored[1].at_label}`, text(b.querySelectorAll('.inv-row-ignored')[1]));
  }
  {
    const t = mock('--inv-stale');
    const r = render(t).root;
    check('IO13 stale: greys', mod.greys(t) === true);
    check('…and the data still renders under it', text(r.querySelector('.inv-head-num')) === '4 to send' && !!r.querySelector('.inv-line-last'));
  }
  {
    const t = mock('--inv-error');
    const root = new El('div');
    mod.render(root, t, { id: 'wss_invoices', actions: {} });
    check('error: the module draws nothing (the shell owns the pill + line)', root.childNodes.length === 0);
    check('error greys', mod.greys(t) === true);
  }

  // -- IO11: money ------------------------------------------------------------------------
  console.log('\nIO11 — money as given, never summed');
  {
    const t = clone(normal);
    t.data.needs[0].total = null;
    t.data.needs[1].total = 'n/a';
    t.data.needs[2].total = Infinity;
    const r = render(t);
    const fr = r.root.querySelectorAll('.inv-face-row');
    check('a null / text / non-finite total prints nothing — never $NaN or $0.00',
      fr.every((x) => !x.querySelector('.inv-amt')) && !/\$NaN|\$0\.00|NaN/.test(text(r.root)));
    check('no `$` is composed by the module (every figure goes through usd())', !/\$(?![{/])/.test(CODE));
    check('no reduce, no sum over totals', !/\.reduce\(/.test(CODE) && !/\+=\s*\w+\.total|total\s*\+/.test(CODE));
  }

  // -- rule 9: hostile shapes -------------------------------------------------------------
  console.log('\nrule 9 — hostile shapes never throw');
  const hostile = [
    null,
    { status: 'ok', data: null },
    { status: 'ok', data: [] },
    { status: 'ok', data: 'nope' },
    { status: 'ok', data: { needs: 'nope', days: {}, ignored: 7, last_day: [], today_so_far: 'x', needs_older: -3, checked_label: 42 } },
    { status: 'ok', data: { needs: [null, 3, 'x', { kind: 'never_heard_of_it', customer: { evil: 1 } }], days: [null, { rows: [null, { state: 'mystery' }] }], ignored: [null, {}] } },
    { status: 'ok', data: { needs: [{}], last_day: { label: 'Mon 11/30' }, today_so_far: { count: 3 } }, extra: true, unknown_key: { deep: [1] } },
  ];
  for (const [i, t] of hostile.entries()) {
    let threw = null;
    try {
      const r = render(t);
      if (r.root.querySelector('.inv-face') && r.root.querySelector('.inv-face').listeners.click) r.sheet();
    } catch (e) {
      threw = e;
    }
    check(`hostile shape #${i} renders without throwing`, threw === null, threw && threw.stack);
  }
  {
    const b = render(hostile[5]).sheet();
    const kinds = b.querySelectorAll('.inv-kind').map(text);
    const chips = b.querySelectorAll('.inv-chip');
    check('an unknown kind prints as its own text, faint', kinds.includes('never_heard_of_it') && has(b.querySelectorAll('.inv-kind').find((k) => text(k) === 'never_heard_of_it'), 'inv-tone-faint'));
    check('an unknown state prints as its own text, faint', text(chips[0]) === 'mystery' && has(chips[0], 'inv-tone-faint'));
  }
  {
    const t = clone(normal);
    t.data.needs[0].customer = '<img src=x onerror=alert(1)>';
    t.data.needs[0].send_note = '<b>bold</b>';
    const r = render(t);
    const b = r.sheet();
    check('rule 10: an HTML-shaped customer lands as text', text(r.root.querySelector('.inv-cust')) === '<img src=x onerror=alert(1)>' && r.root.querySelectorAll('img').length === 0);
    check('rule 10: an HTML-shaped send_note lands as text', text(needRows(b)[0].querySelector('.inv-note')) === '<b>bold</b>' && b.querySelectorAll('b').length === 0);
  }

  // -- source scans -------------------------------------------------------------------------
  console.log('\nsource scans');
  check('rule 7: no `new Date(` in the module', !/new Date\(/.test(SRC));
  check('rule 7: no `Date.parse` in the module', !/Date\.parse/.test(SRC));
  check('rule 10: no innerHTML', !/innerHTML/.test(SRC));
  check('no `.reduce(`', !/\.reduce\(/.test(SRC));
  check('no `fetch(` — the one write goes through the shell\'s shared event helper', !/fetch\(/.test(SRC));
  check('the event helper is the shell\'s submitEvent / withdrawEvent, once each', (CODE.match(/actions\.submitEvent\(/g) || []).length === 1 && (CODE.match(/actions\.withdrawEvent\(/g) || []).length === 1);
  check('one event type and only one', (CODE.match(/'invoice_ignore'/g) || []).length === 2 && [...CODE.matchAll(/type:\s*'([a-z_]+)'/g)].every((m) => m[1] === 'invoice_ignore' || m[1] === 'button'));
  check('no localStorage, no clock, no timer', !/localStorage|Date\.now|setInterval|setTimeout/.test(CODE));
  check('the module picks no colour token itself', !/var\(--/.test(SRC));
  check('qbo_url goes through safeUrl()', /safeUrl\(o\.qbo_url\)/.test(CODE));

  // -- the stylesheet --------------------------------------------------------------------------
  console.log('\nthe stylesheet');
  const start = CSS.indexOf('/* ------------------------------------------------------------ wss_invoices');
  const end = CSS.indexOf('/* ------------------------------------------------------------ /wss_invoices */');
  const block = start >= 0 && end > start ? CSS.slice(start, end) : '';
  check('the block is found, before the bets_live B14 tail', block.length > 500 && end < CSS.indexOf('/* B14 — the live pulse'));
  check('no colour literal in it', !/#[0-9a-f]{3,8}\b|rgba?\(|hsl/i.test(block.replace(/\/\*[\s\S]*?\*\//g, '')));
  const rules = block.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map((r) => r.trim()).filter(Boolean);
  const toned = rules.filter((r) => /var\(--(good|warn|bad)\)/.test(r));
  check('tone tokens only under this tile\'s card or sheet, on inv-num / inv-line-warn / inv-tone marks',
    toned.length > 0 && toned.every((r) => r.split('{')[0].split(',').every((sel) => /^\s*\.(card|panel)\[data-tile="wss_invoices"\] \.inv-(num-|line-warn|tone-)/.test(sel))), toned.join(' || '));
  check('a pending row is dimmed by opacity, not a tone', /\.inv-row-pending\s*\{\s*opacity:/.test(block));

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
