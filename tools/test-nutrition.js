#!/usr/bin/env node
/**
 * The Helm — nutrition ("🥗 Alfred — Nutrition"). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-nutrition.js
 *
 * Vault specs `Nutrition-Tile-Spec.md` (N1–N20 + Page rules 1–5) and
 * `Nutrition-Tile-Bars-Spec.md` (NB1–NB13, its Page rule 1 replacing the first). The rulings with teeth:
 *
 *   Bars 1  the face: last_day · the meters (each a row in the doc tile's
 *           grid, the Ship Status bar under it — track and clamp imported,
 *           never copied) · week.text and its strips · month_text · waiting.
 *   NB12    pct meets a number only inside the shared clamp; no emoji literal.
 *   Page 2  the sheet on a tap: today's items (`~` on a rough row), the seven
 *           days with their two toned grades, last_note, problem.
 *   Page 3  waiting > 0 → "1 note waiting"; status empty → one quiet line.
 *   Page 4  null / missing / hostile keys draw nothing and throw nothing.
 *   Page 5  directly after `doc` (28).
 *   N10     an unlogged day is its label only: never a zero, never a grade.
 *   NB9     no streak; NB10 nothing on the doc tile's score.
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

  // -- the shared bar and tone lookup ------------------------------------------
  console.log('\nthe bar is Ship Status\'s, the grid and tone the doc tile\'s (Bars Page rule 2)');
  const ship = await import('../docs/tiles/ship_status.js');
  const SHIP_SRC = read('docs', 'tiles', 'ship_status.js');
  check('ship_status exports meterTrack and barWidth; the module imports them', typeof ship.meterTrack === 'function' && typeof ship.barWidth === 'function'
    && /import \{ barWidth, meterTrack \} from '\.\/ship_status\.js';/.test(SRC));
  check('ship_status keeps one track builder and one clamp, used by its own meters too', (SHIP_SRC.match(/function meterTrack\(/g) || []).length === 1
    && (SHIP_SRC.match(/function barWidth\(/g) || []).length === 1 && (SHIP_SRC.match(/meterTrack\(/g) || []).length === 3);
  check('doc.js exports known (its tone lookup); the module imports it', typeof doc.known === 'function' && /import \{ known \} from '\.\/doc\.js';/.test(SRC));
  check('doc.js still has one RESULT lookup, and the module none of its own (not copied)', (DOC_SRC.match(/const RESULT =/g) || []).length === 1
    && !/const (TONE|RESULT)\b|function (known|barWidth|meterTrack)\(|ship-meter-track|Math\./.test(CODE));

  // -- the face ----------------------------------------------------------------
  console.log('\nthe face (Bars Page rule 1)');
  const normal = mock();
  const N = normal.data;
  const { root, opened, sheet } = render(normal);
  const face = root.querySelector('.nut-face');
  const meterEls = () => root.querySelectorAll('.nut-meter');
  check('one face, a role=button div (not a <button> — long-press still reaches the shell)',
    face && face.tagName === 'DIV' && face.getAttribute('role') === 'button' && face.getAttribute('tabindex') === '0');
  check('no <button>, <input>, <textarea> or <select> anywhere', ['button', 'input', 'textarea', 'select'].every((t) => root.querySelectorAll(t).length === 0));
  check('top to bottom: last_day · meters · week · month (waiting 0 → no waiting line)',
    face.childNodes.length === 4 && face.childNodes[0].classList.contains('nut-last-day') && face.childNodes[1].classList.contains('nut-meters')
      && face.childNodes[2].classList.contains('nut-week') && face.childNodes[3].classList.contains('nut-month') && !root.querySelector('.nut-waiting'));
  const ld = root.querySelector('.nut-last-day');
  check('last_day: label left, text right, verbatim, in the doc tile\'s top line', ld.classList.contains('doc-head') && text(ld.childNodes[0]) === N.last_day.label
    && text(ld.childNodes[1]) === N.last_day.text && N.last_day.text.includes('🏆'));
  check('three meters, in payload order', meterEls().length === 3 && N.meters.length === 3);
  check('each meter row is the doc grid: icon · label · value · side text, verbatim',
    meterEls().every((m, i) => {
      const r = m.querySelector('.doc-line');
      const x = N.meters[i];
      return r && r.childNodes.length === 4 && text(r.childNodes[0]) === x.icon && text(r.querySelector('.doc-label')) === x.label
        && text(r.querySelector('.doc-value')) === x.value_text && text(r.querySelector('.nut-meter-side')) === x.side_text;
    }));
  check('each bar is the Ship Status track, its width pct through the clamp',
    meterEls().every((m, i) => {
      const f = m.querySelector('.ship-meter-track') && m.querySelector('.ship-meter-fill');
      return f && f.getAttribute('style') === `width:${N.meters[i].pct.toFixed(2)}%`;
    }));
  check('the tone colours the bar only: good → ship-meter-good; no tone → the plain fill; the side text is never toned',
    meterEls()[0].querySelector('.ship-meter-fill').classList.contains('ship-meter-good') && meterEls()[1].querySelector('.ship-meter-fill').classList.contains('nut-fill-plain')
      && !meterEls()[1].querySelector('.ship-meter-fill').className.match(/ship-meter-(good|warn|bad)/) && all(face).every((n) => !TONED.test(n.className || '')));
  check('the old text lines are gone: no kcal_text, protein_text or pace line on the face',
    !text(root).includes(N.today.kcal_text) && !text(root).includes(N.today.protein_text) && !root.querySelector('.doc-pace') && !text(root).includes(N.pace.text));
  const wk = root.querySelector('.nut-week');
  check('week.text, then one strip per row — the engine\'s icon and lights — week_label the tooltip',
    text(wk.querySelector('.nut-week-text')) === N.week.text && wk.getAttribute('title') === N.week.week_label
      && wk.querySelectorAll('.nut-strip').every((st, i) => text(st.querySelector('.nut-strip-icon')) === N.week.rows[i].icon && text(st.querySelector('.nut-strip-lights')) === N.week.rows[i].lights)
      && wk.querySelectorAll('.nut-strip').length === 2);
  check('month_text verbatim', text(root.querySelector('.nut-month')) === N.month_text);
  check('no item names on the face', N.today.items.every((it) => !text(root).includes(it.item)));
  check('opened nothing before the tap', opened.length === 0);

  {
    const OV = mock('--nut-over').data;
    const o = render(mock('--nut-over'));
    const fills = o.root.querySelectorAll('.ship-meter-fill');
    check('over the ceiling: an empty red tank, the engine\'s "over", a bad bank with no side text',
      fills[0].getAttribute('style') === 'width:0.00%' && fills[0].classList.contains('ship-meter-bad') && text(o.root.querySelectorAll('.nut-meter-side')[0]) === OV.meters[0].side_text
        && fills[2].classList.contains('ship-meter-bad') && o.root.querySelectorAll('.nut-meter')[2].querySelectorAll('.nut-meter-side').length === 0);
    check('target met: a full good protein bar and the engine\'s 🎯 words', fills[1].getAttribute('style') === 'width:100.00%' && fills[1].classList.contains('ship-meter-good')
      && text(o.root.querySelectorAll('.nut-meter-side')[1]) === OV.meters[1].side_text);
    const w = render(mock('--nut-warn'));
    check('a bank a little over: the warn fill', w.root.querySelectorAll('.ship-meter-fill')[2].classList.contains('ship-meter-warn'));
    const e = render(mock('--nut-even'));
    check('even: the engine\'s word, an empty good bar', text(e.root.querySelectorAll('.doc-value')[2]) === 'even' && e.root.querySelectorAll('.ship-meter-fill')[2].getAttribute('style') === 'width:0.00%');
    const s = render(mock('--nut-saturday'));
    check('no bank meter sent (Saturday): two meters, and no week line', s.root.querySelectorAll('.nut-meter').length === 2 && !s.root.querySelector('.nut-week'));
    const T = mock('--nut-targets');
    const t = render(T);
    check('targets unreadable: two rows with their values, no side text, no bar, no mark, week or month',
      t.root.querySelectorAll('.nut-meter').length === 2 && t.root.querySelectorAll('.ship-meter-track').length === 0 && t.root.querySelectorAll('.nut-meter-side').length === 0
        && text(t.root.querySelectorAll('.doc-value')[0]) === T.data.meters[0].value_text && !t.root.querySelector('.nut-last-day') && !t.root.querySelector('.nut-week') && !t.root.querySelector('.nut-month'));
    check('  …and the problem is in the sheet, not on the face', !t.root.querySelector('.nut-problem') && text(t.sheet().querySelector('.nut-problem')) === T.data.problem);
    const B = mock('--nut-blank');
    const bl = render(B);
    check('a week with a blank day: the engine\'s ⚪ printed as sent, the tally as sent, no last_day',
      text(bl.root.querySelector('.nut-strip-lights')) === B.data.week.rows[0].lights && B.data.week.rows[0].lights.includes('⚪')
        && text(bl.root.querySelector('.nut-week-text')) === B.data.week.text && !bl.root.querySelector('.nut-last-day'));
    const f = render(mock('--nut-fresh'));
    check('nothing eaten yet: a full tank and an empty protein bar, as sent', f.root.querySelectorAll('.ship-meter-fill')[0].getAttribute('style') === 'width:100.00%'
      && f.root.querySelectorAll('.ship-meter-fill')[1].getAttribute('style') === 'width:0.00%');
    const nul = clone(normal);
    nul.data.meters[1].pct = null;
    const n1 = render(nul);
    check('pct null: the row and no bar', n1.root.querySelectorAll('.nut-meter')[1].querySelectorAll('.ship-meter-track').length === 0
      && text(n1.root.querySelectorAll('.nut-meter')[1].querySelector('.doc-value')) === N.meters[1].value_text && n1.root.querySelectorAll('.ship-meter-track').length === 2);
    const odd = clone(normal);
    odd.data.meters[0].pct = 250;
    odd.data.meters[1].pct = -40;
    odd.data.meters[2].tone = 'mauve';
    const o2 = render(odd);
    const f2 = o2.root.querySelectorAll('.ship-meter-fill');
    check('an out-of-range pct is held by the clamp; an unknown tone is the plain fill', f2[0].getAttribute('style') === 'width:100.00%' && f2[1].getAttribute('style') === 'width:0.00%'
      && f2[2].classList.contains('nut-fill-plain') && !/ship-meter-mauve/.test(f2[2].className));
    const nw = clone(normal);
    nw.data.week = null;
    nw.data.month_text = null;
    nw.data.last_day = null;
    const n2 = render(nw);
    check('no week, no month, no last_day: the meters alone', !n2.root.querySelector('.nut-week') && !n2.root.querySelector('.nut-month') && !n2.root.querySelector('.nut-last-day')
      && n2.root.querySelector('.nut-face').childNodes.length === 1);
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
    check('a logged day carries its medal beside its two grades, verbatim; others none',
      days.every((d, i) => {
        const x = N.days[i];
        const m = d.querySelector('.nut-day-medal');
        return x.logged && x.medal ? text(m) === x.medal && d.childNodes[3] === m : !m;
      }) && N.days.some((x) => x.medal));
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
      { status: 'ok', today: { kcal: 10 }, pace: { label: 'Calories Pace', text: '+1 kcal banked', tone: '__proto__' }, days: [{ label: 'Tue 1/5', logged: true, kcal: 1, protein_g: 1, kcal_tone: 'constructor', protein_tone: 'GOOD', medal: 7 }] },
      { status: 'ok', meters: 'x', week: [], last_day: 'x', month_text: 4 },
      { status: 'ok', meters: [null, 3, 'x', [], {}, { label: 9, value_text: {} }, { label: 'Calories', value_text: '1 kcal', pct: '50', tone: '__proto__' }, { label: 'Protein', value_text: '1 g', pct: NaN, tone: 'constructor' }],
        week: { text: 7, week_label: 3, rows: [null, 'x', { icon: 4, lights: 5 }, { lights: ['🟢'] }] }, last_day: { label: 3, text: [] }, month_text: {} },
      { status: 'ok', meters: [{ label: 'Bank', value_text: 'even', pct: Infinity, tone: 'hasOwnProperty' }], week: { rows: 'x' }, last_day: { label: 'Mon 1/4' } },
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
    check('the old pace line is never drawn on the face', outs.every((o) => !o.root.querySelector('.doc-pace')));
    check('hostile meters, week, last_day and month_text draw nothing', !outs[12].root.querySelector('.nut-meter') && !outs[12].root.querySelector('.nut-week')
      && !outs[12].root.querySelector('.nut-last-day') && !outs[12].root.querySelector('.nut-month'));
    check('  …a non-object meter is skipped; a meter with no label and no value is skipped', outs[13].root.querySelectorAll('.nut-meter').length === 2
      && !outs[13].root.querySelector('.nut-week') && !outs[13].root.querySelector('.nut-last-day') && !outs[13].root.querySelector('.nut-month'));
    check('  …a pct sent as text is no bar; NaN is clamped to 0; prototype keys are the plain fill', outs[13].root.querySelectorAll('.nut-meter')[0].querySelectorAll('.ship-meter-track').length === 0
      && outs[13].root.querySelectorAll('.ship-meter-fill').length === 1 && outs[13].root.querySelector('.ship-meter-fill').getAttribute('style') === 'width:0.00%'
      && outs[13].root.querySelector('.ship-meter-fill').classList.contains('nut-fill-plain'));
    check('  …Infinity is not finite, so the clamp draws 0; an inherited key is no tone; a last_day with only a label draws its label',
      outs[14].root.querySelector('.ship-meter-fill').getAttribute('style') === 'width:0.00%' && outs[14].root.querySelector('.ship-meter-fill').classList.contains('nut-fill-plain')
        && text(outs[14].root.querySelector('.nut-last-day')) === 'Mon 1/4' && !outs[14].root.querySelector('.nut-week'));
    check('a medal that is not text draws nothing', !outs[11].sheet().querySelector('.nut-day-medal'));
    check('an unknown tone (prototype keys, upper case) → untoned text', all(outs[11].root).every((n) => !TONED.test(n.className || '')) && all(outs[11].sheet()).every((n) => !TONED.test(n.className || '')));
    check('logged must be exactly true — "true" draws the label only', outs[10].sheet().querySelectorAll('.nut-day').every((d) => d.childNodes.length === 1));
  }
  {
    const evil = clone(mock());
    evil.data.today.items[0].item = '<img src=x onerror=alert(1)>';
    evil.data.problem = '<script>x</script>';
    evil.data.meters[0].value_text = '<b>bold</b>';
    evil.data.week.rows[0].lights = '<i>x</i>';
    const er = render(evil);
    check('rule 10: markup in item / problem / a meter / a strip is printed as text',
      text(er.root.querySelector('.doc-value')) === '<b>bold</b>' && text(er.root.querySelector('.nut-strip-lights')) === '<i>x</i>' && !er.root.querySelector('b')
        && text(er.sheet()).includes('<img src=x onerror=alert(1)>') && text(er.sheet()).includes('<script>x</script>'));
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
  check('NB9: no streak, no run of days', !/streak|in a row|consecutive/i.test(CODE));
  check('NB12: no emoji literal in the module but the title', !/\p{Extended_Pictographic}/u.test(CODE.replace(/const TITLE = '[^']*';/, '')));
  check('NB12: pct meets a number only in the shared clamp — read once, typeof-checked, handed to barWidth', (CODE.match(/\.pct\b/g) || []).length === 2
    && /typeof m\.pct === 'number' \? meterTrack\(barWidth\(m\.pct\)/.test(CODE));
  check('a tone reaches a class only through known()', (CODE.match(/known\(/g) || []).length === 2 && !/ship-meter-\$\{(?!k\})/.test(CODE));
  check('the module reads no ctx.live / ctx.weather (no feed)', !/ctx\??\.(live|weather)/.test(CODE));
  check('NB10: the doc tile exports its tone lookup and render, nothing else', (DOC_SRC.match(/^export /gm) || []).length === 2 && /^export function known\(/m.test(DOC_SRC) && /^export function render\(/m.test(DOC_SRC));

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
    check('the plain fill is a text token, not a tone', /\.nut-fill-plain\s*\{\s*background:\s*var\(--text-dim\);\s*\}/.test(block));
    check('the retired face classes are gone from the stylesheet', !/\.nut-(kcal|left|protein|bank|afford)\b/.test(CSS));
    check('no radius or colour literal for the bars — they are the Ship Status track', !/border-radius:\s*\d/.test(block) && !/\.ship-meter/.test(block));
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
