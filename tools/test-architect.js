#!/usr/bin/env node
/**
 * The Helm — the Architect tile (`captains_log`, drawing `open_items` too).
 * Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-architect.js
 *
 * Vault spec `Architect-Tile-Spec.md`, AT1–AT14, and what it leaves standing
 * of `Open-Items-Tile-Spec.md`. The brief's own rules (tags verbatim, nothing
 * summarised, freshness, rule 7 on `brief_date`) are held in test-tiles.js.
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
const mock = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' }));
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const texts = (n, cls) => n.querySelectorAll(`.${cls}`).map(text);
const has = (n, c) => !!n && n.classList.contains(c);

(async () => {
  const mod = await import('../docs/tiles/captains_log.js');
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  const SRC = read('docs', 'tiles', 'captains_log.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const CSS = read('docs', 'style.css').replace(/\/\*[\s\S]*?\*\//g, '');

  /** Render a whole snapshot's card; sheet() taps the face and builds the panel body. */
  function draw(snap) {
    const root = new El('div');
    const opened = [];
    const actions = { openPanel: (title, build) => opened.push({ title, build }) };
    mod.render(root, snap.tiles.captains_log, { id: 'captains_log', snapshot: snap, actions });
    return {
      root,
      opened,
      face: root.querySelector('.clog-face'),
      sheet() {
        root.querySelector('.clog-face').listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  /** The two blocks on a face: [OPEN, DATED]. */
  const blocks = (n) => n.querySelectorAll('.clog-open');
  const readout = (r) => r.root.querySelector('.clog-readout');
  const pile = (snap, id) => snap.tiles.open_items.data.piles.find((p) => p.id === id);

  const quiet = mock('--clog-quiet');
  const two = mock('--clog-flagged');
  const alert = mock('--clog-alert');
  const narrative = mock();
  const overdue = mock('--oi-overdue');

  // -- AT1 · AT2 ------------------------------------------------------------
  console.log('\nregistry + ship (AT1, AT2)');
  check('AT1: open_items is data only — no position, no module, no title', JSON.stringify(REGISTRY.open_items) === '{"band":"DAILY","dataOnly":true}');
  check('AT2: captains_log is titled Architect, no emoji, still at 25', REGISTRY.captains_log.title === 'Architect' && REGISTRY.captains_log.position === 25);
  check('AT1: the open_items payload is still its own tile in the snapshot', !!quiet.tiles.open_items.data.piles && !('open_items' in quiet.tiles.captains_log.data));
  check('the open_items module is gone, from the tree and the precache', !fs.existsSync(path.join(ROOT, 'docs', 'tiles', 'open_items.js')) && !/open_items/.test(read('docs', 'sw.js')));
  check('and its styles', !/\.oi-/.test(CSS));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v111', cv >= 111, String(cv));
    check('APP_VERSION is at least 1.70.0', av[0] > 1 || (av[0] === 1 && av[1] >= 70), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-architect\.js/.test(read('package.json')));

  // -- AT5 the readout --------------------------------------------------------
  console.log('\nthe readout (AT5)');
  const T = quiet.tiles.captains_log.data.generated_at_ct;
  {
    const r = readout(draw(quiet));
    check('all clear, with the time as sent and no tone', text(r) === `ALL CLEAR · ${T}` && !/clog-readout-/.test(r.className), text(r));
    check('it is the first thing on the face, in the shared readout style', draw(quiet).face.childNodes[0].className === 'readout clog-readout');
    const r2 = readout(draw(two));
    check('two flagged: 2 WANT A LOOK, warn', text(r2) === `2 WANT A LOOK · ${T}` && has(r2, 'clog-readout-warn'), text(r2));
    const at = (n) => {
      const s = clone(quiet);
      s.tiles.captains_log.data.ship_state.rows.filter((x) => x.label !== 'Overall').slice(0, n).forEach((x) => { x.emoji = '⚠️'; });
      return readout(draw(s));
    };
    check('one flagged', text(at(1)) === `1 WANTS A LOOK · ${T}` && has(at(1), 'clog-readout-warn'), text(at(1)));
    check('three flagged', text(at(3)) === `3 WANT A LOOK · ${T}`, text(at(3)));
    const r3 = readout(draw(alert));
    check('any 🚨: ALERT, bad', text(r3) === `ALERT · ${T}` && has(r3, 'clog-readout-bad'), text(r3));
    const stale = readout(draw(mock('--clog-stale')));
    check('a brief that is not today\'s: NO BRIEF TODAY, warn, and no verdict or time', text(stale) === 'NO BRIEF TODAY' && has(stale, 'clog-readout-warn'), text(stale));
    const wait = readout(draw(mock('--clog-waiting')));
    check('waiting before 06:30: the same words, no tone (C7)', text(wait) === 'NO BRIEF TODAY' && !/clog-readout-/.test(wait.className));
    const odd = clone(quiet); odd.tiles.captains_log.data.generated_at_ct = '6-ish <b>CT</b>';
    check('generated_at_ct is printed as sent', text(readout(draw(odd))) === 'ALL CLEAR · 6-ish <b>CT</b>');
    const lie = clone(two); lie.tiles.captains_log.data.ship_state.rows.forEach((x) => { x.value = 'all clear, 9 alerts, nothing wrong'; });
    check('it counts the marks and never reads a verdict', text(readout(draw(lie))) === `2 WANT A LOOK · ${T}`);
    const ov = clone(quiet); ov.tiles.captains_log.data.ship_state.rows.find((x) => x.label === 'Overall').emoji = '🚨';
    check('Overall is not counted', text(readout(draw(ov))) === `ALL CLEAR · ${T}`, text(readout(draw(ov))));
    const q = mod.readoutText(quiet.tiles.captains_log, quiet.tiles.captains_log.data);
    check('readoutText is a pure export', q.text === `ALL CLEAR · ${T}` && q.tone === '');
  }

  // -- AT6 the flagged rows ----------------------------------------------------
  console.log('\nthe flagged rows (AT6)');
  {
    const rows = two.tiles.captains_log.data.ship_state.rows;
    const green = rows.filter((x) => x.emoji === '✅');
    const r = draw(two);
    const sheet = r.sheet();
    check('the fixture has green rows and an Overall', green.length === 5 && rows.some((x) => x.label === 'Overall'));
    check('no green row on the face', texts(r.root, 'clog-ship-label').length === 2 && green.every((g) => !text(r.root).includes(g.value)));
    check('every row in the sheet', texts(sheet, 'clog-ship-label').join('|') === rows.map((x) => x.label).join('|') && green.every((g) => text(sheet).includes(g.value)));
    check('Overall never on the face, whatever its mark', [quiet, two, alert, narrative].every((s) => !texts(draw(s).root, 'clog-ship-label').includes('Overall')));
    const mark = (emoji) => mod.flaggedRows({ ship_state: { rows: [{ label: 'X', emoji, value: 'v' }] } }).length;
    check('an unknown, empty or missing mark is flagged', ['🧪', '', null, undefined, 7, {}].every((m) => mark(m) === 1));
    check('✅ with or without a variation selector is green', mark('✅') === 0 && mark('✅\uFE0F') === 0);
    check('flaggedRows takes anything', [null, undefined, 'x', [], {}, { ship_state: 3 }].every((d) => mod.flaggedRows(d).length === 0));
    const face = draw(two).face.childNodes.map((n) => n.className);
    check('face order: readout, flagged rows, OPEN, DATED', face.join(' | ') === 'readout clog-readout clog-readout-warn | clog-ship | clog-open | clog-open', face.join(' | '));
  }

  // -- AT7 the narrative -------------------------------------------------------
  console.log('\nthe narrative (AT7)');
  {
    const r = draw(narrative);
    const face = r.face.childNodes.map((n) => n.className.split(' ').pop());
    check('sections sit under the flagged rows and above OPEN', face.join(' ') === 'clog-readout-warn clog-ship clog-sec clog-sec clog-open clog-open', face.join(' '));
    const secs = narrative.tiles.captains_log.data.sections.filter((s) => s.kind !== 'state');
    const tags = secs.flatMap((s) => [...new Set(s.items.filter((i) => !i.resolved && i.tag).map((i) => i.tag))]);
    check('their menus are the brief\'s, verbatim', texts(r.root, 'clog-menu').join('|') === tags.join('|'), texts(r.root, 'clog-menu').join('|'));
    check('a quiet day has none', draw(quiet).root.querySelectorAll('.clog-sec').length === 0);
  }

  // -- AT8 OPEN ------------------------------------------------------------------
  console.log('\nOPEN (AT8)');
  {
    const cue = pile(quiet, 'cue');
    const wait = pile(quiet, 'wait');
    const r = draw(quiet);
    const [open] = blocks(r.root);
    check('the head is OPEN · the two counts added', text(open.childNodes[0]) === `OPEN · ${cue.count + wait.count}` && has(open.childNodes[0], 'readout'), text(open.childNodes[0]));
    check('cue before wait, two then `+N more`', texts(open, 'clog-sentence').join('|') === cue.items.slice(0, 2).map((i) => i.text).join('|') && texts(open, 'clog-more').join() === `+${cue.count + wait.count - 2} more`);
    const shuffled = clone(quiet);
    shuffled.tiles.open_items.data.piles.reverse();
    check('cue leads even when the payload sends wait first', texts(blocks(draw(shuffled).root)[0], 'clog-sentence')[0] === cue.items[0].text);
    const oneCue = clone(quiet);
    Object.assign(pile(oneCue, 'cue'), { count: 1, items: [cue.items[0]] });
    check('one cue, then the first waiting item', texts(blocks(draw(oneCue).root)[0], 'clog-sentence').join('|') === `${cue.items[0].text}|${wait.items[0].text}`);
    const none = clone(quiet);
    for (const id of ['cue', 'wait', 'dated']) Object.assign(pile(none, id), { count: 0, items: [] });
    const nb = blocks(draw(none).root);
    check('`nothing` at zero, in both blocks', nb.map(text).join('|') === 'OPEN · 0nothing|DATED · 0nothing', nb.map(text).join('|'));
    const extra = clone(quiet);
    extra.tiles.open_items.data.piles.push({ id: 'someday', label: 'Someday', count: 1, items: [{ row: 'A950', text: 'An invented far-off item', date_label: null, overdue: false }] });
    const er = draw(extra);
    check('an unknown pile is ignored on the face and listed last in the sheet', text(er.root) === text(r.root) && texts(er.sheet(), 'clog-open-head').pop() === 'Someday · 1' && /far-off item A950/.test(text(er.sheet())));
    check('openList is a pure export', mod.openList(quiet.tiles.open_items.data).n === cue.count + wait.count && mod.openList(null).n === 0);
  }

  // -- AT9 · AT10 DATED ------------------------------------------------------------
  console.log('\nDATED (AT9, AT10)');
  {
    const d = pile(quiet, 'dated');
    const [, dated] = blocks(draw(quiet).root);
    check('the head is DATED · n', text(dated.childNodes[0]) === `DATED · ${d.count}`);
    check('three on a quiet face, then `+N more`', dated.querySelectorAll('.clog-open-item').length === 3 && texts(dated, 'clog-more').join() === `+${d.count - 3} more`);
    check('two when a row is flagged', blocks(draw(two).root)[1].querySelectorAll('.clog-open-item').length === 2);
    const nar = clone(narrative);
    nar.tiles.captains_log.data.ship_state = clone(quiet.tiles.captains_log.data.ship_state);
    check('two when only a narrative section is on it', blocks(draw(nar).root)[1].querySelectorAll('.clog-open-item').length === 2);
    check('datedCap is a pure export', mod.datedCap(false) === 3 && mod.datedCap(true) === 2);
    const it = dated.querySelector('.clog-open-item');
    check('an item is two lines: its date_label as sent in the readout style, then the sentence', it.childNodes.length === 2 && has(it.childNodes[0], 'readout') && text(it.childNodes[0]) === d.items[0].date_label && text(it.childNodes[1]) === d.items[0].text);
    const o = pile(overdue, 'dated');
    const od = blocks(draw(overdue).root)[1].querySelectorAll('.clog-date');
    check('overdue leads, `{date_label} · overdue`, in the bad tone', od.length === 2 && o.items[0].overdue && od.every((n, i) => has(n, 'clog-late') && text(n) === `${o.items[i].date_label} · overdue`), od.map(text).join(' | '));
    check('a date that is not overdue takes no tone', !blocks(draw(quiet).root)[1].querySelector('.clog-late'));
    const odd = clone(overdue);
    pile(odd, 'dated').items[0].overdue = 'yes';
    pile(odd, 'dated').items[1].date_label = null;
    const on = blocks(draw(odd).root)[1].querySelectorAll('.clog-date');
    check('only overdue === true is overdue, and one with no label reads `overdue`', !has(on[0], 'clog-late') && text(on[1]) === 'overdue');
    const ids = overdue.tiles.open_items.data.piles.flatMap((p) => p.items.map((x) => x.row));
    check('AT10: no row id on any face', [quiet, two, alert, narrative, overdue].every((s) => { const t = text(draw(s).root); return ids.every((id) => !t.includes(id)) && !draw(s).root.querySelector('.clog-row-id'); }));
  }

  // -- AT11 the sheet ----------------------------------------------------------------
  console.log('\nthe sheet (AT11)');
  {
    const r = draw(overdue);
    const sheet = r.sheet();
    const data = overdue.tiles.open_items.data;
    check('one sheet, titled Architect', r.opened.length === 1 && r.opened[0].title === 'Architect');
    const top = sheet.childNodes.map((n) => n.className);
    check('the brief first: meta, Ship State, sections; then its footer; then the open items', top[0] === 'clog-meta' && /clog-ship-sheet/.test(top[1]) && top.slice(-2).join() === 'clog-footer,clog-open-sheet', top.join(' | '));
    check('the source path closes the brief', has(sheet.querySelector('.clog-footer').childNodes.slice(-1)[0], 'clog-source'));
    const os = sheet.querySelector('.clog-open-sheet');
    check('headed Open items', text(os.childNodes[0]) === 'Open items');
    check('On you, Waiting, Dated, each with its count', texts(os, 'clog-open-head').join(' | ') === ['cue', 'wait', 'dated'].map((id) => `${pile(overdue, id).label} · ${pile(overdue, id).count}`).join(' | '), texts(os, 'clog-open-head').join(' | '));
    check('every item, its sentence whole, its row id last and faint', ['cue', 'wait', 'dated'].flatMap((id) => pile(overdue, id).items).map((i) => `${i.text} ${i.row}`).join('|') === texts(os, 'clog-sentence').join('|')
      && /\.clog-row-id \{[^}]*var\(--text-faint\)/.test(CSS));
    check('no `+N more` in it', !os.querySelector('.clog-more'));
    check('as_of_label last, as sent', text(os.childNodes.slice(-1)[0]) === data.as_of_label);
    const lapsed = clone(overdue);
    Object.assign(lapsed.tiles.open_items.data, { untagged: { count: 2, rows: ['A930', 'A931'] }, bad_tags: { count: 1, rows: ['A940', null, 3] } });
    const lr = draw(lapsed);
    check('Untagged, then Bad tags, then the stamp', texts(lr.sheet().querySelector('.clog-open-sheet'), 'clog-faint').join(' | ') === `Untagged: A930, A931 | Bad tags: A940 | ${data.as_of_label}`);
    check('OI9: a lapse shows on the face as a faint count, no ids', texts(lr.root, 'clog-faint').join() === '2 untagged' && !/A93|A94|Bad tags/.test(text(lr.root)));
    check('neither line when there are none', !/Untagged|Bad tags|untagged/.test(text(sheet) + text(r.root)));
    const q = draw(quiet).sheet();
    check('AT6: a quiet day\'s sheet carries all eight status rows', q.querySelectorAll('.clog-ship-entry').length === 8);
    const f = draw(quiet).face;
    const key = draw(quiet);
    let stopped = 0;
    key.face.listeners.keydown[0]({ key: 'Enter', preventDefault: () => { stopped++; } });
    key.face.listeners.keydown[0]({ key: 'x', preventDefault: () => { stopped++; } });
    check('the face is a role=button div, and Enter opens it', f.tagName === 'DIV' && f.getAttribute('role') === 'button' && f.getAttribute('tabindex') === '0' && key.opened.length === 1 && stopped === 1);
  }

  // -- AT12 the lanes -------------------------------------------------------------------
  console.log('\nthe lanes (AT12)');
  {
    const oiErr = mock('--oi-error');
    const reason = oiErr.tiles.open_items.error;
    const r = draw(oiErr);
    const gone = r.root.querySelector('.clog-gone');
    check('open items gone: one quiet line, its own reason in the tooltip', text(gone) === 'Open items unavailable ⚠︎' && r.root.querySelector('.clog-gone-mark').getAttribute('title') === reason && reason.length > 0, text(gone));
    check('  and the brief still draws, face and sheet', r.root.querySelectorAll('.clog-ship-row').length === 2 && r.sheet().querySelectorAll('.clog-ship-entry').length === 8 && !blocks(r.root).length);
    check('  the sheet says it too', /Open items unavailable/.test(text(r.sheet().querySelector('.clog-open-sheet'))));
    const absent = clone(quiet); delete absent.tiles.open_items;
    check('  absent from the snapshot reads the same', /Open items unavailable/.test(text(draw(absent).root)));
    const noBrief = draw(mock('--clog-error'));
    check('the brief gone: NO BRIEF TODAY, and the open items still draw', text(readout(noBrief)) === 'NO BRIEF TODAY' && has(readout(noBrief), 'clog-readout-warn') && blocks(noBrief.root).length === 2 && !noBrief.root.querySelector('.clog-gone'));
    check('  its sheet too', /No brief\./.test(text(noBrief.sheet())) && noBrief.sheet().querySelectorAll('.clog-open-head').length === 3);
    const both = draw(mock('--clog-both-gone'));
    check('both gone: the shell\'s generic card, no face and no tap', !both.face && both.opened.length === 0 && both.root.childNodes.length > 0);
    const none = clone(quiet); none.tiles.open_items = { ...none.tiles.open_items, data: { status: 'empty', as_of_label: 'Sat 12/26', overdue_count: 0, piles: [], untagged: { count: 0, rows: [] }, bad_tags: { count: 0, rows: [] } } };
    check('an empty register is not a failure: OPEN · 0, nothing', /OPEN · 0nothing/.test(text(draw(none).root)) && !draw(none).root.querySelector('.clog-gone'));
  }

  // -- hostile shapes (rule 9, rule 10) --------------------------------------------------
  console.log('\nhostile shapes');
  {
    const bad = [
      null, undefined, 'x', 42, [], {}, { status: 'ok' },
      { piles: 'none', untagged: 7, bad_tags: [], overdue_count: '3' },
      { piles: [null, 3, 'x', { id: 'cue', label: 'On you', count: '9', items: 'none' }, { id: 'dated', count: -2, items: [null, 2, { text: { a: 1 }, row: {}, date_label: ['x'] }] }, { items: [{}] }], untagged: { count: 2, rows: 'A1' }, bad_tags: { rows: [null, 3, 'A2'] } },
      { ship_state: { rows: [null, 3, {}, { label: {}, emoji: [], value: {} }] }, sections: 'x', omitted: 4, freshness: 'y', live_count: {}, generated_at_ct: {} },
      { sections: [null, { items: [null, { headline: {}, tag: {} }] }], footer: {}, source: [], freshness: { state: 7, label: {} } },
    ];
    let threw = null;
    let ugly = '';
    const run = (snap) => {
      try {
        const r = draw(snap);
        const t = text(r.root) + (r.face ? text(r.sheet()) : '');
        if (/undefined|NaN|\[object|\bnull\b/.test(t)) ugly = t;
      } catch (e) { threw = threw || e; }
    };
    for (const data of bad) {
      for (const status of ['ok', 'stale', 'error']) {
        const a = clone(quiet); a.tiles.open_items = { status, data }; run(a);
        const b = clone(quiet); b.tiles.captains_log = { status, data }; run(b);
      }
    }
    for (const t of [null, 'x', 7, []]) { const a = clone(quiet); a.tiles.open_items = t; run(a); }
    check('no shape in either payload throws, face or sheet', !threw, threw && threw.stack);
    check('and none prints undefined, null, NaN or [object', !ugly, ugly.slice(0, 200));
    const h = clone(quiet); h.tiles.open_items.data = bad[8];
    const hr = draw(h);
    check('a count that is not a whole number falls to the items sent', texts(hr.root, 'clog-open-head').join('|') === 'OPEN · 0|DATED · 1', texts(hr.root, 'clog-open-head').join('|'));
    let bare = null;
    try { for (const ctx of [undefined, null, {}, { snapshot: 'x' }, { snapshot: { tiles: null } }]) mod.render(new El('div'), quiet.tiles.captains_log, ctx); } catch (e) { bare = e; }
    check('no ctx, no snapshot, no actions: still draws', !bare, bare && bare.stack);
    const evil = clone(two);
    pile(evil, 'cue').items[0].text = '<img src=x onerror=alert(1)>';
    evil.tiles.captains_log.data.ship_state.rows.find((x) => x.emoji === '⚠️' && x.label !== 'Overall').value = '<script>x</script>';
    const ev = draw(evil);
    check('rule 10: markup arrives as text', /<img src=x onerror=alert\(1\)>/.test(text(ev.root)) && /<script>x<\/script>/.test(text(ev.root)) && !ev.root.querySelector('img') && !ev.root.querySelector('script'));
  }

  // -- AT13 · rule 7 --------------------------------------------------------------------
  console.log('\nnothing writes, no clock (AT13, rule 7)');
  {
    const r = draw(narrative);
    check('no button, input, textarea or select, face or sheet', ['button', 'input', 'textarea', 'select'].every((t) => !r.root.querySelector(t) && !r.sheet().querySelector(t)) && !/el\('(button|input|textarea|select)'/.test(CODE));
    check('no fetch, no event, no storage', !/fetch\(|submitEvent|withdrawEvent|\/api\/|localStorage|actions\.(?!openPanel)\w+/.test(CODE));
    check('no Date and no formatter in the source', !/new Date|Date\.(parse|now)|toLocale|lib\/fmt/.test(CODE));
    check('no innerHTML', !/innerHTML|insertAdjacentHTML/.test(SRC));
    check('sorts nothing, declares no feed', !/\.sort\(/.test(CODE) && !/ctx\??\.(live|weather)/.test(CODE) && !('feed' in REGISTRY.captains_log));
    const seen = [];
    const Real = Date;
    class Spy extends Real {
      constructor(...a) { seen.push(a.length ? a[0] : '<now>'); super(...a); }
      static now() { seen.push('<now>'); return Real.now(); }
      static parse(v) { seen.push(v); return Real.parse(v); }
    }
    global.Date = Spy;
    try { for (const s of [narrative, overdue, quiet]) draw(s).sheet(); } finally { global.Date = Real; }
    check('no Date is built, parsed or read by a face or a sheet', seen.length === 0, JSON.stringify(seen).slice(0, 200));
  }

  // -- the stylesheet (AT3, AT4, AT14) ------------------------------------------------------
  console.log('\nstylesheet (AT3, AT4, AT14)');
  {
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((x) => ({ sel: x[1].trim(), body: x[2] }));
    const scoped = (id) => (sel) => sel.split(',').every((p) => new RegExp(`^\\.(card|panel)\\[data-tile="${id}"\\]`).test(p.trim()));
    for (const [token, id] of [['architect', 'captains_log'], ['hunter', 'hunter'], ['wren', 'yeoman'], ['vitals', 'doc'], ['wx', 'weather'], ['mint', 'purser_due']]) {
      const uses = rules.filter((x) => new RegExp(`--${token}\\b`).test(x.body));
      check(`every --${token} use is :root or under its own card or sheet`, uses.length >= 2 && uses.every((x) => x.sel === ':root' || scoped(id)(x.sel)), uses.map((x) => x.sel).join(' | '));
    }
    check('--architect is #bf5af2, and no module names it', /--architect:\s*#bf5af2;/.test(rules.find((x) => x.sel === ':root').body) && !/--architect/.test(SRC));
    const frame = rules.find((x) => /::before$/.test(x.sel) && x.sel.includes('[data-tile="captains_log"]'));
    check('AT4: the brackets are the shared rule', !!frame && ['calendar', 'hunter', 'yeoman'].every((id) => frame.sel.includes(`[data-tile="${id}"]`)) && /border: 2px solid var\(--lamp\)/.test(frame.body));
    const mine = rules.filter((x) => /\.clog-|\[data-tile="captains_log"\]/.test(x.sel));
    check('AT4, AT14: no glow, gradient, animation or picture', mine.length > 30 && !mine.some((x) => /gradient|shadow|animation|transition|url\(|filter:/.test(x.body)));
    check('AT4: and no ground of its own on the card', !rules.some((x) => scoped('captains_log')(x.sel) && /background/.test(x.body)) && !rules.some((x) => /^\.clog-(face|open|ship|readout)\b/.test(x.sel) && /background/.test(x.body)));
    const literals = rules.filter((x) => x.sel !== ':root' && /#[0-9a-f]{3,8}\b|hsla?\(|rgba?\((?!0,\s*0,\s*0)/i.test(x.body));
    check('no colour literal outside :root', literals.length === 0, literals.map((x) => x.sel).join(' | '));
    check('AT5: a hairline under the readout', /\.clog-readout \{[^}]*border-bottom: 1px solid var\(--line\)/.test(CSS));
    check('AT9: the date line is the lamp, an overdue one --bad, in that order', CSS.search(/\.clog-date \{[^}]*var\(--lamp\)/) > 0 && CSS.search(/\.clog-late \{[^}]*var\(--bad\)/) > CSS.search(/\.clog-date \{/));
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
