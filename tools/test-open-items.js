#!/usr/bin/env node
/**
 * The Helm — open_items ("📌 Open Items"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-open-items.js
 *
 * Vault spec `Open-Items-Tile-Spec.md`, OI1–OI13 + Part 3. The rulings with teeth:
 *
 *   OI1  open_items, DAILY, position 26, 📌 Open Items, no feed.
 *   OI5  three piles in payload order: On you · Dated · Waiting.
 *   OI6  two items each on the face, `+N more` past that, `nothing` when empty.
 *   OI8  an overdue item leads `overdue · {date_label}` in the warn tone, and
 *        `N overdue` opens the face.
 *   OI9  `N untagged` closes the face; the sheet names untagged and bad rows.
 *   OI13 nothing writes: no button, no input, no event.
 *   rule 7 / 10 / 9 — no clock, textContent only, hostile shapes never throw.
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
const mock = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' })).tiles.open_items;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const has = (n, c) => !!n && n.classList.contains(c);

(async () => {
  const mod = await import('../docs/tiles/open_items.js');
  const SRC = read('docs', 'tiles', 'open_items.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const CSS = read('docs', 'style.css');

  /** Render a tile; returns {root, opened, sheet()} — sheet() taps the face and builds the panel body. */
  function render(tile) {
    const root = new El('div');
    const opened = [];
    const actions = { openPanel: (title, build) => opened.push({ title, build }) };
    mod.render(root, tile, { id: 'open_items', actions });
    return {
      root,
      opened,
      sheet() {
        const face = root.querySelector('.oi-face');
        face.listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  const tileOf = (data, status = 'ok') => ({ band: 'DAILY', status, error: null, data });
  const pilesOf = (node) => node.querySelectorAll('.oi-pile');

  // -- the registry ------------------------------------------------------------
  console.log('\nregistry + ship');
  const REG = read('docs', 'tiles', '_registry.js');
  check(
    'OI1: open_items, DAILY, position 26, 📌 Open Items, no feed',
    /open_items:\s*\{\s*band:\s*'DAILY',\s*position:\s*26,\s*module:\s*'\.\/tiles\/open_items\.js',\s*title:\s*'📌 Open Items'\s*\}/.test(REG)
  );
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  check("Captain's Log 25 and Alfred — Health 27 did not move", REGISTRY.captains_log.position === 25 && REGISTRY.doc.position === 27);
  check('no other tile sits at 26', Object.entries(REGISTRY).filter(([, e]) => e.position === 26).length === 1);
  check('the SW precaches the module', /'\.\/tiles\/open_items\.js'/.test(read('docs', 'sw.js')));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v92', cv >= 92, String(cv));
    check('APP_VERSION is at least 1.57.0', av[0] > 1 || (av[0] === 1 && av[1] >= 57), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-open-items\.js/.test(read('package.json')));

  // -- the face: all three piles full ---------------------------------------------
  console.log('\nthe face — three full piles (OI5, OI6)');
  const normal = mock();
  const N = normal.data;
  const { root, opened, sheet } = render(normal);
  const face = root.querySelector('.oi-face');
  check('one face, a role=button div (not a <button> — long-press still reaches the shell)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('OI13: no <button>, <input> or <textarea> anywhere on the face',
    ['button', 'input', 'textarea', 'select'].every((t) => root.querySelectorAll(t).length === 0));
  const fp = pilesOf(root);
  check('three piles, in payload order', fp.length === 3 && fp.map((p) => text(p.querySelector('.oi-pile-label'))).join(' | ') === 'On you | Dated | Waiting', fp.map((p) => text(p.querySelector('.oi-pile-label'))).join(' | '));
  check('each pile head prints the payload count', fp.every((p, i) => text(p.querySelector('.oi-pile-count')) === String(N.piles[i].count)));
  check('OI6: two items per pile on the face', fp.every((p) => p.querySelectorAll('.oi-item').length === 2));
  check('OI6: `+N more` is the count minus two', fp.every((p, i) => text(p.querySelector('.oi-more')) === `+${N.piles[i].count - 2} more`), fp.map((p) => text(p.querySelector('.oi-more'))).join(' | '));
  check('the face shows the first two items, in payload order (the page sorts nothing)',
    fp.every((p, i) => p.querySelectorAll('.oi-text').map(text).join('|') === N.piles[i].items.slice(0, 2).map((it) => it.text).join('|')));
  check('no row id on the face', root.querySelectorAll('.oi-row').length === 0);
  const dated = fp[1].querySelectorAll('.oi-item');
  check('a dated row leads with its date_label, verbatim', text(dated[0].querySelector('.oi-lead')) === N.piles[1].items[0].date_label);
  check('a cue / wait row has no lead', fp[0].querySelectorAll('.oi-lead').length === 0 && fp[2].querySelectorAll('.oi-lead').length === 0);
  check('no overdue line when overdue_count is 0', !root.querySelector('.oi-overdue-count') && root.querySelectorAll('.oi-overdue').length === 0);
  check('no untagged line when untagged.count is 0', !root.querySelector('.oi-untagged'));

  // -- the sheet ------------------------------------------------------------------
  console.log('\nthe sheet');
  const body = sheet();
  check('the tap opens the panel titled 📌 Open Items', opened.length === 1 && opened[0].title === '📌 Open Items');
  const sp = pilesOf(body);
  check('the same three piles, every item', sp.length === 3 && sp.every((p, i) => p.querySelectorAll('.oi-item').length === N.piles[i].items.length));
  check('no `+N more` in the sheet', body.querySelectorAll('.oi-more').length === 0);
  check('every item ends with its row id, faint', sp.every((p, i) => p.querySelectorAll('.oi-item').every((it, k) => {
    const kids = it.childNodes;
    return has(kids[kids.length - 1], 'oi-row') && text(kids[kids.length - 1]) === N.piles[i].items[k].row;
  })));
  check('the row id is faint in the stylesheet', /\.oi-row\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS));
  check('no Untagged / Bad tags lines when there are none', !/Untagged|Bad tags/.test(text(body)));
  check('as_of_label printed last, verbatim', text(body.childNodes[body.childNodes.length - 1]) === N.as_of_label);
  check('OI13: no control in the sheet either', ['button', 'input', 'textarea', 'select'].every((t) => body.querySelectorAll(t).length === 0));

  // -- one pile empty ------------------------------------------------------------------
  console.log('\none pile empty (OI6)');
  {
    const t = mock('--oi-one-empty');
    const r = render(t);
    const w = pilesOf(r.root)[2];
    check('the empty pile still prints its heading and count 0', text(w.querySelector('.oi-pile-label')) === 'Waiting' && text(w.querySelector('.oi-pile-count')) === '0');
    check('and the word `nothing`', text(w.querySelector('.oi-nothing')) === 'nothing' && w.querySelectorAll('.oi-item').length === 0 && !w.querySelector('.oi-more'));
    check('the other piles are unchanged', pilesOf(r.root)[0].querySelectorAll('.oi-item').length === 2);
    check('the sheet says nothing for it too', text(pilesOf(r.sheet())[2].querySelector('.oi-nothing')) === 'nothing');
  }

  // -- overdue ---------------------------------------------------------------------------
  console.log('\noverdue (OI8)');
  {
    const t = mock('--oi-overdue');
    const r = render(t);
    const first = r.root.querySelector('.oi-face').childNodes[0];
    check('the face opens with `N overdue`', has(first, 'oi-overdue-count') && text(first) === `${t.data.overdue_count} overdue` && t.data.overdue_count === 2, text(first));
    const leads = pilesOf(r.root)[1].querySelectorAll('.oi-lead');
    check('an overdue row leads `overdue · {date_label}`', text(leads[0]) === `overdue · ${t.data.piles[1].items[0].date_label}` && text(leads[1]) === `overdue · ${t.data.piles[1].items[1].date_label}`, leads.map(text).join(' | '));
    check('in the warn treatment', has(leads[0], 'oi-overdue') && has(leads[1], 'oi-overdue'));
    const sl = pilesOf(r.sheet())[1].querySelectorAll('.oi-lead');
    check('the sheet: overdue rows warn, the rest do not', sl.filter((n) => has(n, 'oi-overdue')).length === 2 && sl.length === t.data.piles[1].items.length);
    const lone = clone(t); lone.data.piles[1].items[0].date_label = null;
    check('an overdue row with no label reads `overdue`', text(pilesOf(render(lone).root)[1].querySelector('.oi-lead')) === 'overdue');
    const odd = clone(t); odd.data.piles[1].items[0].overdue = 'yes';
    check('only overdue === true is overdue', !has(pilesOf(render(odd).root)[1].querySelector('.oi-lead'), 'oi-overdue'));
  }

  // -- untagged · bad tags -----------------------------------------------------------------
  console.log('\nuntagged · bad tags (OI9)');
  {
    const t = mock('--oi-untagged');
    const r = render(t);
    const kids = r.root.querySelector('.oi-face').childNodes;
    const last = kids[kids.length - 1];
    check('the face ends with one faint `N untagged`', has(last, 'oi-untagged') && has(last, 'oi-faint') && text(last) === '2 untagged', text(last));
    const b = r.sheet();
    check('the sheet names them: `Untagged: A930, A931`', b.querySelectorAll('.oi-rowlist').map(text).includes('Untagged: A930, A931'));
    const bt = mock('--oi-bad-tags');
    const rb = render(bt);
    check('bad tags are not on the face', !/Bad tags|A940/.test(text(rb.root)));
    check('the sheet names them: `Bad tags: A940`', rb.sheet().querySelectorAll('.oi-rowlist').map(text).includes('Bad tags: A940'));
    const both = clone(t); both.data.bad_tags = { count: 1, rows: ['A940'] };
    const bb = render(both).sheet();
    const order = bb.childNodes.map((n) => (has(n, 'oi-rowlist') ? text(n).split(':')[0] : has(n, 'oi-asof') ? 'asof' : has(n, 'oi-pile') ? 'pile' : '?'));
    check('sheet order: piles → Untagged → Bad tags → as_of_label', order.join(' ') === 'pile pile pile Untagged Bad tags asof', order.join(' '));
  }

  // -- empty ---------------------------------------------------------------------------------
  console.log('\nempty');
  {
    const t = mock('--oi-empty');
    const r = render(t);
    check('exactly one line, "Nothing open."', r.root.childNodes.length === 1 && text(r.root) === 'Nothing open.' && has(r.root.childNodes[0], 'oi-quiet'));
    check('no face, no tap target', !r.root.querySelector('.oi-face') && r.opened.length === 0);
    check('the module asks for no grey (it exports no greys())', typeof mod.greys === 'undefined' && t.status === 'ok');
    check('the quiet line is faint, not a tone', /\.oi-quiet\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS));
  }

  // -- error / stale ---------------------------------------------------------------------------
  console.log('\nerror · stale (rule 8, OI12)');
  {
    const t = mock('--oi-error');
    check('error: the fixture is an error tile with one plain line', t.status === 'error' && typeof t.error === 'string' && t.error.length > 0);
    check('error: the module draws nothing — the shell owns the pill, the line and the grey', render(t).root.childNodes.length === 0);
    const st = mock('--oi-stale');
    check('stale: the last data still renders', st.status === 'stale' && pilesOf(render(st).root).length === 3);
  }

  // -- hostile shapes (rule 9) -------------------------------------------------------------------
  console.log('\nhostile shapes');
  {
    const shapes = [
      null, undefined, 'x', 42, [], { status: 'ok' },
      { piles: 'none', untagged: 7, bad_tags: [], overdue_count: '3' },
      { piles: [null, 3, 'x', { id: 'cue', label: 'On you', count: '9', items: 'none' }, { items: [null, 2, { text: { a: 1 }, row: 5, date_label: 7 }] }], untagged: { count: 2, rows: 'A1' }, bad_tags: { rows: [null, 3, 'A2'] } },
      { ...clone(N), extra_key: { anything: true }, piles: N.piles.map((p) => ({ ...p, mystery: 1, items: p.items.map((it) => ({ ...it, unknown: '<b>x</b>' })) })) },
    ];
    let threw = null;
    for (const data of shapes) {
      try { const r = render(tileOf(data)); if (r.root.querySelector('.oi-face')) r.sheet(); } catch (e) { threw = e; break; }
    }
    check('no shape throws (face and sheet)', !threw, threw && threw.stack);
    check('a missing piles array is an empty one — no piles drawn', pilesOf(render(tileOf({ status: 'ok' })).root).length === 0);
    const h = render(tileOf(shapes[7]));
    check('a string count is not a count — the items it was sent are', text(pilesOf(h.root)[0].querySelector('.oi-pile-count')) === '0');
    check('a pile with no label and no id draws an empty heading, never "undefined"', !/undefined|null|NaN|\[object/.test(text(h.root) + text(h.sheet())));
    check('`overdue_count: "3"` prints no overdue line', !render(tileOf(shapes[6])).root.querySelector('.oi-overdue-count'));
    check('a rows list that is not an array names nothing', !/Untagged/.test(text(h.sheet())));
    check('non-string row ids are dropped from Bad tags', h.sheet().querySelectorAll('.oi-rowlist').map(text).includes('Bad tags: A2'));
    const u = render(tileOf(shapes[8]));
    check('unknown keys are ignored', !/<b>x<\/b>|mystery|anything/.test(text(u.root) + text(u.sheet())));
    const unk = clone(N); unk.piles.push({ id: 'someday', label: 'Someday', count: 1, items: [{ row: 'A950', text: 'An invented far-off item', date: null, date_label: null, overdue: false }] });
    check('an unknown pile id prints its own label', pilesOf(render(tileOf(unk)).root).map((p) => text(p.querySelector('.oi-pile-label'))).includes('Someday'));
    const nolab = clone(N); nolab.piles[0].label = '';
    check('a pile with no label prints its id', text(pilesOf(render(tileOf(nolab)).root)[0].querySelector('.oi-pile-label')) === 'cue');
    const evil = clone(normal); evil.data.piles[0].items[0].text = '<img src=x onerror=alert(1)>'; evil.data.piles[0].items[0].row = '<script>x</script>';
    const er = render(evil);
    check('rule 10: markup in text / row is printed as text', text(pilesOf(er.root)[0].querySelector('.oi-text')) === '<img src=x onerror=alert(1)>' && /<script>x<\/script>/.test(text(er.sheet())));
  }

  // -- source scans (Acceptance 3) --------------------------------------------------------------
  console.log('\nsource scans');
  check('rule 7: no new Date(', !/new Date\(/.test(SRC));
  check('rule 7: no Date.parse', !/Date\.parse/.test(SRC));
  check('rule 10: no innerHTML', !/innerHTML/.test(SRC));
  check('no fetch(', !/fetch\(/.test(SRC));
  check('OI13: no event post (submitEvent, /api/event, ctx.actions.* but openPanel)', !/submitEvent|withdrawEvent|\/api\/event|actions\.(?!openPanel)\w+/.test(CODE));
  check('OI13: no button / input / textarea built', !/el\('(button|input|textarea|select)'/.test(CODE));
  check('the page sorts and sums nothing', !/\.sort\(|\.reduce\(/.test(CODE));
  check('the module reads no ctx.live / ctx.weather (no feed)', !/ctx\??\.(live|weather)/.test(CODE));

  // -- stylesheet -----------------------------------------------------------------------------------
  console.log('\nstylesheet');
  {
    const start = CSS.indexOf('/* ------------------------------------------------------------ open_items');
    const end = CSS.indexOf('/* ------------------------------------------------------------ /open_items */', start);
    check('the block is found', start > 0 && end > start);
    const block = CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const toned = rules.filter((r) => /var\(--(good|warn|bad|info)\)/.test(r.body));
    const SCOPED = /^\.(card|panel)\[data-tile="open_items"\] \.oi-overdue$/;
    check('the tone token sits only on the overdue mark, scoped to this tile', toned.length > 0 && toned.every((r) => r.sel.split(',').every((s) => SCOPED.test(s.trim()))), toned.map((r) => r.sel).join(' | '));
    check('and it is --warn, nothing else', toned.every((r) => /var\(--warn\)/.test(r.body)) && !/--good|--bad|--info/.test(block));
    check('no colour literals in the block', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(block));
    check('no rule outside the block styles an oi- class', ![...(CSS.slice(0, start) + CSS.slice(end + 10)).matchAll(/([^{}]+)\{/g)].some((m) => /\.oi-/.test(m[1])));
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
