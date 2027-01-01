#!/usr/bin/env node
/**
 * The Helm — doc ("Health"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-doc.js
 *
 * Vault specs `Health-Tile-Grades-Spec.md` (HG1–HG15), `Doc-Tile-Spec.md`
 * (DT1, DT4–DT6, DT10–DT15), `Health-Pace-Gauge-Spec.md` (HP1–HP10) and
 * `Steps-Pace-Line-Spec.md` (SP1–SP9). The rulings with teeth:
 *
 *   HG12/HG15  a row's result (good / warn / bad) reaches a tone class and a
 *         light (🟢 🟡 🔴) through ONE lookup; anything else — the old win /
 *         loss / push included — is no tone and ⚪. The icon, every label and
 *         every number print as sent; no arithmetic, no dates (rule 7).
 *   HV1–HV19  the vitals report (`Health-Vitals-Spec.md`): two lanes on one
 *         card, each score its own; the readout, the cells, the footer; a lane
 *         that fails never blanks the other; the lamp on brackets and title only.
 *   HG7   the readout prints score.medal, score.text and score.title as sent.
 *   HG8/HG9  week.text and month.text in the quiet style; the sheet lists
 *         week.week_label and one line per day: label · lights · score · medal.
 *   HG11  ⭐ on a best (🏆 now means a perfect day, and only the payload says it).
 *   HG13/DT10  value_text null → `no reading`, ⚪, nothing toned; result null
 *         beside a value → the value and no delta.
 *   HP1/HP8/SP1/SP5/SP9  the two pace lines unchanged: verbatim, toned
 *         through the same lookup, weight line first, steps under it.
 *   HP10  the tile and its sheet are "Health".
 *   tones --good/--warn/--bad on the delta text only, scoped under
 *         [data-tile="doc"]; the value never wears one.
 *   DT15  every label is textContent.
 *   2026-12-10  the health desk's paragraph is retired: a payload that still
 *         carries a `note`, of any shape, draws nothing for it and never throws.
 *   DT13  no buttons, inputs or events; the face is one tap target.
 *   DT7   none of the four forbidden words, in the module or its styles.
 *   rule 9 — an old (v1.55.0) payload draws its rows untoned; hostile shapes
 *         render or vanish, never throw.
 *
 * Fixtures come straight from tools/make-mock-data.js (invented readings),
 * run here per flag so they always carry Central today.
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
const tilesOf = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' })).tiles;
const mock = (flag) => tilesOf(flag).doc;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const has = (n, c) => !!n && n.classList.contains(c);
const TONED = /(^|\s)[\w-]*-(good|warn|bad)(\s|$)/;

/** Every element under a node, the node included. */
function all(n, out = []) {
  if (!n || !n.tagName) return out;
  out.push(n);
  for (const k of n.childNodes || []) all(k, out);
  return out;
}

(async () => {
  const mod = await import('../docs/tiles/doc.js');
  const SRC = read('docs', 'tiles', 'doc.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const CSS = read('docs', 'style.css');

  /** Render a tile, with the `nutrition` tile beside it when one is given; sheet() taps the face and builds the panel body. */
  function render(tile, fuel) {
    const root = new El('div');
    const opened = [];
    const actions = { openPanel: (title, build) => opened.push({ title, build }) };
    const readout = new El('span');
    mod.render(root, tile, { id: 'doc', actions, readout, snapshot: { tiles: fuel === undefined ? { doc: tile } : { doc: tile, nutrition: fuel } } });
    return {
      root,
      opened,
      readout,
      sheet() {
        const face = root.querySelector('.doc-face');
        face.listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  /** A stat, wherever it is drawn: a line in the sheet, a cell on the face. */
  const lineOf = (root, id) => root.querySelector('.doc-line-' + id) || root.querySelector('.doc-cell-' + id);
  const cellsOf = (root) => root.querySelectorAll('.doc-cell').filter((n) => !has(n, 'doc-cell-pace'));
  const cellId = (n) => n.className.split(' ').map((c) => (c.match(/^doc-cell-(\w+)$/) || [])[1]).filter((c) => c && c !== 'wide')[0];
  const halves = (root) => root.querySelectorAll('.doc-half');
  const said = (n) => (n ? n.querySelectorAll('.doc-said').map(text) : []);
  const heads = (root) => root.querySelectorAll('.doc-block-head').map((n) => n.childNodes.map(text));
  const blockOf = (root, label) => root.querySelectorAll('.doc-block').find((n) => text(n.querySelector('.doc-block-head').childNodes[0]) === label);
  const tileOf = (data, status = 'ok') => ({ band: 'DAILY', status, error: null, data });

  // -- the registry ------------------------------------------------------------
  console.log('\nregistry + ship');
  const REG = read('docs', 'tiles', '_registry.js');
  check(
    'doc: DAILY, position 27, Health (HP10), no feed',
    /doc:\s*\{\s*band:\s*'DAILY',\s*position:\s*27,\s*module:\s*'\.\/tiles\/doc\.js',\s*title:\s*'Health'\s*[,}]/.test(REG)
  );
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  check("after Captain's Log (25), before weather (40), and neither moved",
    REGISTRY.captains_log.position === 25 && REGISTRY.weather.position === 40 && REGISTRY.doc.position === 27);
  check('no other tile sits at 27', Object.entries(REGISTRY).filter(([, e]) => e.position === 27).length === 1);
  check('the SW precaches the module', /'\.\/tiles\/doc\.js'/.test(read('docs', 'sw.js')));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v80', cv >= 80, String(cv));
    check('APP_VERSION is at least 1.50.0', av[0] > 1 || (av[0] === 1 && av[1] >= 50), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-doc\.js/.test(read('package.json')));
  check('the default mock snapshot carries doc', mock().status === 'ok' && !!mock().data);

  // -- the full card -----------------------------------------------------------
  console.log('\nthe face — the full card');
  const full = mock();
  const F = full.data;
  const { root, opened, sheet } = render(full);
  const face = root.querySelector('.doc-face');
  const LIGHT = { good: '🟢', warn: '🟡', bad: '🔴' };
  const lightOf = (n) => text(n.querySelector('.doc-light'));
  const deltaTone = (r, id) => (lineOf(r, id).querySelector('.doc-delta').className.match(/doc-delta-(\w+)/) || [])[1] || 'none';
  check('one face, a role=button div (not a <button>)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('DT13: no button / input / textarea / select on the face', ['button', 'input', 'textarea', 'select'].every((t) => root.querySelectorAll(t).length === 0));
  check('HV5: day.label in the card head, in the readout style', text(render(full).readout) === F.day.label && has(render(full).readout.childNodes[0], 'readout'));
  check('readout: VITALS, then the medal and the score text verbatim (HG7)', text(halves(root)[0].childNodes[0]) === 'VITALS' && said(halves(root)[0]).join('|') === `${F.score.medal}|${F.score.text}` && F.score.text === '3/5' && F.score.medal === '🥈');
  check('the record is gone (no doc-record, no w-l-p)', !root.querySelector('.doc-record') && !/\d-\d-\d/.test(text(root.querySelector('.doc-readout'))));
  const lines = cellsOf(root);
  check('one cell per rows[] entry, in payload order', lines.map(cellId).join(' ') === F.rows.map((r) => r.id).join(' '), lines.map((n) => n.className).join(' | '));
  check('labels verbatim', lines.map((n) => text(n.querySelector('.doc-label'))).join('|') === F.rows.map((r) => r.label).join('|'));
  check('icons verbatim, before the label (HG12)', lines.map((n) => text(n.querySelector('.doc-icon'))).join('|') === F.rows.map((r) => r.icon).join('|') && lines.every((n) => n.querySelector('.doc-cell-name').childNodes[0] === n.querySelector('.doc-icon') && has(n.querySelector('.doc-cell-name'), 'readout')));
  check('values verbatim, in the big-value cell', lines.map((n) => text(n.querySelector('.doc-value'))).join('|') === F.rows.map((r) => r.value_text).join('|'));
  check('deltas verbatim', lines.map((n) => text(n.querySelector('.doc-delta'))).join('|') === F.rows.map((r) => r.delta_text).join('|'));
  check('good → the good tone on the delta and 🟢 (steps, resting HR, HRV)', ['steps', 'rhr', 'hrv'].every((id) => deltaTone(root, id) === 'good' && lightOf(lineOf(root, id)) === '🟢'));
  check('warn → the warn tone and 🟡 (sleep)', deltaTone(root, 'sleep') === 'warn' && lightOf(lineOf(root, 'sleep')) === '🟡');
  check('bad → the bad tone and 🔴 (energy)', deltaTone(root, 'energy') === 'bad' && lightOf(lineOf(root, 'energy')) === '🔴');
  check('the light sits top right, an emoji in text (no colour of its own)', lines.every((n) => n.querySelector('.doc-cell-top').childNodes[1] === n.querySelector('.doc-light') && n.querySelector('.doc-light').className === 'doc-light'));
  check('the value never wears a tone (its class is exactly doc-value)', lines.every((n) => n.querySelector('.doc-value').className === 'doc-value'));
  check('tones land on the delta and NOTHING else',
    all(root).filter((n) => TONED.test(n.className || '')).every((n) => has(n, 'doc-delta')),
    all(root).filter((n) => TONED.test(n.className || '') && !has(n, 'doc-delta')).map((n) => n.className).join(' | '));
  check('⭐ on each best row only (HG11)', root.querySelectorAll('.doc-best').map((n) => text(n)).join('') === '⭐⭐' && !!lineOf(root, 'steps').querySelector('.doc-best') && !!lineOf(root, 'rhr').querySelector('.doc-best') && lines.every((n) => !/🏆/.test(text(n))) && ['steps', 'rhr'].every((id) => !!lineOf(root, id).querySelector('.doc-cell-figure').querySelector('.doc-best')));
  check('sleep and the trend rows show their when_label, faint; the others do not', ['sleep', 'rhr', 'hrv'].every((id) => text(lineOf(root, id).querySelector('.doc-when')) === F.rows.find((r) => r.id === id).when_label) && root.querySelectorAll('.doc-when').length === 3);
  check('sub_text present → one faint piece of the small line', ['rhr', 'hrv'].every((id) => text(lineOf(root, id).querySelector('.doc-sub')) === F.rows.find((r) => r.id === id).sub_text));
  check('sub_text absent → nothing drawn', ['steps', 'energy', 'sleep'].every((id) => !lineOf(root, id).querySelector('.doc-sub')));
  const tallies = root.querySelectorAll('.doc-tally');
  check('week.text then month.text in the quiet style, in the WEEK block', tallies.length === 2 && text(tallies[0]) === F.week.text && text(tallies[1]) === F.month.text && all(blockOf(root, 'WEEK')).includes(tallies[1]));
  check('every week and month line is named, VITALS or FUEL, in the readout style', root.querySelectorAll('.doc-tally-row').length >= 2 && root.querySelectorAll('.doc-tally-row').every((n) => /^(VITALS|FUEL)$/.test(text(n.childNodes[0])) && has(n.childNodes[0], 'readout')));
  check('the face lists no week days (that is the sheet)', !root.querySelector('.doc-week-day'));

  // -- the vitals report ---------------------------------------------------------------
  console.log('\nthe vitals report (HV1–HV19)');
  {
    const T = tilesOf('--doc-steps-good');
    const D = T.doc.data;
    const N = T.nutrition.data;
    const r = render(T.doc, T.nutrition);
    check('HV7: VITALS, FUEL with today.label, WEEK with the watch week\'s label, in that order', JSON.stringify(heads(r.root)) === JSON.stringify([['VITALS'], ['FUEL', N.today.label], ['WEEK', D.week.week_label]])
      && r.root.querySelectorAll('.doc-block-head').every((n) => has(n, 'readout')));
    const f = r.root.querySelector('.doc-face');
    check('the face is the readout, the three sections and the footer', f.childNodes.map((n) => n.className.split(' ').pop()).join(' ') === 'doc-readout doc-block doc-block doc-block doc-foot');
    const h = halves(r.root);
    check('HV5: both halves, each string its own span, verbatim; one dot, in the second', h.length === 2 && said(h[0]).join('|') === [D.score.medal, D.score.text, D.score.title].filter(Boolean).join('|')
      && said(h[1]).join('|') === `${N.last_day.label}|${N.last_day.text}` && r.root.querySelectorAll('.doc-dot').length === 1 && h[1].childNodes[0] === r.root.querySelector('.doc-dot'));
    {
      const nl = clone(T.nutrition); delete nl.data.last_day;
      const ns = clone(T.doc); delete ns.data.score;
      check('  …last_day missing → VITALS alone; score missing → FUEL alone; no dot either way; both missing → no row',
        text(render(T.doc, nl).root.querySelector('.doc-readout')) === `VITALS${said(h[0]).join('')}` && text(render(ns, T.nutrition).root.querySelector('.doc-readout')) === `FUEL${said(h[1]).join('')}`
          && !render(ns, nl).root.querySelector('.doc-readout'));
    }
    // The FUEL half prints last_day.label, a date ("Fri 1/3"), ahead of its score: take the label out before counting.
    const scores = text(r.root.querySelector('.doc-readout')).replace(N.last_day.label, '').match(/\d\/\d(?!\d)/g) || [];
    check('HV6: no third score — every digit pair on the readout is one of the two sent', scores.length === 2);
    const grid = r.root.querySelector('.doc-grid');
    check('HV10: the grid holds every row but steps, in payload order', grid.childNodes.map(cellId).join(' ') === D.rows.map((x) => x.id).filter((x) => x !== 'steps').join(' ') && grid.childNodes.length === 4);
    const three = clone(T.doc); three.data.rows = three.data.rows.slice(0, 4);
    check('  …three cells: the odd one out spans both columns, by the stylesheet alone', render(three, T.nutrition).root.querySelector('.doc-grid').childNodes.length === 3 && /\.doc-grid \.doc-cell:last-child:nth-child\(odd\) \{ grid-column: 1 \/ -1; \}/.test(CSS));
    const noRows = clone(T.doc); noRows.data.rows = [];
    check('  …no rows → no grid', !render(noRows, T.nutrition).root.querySelector('.doc-grid'));
    const wk = blockOf(r.root, 'WEEK');
    check('HV12: the watch week, the food week and its strips, then the two months, all verbatim, each named', wk.childNodes.slice(1).map(text).join('#') === ['VITALS' + D.week.text, 'FUEL' + N.week.text + N.week.rows.map((x) => x.icon + x.lights).join(''), 'VITALS' + D.month.text, 'FUEL' + N.month_text].join('#'));
    for (const [name, drop] of [['week.text', (d) => { delete d.week.text; }], ['the food week', (d, n) => { n.week = null; }], ['month', (d) => { d.month = null; }], ['month_text', (d, n) => { n.month_text = null; }]]) {
      const d = clone(T.doc); const n = clone(T.nutrition); drop(d.data, n.data);
      check(`  …${name} missing → one line fewer, the rest as they were`, blockOf(render(d, n).root, 'WEEK').childNodes.length === wk.childNodes.length - 1);
    }
    const s = r.sheet();
    check('HV14: one sheet, Health: the vitals sections, then Fuel and its own', r.opened.length === 1 && s.querySelectorAll('.doc-sec').map((n) => n.className.match(/doc-sec-([\w-]+)/)[1]).join(' ') === 'head-line pace rows week month'
      && has(s.childNodes[s.childNodes.length - 1], 'doc-fuel-sheet') && text(s.querySelector('.doc-block-head')) === 'Fuel');
    check('  …nothing dropped: every item, all seven days, the last note', N.today.items.every((it) => text(s).includes(it.item)) && s.querySelectorAll('.nut-day').length === N.days.length && !!s.querySelector('.nut-last'));
    check('  …and every row, week day, score and month', D.rows.every((x) => text(s).includes(x.value_text)) && s.querySelectorAll('.doc-week-day').length === D.week.days.length && text(s).includes(D.score.text) && text(s).includes(D.month.text));
    {
      const e = render(T.doc, T.nutrition);
      const k = e.root.querySelector('.doc-face').listeners.keydown[0];
      k({ key: 'a' }); k({ key: 'Enter' });
      check('  …Enter opens it, once; another key does not', e.opened.length === 1);
    }
    const before = JSON.stringify(T);
    render(T.doc, T.nutrition).sheet();
    check('HV1: neither payload is changed by a render', JSON.stringify(T) === before);
    const em = tilesOf('--nut-empty');
    const er = render(em.doc, em.nutrition);
    check('HV11: food status empty → its quiet line under FUEL, and in the sheet', text(er.root.querySelector('.nut-quiet')) === 'Nothing logged in the last seven days.' && all(blockOf(er.root, 'FUEL')).includes(er.root.querySelector('.nut-quiet')) && !!er.sheet().querySelector('.nut-quiet'));

    // the frame and the lamp
    const bare = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const uses = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /var\(--vitals\)/.test(m[2]));
    check('HV3: --vitals is #ff2e97, and its one use is this card\'s lamp', /--vitals:\s*#ff2e97;/.test(CSS) && uses.length === 1 && uses[0][1].trim().replace(/\s+/g, ' ') === '.card[data-tile="doc"], .panel[data-tile="doc"]' && uses[0][2].trim() === '--lamp: var(--vitals);');
    const lampRules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /var\(--lamp\)/.test(m[2]) && /data-tile="doc"/.test(m[1]));
    check('  …and the lamp reaches this card\'s brackets and title, its sheet\'s title, and nothing else', lampRules.length === 2 && /\.panel\[data-tile="doc"\] \.panel-title,/.test(bare) && lampRules.every((m) => /\.card\[data-tile="doc"\](::before| \.card-title)|\.panel\[data-tile="doc"\] \.panel-title/.test(m[1])), lampRules.map((m) => m[1]).join(' | '));
    check('HV4: the shared frame — a plain line at --r-sm', /\.card\[data-tile="doc"\],[^{}]*\{ position: relative; border: 1px solid var\(--line\); border-radius: var\(--r-sm\); \}/.test(bare));
    const at = (name) => { const i = CSS.indexOf(`/* ------------------------------------------------------------ ${name} (`); return CSS.slice(i, CSS.indexOf(`/* ------------------------------------------------------------ /${name} */`, i)).replace(/\/\*[\s\S]*?\*\//g, ''); };
    const both = at('doc') + at('nutrition');
    check('HV19: no animation, transition, glow, gradient or lamp in either block', !/animation|transition|shadow|gradient|filter|--lamp|--vitals/.test(both));
    check('cells sit on the raised surface at --r-md', /\.doc-cell \{[^}]*border-radius: var\(--r-md\); background: var\(--bg-sink\)/.test(both));

    // the merged code
    const NUT = read('docs', 'tiles', 'nutrition.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    check('HV16: none of the four words in the merged code or its styles', !/streak|goal|target|missed/i.test(CODE + NUT + both));
    check('  …no clock in either module', !/new Date|Date\.parse|Date\.now|Intl\./.test(CODE + NUT));
    check('  …no emoji literal but the lights, the star and the ⚠︎; none at all in the fuel code', !/\p{Extended_Pictographic}/u.test(NUT) && [...new Set(CODE.match(/\p{Extended_Pictographic}/gu))].sort().join('') === [...'🟢🟡🔴⚪⭐⚠'].sort().join(''));
    for (const [face, m] of [...CSS.matchAll(/font-family: '(Helm \w+)';[\s\S]*?base64,([A-Za-z0-9+/=]+)/g)].map((x) => [x[1], x[2]])) {
      check(`${face} is under 15 KB`, Buffer.from(m, 'base64').length < 15 * 1024);
    }
  }

  // -- the medals ----------------------------------------------------------------
  console.log('\nthe medals (HG7)');
  {
    const p = render(mock('--doc-perfect'));
    check('perfect: 🏆, 5/5 and the words Perfect Day, as sent', said(halves(p.root)[0]).join('|') === '🏆|5/5|Perfect Day');
    check('  …every light green', cellsOf(p.root).every((n) => lightOf(n) === '🟢'));
    for (const [medal, txt] of [['🥇', '4/5'], ['🥈', '3/5'], [null, '2/5']]) {
      const x = clone(full); x.data.score = { text: txt, green: 0, of: 0, medal, title: null };
      const y = render(x);
      check(`score ${txt} with ${medal || 'no medal'} → printed as sent, face and sheet`, said(halves(y.root)[0]).join('|') === [medal, txt].filter(Boolean).join('|')
        && text(y.sheet().querySelector('.doc-score')) === `${medal || ''}${txt}`);
    }
    const x = clone(full); x.data.score = { text: null, green: 0, of: 0, medal: null, title: null };
    const h = render(x);
    check('score text null → no VITALS half, and the sheet head is the day alone', !h.root.querySelector('.doc-readout') && text(h.sheet().querySelector('.doc-head')) === F.day.label);
  }

  // -- the sheet ---------------------------------------------------------------
  console.log('\nthe sheet');
  const body = sheet();
  check('the tap opens the panel titled Health (HP10)', opened.length === 1 && opened[0].title === 'Health');
  check('the face\'s aria label names both halves of the sheet', face.getAttribute('aria-label') === 'Open the day and the week');
  check('the old title is gone from the module', !/🩺|'Open the week from Doc'/.test(SRC));
  const secs = body.querySelectorAll('.doc-sec');
  const secName = (n) => n.className.match(/doc-sec-([\w-]+)/)[1];
  check('sections in order: header → pace → rows → week → month', secs.map(secName).join(' ') === 'head-line pace rows week month', secs.map((n) => n.className).join(' | '));
  check('the header carries the day and the score', text(body.querySelector('.doc-day')) === F.day.label && text(body.querySelector('.doc-score-text')) === F.score.text);
  check('the week section is headed by week.week_label', text(body.querySelector('.doc-sec-week').querySelector('.doc-sec-head')) === F.week.week_label && /^week ending Fri /.test(F.week.week_label));
  const wd = body.querySelectorAll('.doc-week-day');
  check('one line per week.days[] entry, in payload order (newest first)', wd.map((n) => text(n.querySelector('.doc-week-label'))).join('|') === F.week.days.map((d) => d.label).join('|') && wd.length >= 1);
  check('each line: a light per result, in tile order', wd.every((n, i) => n.querySelectorAll('.doc-light').map((l) => text(l)).join('') === F.week.days[i].results.map((v) => LIGHT[v] || '⚪').join('')));
  check('each line: score_text and medal as sent', wd.every((n, i) => text(n.querySelector('.doc-week-score')) === F.week.days[i].score_text && text(n.querySelector('.doc-week-medal')) === (F.week.days[i].medal || '')));
  check('the sheet prints month.text', text(body.querySelector('.doc-sec-month')) === F.month.text);
  check('the sheet does not repeat week.text (the face carries it)', !/This week/.test(text(body)));
  const srows = body.querySelectorAll('.doc-line');
  check('every row again, in payload order, with the same tones and lights', srows.map((n) => n.className.match(/doc-line-(\w+)/)[1]).join(' ') === F.rows.map((r) => r.id).join(' ')
    && srows.map((n) => lightOf(n)).join('') === F.rows.map((r) => LIGHT[r.result]).join(''));
  check('the sheet has no buttons or inputs', ['button', 'input', 'textarea', 'select'].every((t) => body.querySelectorAll(t).length === 0));
  check('tones in the sheet land on the delta only', all(body).filter((n) => TONED.test(n.className || '')).every((n) => has(n, 'doc-delta')));
  {
    const g = mock('--doc-gaps');
    const gb = render(g).sheet();
    const first = gb.querySelector('.doc-week-day');
    check('null results inside a day → ⚪ in their places', text(first.querySelector('.doc-week-lights')) === g.data.week.days[0].results.map((v) => LIGHT[v] || '⚪').join('') && /⚪/.test(text(first)));
    const x = clone(full); x.data.week.days[0].results = ['good', 'win', 7, {}, '__proto__'];
    check('an unknown result in a day is ⚪', text(render(x).sheet().querySelector('.doc-week-lights')) === '🟢⚪⚪⚪⚪');
  }
  {
    const m = render(mock('--doc-month-null'));
    check('month null → no month line on the face, no month section in the sheet', m.root.querySelectorAll('.doc-tally').length === 1 && !m.sheet().querySelector('.doc-sec-month'));
  }

  // -- the pace line (Health-Pace-Gauge-Spec) ---------------------------------------
  console.log('\nthe pace line (HP1–HP10)');
  {
    const P = F.pace;
    check('the default mock carries a pace line running heavier', P && P.tone === 'bad' && P.last_week === false && /^\+/.test(P.text));
    const kids = blockOf(root, 'VITALS').childNodes;
    const pl = root.querySelector('.doc-pace');
    check('one pace line on the face', root.querySelectorAll('.doc-pace').length === 1);
    check('  …a full-width cell of its own, first under VITALS, right above the steps cell (HV8)', has(kids[1], 'doc-cell-pace') && has(kids[1], 'doc-cell-wide') && kids[1].childNodes[0] === pl && kids[2] === lineOf(root, 'steps'));
    check('  …label verbatim in the row-label style', text(pl.querySelector('.doc-pace-label')) === P.label && P.label === 'Weight Loss Pace');
    check('  …text verbatim in the delta style', text(pl.querySelector('.doc-pace-text')) === P.text && has(pl.querySelector('.doc-pace-text'), 'doc-delta'));
    check('  …tone bad → the bad class on the text', has(pl.querySelector('.doc-pace-text'), 'doc-delta-bad'));
    check('  …and the tone class on the text and on NOTHING else in the line', all(pl).filter((n) => TONED.test(n.className || '')).length === 1 && TONED.test(pl.querySelector('.doc-pace-text').className));
    check('  …week_label is its tooltip', pl.getAttribute('title') === P.week_label && /^week ending Fri /.test(P.week_label));
    check('  …no "last week" when last_week is false', !pl.querySelector('.doc-pace-when') && !/last week/.test(text(pl)));
    check('  …the line reads label + text, nothing composed', text(pl) === P.label + P.text);
    check('HP6: the pace is not a stat row — the rows and the score are untouched', cellsOf(root).length === F.rows.length && said(halves(root)[0]).includes(F.score.text));
    const sp = body.querySelector('.doc-sec-pace');
    check('the sheet carries the same line right after its header', body.querySelectorAll('.doc-sec')[1] === sp && text(sp.querySelector('.doc-pace-text')) === P.text && text(sp.querySelector('.doc-pace-label')) === P.label && has(sp.querySelector('.doc-pace-text'), 'doc-delta-bad'));

    const good = render(mock('--doc-pace-good'));
    const gt = good.root.querySelector('.doc-pace-text');
    check('pace good → the text verbatim (U+2212) with the good class', text(gt) === '−3 lbs / Target' && has(gt, 'doc-delta-good') && !has(gt, 'doc-delta-bad'));
    const on = render(mock('--doc-pace-onpace'));
    const ot = on.root.querySelector('.doc-pace-text');
    check("on pace → 'on pace', good", text(ot) === 'on pace' && has(ot, 'doc-delta-good'));
    const lw = mock('--doc-pace-lastweek');
    const lr = render(lw);
    const lwl = lr.root.querySelector('.doc-pace');
    check('last_week true → the faint words "last week" after the text', text(lwl.querySelector('.doc-pace-when')) === 'last week' && lwl.childNodes[lwl.childNodes.length - 1] === lwl.querySelector('.doc-pace-when'));
    check('  …and nothing else changes (same text, same classes as last_week false)', (() => {
      const x = clone(lw); x.data.pace.last_week = false;
      const a = render(x).root.querySelector('.doc-pace-text');
      return text(a) === text(lwl.querySelector('.doc-pace-text')) && a.className === lwl.querySelector('.doc-pace-text').className;
    })());
    check('  …the "last week" words wear no tone', !TONED.test(lwl.querySelector('.doc-pace-when').className));
    check('  …and they are in the sheet line too', text(lr.sheet().querySelector('.doc-sec-pace').querySelector('.doc-pace-when')) === 'last week');
    check('only last_week === true adds the words ("true", 1 do not)', ['true', 1, {}].every((v) => { const x = clone(lw); x.data.pace.last_week = v; return !render(x).root.querySelector('.doc-pace-when'); }));

    const nul = render(mock('--doc-pace-null'));
    check('pace null → nothing drawn on the face', !nul.root.querySelector('.doc-pace') && !/Weight Loss Pace|last week|on pace/.test(text(nul.root)));
    check('pace null → the sheet has no pace section', nul.sheet().querySelectorAll('.doc-sec').map((n) => n.className.match(/doc-sec-([\w-]+)/)[1]).join(' ') === 'head-line rows week month');
    const miss = clone(full); delete miss.data.pace;
    const mr = render(miss);
    check('pace missing → nothing drawn, face or sheet', !mr.root.querySelector('.doc-pace') && !mr.sheet().querySelector('.doc-sec-pace'));
    check('pace null → the rest of the face renders exactly as with a pace', cellsOf(nul.root).map(text).join() === lines.map(text).join() && text(nul.root.querySelector('.doc-readout')) === text(root.querySelector('.doc-readout')) && !nul.root.querySelector('.doc-cell-pace'));

    const hostile = [
      'x', 42, true, [], {}, { text: 5 }, { text: '' }, { label: 'Weight Loss Pace' }, { text: ['+2'] },
      { ...P, tone: 'push' }, { ...P, tone: 'win' }, { ...P, tone: 'loss' }, { ...P, tone: 'GOOD' }, { ...P, tone: '__proto__' },
      { ...P, tone: 'constructor' }, { ...P, tone: 'toString' }, { ...P, tone: 'hasOwnProperty' }, { ...P, tone: {} }, { ...P, tone: null },
      { ...P, label: 7 }, { ...P, week_label: 9 }, { ...P, text: '<b>+2</b>' },
    ];
    let threw = null;
    const out = [];
    for (const h of hostile) {
      const x = clone(full); x.data.pace = h;
      try { const r = render(x); out.push({ h, r, b: r.sheet() }); } catch (e) { threw = e; break; }
    }
    check('hostile pace shapes never throw (face and sheet)', !threw, threw && threw.stack);
    const drew = (o) => o.r.root.querySelector('.doc-pace');
    check('a pace with no string text draws nothing', out.slice(0, 9).every((o) => !drew(o) && !o.b.querySelector('.doc-sec-pace')));
    check('a tone the lookup does not know (push, win, loss, GOOD, prototype keys, non-strings) → the text untoned', out.slice(9, 19).every((o) => drew(o) && text(drew(o).querySelector('.doc-pace-text')) === P.text && all(drew(o)).every((n) => !TONED.test(n.className || ''))));
    check('a non-string label is dropped, the text stays', (() => { const o = out[19]; return drew(o) && !drew(o).querySelector('.doc-pace-label') && text(drew(o)) === P.text; })());
    check('a non-string week_label is no tooltip', !drew(out[20]).getAttribute('title'));
    check('rule 10: markup in pace.text prints as text', text(drew(out[21]).querySelector('.doc-pace-text')) === '<b>+2</b>');
    check('NaN / undefined / null / [object never printed by a pace shape', !/NaN|undefined|null|\[object/.test(out.map((o) => text(o.r.root) + text(o.b)).join('')));
    for (const status of ['ok', 'stale', 'missing', undefined]) {
      let t2 = null;
      try { render({ status, data: { pace: { text: '+2 lbs / Target', tone: 'bad' } } }); render({ status, data: { pace: 'x' } }); } catch (e) { t2 = e; }
      check(`status ${status} with only a pace never throws`, !t2, t2 && t2.message);
    }

    check('the pace text carries the delta style (13px tabular) plus weight, and no tone of its own in CSS', /\.doc-pace-text\s*\{[^}]*font-weight:\s*650/.test(CSS) && !/\.doc-pace[\w-]*\s*\{[^}]*--(good|warn|bad)/.test(CSS));
    check('"last week" is faint', /\.doc-pace-when\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS));
    check('the label is the row-label style (13px, --text-dim)', /\.doc-pace-label\s*\{[^}]*font-size:\s*13px;[^}]*color:\s*var\(--text-dim\)/.test(CSS));
    check('HP9: the module source never names the unit word the payload carries', !/Target/.test(SRC));
  }

  // -- the steps pace line (Steps-Pace-Line-Spec) ---------------------------------
  console.log('\nthe steps pace line (SP1–SP9)');
  {
    const lines = (r) => r.root.querySelectorAll('.doc-pace');
    const labelOf = (n) => text(n.querySelector('.doc-pace-label'));
    const toneOf = (n) => (n.querySelector('.doc-pace-text').className.match(/doc-delta-(good|warn|bad)/) || [])[1] || null;
    const onlyTextToned = (n) => all(n).filter((k) => TONED.test(k.className || '')).length === 1 && TONED.test(n.querySelector('.doc-pace-text').className);

    for (const [flag, want, tn] of [
      ['--doc-steps-good', '+2,400 steps / pace', 'good'],
      ['--doc-steps-warn', '−320 steps / pace', 'warn'],
      ['--doc-steps-bad', '−1,429 steps / pace', 'bad'],
      ['--doc-steps-onpace', 'on pace', 'good'],
    ]) {
      const m = mock(flag);
      const r = render(m);
      const ls = lines(r);
      const cell = lineOf(r.root, 'steps');
      check(`${flag}: both lines on the face, weight first, the steps line inside the steps cell, last (HV9)`,
        ls.length === 2 && labelOf(ls[0]) === 'Weight Loss Pace' && labelOf(ls[1]) === 'Steps Pace'
          && cell.childNodes[cell.childNodes.length - 1] === ls[1] && has(cell, 'doc-cell-wide'), ls.map(labelOf).join(' | '));
      check(`${flag}: label and text verbatim, the ${tn} class on the text`,
        labelOf(ls[1]) === m.data.steps_pace.label && text(ls[1].querySelector('.doc-pace-text')) === want && want === m.data.steps_pace.text && toneOf(ls[1]) === tn);
      check(`${flag}: the tone class on the text and on nothing else in the line`, onlyTextToned(ls[1]));
      check(`${flag}: the weight line is unchanged beside it`, toneOf(ls[0]) === 'bad' && text(ls[0].querySelector('.doc-pace-text')) === '+2 lbs / Target');
      check(`${flag}: week_label is the tooltip; no "last week"`, ls[1].getAttribute('title') === m.data.steps_pace.week_label && !ls[1].querySelector('.doc-pace-when'));
      const sp = r.sheet().querySelector('.doc-sec-pace');
      const sl = sp.querySelectorAll('.doc-pace');
      check(`${flag}: the sheet's pace section follows its header, the steps line second in it`,
        sl.length === 2 && labelOf(sl[0]) === 'Weight Loss Pace' && labelOf(sl[1]) === 'Steps Pace' && toneOf(sl[1]) === tn);
      check(`${flag}: SP7 — the rows and the score are untouched`, cellsOf(r.root).length === m.data.rows.length && said(halves(r.root)[0]).includes(m.data.score.text));
    }
    {
      const WARN = CSS.match(/\.card\[data-tile="doc"\] \.doc-delta-warn,\s*\.panel\[data-tile="doc"\] \.doc-delta-warn \{ color: var\(--warn\); \}/);
      check('warn draws through the existing yellow delta rule (--warn), no new colour', !!WARN && /--warn:\s*#ffd60a/.test(CSS));
    }

    const only = render(mock('--doc-steps-only'));
    const ol = lines(only);
    check('steps line with no weight line: still in its cell, and no pace cell above it',
      ol.length === 1 && labelOf(ol[0]) === 'Steps Pace' && toneOf(ol[0]) === 'bad' && all(lineOf(only.root, 'steps')).includes(ol[0]) && !only.root.querySelector('.doc-cell-pace'));
    {
      const nr = render(mock('--doc-no-steps-row'));
      const cells = nr.root.querySelectorAll('.doc-cell-pace');
      check('no steps row → the steps line is a full-width cell of its own under the weight line (HV9)', cells.length === 2 && labelOf(cells[1]) === 'Steps Pace' && has(cells[1], 'doc-cell-wide') && !lineOf(nr.root, 'steps') && cellsOf(nr.root).length === 4);
    }
    const os = only.sheet();
    check('  …and is the sheet\'s pace section alone', os.querySelectorAll('.doc-sec')[1] === os.querySelector('.doc-sec-pace') && os.querySelector('.doc-sec-pace').querySelectorAll('.doc-pace').length === 1);

    const base = render(mock());
    const nul = render(mock('--doc-steps-null'));
    check('steps_pace null → nothing drawn: the face and the sheet match the card without the key',
      lines(nul).length === 1 && labelOf(lines(nul)[0]) === 'Weight Loss Pace' && text(nul.root) === text(base.root)
        && text(nul.sheet()) === text(base.sheet()) && !/Steps Pace|steps \//.test(text(nul.root)));
    check('steps_pace missing (the default mock) → one line, the weight line', !('steps_pace' in mock().data) && lines(base).length === 1);

    const S = mock('--doc-steps-warn').data.steps_pace;
    const hostile = [
      'x', 42, true, [], {}, { text: 5 }, { text: '' }, { label: 'Steps Pace' }, { text: ['+2'] },
      { ...S, tone: 'win' }, { ...S, tone: 'push' }, { ...S, tone: 'WARN' }, { ...S, tone: '__proto__' }, { ...S, tone: 'constructor' },
      { ...S, tone: {} }, { ...S, tone: null },
      { ...S, label: 7 }, { ...S, text: '<b>−320</b>' },
    ];
    let threw = null;
    const out = [];
    for (const h of hostile) {
      const x = mock('--doc-steps-warn'); x.data.steps_pace = h;
      try { const r = render(x); out.push({ r, b: r.sheet() }); } catch (e) { threw = e; break; }
    }
    check('hostile steps shapes never throw (face and sheet)', !threw, threw && threw.stack);
    check('a steps line with no string text draws nothing (the weight line alone stays)', out.slice(0, 9).every((o) => lines(o.r).length === 1 && labelOf(lines(o.r)[0]) === 'Weight Loss Pace' && o.b.querySelector('.doc-sec-pace').querySelectorAll('.doc-pace').length === 1));
    check('a tone the steps lookup does not know → the text untoned', out.slice(9, 16).every((o) => { const n = lines(o.r)[1]; return n && text(n.querySelector('.doc-pace-text')) === S.text && all(n).every((k) => !TONED.test(k.className || '')); }));
    check('a non-string label is dropped, the text stays', (() => { const n = lines(out[16].r)[1]; return n && !n.querySelector('.doc-pace-label') && text(n) === S.text; })());
    check('rule 10: markup in steps_pace.text prints as text', text(lines(out[17].r)[1].querySelector('.doc-pace-text')) === '<b>−320</b>');
    check('NaN / undefined / null / [object never printed by a steps shape', !/NaN|undefined|null|\[object/.test(out.map((o) => text(o.r.root) + text(o.b)).join('')));
    {
      let t2 = null;
      try { render({ status: 'ok', data: { steps_pace: { text: 'on pace', tone: 'good' } } }); render({ status: 'ok', data: { steps_pace: 'x', pace: 'y' } }); } catch (e) { t2 = e; }
      check('a payload with only a steps line never throws', !t2, t2 && t2.message);
    }
    check('SP9: the module composes none of the line\'s words — "steps" is in its code once, as the id of the wide cell', !/\bsteps?\b/.test(CODE.replace("const WIDE_ID = 'steps';", '')));
  }

  // -- no reading · not graded --------------------------------------------------
  console.log('\nno reading · not graded (HG13, DT10)');
  {
    const g = mock('--doc-gaps');
    const r = render(g);
    const hrv = lineOf(r.root, 'hrv');
    check('value_text null → "no reading", faint', text(hrv.querySelector('.doc-value')) === 'no reading' && has(hrv.querySelector('.doc-value'), 'doc-noread'));
    check('  …⚪, no delta, no sub_text, nothing toned, no ⭐', lightOf(hrv) === '⚪' && !hrv.querySelector('.doc-delta') && !hrv.querySelector('.doc-sub') && all(hrv).every((n) => !TONED.test(n.className || '')) && !hrv.querySelector('.doc-best'));
    check('  …its when_label still prints (a trend row says 7-day avg)', text(hrv.querySelector('.doc-when')) === '7-day avg');
    const rhr = lineOf(r.root, 'rhr');
    check('a value not yet graded: the value and its sub_text print', text(rhr.querySelector('.doc-value')) === g.data.rows[3].value_text && text(rhr.querySelector('.doc-sub')) === g.data.rows[3].sub_text);
    check('  …⚪ and no delta', lightOf(rhr) === '⚪' && !rhr.querySelector('.doc-delta'));
    check('the gaps score prints as sent, no medal', said(halves(r.root)[0]).join('|') === g.data.score.text);
    const hostile = clone(g);
    Object.assign(hostile.data.rows[4], { result: 'good', delta_text: '+9', sub_text: 'Mon 1/1: 9', best: true });
    const hh = lineOf(render(hostile).root, 'hrv');
    check('a null value with a result, delta, sub_text and best beside it still wears NOTHING',
      text(hh.querySelector('.doc-value')) === 'no reading' && lightOf(hh) === '⚪' && !hh.querySelector('.doc-delta') && !hh.querySelector('.doc-best') && !hh.querySelector('.doc-sub') && all(hh).every((n) => !TONED.test(n.className || '')));
    const nr = clone(full); nr.data.rows[0].result = null;
    check('result null with a delta_text present → no delta printed, ⚪', !lineOf(render(nr).root, 'steps').querySelector('.doc-delta') && lightOf(lineOf(render(nr).root, 'steps')) === '⚪');
  }

  // -- the result lookup ---------------------------------------------------------
  console.log('\nthe result lookup (HG15)');
  for (const bad of ['win', 'loss', 'push', 'GOOD', '', '__proto__', 'constructor', 'toString', 1, true, {}, []]) {
    const x = clone(full); x.data.rows[0].result = bad;
    let r, threw = null;
    try { r = render(x); } catch (e) { threw = e; }
    const l = r && lineOf(r.root, 'steps');
    check(`result ${JSON.stringify(bad)} → no tone, ⚪, no throw`, !threw && l && lightOf(l) === '⚪' && (!l.querySelector('.doc-delta') || !TONED.test(l.querySelector('.doc-delta').className)), threw && threw.message);
  }

  // -- the old payload (the page may ship before the engine) --------------------
  console.log('\nthe old payload');
  {
    const o = mock('--doc-old');
    let r, b, threw = null;
    try { r = render(o); b = r.sheet(); } catch (e) { threw = e; }
    check('the v1.55.0 payload never throws (face and sheet)', !threw, threw && threw.stack);
    check('  …its rows draw, values and deltas as sent', cellsOf(r.root).map((n) => text(n.querySelector('.doc-value'))).join('|') === o.data.rows.map((x) => x.value_text).join('|'));
    check('  …without a tone or a coloured light anywhere (win / loss / push are not results)', all(r.root).every((n) => !TONED.test(n.className || '')) && r.root.querySelectorAll('.doc-light').every((n) => text(n) === '⚪'));
    check('  …no record, no score, no week or month line, no avg_text', !/\d-\d-\d|7-day avg/.test(text(r.root)) && !r.root.querySelector('.doc-readout') && !r.root.querySelector('.doc-tally'));
    check('  …the sheet lists no old week days (they carry no results)', !b.querySelector('.doc-week-day') && !b.querySelector('.doc-sec-week'));
  }

  // -- fresh false -----------------------------------------------------------------
  console.log('\nfresh false');
  {
    const st = mock('--doc-stale');
    const r = render(st);
    const foot = (x) => x.root.querySelector('.doc-foot');
    const line = `TELEMETRY THROUGH ${st.data.through_label}`;
    check('HV13: the footer says how far the data reaches, in the warn class', text(foot(r)) === line && has(foot(r), 'doc-foot-old') && has(foot(r), 'readout'));
    check('  …and the old line is gone', !/watch data through/.test(text(r.root)));
    check('  …the card does not grey (no greys(), status ok)', typeof mod.greys !== 'function' && st.status === 'ok');
    const same = clone(st); same.data.day.fresh = true;
    const r2 = render(same);
    check('fresh: the same line, not warned', text(foot(r2)) === line && !has(foot(r2), 'doc-foot-old'));
    const but = (x) => all(x.root).filter((n) => !has(n, 'doc-foot')).map((n) => n.className).join();
    check('  …and nothing else changes', text(r.root) === text(r2.root) && but(r) === but(r2));
    check('fresh missing (not false) is not warned', (() => { const x = clone(st); delete x.data.day.fresh; return !has(foot(render(x)), 'doc-foot-old'); })());
    const fuel = tilesOf('--nut-waiting').nutrition;
    for (const [n, want] of [[0, line], [1, `${line} · 1 note waiting`], [3, `${line} · 3 notes waiting`]]) {
      const f = clone(fuel); f.data.waiting = n;
      check(`waiting ${n} → "${want.slice(line.length) || 'nothing added'}"`, text(foot(render(st, f))) === want);
    }
    const bare = clone(st); delete bare.data.through_label;
    check('no through_label: the waiting count alone, unwarned; neither → no footer', text(foot(render(bare, fuel))) === '1 note waiting' && !has(foot(render(bare, fuel)), 'doc-foot-old') && !foot(render(bare)));
  }

  // -- the retired note (2026-12-10) ------------------------------------------------
  console.log('\nthe retired note');
  {
    check('no doc scenario but the hostile one carries a note', !('note' in F) && !('note' in mock('--doc-quiet').data) && !('note' in mock('--doc-old').data));
    const p = mock('--doc-problem');
    check('the hostile scenario still sends one, paragraph and problem line both', p.data.note && p.data.note.text.length > 0 && p.data.note.problem.length > 0);
    const plain = clone(p); delete plain.data.note;
    const drawn = (t) => { const r = render(t); const face = r.root; const sheet = r.sheet(); return all(face).map((n) => n.className).join('|') + '#' + text(face) + '#' + all(sheet).map((n) => n.className).join('|') + '#' + text(sheet); };
    check('a payload that still carries a note draws exactly what it draws without one, face and sheet', drawn(p) === drawn(plain));
    const pr = render(p);
    check('  …so neither the paragraph nor the problem line reaches the page', !text(pr.root).includes(p.data.note.text) && !text(pr.root).includes(p.data.note.problem) && !text(pr.sheet()).includes(p.data.note.problem));
    const base = drawn(full);
    let threw = null;
    for (const note of [null, undefined, 7, 'x', [], {}, { text: 12, problem: {} }, { text: '<img src=x onerror=alert(1)>', problem: 'x'.repeat(5000) }, [{ text: 'a' }]]) {
      const x = clone(full); x.data.note = note;
      try { if (drawn(x) !== base) { threw = new Error('drew something for ' + JSON.stringify(note)); break; } } catch (e) { threw = e; break; }
    }
    check('a note of any shape draws nothing and never throws', !threw, threw && threw.message);
  }

  // -- empty / error ---------------------------------------------------------------
  console.log('\nempty · error');
  {
    const T = tilesOf('--doc-empty');
    const err = { band: 'DAILY', status: 'error', error: 'invented: the watch file could not be parsed', data: {} };
    for (const [name, t] of [['empty', T.doc], ['error', err], ['data null', tileOf(null)]]) {
      const r = render(t, T.nutrition);
      check(`watch ${name}, fuel good → the quiet line under VITALS; the fuel and its week draw`, text(blockOf(r.root, 'VITALS')) === 'VITALSNo watch data yet.'
        && r.root.querySelectorAll('.nut-meter').length === T.nutrition.data.meters.length && !!r.root.querySelector('.nut-week') && text(r.root).includes(T.nutrition.data.month_text));
      check('  …the readout is the FUEL half alone, with no dot', halves(r.root).length === 1 && text(halves(r.root)[0].childNodes[0]) === 'FUEL' && !r.root.querySelector('.doc-dot'));
      const b = r.sheet();
      check('  …and the sheet opens on the quiet line, then the fuel', text(b.childNodes[0]) === 'No watch data yet.' && !!b.querySelector('.nut-sheet'));
    }
    check('the quiet line is faint', /\.doc-quiet\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS));

    const full2 = tilesOf('--doc-steps-good');
    for (const [name, fuel, why] of [['error', { status: 'error', error: 'invented: the ledger could not be read', data: {} }, 'invented: the ledger could not be read'], ['absent', undefined, null], ['data null', { status: 'ok', data: null }, null]]) {
      const r = render(full2.doc, fuel);
      const mark = r.root.querySelector('.doc-gone-mark');
      check(`fuel ${name} → "Fuel unavailable" ⚠︎ under FUEL${why ? ', its error the tooltip' : ''}`, text(blockOf(r.root, 'FUEL')) === 'FUELFuel unavailable ⚠︎' && (mark.getAttribute('title') || null) === why);
      check('  …the vitals and their week draw as normal; the readout is the VITALS half alone', cellsOf(r.root).length === 5 && halves(r.root).length === 1 && text(halves(r.root)[0].childNodes[0]) === 'VITALS'
        && !!r.root.querySelector('.doc-tally-month') && !r.root.querySelector('.nut-week'));
      check('  …and the sheet still carries every vitals section', r.sheet().querySelectorAll('.doc-sec').length === 5 && /Fuel unavailable/.test(text(r.sheet())));
    }
    {
      const nd = tilesOf('--doc-no-fuel');
      check('the no-fuel mock has no nutrition tile at all', !('nutrition' in nd));
      const g = tilesOf('--doc-both-gone');
      const r = render(g.doc, g.nutrition);
      check('both gone → the rule-9 card: no face, no tap target, no throw', !r.root.querySelector('.doc-face') && r.opened.length === 0 && r.root.childNodes.length > 0);
      check('  …and with no fuel tile at all, the same', !render(err).root.querySelector('.doc-face'));
    }
  }

  // -- hostile shapes ------------------------------------------------------------------
  console.log('\nhostile shapes (rule 9)');
  {
    const shapes = [
      null, undefined, 'x', 42, [], {},
      { day: 'Sat', record: 'two', rows: 'none', week: [], note: 7, through_label: 9 },
      { day: { label: 7, fresh: 'no' }, record: { w: '2', l: -1, p: 1.5 }, rows: [null, 3, 'x', [], {}, { id: {}, label: 7, value_text: 6480, delta_text: 512, result: 'win', best: 'yes' }], week: { w: 'x', days: [null, 'x', { label: 3 }, { label: 'Mon 1/1', w: 'a' }] }, note: { text: 12, problem: {} } },
      { ...clone(F), mystery: { any: true }, rows: F.rows.map((r) => ({ ...r, extra: '<b>x</b>' })), week: { ...F.week, days: F.week.days.map((d) => ({ ...d, extra: 1 })) } },
      { ...clone(F), score: 'x', week: 'y', month: 7, rows: F.rows.map((r) => ({ ...r, icon: 9, sub_text: ['x'] })) },
      { ...clone(F), score: { text: 5, medal: {}, title: [] }, week: { text: {}, week_label: 3, days: [{ label: 'Mon 1/1', results: 'good' }, { label: 'Tue 1/2', results: [null], score_text: 4, medal: 7 }] }, month: { text: null } },
      { ...clone(F), score: [], week: null, month: [] },
    ];
    let threw = null;
    for (const data of shapes) {
      try { const r = render(tileOf(data)); if (r.root.querySelector('.doc-face')) r.sheet(); } catch (e) { threw = e; break; }
    }
    check('no shape throws (face and sheet)', !threw, threw && threw.stack);
    for (const status of ['ok', 'stale', 'missing', undefined]) {
      let t2 = null;
      try { render({ status, data: null }); render({ status, data: shapes[7] }); } catch (e) { t2 = e; }
      check(`status ${status} with hostile data never throws`, !t2, t2 && t2.message);
    }
    const r = render(tileOf(shapes[7]));
    check('a number where a label is expected vanishes (no number formatting)', !/6480|512|6,480/.test(text(r.root)));
    check('  …and that row reads "no reading", untoned', /no reading/.test(text(r.root)) && all(r.root).every((n) => !TONED.test(n.className || '')));
    const h9 = render(tileOf(shapes[9]));
    check('a hostile score / week / month draws nothing for that part', !h9.root.querySelector('.doc-readout') && !h9.root.querySelector('.doc-tally') && !blockOf(h9.root, 'WEEK') && !h9.sheet().querySelector('.doc-sec-week') && text(h9.sheet().querySelector('.doc-head')) === F.day.label);
    check('a non-string icon or sub_text draws nothing; the rows still draw', !h9.root.querySelector('.doc-icon') && !h9.root.querySelector('.doc-sub') && cellsOf(h9.root).length === F.rows.length);
    const h10 = render(tileOf(shapes[10]));
    const hb = h10.sheet();
    check('non-string score parts vanish; a day whose results is not an array is not drawn; non-string day parts are blank',
      !h10.root.querySelector('.doc-readout') && !h10.root.querySelector('.doc-tally') && hb.querySelectorAll('.doc-week-day').length === 1 && text(hb.querySelector('.doc-week-day')) === 'Tue 1/2⚪' && !hb.querySelector('.doc-sec-week').querySelector('.doc-sec-head'));
    check('an array where score / month should be draws nothing', !render(tileOf(shapes[11])).root.querySelector('.doc-readout') && !render(tileOf(shapes[11])).root.querySelector('.doc-tally'));
    check('a non-string through_label adds nothing', !render(tileOf({ ...clone(F), day: { ...F.day, fresh: false }, through_label: 5 })).root.querySelector('.doc-foot'));
    const u = render(tileOf(shapes[8]));
    check('unknown keys are ignored', !/<b>x<\/b>|mystery/.test(text(u.root) + text(u.sheet())));
    {
      let t3 = null;
      const good = tilesOf().nutrition;
      for (const bad of [null, 7, 'x', [], {}, { data: 7 }, { status: 'ok', data: { today: 'x', last_day: 3, week: 7, month_text: {}, meters: 'x', waiting: 'x', days: 4 } }]) {
        try { render(full, bad).sheet(); render(tileOf(shapes[7]), bad).sheet(); render(tileOf(shapes[10]), good).sheet(); } catch (e) { t3 = e; break; }
      }
      check('hostile shapes in either payload, beside each other, never throw', !t3, t3 && t3.stack);
      let t4 = null;
      for (const ctx of [undefined, null, {}, { snapshot: null }, { snapshot: { tiles: null } }]) { try { mod.render(new El('div'), full, ctx); } catch (e) { t4 = e; } }
      check('a ctx with no snapshot, readout or actions never throws', !t4, t4 && t4.stack);
    }
    check('NaN / undefined / null / [object never printed', !/NaN|undefined|null|\[object/.test(shapes.filter((d) => d && typeof d === 'object').map((d) => { const x = render(tileOf(d)); return text(x.root) + (x.root.querySelector('.doc-face') ? text(x.sheet()) : ''); }).join('')));
  }

  // -- source scans --------------------------------------------------------------------
  console.log('\nsource scans');
  check('rule 7: no new Date(', !/new Date\(/.test(SRC));
  check('the note is retired: doc.js never says note', !/note/i.test(SRC), (SRC.match(/.{0,30}note.{0,30}/i) || [])[0]);
  check('rule 7: no Date.parse / Date.now / Intl', !/Date\.parse|Date\.now|Intl\./.test(SRC));
  check('rule 10: no innerHTML / insertAdjacentHTML', !/innerHTML|insertAdjacentHTML/.test(SRC));
  check('no fetch(', !/fetch\(/.test(SRC));
  check('DT14: no number formatting (toFixed, toLocaleString, Math., parseInt, parseFloat, Number()', !/toFixed|toLocaleString|Math\.|parseInt|parseFloat|Number\(/.test(CODE));
  check('DT14: no arithmetic operators in the code (- * / % += -= ++ --, and no .reduce)', !/\s[-*/%]\s|[+-]=|\+\+|--(?!\w)|\.reduce\(/.test(CODE.replace(/'[^']*'|`[^`]*`/g, "''")));
  check('HG15: no comparison at all (no <, <=, >= — arrows aside)', (CODE.match(/[<>]=?(?!=)/g) || []).filter((m) => m !== '>').length === 0);
  check('HG15: one result lookup — good / warn / bad onto the three lights — and no other tone map', /const RESULT = \{ good: '🟢', warn: '🟡', bad: '🔴' \};/.test(CODE) && (CODE.match(/'(good|warn|bad)'/g) || []).length === 0 && !/\bTONE\b|PACE_RESULT|STEPS_RESULT|\bwin\b|\bloss\b|\bpush\b/.test(CODE));
  check('HG15: RESULT is read only by known() and light()', (CODE.match(/\bRESULT\b/g) || []).length === 3 && /function known\(/.test(CODE) && /function light\(/.test(CODE));
  check('the retired marks are gone: no record, no avg_text, no 🏆 drawn by the page', !/doc-record|avg_text|avg_result|record|🏆/.test(CODE));
  check('rules 5/6 / DT13: no event post, no actions but openPanel', !/submitEvent|\/api\/event|actions\.(?!openPanel)\w+/.test(CODE));
  check('DT13: no button / input / textarea / select built', !/el\('(button|input|textarea|select)'/.test(CODE));
  check('the module reads no ctx.live / ctx.weather (no feed)', !/ctx\??\.(live|weather)/.test(CODE));
  {
    const start = CSS.indexOf('/* ------------------------------------------------------------ doc (');
    const end = CSS.indexOf('/* ------------------------------------------------------------ /doc */', start);
    const block = CSS.slice(start, end);
    check('DT7 / HG10: none of streak / goal / target / missed in the module or its styles', !/streak|goal|target|missed/i.test(SRC + block), (SRC + block).match(/streak|goal|target|missed/i)?.[0]);
    check('HG15: the engine\'s words stay in the payload — no "perfect", "this week" or "even" in the module\'s code', !/perfect|this week|\beven\b/i.test(CODE));
  }

  // -- stylesheet ---------------------------------------------------------------------
  console.log('\nstylesheet');
  {
    const start = CSS.indexOf('/* ------------------------------------------------------------ doc (');
    const end = CSS.indexOf('/* ------------------------------------------------------------ /doc */', start);
    check('the block is found, after Vendor Bills and not at the end of the file', start > CSS.indexOf('/wss_ap */') && end > start && end < CSS.indexOf('B14 — the live pulse'));
    const block = CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const toned = rules.filter((r) => /var\(--(good|warn|bad|info)\)/.test(r.body));
    const SCOPED = /^\.(card|panel)\[data-tile="doc"\] \.doc-delta-(good|warn|bad)$/;
    const old = toned.pop();
    check('the footer over old watch data is the one other toned rule, --warn, this card only (HV13)', old.sel === '.card[data-tile="doc"] .doc-foot-old' && old.body.trim() === 'color: var(--warn);');
    check('tone tokens only on the delta, scoped to this tile\'s card and panel (the light is an emoji)',
      toned.length === 3 && toned.every((r) => r.sel.split(',').every((s) => SCOPED.test(s.trim()))), toned.map((r) => r.sel).join(' | '));
    check('every toned rule names both the card and the panel', toned.every((r) => /\.card\[data-tile="doc"\]/.test(r.sel) && /\.panel\[data-tile="doc"\]/.test(r.sel)));
    check('good → --good, warn → --warn, bad → --bad, nothing crossed', toned.every((r) => {
      const t = r.sel.match(/-(good|warn|bad)\s*$/)[1];
      return (r.body.match(/var\(--(good|warn|bad)\)/g) || []).every((v) => v === `var(--${t})`);
    }));
    check('the value rule wears no tone', rules.filter((r) => /\.doc-value\b/.test(r.sel)).every((r) => !/--(good|warn|bad)/.test(r.body)) && /\.doc-value\s*\{[^}]*color:\s*var\(--text\)/.test(block));
    check('no --info anywhere in the block', !/--info/.test(block));
    check('no colour literals in the block', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(block));
    check('no rule outside the block styles a doc- class', ![...(CSS.slice(0, start) + CSS.slice(end + 10)).matchAll(/([^{}]+)\{/g)].some((m) => /\.doc-/.test(m[1])));
    check("the row is Site Pulse's grid: light · label · value · two right cells", /\.doc-line\s*\{[^}]*grid-template-columns:\s*16px minmax\(0, 1fr\) auto/.test(block));
    check('no retired rule survives (through, record, avg, week-record)', !/\.doc-(through|record|avg|week-record)\b/.test(block));
    check("the value is Site Pulse's big-value style (22px / 650 / tabular)", /\.doc-value\s*\{[^}]*font-size:\s*22px;[^}]*font-weight:\s*650;[^}]*tabular-nums/.test(block));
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
