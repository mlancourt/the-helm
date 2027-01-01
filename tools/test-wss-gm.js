#!/usr/bin/env node
/**
 * The Helm — wss_gm ("WSS"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-wss-gm.js
 *
 * Vault specs `WSS-Station-Spec.md` (WH1–WH12: one card, five payloads) and
 * `WSS-GM-Tile-Spec.md` (K1–K14). The rulings with teeth:
 *
 *   WH4  three cells, revenue / rental / profit, whatever else rows[] holds.
 *   WH10 one bad payload never blanks another section.
 *   K11  the page prints value_text / basis_text / vs_text / every more[] line
 *        as sent; result reaches a class through ONE lookup and an unknown or
 *        null value is no tone. No arithmetic, no number formatting, no dates.
 *        No buttons, inputs or events; the face is one tap target.
 *   tones --good/--warn/--bad on vs_text only, scoped under
 *        [data-tile="wss_gm"] (card and panel); the value never wears one.
 *   K14  the note, unmapped_text and every label are textContent; note null
 *        draws nothing.
 *   K13  stale shows the shell's pill and reason and still prints the numbers.
 *   rule 9 — hostile shapes render or vanish, never throw.
 *
 * Fixtures come straight from tools/make-mock-data.js (invented figures), run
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
const snap = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' }));
const mock = (flag) => snap(flag).tiles.wss_gm;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const has = (n, c) => !!n && n.classList.contains(c);
const TONED = /(^|\s)[\w-]*-(good|warn|bad)(\s|$)/;

function all(n, out = []) {
  if (!n || !n.tagName) return out;
  out.push(n);
  for (const k of n.childNodes || []) all(k, out);
  return out;
}

(async () => {
  const mod = await import('../docs/tiles/wss_gm.js');
  const SRC = read('docs', 'tiles', 'wss_gm.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const CSS = read('docs', 'style.css');

  /** The scorecard alone: `root` is the card's first section. The whole card is `card()` below. */
  function render(tile) {
    const whole = new El('div');
    const opened = [];
    const actions = { openPanel: (title, build) => opened.push({ title, build }) };
    mod.render(whole, tile, { id: 'wss_gm', actions });
    const root = whole.childNodes[0];
    return {
      root,
      opened,
      sheet() {
        const face = root.querySelector('.gm-face');
        face.listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  const lineOf = (root, id) => root.querySelector('.gm-line-' + id);
  const tileOf = (data, status = 'ok') => ({ band: 'DAILY', status, error: null, data });
  const vsTone = (root, id) => ((lineOf(root, id).querySelector('.gm-vs') || { className: '' }).className.match(/gm-vs-(good|warn|bad)/) || [])[1] || 'none';

  // -- the registry ------------------------------------------------------------
  console.log('\nregistry + ship');
  const REG = read('docs', 'tiles', '_registry.js');
  check('WH1: wss_gm is DAILY, position 136, WSS, no emoji, no feed', /wss_gm: \{ band: 'DAILY', position: 136, module: '\.\/tiles\/wss_gm\.js', title: 'WSS'\s*[,}]/.test(REG));
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  check('no other tile sits at 136', Object.values(REGISTRY).filter((e) => e.position === 136).length === 1);
  check('the SW precaches the module', /'\.\/tiles\/wss_gm\.js'/.test(read('docs', 'sw.js')));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v81', cv >= 81, String(cv));
    check('APP_VERSION is at least 1.51.0', av[0] > 1 || (av[0] === 1 && av[1] >= 51), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-wss-gm\.js/.test(read('package.json')));
  check('the default mock snapshot carries wss_gm', mock().status === 'ok' && !!mock().data);

  // -- the face ------------------------------------------------------------------
  console.log('\nthe face — a plan year mid-quarter');
  const full = mock();
  const F = full.data;
  const { root, opened, sheet } = render(full);
  const face = root.querySelector('.gm-face');
  check('one face, a role=button div (not a <button>)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('no button / input / textarea / select on the face', ['button', 'input', 'textarea', 'select'].every((t) => root.querySelectorAll(t).length === 0));
  check('head: as_of_label verbatim', text(root.querySelector('.gm-asof')) === F.as_of_label);
  const cellsOf = (r) => r.querySelectorAll('.stat');
  const part = (c, q) => text(c.querySelector(q));
  const want = ['revenue', 'rental', 'profit'].map((id) => F.rows.find((r) => r.id === id));
  check('WH4: three cells from a five-row payload: revenue, rental, profit', F.rows.length === 5 && cellsOf(root).map((c) => part(c, '.stat-label')).join('|') === want.map((r) => r.label).join('|'));
  check('value, basis and vs verbatim', cellsOf(root).every((c, i) => part(c, '.stat-value') === want[i].value_text && part(c, '.gm-basis') === want[i].basis_text && part(c, '.gm-vs') === want[i].vs_text));
  check('each vs line wears its own result', cellsOf(root).map((c) => c.querySelector('.gm-vs').className).join('|') === want.map((r) => `gm-vs gm-vs-${r.result}`).join('|'));
  check('the value never wears a tone, and tones land on vs_text and NOTHING else', cellsOf(root).every((c) => c.className.trim() === 'stat') && all(root).filter((n) => TONED.test(n.className || '')).every((n) => has(n, 'gm-vs')));
  check('WH4: placements and equipment are not on the face', !/New placements|Equipment/.test(text(root).replace(F.note.text, '')));
  for (const id of ['revenue', 'rental', 'profit']) {
    const x = clone(full); x.data.rows = x.data.rows.filter((r) => r.id !== id);
    check(`no ${id} row → no cell for it, the other two stand`, cellsOf(render(x).root).length === 2);
  }
  check('WH6: SCORECARD › says the face opens', text(root.querySelector('.wss-link')) === 'SCORECARD ›');
  check('the note: label · kind faint, then the text', text(root.querySelector('.gm-note-meta')) === `${F.note.label} · ${F.note.kind}` && text(root.querySelector('.gm-note')) === F.note.text && face.childNodes.indexOf(root.querySelector('.gm-note')) > face.childNodes.indexOf(root.querySelector('.bets-stats')));
  check('the face prints no more[] line', !root.querySelector('.gm-more') && !F.more.some((m) => text(root).includes(m.text)));

  // -- the sheet -------------------------------------------------------------------
  console.log('\nthe sheet');
  const body = sheet();
  check('the tap opens the panel titled WSS', opened.length === 1 && opened[0].title === 'WSS');
  check('head: as of, and "vs plan {plan_year}"', text(body.querySelector('.gm-asof')) === F.as_of_label && text(body.querySelector('.gm-basis-word')) === `vs plan ${F.plan_year}`);
  const lines = body.querySelectorAll('.gm-line');
  check('WH6: one row per rows[] entry, in payload order, placements and equipment among them', lines.map((n) => n.className.match(/gm-line-(\w+)/)[1]).join(' ') === F.rows.map((r) => r.id).join(' ') && !!lineOf(body, 'placements_new') && !!lineOf(body, 'equipment'));
  check('label, value, basis and vs verbatim', lines.every((n, i) => part(n, '.gm-label') === F.rows[i].label && part(n, '.gm-value') === F.rows[i].value_text && part(n, '.gm-basis') === F.rows[i].basis_text && part(n, '.gm-vs') === (F.rows[i].vs_text || '')));
  check('good / warn tones from result', F.rows.every((r) => vsTone(body, r.id) === (r.result || 'none')));
  check('the value never wears a tone (its class is exactly gm-value)', lines.every((n) => n.querySelector('.gm-value').className === 'gm-value'));
  const more = body.querySelectorAll('.gm-more');
  check('every more[] line, verbatim, in payload order', more.map(text).join('|') === F.more.map((m) => m.text).join('|'), more.map(text).join('|'));
  check('sections in order: rows → more → note (no unmapped when it is null)', body.querySelectorAll('.gm-sec').map((n) => n.className.match(/gm-sec-(\w+)/)[1]).join(' ') === 'rows more note');
  check('the note again, in full', text(body.querySelector('.gm-sec-note').querySelector('.gm-note')) === F.note.text && has(body.querySelector('.gm-sec-note').querySelector('.gm-note'), 'gm-note-full'));
  check('the sheet has no buttons or inputs, and no tone but a vs line\'s', ['button', 'input', 'textarea', 'select'].every((t) => body.querySelectorAll(t).length === 0) && all(body).filter((n) => TONED.test(n.className || '')).every((n) => has(n, 'gm-vs')));
  check('the contracted-base line carries the share, never a name', /largest customer \d+%$/.test(F.more.find((m) => m.id === 'contracted_base').text));
  {
    const u = mock('--gm-unmapped');
    const b = render(u).sheet();
    check('unmapped_text: one faint line after more[], verbatim', text(b.querySelector('.gm-unmapped')) === u.data.unmapped_text &&
      b.querySelectorAll('.gm-sec').map((n) => n.className.match(/gm-sec-(\w+)/)[1]).join(' ') === 'rows more unmapped note');
    check('… and it stays off the face', !render(u).root.querySelector('.gm-unmapped'));
  }

  // -- no plan / a null row / long note ---------------------------------------------
  console.log('\nno plan · a row the script could not read · a long note');
  {
    const np = mock('--gm-noplan');
    const r = render(np);
    check('plan_year null → "vs last year"', text(r.sheet().querySelector('.gm-basis-word')) === 'vs last year');
    check('rows still verbatim, the bad tone reaches vs_text', vsTone(r.sheet(), 'equipment') === 'bad' && text(lineOf(r.sheet(), 'equipment').querySelector('.gm-vs')) === np.data.rows[3].vs_text);
    check('note null → nothing drawn, and the sheet has no note section', !r.root.querySelector('.gm-note') && !r.root.querySelector('.gm-note-meta') && !/note/i.test(text(r.root)) && !r.sheet().querySelector('.gm-sec-note'));
    const nr = { root: render(mock('--gm-nullrow')).sheet() };
    check('vs_text null → no vs element, nothing toned in that row', !lineOf(nr.root, 'equipment').querySelector('.gm-vs') && all(lineOf(nr.root, 'equipment')).every((n) => !TONED.test(n.className || '')));
    check('… its value prints as sent', text(lineOf(nr.root, 'equipment').querySelector('.gm-value')) === '—');
    const ln = mock('--gm-longnote');
    const lr = render(ln);
    check('a long note renders whole on the face (the CSS clamps it, the page cuts nothing)', text(lr.root.querySelector('.gm-note')) === ln.data.note.text && ln.data.note.text.length > 600);
    check('… and the face note is clamped by the stylesheet, the sheet\'s is not', /\.gm-note\s*\{[^}]*-webkit-line-clamp:\s*4/.test(CSS) && /\.gm-note-full\s*\{[^}]*-webkit-line-clamp:\s*unset/.test(CSS));
    const yr = clone(full); yr.data.plan_year = '2027';
    check('a plan_year that is not a number reads "vs last year" (no number parsed)', text(render(yr).sheet().querySelector('.gm-basis-word')) === 'vs last year');
  }

  // -- stale / empty / error ---------------------------------------------------------
  console.log('\nstale · empty · error (K13)');
  {
    const st = mock('--gm-stale');
    const r = render(st);
    check('the mock is stale with a reason', st.status === 'stale' && /h old/.test(st.error));
    check('stale: the last numbers still print, byte-identical to ok', (() => {
      const ok = clone(st); ok.status = 'ok';
      return text(r.root) === text(render(ok).root) && part(cellsOf(r.root)[0], '.stat-value') === st.data.rows[0].value_text;
    })());
    check('stale: the module draws no pill of its own (the shell\'s amber pill + reason line)', !r.root.querySelector('.pill') && !r.root.querySelector('.card-error'));
    check('the shell greys and pills a stale tile amber', /const degraded = status === 'error' \|\| status === 'stale'/.test(read('docs', 'app.js')) && /pill\(status, status === 'error' \? 'bad' : 'warn'\)/.test(read('docs', 'app.js')));
    const e = render(mock('--gm-empty'));
    check('empty → exactly one faint line, "No numbers yet."', e.root.childNodes.length === 1 && text(e.root) === 'No numbers yet.' && has(e.root.childNodes[0], 'gm-quiet'));
    check('  …no face, no tap target', !e.root.querySelector('.gm-face') && e.opened.length === 0);
    const er = render({ band: 'DAILY', status: 'error', error: 'kpi.json unreadable (JSONDecodeError)', data: {} });
    check('error with nothing else either → the generic card', !!er.root && !er.root.querySelector('.gm-face'));
  }

  // -- the tone lookup ----------------------------------------------------------------
  console.log('\nthe tone lookup (K11)');
  for (const bad of ['win', 'GOOD', '', 'warning', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 1, true, null, {}, []]) {
    const x = clone(full); x.data.rows[0].result = bad;
    let r, threw = null;
    try { r = render(x); } catch (e) { threw = e; }
    check(`result ${JSON.stringify(bad)} → no tone, no throw`, !threw && r && cellsOf(r.root)[0].querySelector('.gm-vs').className === 'gm-vs' && vsTone(r.sheet(), 'revenue') === 'none', threw && threw.message);
  }

  // -- K14: text is untrusted ------------------------------------------------------------
  console.log('\nuntrusted text (K14)');
  {
    const evil = clone(mock('--gm-unmapped'));
    const tag = '<img src=x onerror=alert(1)>';
    evil.data.note.text = tag + ' **bold**';
    evil.data.unmapped_text = 'Not in a bucket: ' + tag;
    evil.data.rows[0].label = tag;
    evil.data.more[0].text = tag;
    const r = render(evil);
    const b = r.sheet();
    check('markup in the note, a label, an unmapped line and a more line prints as text',
      text(r.root.querySelector('.gm-note')) === evil.data.note.text && part(cellsOf(r.root)[0], '.stat-label') === tag && text(lineOf(b, 'revenue').querySelector('.gm-label')) === tag &&
      text(b.querySelector('.gm-unmapped')) === evil.data.unmapped_text && text(b.querySelector('.gm-more')) === tag);
    check('no element was built from it', all(r.root).concat(all(b)).every((n) => n.tagName !== 'IMG'));
  }

  // -- hostile shapes ---------------------------------------------------------------------
  console.log('\nhostile shapes (rule 9)');
  {
    const shapes = [
      null, undefined, 'x', 42, [], {},
      { as_of_label: 5, plan_year: {}, rows: 'none', more: 7, unmapped_text: 9, note: 'x' },
      { rows: [null, 3, 'x', [], {}, { id: {}, label: 7, value_text: 101000, basis_text: 1, vs_text: 94, result: 'good' }], more: [null, 3, {}, { text: 5 }, 'a bare string line'], note: { text: 12, label: {}, kind: [] } },
      { ...clone(F), mystery: { any: true }, rows: F.rows.map((r) => ({ ...r, extra: '<b>x</b>' })) },
    ];
    let threw = null;
    for (const data of shapes) {
      try { const r = render(tileOf(data)); if (r.root.querySelector('.gm-face')) r.sheet(); } catch (e) { threw = e; break; }
    }
    check('no shape throws (face and sheet)', !threw, threw && threw.stack);
    for (const status of ['ok', 'stale', 'missing', undefined]) {
      let t2 = null;
      try { render({ status, data: null }); render({ status, data: shapes[7] }); } catch (e) { t2 = e; }
      check(`status ${status} with hostile data never throws`, !t2, t2 && t2.message);
    }
    const r = render(tileOf(shapes[7]));
    check('a number where text is expected vanishes (no number formatting)', !/101000|101,000|94/.test(text(r.root)));
    check('  …and that row wears no tone (no vs_text, no tone)', all(r.root).every((n) => !TONED.test(n.className || '')));
    check('a bare-string more line prints; non-text entries vanish', text(r.sheet().querySelector('.gm-sec-more')) === 'a bare string line');
    const u = render(tileOf(shapes[8]));
    check('unknown keys are ignored', !/<b>x<\/b>|mystery/.test(text(u.root) + text(u.sheet())));
    check('NaN / undefined / null / [object never printed', !/NaN|undefined|null|\[object/.test(shapes.map((d) => { const x = render(tileOf(d)); return text(x.root) + (x.root.querySelector('.gm-face') ? text(x.sheet()) : ''); }).join('')));
    check('data null with status ok → the quiet line', text(render(tileOf(null)).root) === 'No numbers yet.');
  }

  // -- the whole card ------------------------------------------------------------------------
  console.log('\nthe card: five payloads (WH1–WH12)');
  const { shortDay } = await import('../docs/lib/fmt.js');
  const { weekTone } = await import('../docs/tiles/wss_traffic.js');
  const IDS = ['wss_gm', 'wss_invoices', 'wss_ap', 'wss_traffic', 'wss_tape'];
  const NAMES = ['Scorecard', 'Invoices Out', 'Vendor Bills', 'Site Pulse', 'Crew Tape'];
  /** The whole card off a snapshot; tap(node) builds the sheet that node opens. */
  function card(s) {
    const whole = new El('div');
    const calls = [];
    const own = s.tiles.wss_gm || { status: 'missing', error: null, data: null }; // the shell's stand-in
    mod.render(whole, own, { id: 'wss_gm', snapshot: s, pending: [], actions: { openPanel: (title, build) => calls.push({ title, build }) } });
    return {
      whole,
      secs: whole.childNodes,
      tap(node) {
        node.listeners.click[0]({ stopPropagation() {} });
        const { title, build } = calls[calls.length - 1];
        const b = new El('div');
        build(b);
        return { title, body: b };
      },
    };
  }
  const base = snap();
  {
    const before = JSON.stringify(base);
    const c = card(base);
    const T = base.tiles;
    check('five sections, in the spec\'s order', c.secs.length === 5 && c.secs.map((n) => part(n, '.wss-name')).join('|') === '|Invoices Out|Vendor Bills|Site Pulse|Crew Tape');
    check('WH1: the payloads are untouched by a render', JSON.stringify(base) === before);
    check('WH7: an unsent and a bounced invoice, a held and an unbilled bill are all on the face',
      /to send/.test(text(c.secs[1])) && !!c.secs[1].querySelector('.inv-num-warn') && !!c.secs[1].querySelector('.inv-num-bad') && /held/.test(text(c.secs[2])) && !!c.secs[2].querySelector('.ap-num-held') && /not billed/.test(text(c.secs[2])));
    const p = T.wss_traffic.data;
    const rows = [p.impressions_week, ...['clicks', 'leads'].map((k) => p.weekly.rows.find((r) => r.key === k))];
    check('WH8: three pulse cells, each in weekTone\'s tone', cellsOf(c.secs[3]).map((n) => n.className).join('|') === rows.map((r) => `stat ${weekTone(r.ratio)}`).join('|') && cellsOf(c.secs[3]).map((n) => part(n, '.stat-label')).join('|') === 'Impressions|Clicks|Leads');
    check('WH8: the head carries the week and the link', part(c.secs[3], '.wss-note') === `7 days to ${shortDay(p.weekly.window.end)}` && part(c.secs[3], '.wss-link') === 'FULL STATS ›');
    check('WH9: five of twelve rows, and the rest by count', c.secs[4].querySelectorAll('.tape-row').length === 5 && part(c.secs[4], '.tape-more') === '+7 MORE ›' && part(c.secs[4], '.wss-note') === `as of ${T.wss_tape.data.last_fleet_run_ct} CT`);
    // WH6–WH9, WH11: each section opens its own sheet, through the one openPanel the shell tags with this card's id.
    const sheets = [['.gm-face', 'WSS', '.gm-line'], ['.inv-face', '📤 Invoices Out', '.inv-row'], ['.ap-face', '🧾 Vendor Bills', '.ap-row'], ['.wss-pulse', '📈 Site Pulse', '.pulse-line-clicks']];
    for (const [q, title, holds] of sheets) {
      const face = c.whole.querySelector(q);
      const s = c.tap(face);
      check(`${title}: a role=button section with a label, its own sheet`, face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0' && !!face.getAttribute('aria-label') && s.title === title && !!s.body.querySelector(holds));
    }
    const viaHead = c.tap(c.secs[4].querySelector('.wss-head'));
    const viaMore = c.tap(c.secs[4].querySelector('.tape-more'));
    check('WH9: the tape\'s head and its link open one sheet, all twelve rows', [viaHead, viaMore].every((s) => s.title === 'Crew Tape' && s.body.querySelectorAll('.tape-row').length === 12));
    const links = c.whole.querySelectorAll('.wss-link');
    check('WH2: the lamp\'s class is on the three links and nothing else', links.map(text).join('|') === 'SCORECARD ›|FULL STATS ›|+7 MORE ›');
  }
  {
    const tapeOf = (flag) => card(snap(flag)).secs[4];
    const e = tapeOf('--wss-eight');
    check('WH9: five of eight, +3 MORE ›', e.querySelectorAll('.tape-row').length === 5 && part(e, '.tape-more') === '+3 MORE ›');
    const t = card(snap('--wss-three'));
    check('WH9: three of three, no link, and the head still opens the sheet', t.secs[4].querySelectorAll('.tape-row').length === 3 && !t.secs[4].querySelector('.tape-more') && t.tap(t.secs[4].querySelector('.wss-head')).body.querySelectorAll('.tape-row').length === 3);
    check('WH9: none → quiet so far', /quiet so far/.test(text(tapeOf('--wss-quiet'))));
    check('WH8: no impressions_week → two cells', cellsOf(card(snap('--wss-no-impressions')).secs[3]).length === 2);
    const q = card(snap('--wss-clear'));
    check('WH7: nothing to chase → each says so under its own head', [1, 2].every((i) => part(q.secs[i], '.wss-name') === NAMES[i] && /Nothing to review\./.test(text(q.secs[i]))));
  }

  console.log('\neach section on its own payload (WH10)');
  {
    const good = card(base).secs.map(text);
    for (const [i, id] of IDS.entries()) {
      for (const how of ['missing', 'error', 'stale']) {
        const s = clone(base);
        if (how === 'missing') delete s.tiles[id];
        else Object.assign(s.tiles[id], { status: how, error: `invented ${id} reason` }, how === 'error' ? { data: null } : {});
        const { secs } = card(s);
        const others = secs.every((n, j) => j === i || (text(n) === good[j] && !has(n, 'card-degraded')));
        const mine = text(secs[i]);
        const says = how === 'stale' ? has(secs[i], 'card-degraded') && mine.startsWith(good[i].slice(0, 20)) : mine.includes(`${NAMES[i]} unavailable`);
        // The scorecard's own reason is the shell's line; the other four have no shell card to print theirs.
        const why = how === 'missing' || mine.includes(`invented ${id} reason`) === (i > 0);
        check(`${id} ${how}: its own section says so, the other four stand`, secs.length === 5 && others && says && why, mine.slice(0, 120));
      }
    }
    const none = card(snap('--wss-gone')).whole;
    check('all five gone → the generic card', none.childNodes.length > 0 && !none.querySelector('.wss-sec'));
    check('the card itself never dims the sections', /\.card\[data-tile="wss_gm"\]\.card-degraded \{ opacity: 1; \}/.test(CSS));
  }
  {
    // Rule 10, rule 9: markup in every section, then junk in every lane.
    const tag = '<img src=x onerror=alert(1)>';
    const s = clone(base);
    s.tiles.wss_gm.data.rows[0].label = tag;
    s.tiles.wss_invoices.data.needs[0].customer = tag;
    s.tiles.wss_ap.data.last_day.label = tag;
    s.tiles.wss_traffic.data.sources_status.gsc = { ok: false, last_good: null, error: tag };
    s.tiles.wss_tape.data.items[0].who = tag;
    const { whole, secs } = card(s);
    check('rule 10: markup prints as text in every section', secs.every((n) => text(n).includes(tag)) && !all(whole).some((n) => n.tagName === 'IMG'));
    let threw = null;
    for (const junk of [null, 'x', 7, [], {}, { status: 'ok' }, { status: 'ok', data: 'x' }, { status: 'ok', data: [] }, { status: 'ok', data: { items: 'x', rows: 3, needs: {}, days: 'y', weekly: 4 } }]) {
      const h = clone(base);
      for (const id of IDS.slice(1)) h.tiles[id] = junk;
      try { card(h); } catch (e) { threw = threw || e; }
    }
    check('rule 9: junk in the four lanes never throws', !threw, threw && threw.stack);
  }

  // -- source scans -------------------------------------------------------------------------
  console.log('\nsource scans');
  check('rule 7: no new Date(', !/new Date\(/.test(SRC));
  check('rule 7: no Date.parse / Date.now / Intl', !/Date\.parse|Date\.now|Intl\./.test(SRC));
  check('rule 10: no innerHTML / insertAdjacentHTML', !/innerHTML|insertAdjacentHTML/.test(SRC));
  check('no fetch(', !/fetch\(/.test(SRC));
  check('K11: no number formatting (toFixed, toLocaleString, Math., parseInt, parseFloat, Number(, String(', !/toFixed|toLocaleString|Math\.|parseInt|parseFloat|Number\(|String\(/.test(CODE));
  check('K11: no arithmetic operators in the code (+ - * / % += -= ++ --, and no .reduce)',
    !/\s[-*/%+]\s|[+-]=|\+\+|--(?!\w)|\.reduce\(/.test(CODE.replace(/'[^']*'|`[^`]*`/g, "''")));
  check('WH12: no payload is reached into past its status, error and data (the tape\'s as-of is its own module\'s)', !/(invoices|bills|pulse|tape)\.data\./.test(CODE));
  check('K11: no comparison at all (< > <= >=)', !/[^=!]=?[<>]=?(?!=)/.test(CODE.replace(/'[^']*'|`[^`]*`/g, "''").replace(/=>/g, '')));
  check('K11: the tone words live in the one TONE lookup', (CODE.match(/'(good|warn|bad)'/g) || []).length === 3 && /const TONE = \{ good: 'good', warn: 'warn', bad: 'bad' \};/.test(CODE));
  check('K11: TONE is read in exactly one function', (CODE.match(/\bTONE\b/g) || []).length === 3);
  check('rules 5/6: no event post, no actions but openPanel', !/submitEvent|\/api\/event|actions\.(?!openPanel)\w+/.test(CODE));
  check('no button / input / textarea / select built', !/el\('(button|input|textarea|select)'/.test(CODE));
  check('no feed: the module reads no ctx.live / ctx.weather', !/ctx\??\.(live|weather)/.test(CODE) && !('feed' in REGISTRY.wss_gm));
  check('K10: the module never names payroll or a customer field', !/payroll|top_customer|closed_month/i.test(SRC));

  // -- stylesheet ---------------------------------------------------------------------------
  console.log('\nstylesheet');
  {
    const start = CSS.indexOf('/* ------------------------------------------------------------ wss_gm (');
    const end = CSS.indexOf('/* ------------------------------------------------------------ /wss_gm */', start);
    check('the block is found, after Doc and not at the end of the file', start > CSS.indexOf('/doc */') && end > start && end < CSS.indexOf('B14 — the live pulse'));
    const block = CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const toned = rules.filter((r) => /var\(--(good|warn|bad|info)\)/.test(r.body));
    const SCOPED = /^\.(card|panel)\[data-tile="wss_gm"\] \.gm-vs-(good|warn|bad)$/;
    check('tone tokens only on vs_text, scoped to this tile\'s card and panel',
      toned.length === 3 && toned.every((r) => r.sel.split(',').every((s) => SCOPED.test(s.trim()))), toned.map((r) => r.sel).join(' | '));
    check('every toned rule names both the card and the panel', toned.every((r) => /\.card\[data-tile="wss_gm"\]/.test(r.sel) && /\.panel\[data-tile="wss_gm"\]/.test(r.sel)));
    check('good → --good, warn → --warn, bad → --bad, nothing crossed', toned.every((r) => {
      const t = r.sel.match(/-(good|warn|bad)\s*$/)[1];
      return (r.body.match(/var\(--(good|warn|bad)\)/g) || []).every((v) => v === `var(--${t})`);
    }));
    check('the value rule wears no tone, and is the text colour', rules.filter((r) => /\.gm-value\b/.test(r.sel)).every((r) => !/--(good|warn|bad)/.test(r.body)) && /\.gm-value\s*\{[^}]*color:\s*var\(--text\)/.test(block));
    check("the value is Site Pulse's big-value style (22px / 650 / tabular)", /\.gm-value\s*\{[^}]*font-size:\s*22px;[^}]*font-weight:\s*650;[^}]*tabular-nums/.test(block));
    check('the basis is faint, the quiet line is faint', /\.gm-basis\s*\{[^}]*color:\s*var\(--text-faint\)/.test(block) && /\.gm-quiet\s*\{[^}]*color:\s*var\(--text-faint\)/.test(block));
    check('no --info and no colour literals in the block', !/--info/.test(block) && !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(block));
    check('no rule outside the block styles a gm- class', ![...(CSS.slice(0, start) + CSS.slice(end + 10)).matchAll(/([^{}]+)\{/g)].some((m) => /\.gm-/.test(m[1])));
    check('text sizes are on the scale (11·12·13·14·22)', [...block.matchAll(/font-size:\s*(\d+)px/g)].every((m) => [11, 12, 13, 14, 22].includes(Number(m[1]))));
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
