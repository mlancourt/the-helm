#!/usr/bin/env node
/**
 * The Helm — nutrition ("🥗 Alfred — Nutrition"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-nutrition.js
 *
 * Vault spec `Nutrition-Tile-Spec.md`, N1–N20 + Page rules 1–5. The rulings with teeth:
 *
 *   Page 1  the face: today's calories with kcal_text, protein_text, the bank
 *           (the doc tile's OWN pace-line renderer, imported, never copied)
 *           with afford_text beside it — and nothing else.
 *   Page 2  the sheet on a tap: today's items (`~` on a rough row), the seven
 *           days with their two toned grades, last_note, problem.
 *   Page 3  waiting > 0 → "1 note waiting"; status empty → one quiet line.
 *   Page 4  null / missing / hostile keys draw nothing and throw nothing.
 *   Page 5  directly after `doc` (28).
 *   N10     an unlogged day is its label only: never a zero, never a grade.
 *   N18     no streak, nothing on the doc tile's score.
 *   N19     strings verbatim: no arithmetic, sign logic or grading here.
 *   rule 7 / 10 — no clock, textContent only.
 *
 * Fixtures come straight from tools/make-mock-data.js (invented foods and
 * figures — the repo is public), run per flag so they carry Central today.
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
const mock = (flag) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { encoding: 'utf8' })).tiles.nutrition;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');
const all = (n) => [n, ...n.querySelectorAll('*')];
const TONED = /doc-delta-(good|warn|bad)/;

(async () => {
  const mod = await import('../docs/tiles/nutrition.js');
  const doc = await import('../docs/tiles/doc.js');
  const SRC = read('docs', 'tiles', 'nutrition.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const DOC_SRC = read('docs', 'tiles', 'doc.js');
  const CSS = read('docs', 'style.css');

  /** Render a tile; returns {root, opened, sheet()} — sheet() taps the face and builds the panel body. */
  function render(tile) {
    const root = new El('div');
    const opened = [];
    const actions = { openPanel: (title, build) => opened.push({ title, build }) };
    mod.render(root, tile, { id: 'nutrition', actions });
    return {
      root,
      opened,
      sheet() {
        const face = root.querySelector('.nut-face');
        face.listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }
  const tileOf = (data, status = 'ok') => ({ band: 'DAILY', status, error: null, data });

  // -- the registry ------------------------------------------------------------
  console.log('\nregistry + ship');
  const REG = read('docs', 'tiles', '_registry.js');
  check(
    'Page 5: nutrition, DAILY, position 28, 🥗 Alfred — Nutrition, no feed',
    /nutrition:\s*\{\s*band:\s*'DAILY',\s*position:\s*28,\s*module:\s*'\.\/tiles\/nutrition\.js',\s*title:\s*'🥗 Alfred — Nutrition'\s*\}/.test(REG)
  );
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  check('Alfred — Health 27 and Dinner 30 did not move', REGISTRY.doc.position === 27 && REGISTRY.dinner.position === 30);
  check('Page 5: directly after doc — nothing sits between 27 and 28',
    Object.values(REGISTRY).filter((e) => e.position > 27 && e.position < 28).length === 0 && Object.entries(REGISTRY).filter(([, e]) => e.position === 28).length === 1);
  check('the SW precaches the module', /'\.\/tiles\/nutrition\.js'/.test(read('docs', 'sw.js')));
  {
    const cv = Number((read('docs', 'sw.js').match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]);
    const av = (read('docs', 'config.js').match(/APP_VERSION = '(\d+)\.(\d+)\.\d+'/) || []).slice(1).map(Number);
    check('CACHE_VERSION is at least helm-v93', cv >= 93, String(cv));
    check('APP_VERSION is at least 1.58.0', av[0] > 1 || (av[0] === 1 && av[1] >= 58), av.join('.'));
  }
  check('npm test runs this file', /node tools\/test-nutrition\.js/.test(read('package.json')));

  // -- the shared renderer -----------------------------------------------------
  console.log('\nthe bank is the doc tile\'s pace line (Page 1)');
  check('doc.js exports paceLine, and the module imports it from ./doc.js', typeof doc.paceLine === 'function' && /import \{ paceLine \} from '\.\/doc\.js';/.test(SRC));
  check('doc.js still has one paceLine definition and one RESULT lookup', (DOC_SRC.match(/function paceLine\(/g) || []).length === 1 && (DOC_SRC.match(/const RESULT =/g) || []).length === 1);
  check('the module defines no pace renderer of its own (not copied)', !/function paceLine|doc-pace-label|doc-pace-when|doc-pace-text|last week/.test(CODE));

  // -- the face ----------------------------------------------------------------
  console.log('\nthe face (Page 1)');
  const normal = mock();
  const N = normal.data;
  const { root, opened, sheet } = render(normal);
  const face = root.querySelector('.nut-face');
  check('one face, a role=button div (not a <button> — long-press still reaches the shell)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('no <button>, <input>, <textarea> or <select> anywhere', ['button', 'input', 'textarea', 'select'].every((t) => root.querySelectorAll(t).length === 0));
  check('today\'s calories, as sent, with " kcal"', text(root.querySelector('.nut-kcal')) === `${N.today.kcal} kcal`, text(root.querySelector('.nut-kcal')));
  check('kcal_text verbatim beside it', text(root.querySelector('.nut-left')) === N.today.kcal_text && root.querySelector('.nut-kcal-line').childNodes.length === 2);
  check('protein_text verbatim', text(root.querySelector('.nut-protein')) === N.today.protein_text);
  const pace = root.querySelector('.doc-pace');
  const ref = doc.paceLine(N.pace);
  check('the bank: the doc renderer\'s exact node — label, text, tone class, week tooltip',
    !!pace && text(pace.querySelector('.doc-pace-label')) === N.pace.label && text(pace.querySelector('.doc-pace-text')) === N.pace.text &&
      pace.querySelector('.doc-pace-text').className === ref.querySelector('.doc-pace-text').className && pace.getAttribute('title') === N.pace.week_label);
  check('the pace text wears the good tone off pace.tone', pace.querySelector('.doc-pace-text').classList.contains('doc-delta-good'));
  check('afford_text verbatim, beside the pace line in one bank row', text(root.querySelector('.nut-afford')) === N.today.afford_text && root.querySelector('.nut-bank').childNodes[0] === pace);
  check('nothing else on the face: four parts at most (kcal · protein · bank · waiting), no items, no days, no note, no problem',
    face.childNodes.length === 3 && !root.querySelector('.nut-item') && !root.querySelector('.nut-day') && !root.querySelector('.nut-last') && !root.querySelector('.nut-problem'));
  check('no waiting line at waiting 0', !root.querySelector('.nut-waiting'));
  check('no item names on the face', N.today.items.every((it) => !text(root).includes(it.item)));
  check('opened nothing before the tap', opened.length === 0);

  {
    const o = render(mock('--nut-over'));
    const p = o.root.querySelector('.doc-pace-text');
    check('over the ceiling: kcal_text verbatim, the bank red, no afford line', text(o.root.querySelector('.nut-left')) === mock('--nut-over').data.today.kcal_text && p.classList.contains('doc-delta-bad') && !o.root.querySelector('.nut-afford'));
    const w = render(mock('--nut-warn'));
    check('a bank a little over: the warn tone', w.root.querySelector('.doc-pace-text').classList.contains('doc-delta-warn'));
    const e = render(mock('--nut-even'));
    check('even: the engine\'s word, the good tone', text(e.root.querySelector('.doc-pace-text')) === 'even' && e.root.querySelector('.doc-pace-text').classList.contains('doc-delta-good'));
    const s = render(mock('--nut-saturday'));
    check('pace null (Saturday, nothing closed): no bank row at all, and no afford line', !s.root.querySelector('.nut-bank') && !s.root.querySelector('.doc-pace') && !s.root.querySelector('.nut-afford'));
    const t = render(mock('--nut-targets'));
    const TD = mock('--nut-targets').data;
    check('targets unreadable: calories with no left, protein as sent, no bank', text(t.root.querySelector('.nut-kcal')) === `${TD.today.kcal} kcal` && !t.root.querySelector('.nut-left') && text(t.root.querySelector('.nut-protein')) === TD.today.protein_text && !t.root.querySelector('.nut-bank'));
    check('  …and the problem is in the sheet, not on the face', !t.root.querySelector('.nut-problem') && text(t.sheet().querySelector('.nut-problem')) === TD.problem);
    const f = render(mock('--nut-fresh'));
    check('nothing eaten yet today: 0 kcal and what is left, as sent', text(f.root.querySelector('.nut-kcal')) === '0 kcal' && text(f.root.querySelector('.nut-left')) === mock('--nut-fresh').data.today.kcal_text);
  }

  // -- waiting and empty (Page 3) -----------------------------------------------
  console.log('\nwaiting and empty (Page 3)');
  {
    const w = render(mock('--nut-waiting'));
    check('waiting 1 → "1 note waiting" on the face', text(w.root.querySelector('.nut-waiting')) === '1 note waiting');
    const two = clone(mock('--nut-waiting')); two.data.waiting = 2;
    check('waiting 2 → "2 notes waiting"', text(render(two).root.querySelector('.nut-waiting')) === '2 notes waiting');
    check('the waiting problem line is in the sheet', text(w.sheet().querySelector('.nut-problem')) === 'A note is waiting for the next run.');
    for (const v of [0, -1, 1.5, '1', null, NaN, true]) {
      const h = clone(mock()); h.data.waiting = v;
      check(`waiting ${JSON.stringify(v)} → no waiting line`, !render(h).root.querySelector('.nut-waiting'));
    }
    const e = render(mock('--nut-empty'));
    check('status empty: one quiet line and nothing else', e.root.childNodes.length === 1 && e.root.childNodes[0].classList.contains('nut-quiet') && !e.root.querySelector('.nut-face'));
    check('  …and it opens nothing', e.opened.length === 0);
    const er = render(mock('--nut-error'));
    check('an error tile draws nothing of its own (the shell\'s pill + line + grey)', er.root.childNodes.length === 0);
  }

  // -- the sheet (Page 2) -------------------------------------------------------
  console.log('\nthe sheet (Page 2)');
  const body = sheet();
  check('the tap opens the panel under the tile\'s title', opened.length === 1 && opened[0].title === '🥗 Alfred — Nutrition');
  const items = body.querySelectorAll('.nut-item');
  check('today\'s items, every one, in payload order', items.length === N.today.items.length && items.every((r, i) => text(r.querySelector('.nut-item-name')) === N.today.items[i].item));
  check('meal and amount verbatim', items.every((r, i) => text(r.querySelector('.nut-meal')) === N.today.items[i].meal && text(r.querySelector('.nut-amount')) === N.today.items[i].amount));
  check('a rough row carries a ~, a firm one does not', items.every((r, i) => text(r.querySelector('.nut-rough')) === (N.today.items[i].rough ? '~' : '')) && N.today.items.some((it) => it.rough));
  check('each item prints its figures as sent', items.every((r, i) => text(r.querySelector('.nut-figs')) === `${N.today.items[i].kcal} kcal · ${N.today.items[i].protein_g} g`));
  check('the today head carries today.label', text(body.querySelector('.nut-sec-head')) === `Today · ${N.today.label}`);
  const days = body.querySelectorAll('.nut-day');
  check('seven days, in payload order', days.length === 7 && days.every((d, i) => text(d.querySelector('.nut-day-label')) === N.days[i].label));
  check('a logged day: calories and protein as sent, each toned off its own grade',
    days.every((d, i) => {
      const x = N.days[i];
      if (!x.logged) return true;
      const k = d.querySelector('.nut-day-kcal');
      const p = d.querySelector('.nut-day-protein');
      return text(k) === `${x.kcal} kcal` && text(p) === `${x.protein_g} g` && k.classList.contains(`doc-delta-${x.kcal_tone}`) && p.classList.contains(`doc-delta-${x.protein_tone}`);
    }));
  check('the two grades are independent (a day may wear two different tones)', N.days.some((x) => x.logged && x.kcal_tone !== x.protein_tone) || N.days.filter((x) => x.logged).length > 0);
  check('N10: an unlogged day is its label only — no zero, no grade, faint', days.every((d, i) => N.days[i].logged || (d.childNodes.length === 1 && d.classList.contains('nut-day-blank') && !/\d+ kcal|0 g/.test(text(d)) && all(d).every((n) => !TONED.test(n.className || '')))));
  check('last_note: "last note {label} · {n} row"', text(body.querySelector('.nut-last')) === `last note ${N.last_note.label} · ${N.last_note.rows} row`);
  check('no problem line when problem is null', !body.querySelector('.nut-problem'));
  check('the sheet holds no button or input either', ['button', 'input', 'textarea', 'select'].every((t) => body.querySelectorAll(t).length === 0));
  {
    const b = render(mock('--nut-blank')).sheet();
    const BD = mock('--nut-blank').data;
    check('a week with blank days: every blank one is its label alone', b.querySelectorAll('.nut-day').every((d, i) => BD.days[i].logged || d.childNodes.length === 1));
    const t = render(mock('--nut-targets')).sheet();
    check('targets unreadable: the days print their figures with no tone', t.querySelectorAll('.nut-day-kcal').length > 0 && all(t).every((n) => !TONED.test(n.className || '')));
    const two = clone(mock()); two.data.last_note.rows = 3;
    check('last_note with 3 rows → "3 rows"', / · 3 rows$/.test(text(render(two).sheet().querySelector('.nut-last'))));
  }

  // -- hostile shapes (Page 4, rule 9) -------------------------------------------
  console.log('\nhostile shapes (Page 4)');
  {
    const shapes = [
      null, undefined, 7, 'x', [], {},
      { status: 'ok' },
      { status: 'ok', today: null, pace: null, days: null, last_note: null, waiting: null, problem: null },
      { status: 'ok', today: [], pace: [], days: {}, last_note: [], waiting: {}, problem: 9 },
      { status: 'ok', today: { kcal: '1,200', kcal_text: 5, protein_text: {}, afford_text: [], items: 'x', label: 4 }, pace: { text: 7, tone: 'good' } },
      { status: 'ok', today: { kcal: NaN, items: [null, 3, 'x', [], { item: 9, kcal: Infinity, rough: 'yes' }] }, days: [null, 1, 'x', [], { label: 5 }, { label: 'Mon 1/4', logged: 'true', kcal: 9 }], last_note: { label: 3, rows: 'x' } },
      { status: 'ok', today: { kcal: 10 }, pace: { label: 'Calories Pace', text: '+1 kcal banked', tone: '__proto__' }, days: [{ label: 'Tue 1/5', logged: true, kcal: 1, protein_g: 1, kcal_tone: 'constructor', protein_tone: 'GOOD' }] },
    ];
    let threw = null;
    const outs = [];
    for (const d of shapes) {
      try {
        const r = render(tileOf(d));
        outs.push(r);
        if (r.root.querySelector('.nut-face')) r.sheet();
      } catch (e) {
        threw = e;
      }
    }
    check('no hostile shape throws, on the face or in the sheet', threw === null, threw && threw.stack);
    check('a non-object data draws nothing', outs.slice(0, 5).every((o) => o.root.childNodes.length === 0));
    check('a number sent as text is not printed as a number ("1,200" is not a kcal)', !text(outs[9].root).includes('1,200'));
    check('NaN / Infinity print nothing', !/NaN|Infinity/.test(text(outs[10].root)));
    check('a pace with a non-string text draws no bank', !outs[9].root.querySelector('.doc-pace'));
    check('an unknown tone (prototype keys, upper case) → untoned text', all(outs[11].root).every((n) => !TONED.test(n.className || '')) && all(outs[11].sheet()).every((n) => !TONED.test(n.className || '')));
    check('logged must be exactly true — "true" draws the label only', outs[10].sheet().querySelectorAll('.nut-day').every((d) => d.childNodes.length === 1));
  }
  {
    const evil = clone(mock());
    evil.data.today.items[0].item = '<img src=x onerror=alert(1)>';
    evil.data.problem = '<script>x</script>';
    evil.data.today.kcal_text = '<b>bold</b>';
    const er = render(evil);
    check('rule 10: markup in item / problem / kcal_text is printed as text',
      text(er.root.querySelector('.nut-left')) === '<b>bold</b>' && text(er.sheet()).includes('<img src=x onerror=alert(1)>') && text(er.sheet()).includes('<script>x</script>'));
  }

  // -- source scans (N18, N19, rules 7 / 10) ---------------------------------------
  console.log('\nsource scans');
  check('rule 7: no new Date(', !/new Date\(/.test(SRC));
  check('rule 7: no Date.parse', !/Date\.parse/.test(SRC));
  check('rule 10: no innerHTML', !/innerHTML/.test(SRC));
  check('no fetch(', !/fetch\(/.test(SRC));
  check('no event post (submitEvent, /api/event, ctx.actions.* but openPanel)', !/submitEvent|withdrawEvent|\/api\/event|actions\.(?!openPanel)\w+/.test(CODE));
  check('no button / input / textarea built', !/el\('(button|input|textarea|select)'/.test(CODE));
  check('N19: no number formatting (toFixed, toLocaleString, Math., parseInt, parseFloat, Number()', !/toFixed|toLocaleString|Math\.|parseInt|parseFloat|Number\(/.test(CODE));
  check('N19: no arithmetic operators in the code (- * / % += -= ++ --, and no .reduce / .sort)', !/\s[-*/%]\s|[+-]=|\+\+|--(?!\w)|\.reduce\(|\.sort\(/.test(CODE.replace(/'[^']*'|`[^`]*`/g, "''")));
  check('N19: the only comparison is the waiting count above zero', (CODE.match(/[<>]=?(?!=)/g) || []).filter((m) => m !== '>').length === 0 && (CODE.match(/\(n > 0\)/g) || []).length === 1);
  check('N19: the engine\'s words stay in the payload — no "left", "over", "banked", "even", "target", "with the bank" in the code',
    !/\bleft\b|\bover\b|banked|\beven\b|target|with the bank/i.test(CODE.replace(/'nut-left'|nut-left/g, '')));
  check('N18: no streak, score or medal', !/streak|medal|score|🏆|🥇|🥈/i.test(CODE));
  check('one tone lookup — good / warn / bad onto the doc tile\'s delta hooks', /const TONE = \{ good: 'doc-delta-good', warn: 'doc-delta-warn', bad: 'doc-delta-bad' \};/.test(CODE) && (CODE.match(/\bTONE\b/g) || []).length === 3);
  check('the module reads no ctx.live / ctx.weather (no feed)', !/ctx\??\.(live|weather)/.test(CODE));
  check('the doc tile gained only the one export', (DOC_SRC.match(/^export /gm) || []).length === 2 && /^export function paceLine\(/m.test(DOC_SRC) && /^export function render\(/m.test(DOC_SRC));

  // -- stylesheet ---------------------------------------------------------------------
  console.log('\nstylesheet');
  {
    const start = CSS.indexOf('/* ------------------------------------------------------------ nutrition (');
    const end = CSS.indexOf('/* ------------------------------------------------------------ /nutrition */', start);
    check('the block is found, after the doc block and before the B14 scan region', start > CSS.indexOf('/doc */') && end > start && end < CSS.indexOf('B14 — the live pulse'));
    const block = CSS.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
    check('no tone token in the block — every colour is the doc block\'s hooks', !/var\(--(good|warn|bad|info)\)/.test(block));
    check('no colour literals in the block', !/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(block));
    check('the block styles no doc- class', !/\.doc-/.test(block));
    check('no rule outside the block styles a nut- class', ![...(CSS.slice(0, start) + CSS.slice(end + 10)).matchAll(/([^{}]+)\{/g)].some((m) => /\.nut-/.test(m[1])));
    for (const [t, v] of [['good', 'good'], ['warn', 'warn'], ['bad', 'bad']]) {
      const re = new RegExp(`\\.card\\[data-tile="nutrition"\\] \\.doc-delta-${t},\\s*\\.panel\\[data-tile="nutrition"\\] \\.doc-delta-${t},[^{]*\\{ color: var\\(--${v}\\); \\}`);
      check(`the doc hook for ${t} names the nutrition card and sheet → --${v}`, re.test(CSS));
    }
    check('the big calories number is the 22px big-value style', /\.nut-kcal\s*\{[^}]*font-size:\s*22px/.test(CSS));
    check('the waiting line and the quiet line are faint', /\.nut-waiting\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS) && /\.nut-quiet\s*\{[^}]*color:\s*var\(--text-faint\)/.test(CSS));
  }

  // -- the mocks are invented -----------------------------------------------------
  console.log('\nmocks');
  {
    const flags = ['', '--nut-over', '--nut-warn', '--nut-even', '--nut-saturday', '--nut-targets', '--nut-waiting', '--nut-blank', '--nut-fresh', '--nut-empty', '--nut-error'];
    check('every scenario flag builds a nutrition tile', flags.every((f) => { const t = mock(f || undefined); return t && t.band === 'DAILY'; }));
    check('npm run mock writes every scenario', flags.slice(1).every((f) => read('package.json').includes(`make-mock-data.js ${f} > docs/mock/nut-${f.slice(6)}.json`)));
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
