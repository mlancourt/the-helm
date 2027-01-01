#!/usr/bin/env node
/**
 * The Helm — Wren tile tests (vault spec `Wren-Tile-Spec.md` v1.2, WT1–WT19).
 * Node, zero deps, no browser.
 *
 *   node tools/test-wren.js
 *
 * The `yeoman` tile is Wren's face now. Driven the way a thumb would: render
 * the card, open the sheet, tap a tab, answer a question, talk to her — and
 * read what the actions were handed and what landed in the DOM. The Draft
 * face is the Yeoman's sheet and is held by tools/test-yeoman.js; this file
 * holds everything she added on top of it:
 *
 *   WT2  the face: opening, ≤ 3 attention lines, more ▸, a badge that counts
 *        OPEN QUESTIONS and nothing else; no brief → one muted line
 *   WT18 three faces off the engine's flags — current, carried, silent — and
 *        the two no-brief lines; the silent card greys through `greys`
 *   WT19 no age composed: the labels are the engine's, verbatim
 *   WT10 the two event shapes, pending + the undo valve, and "Send as note"
 *        filing Matt's words, never hers
 *   WT9  Talk asks the brain as persona "wren" and the chip says which brain
 *        answered — the ask tile's own states
 *   rule 10  bold is built from split text; the module has no HTML sink
 *   WT5  `?tile=yeoman` opens the sheet once and leaves the URL clean
 *   WT4  the Worker's closed event list takes exactly the two new shapes
 */

const fs = require('node:fs');
const path = require('node:path');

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

const { El } = require('./dom-shim.js'); // installs global.document

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const SRC = read('docs', 'tiles', 'yeoman.js');
const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '').replace(/[ \t]+\/\/ .*$/gm, '');
const APP = read('docs', 'app.js');
const SW = read('docs', 'sw.js');
const CONFIG = read('docs', 'config.js');
const CSS_TOP = read('docs', 'style.css').replace(/\/\*[\s\S]*?\*\//g, '');

const nav = { onLine: true, clipboard: null };
Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  get: () => ({ getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }),
  configurable: true,
});
const opened = [];
globalThis.window = { open: (u, t) => opened.push([u, t]) };

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
const tap = (node) => node.listeners.click[0]({ stopPropagation() {} });
const byText = (root, tag, text) => root.querySelectorAll(tag).find((n) => n.textContent === text);
const one = (root, cls) => root.querySelector(cls);
const visible = (n) => !!n && !n.classList.contains('hidden');

// -------------------------------------------------------------- fixtures

const BRIEF = {
  path: '06-AI-Stack/Wren/Briefs/2026-10/2026-10-27 0449 - Brief.md',
  date: '2026-10-27',
  generated_at: '2026-10-27T09:52:10Z',
  title: 'Comms — Mon 10/27, 4:52 CDT',
  opening: 'Quiet-ish morning. **Two things** worth a minute.',
  attention: ['**Pat (Acme) — fishing for a discount.** Hold price.', '**Second** line.', 'Third line.', 'FOURTH LINE only in the sheet.'],
  people: ['**Aunt Example** — jokes.'],
  record: ['Parts shipped.'],
  question_lines: ['Weekends?'],
  extra: [{ title: 'For the crew', lines: ['**MC → the Architect** — invented.\n> paste block'] }],
  when_label: 'Mon 4:52 AM',
  carried: false,
};
const PASS = { last_at: '2026-10-27T09:52:10Z', last_label: 'Mon 4:52 AM', silent: false };
const QUESTIONS = [
  { qid: '3fa1c92b0e', date: '2026-10-25', text: 'Weekends: one morning sweep, or leave them quiet? (re: cadence)' },
  { qid: '0ddfa170fc', date: '2026-10-26', text: 'Aunt Example — a nudge, or leave her to you? (re: Aunt Example)' },
];
const tileOf = (data, extra = {}) => ({ band: 'DAILY', status: 'ok', error: null, updated_at: '2026-10-27T10:00:00Z', data, ...extra });

function harness({ ask, pending = [], submit, withdraw } = {}) {
  const calls = { submit: [], withdraw: [], ask: [] };
  let n = 0;
  const panel = { title: null, body: null };
  const readout = new El('span'); // the card head's slot (HS14)
  const ctx = {
    id: 'yeoman',
    title: 'Comms',
    readout,
    pending,
    actions: {
      openPanel(title, build) {
        panel.title = title;
        panel.body = new El('div');
        build(panel.body);
      },
      async submitEvent(ev, opts) {
        calls.submit.push([JSON.parse(JSON.stringify(ev)), opts]);
        if (submit) return submit(ev);
        n++;
        return { id: `2026-10-27T10:00:0${n}.000Z:evt00${n}`, ts: '2026-10-27T10:00:00Z', actor: 'Matt', ...ev };
      },
      async withdrawEvent(id, opts) {
        calls.withdraw.push([id, opts]);
        if (withdraw) return withdraw(id);
      },
      async ask(payload) {
        calls.ask.push(JSON.parse(JSON.stringify(payload)));
        return ask ? ask(payload, calls.ask.length) : { answer: `reply ${calls.ask.length}`, mode: 'vault', usd: 0.01, files_read: [] };
      },
      async draft() {
        return { read: null, assumed: null, subject: null, draft: 'x', blanks: [], usd: 0, mode: 'draft' };
      },
    },
  };
  return { ctx, calls, panel, readout, face: new El('div') };
}

const tabBtn = (s, label) => s.querySelectorAll('.wren-tab').find((b) => b.textContent === label);
const pane = (s, key) => one(s, `.wren-pane-${key}`);

(async () => {
  console.log('The Helm — Wren tile tests\n');
  const Y = await import('../docs/tiles/yeoman.js');
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  const { askBrainFirst } = await import('../docs/lib/brain.js');
  const { FAILURES, failureOf } = await import('../docs/tiles/ask.js');

  // -- registry ------------------------------------------------------------
  console.log('registry (WT1)');
  {
    const e = REGISTRY.yeoman;
    check('the id stays yeoman, titled Comms (CM1)', e?.title === 'Comms');
    check('band ASK, position 7 — straight under Hunter (HS1)', e?.band === 'ASK' && e?.position === 7);
    check('same module', e?.module === './tiles/yeoman.js');
    check('no tile id "wren" was added', !('wren' in REGISTRY));
  }

  // -- face, with a brief ----------------------------------------------------
  console.log('\nthe face, with a brief (WT2)');
  {
    const h = harness();
    Y.render(h.face, tileOf({ brief: BRIEF, questions: QUESTIONS }), h.ctx);
    const opening = one(h.face, '.wren-opening');
    check('the opening line', opening?.textContent === 'Quiet-ish morning. Two things worth a minute.', opening?.textContent);
    check('its bold is a <strong>, not asterisks', opening.querySelectorAll('strong').map((n) => n.textContent).join('|') === 'Two things');
    const attn = h.face.querySelectorAll('.wren-attn').flatMap((u) => u.querySelectorAll('li'));
    check('three attention lines, not four', attn.length === 3, String(attn.length));
    check('in payload order', attn.map((li) => li.textContent).join('|') === 'Pat (Acme) — fishing for a discount. Hold price.|Second line.|Third line.');
    check('the fourth is not on the face', !/FOURTH LINE/.test(h.face.textContent));
    check('a "more ▸" affordance', one(h.face, '.wren-more')?.textContent === 'more ▸');
    const badge = one(h.face, '.wren-badge');
    check('the badge counts open questions (2), not attention lines (4)', badge?.textContent === '2 questions', badge?.textContent);
    check('nothing on the face counts anything else', !/\b4\b/.test(h.face.textContent));
    const buttons = h.face.querySelectorAll('.yeo-face-btn').map((b) => b.textContent);
    check('Talk / Draft still on the face', buttons.join('|') === 'Talk|Draft', buttons.join('|'));
    check('not greyed when current', Y.greys(tileOf({ brief: BRIEF, questions: QUESTIONS, pass: PASS })) === false);

    const one1 = harness();
    Y.render(one1.face, tileOf({ brief: BRIEF, questions: QUESTIONS.slice(0, 1) }), one1.ctx);
    check('one question reads "1 question"', one(one1.face, '.wren-badge')?.textContent === '1 question');
    const none = harness();
    Y.render(none.face, tileOf({ brief: BRIEF, questions: [] }), none.ctx);
    check('no open questions → no badge, never a zero', !one(none.face, '.wren-badge'));
    const junk = harness();
    Y.render(junk.face, tileOf({ brief: BRIEF, questions: [null, 'x', { qid: 7 }, { qid: 'abc', text: '  ' }, QUESTIONS[0]] }), junk.ctx);
    check('only well-formed questions count', one(junk.face, '.wren-badge')?.textContent === '1 question');

    tap(one(h.face, '.wren-more'));
    check('more ▸ opens the sheet on the Brief tab', h.panel.title === 'Comms' && tabBtn(h.panel.body, 'Brief')?.getAttribute('aria-selected') === 'true');
    const q = harness();
    Y.render(q.face, tileOf({ brief: BRIEF, questions: QUESTIONS }), q.ctx);
    tap(one(q.face, '.wren-badge'));
    check('the badge opens the Questions tab', tabBtn(q.panel.body, 'Questions')?.getAttribute('aria-selected') === 'true');
  }

  // -- face, without a brief -----------------------------------------------------
  console.log('\nno brief (WT18)');
  {
    for (const [label, t] of [['tile undefined', undefined], ['tile null', null], ['brief null, no pass', tileOf({ brief: null, questions: [] })], ['brief null, pass never ran', tileOf({ brief: null, questions: [], pass: { last_at: null, last_label: null, silent: true } })], ['data junk', tileOf('nope')]]) {
      const h = harness();
      let threw = null;
      try {
        Y.render(h.face, t, h.ctx);
      } catch (e) {
        threw = e;
      }
      check(`${label}: renders, no throw`, !threw, threw && threw.message);
      check(`${label}: one muted line "No brief yet."`, h.face.querySelectorAll('.yeo-line').map((n) => n.textContent).join('|') === 'No brief yet.');
      check(`${label}: Talk + Draft offered`, h.face.querySelectorAll('button').map((b) => b.textContent).join('|') === 'Talk|Draft');
    }
    const quiet = harness();
    Y.render(quiet.face, tileOf({ brief: null, questions: [], pass: { last_at: '2026-11-01T10:39:00Z', last_label: 'Sun 4:39 AM', silent: false } }), quiet.ctx);
    check('brief null + a pass → "Nothing new", and the head says when', quiet.face.querySelectorAll('.yeo-line').map((n) => n.textContent).join('|') === 'Nothing new' && quiet.readout.textContent === 'LAST SWEEP · Sun 4:39 AM', quiet.readout.textContent);
    check('and no amber, no grey', !one(quiet.readout, '.wren-silent-line') && Y.greys(tileOf({ brief: null, pass: { last_label: 'Sun 4:39 AM', silent: false } })) === false);
    const qOnly = harness();
    Y.render(qOnly.face, tileOf({ brief: null, questions: QUESTIONS }), qOnly.ctx);
    check('no brief but open questions → the badge still shows', one(qOnly.face, '.wren-badge')?.textContent === '2 questions');
  }

  // -- the three faces (WT18) ----------------------------------------------------------
  console.log('\ncurrent · carried · silent — chosen by the flags (WT18)');
  {
    const cur = harness();
    Y.render(cur.face, tileOf({ brief: BRIEF, questions: [], pass: PASS }), cur.ctx);
    check('current: the opening leads', cur.face.querySelectorAll('p')[0]?.classList.contains('wren-opening'));
    check('current: no carried line, no chips, no amber', !one(cur.face, '.wren-carried-line') && !one(cur.face, '.wren-chip') && !one(cur.readout, '.wren-silent-line'));
    check('current: the head reads LAST SWEEP and the pass label (HS14)', cur.readout.textContent === `LAST SWEEP · ${PASS.last_label}` && cur.readout.querySelectorAll('.readout').length === 1, cur.readout.textContent);
    const noPass = harness();
    Y.render(noPass.face, tileOf({ brief: BRIEF, questions: [] }), noPass.ctx);
    check('no pass on record: nothing in the head', noPass.readout.textContent === '' && noPass.readout.childNodes.length === 0);

    const CARRIED = { ...BRIEF, when_label: 'Fri 2:30 PM', carried: true };
    const LATER = { last_at: '2026-11-01T10:39:00Z', last_label: 'Sun 4:39 AM', silent: false };
    const ca = harness();
    Y.render(ca.face, tileOf({ brief: CARRIED, questions: QUESTIONS, pass: LATER }), ca.ctx);
    check('carried: the opening leaves the face', !one(ca.face, '.wren-opening') && !/Quiet-ish morning/.test(ca.face.textContent));
    const lead = one(ca.face, '.wren-carried-line');
    check('carried: the lead line, verbatim labels', lead?.textContent === 'Nothing new since Fri 2:30 PM', lead?.textContent);
    check('carried: the pass label is printed once, in the head', ca.readout.textContent === 'LAST SWEEP · Sun 4:39 AM' && !/4:39/.test(ca.face.textContent));
    check('carried: it leads the brief', one(ca.face, '.wren-face')?.childNodes[0] === lead);
    const lis = ca.face.querySelectorAll('.wren-attn').flatMap((u) => u.querySelectorAll('li'));
    check('carried: still three attention lines', lis.length === 3, String(lis.length));
    check('carried: each wears a chip = the first word of when_label', lis.every((li) => li.querySelector('.wren-chip')?.textContent === 'Fri'));
    check('carried: the chip leads the line, the line stays whole', lis[0].childNodes[0]?.classList.contains('wren-chip') && lis[0].textContent === 'FriPat (Acme) — fishing for a discount. Hold price.');
    check('carried: bold survives inside a chipped line', lis[0].querySelectorAll('strong').map((n) => n.textContent).join('|') === 'Pat (Acme) — fishing for a discount.');
    check('carried: no amber, no grey', !one(ca.readout, '.wren-silent-line') && Y.greys(tileOf({ brief: CARRIED, pass: LATER })) === false);
    check('carried: badge + Talk/Draft untouched', one(ca.face, '.wren-badge')?.textContent === '2 questions' && ca.face.querySelectorAll('.yeo-face-btn').map((b) => b.textContent).join('|') === 'Talk|Draft');
    const old = harness();
    Y.render(old.face, tileOf({ brief: { ...CARRIED, when_label: 'Oct 30, 4:39 AM' }, questions: [], pass: LATER }), old.ctx);
    check('carried, older than six days: the chip is the month, as given', old.face.querySelectorAll('.wren-chip').every((c) => c.textContent === 'Oct'));
    tap(one(ca.face, '.wren-more'));
    const bp = pane(ca.panel.body, 'brief');
    check('carried: the Brief tab still shows the opening', one(bp, '.wren-opening')?.textContent === 'Quiet-ish morning. Two things worth a minute.');
    check('carried: the Brief tab carries no chip and no lead line', !one(bp, '.wren-chip') && !one(bp, '.wren-carried-line'));

    const SILENT = { last_at: '2026-10-30T19:30:00Z', last_label: 'Fri 2:30 PM', silent: true };
    for (const [label, brief] of [['current brief', BRIEF], ['carried brief', CARRIED], ['no brief', null]]) {
      const si = harness();
      const t = tileOf({ brief, questions: [], pass: SILENT });
      Y.render(si.face, t, si.ctx);
      const amber = one(si.readout, '.wren-silent-line');
      check(`silent, ${label}: the amber line is the head's readout, in place of LAST SWEEP`, amber?.textContent === 'The comms sweep hasn’t checked in since Fri 2:30 PM' && si.readout.textContent === amber.textContent, si.readout.textContent);
      check(`silent, ${label}: the pass label is not printed again on the face`, !/Fri 2:30 PM/.test(brief && brief.when_label === 'Fri 2:30 PM' ? '' : si.face.textContent));
      check(`silent, ${label}: the card greys`, Y.greys(t) === true);
      check(`silent, ${label}: no opening on the face`, !one(si.face, '.wren-opening'));
      if (!brief) check('silent, no brief: the amber line alone, no muted line', !one(si.face, '.yeo-line'));
    }
    const siCur = harness();
    Y.render(siCur.face, tileOf({ brief: BRIEF, questions: [], pass: SILENT }), siCur.ctx);
    check('silent: a current-flagged brief still renders as carried', one(siCur.face, '.wren-carried-line')?.textContent === 'Nothing new since Mon 4:52 AM' && one(siCur.face, '.wren-chip')?.textContent === 'Mon');

    check('greys is exactly true or false — a truthy silent is not silent', Y.greys(tileOf({ brief: null, pass: { silent: 'yes' } })) === false && Y.greys(undefined) === false && Y.greys(tileOf('junk')) === false);

    check('stylesheet: the amber line is the warn tone, no new colour', /\.wren-silent-line\s*\{[^}]*color:\s*var\(--warn\)/.test(CSS_TOP) && !/\.wren-(silent-line|carried-line|chip)\s*\{[^}]*#[0-9a-f]{3,8}/i.test(CSS_TOP));
    check('stylesheet: the chip and the carried line carry no tone', !/\.wren-(carried-line|chip)\s*\{[^}]*var\(--(warn|bad|good|wren)\)/.test(CSS_TOP));
    check('shell: tileCard greys a card whose module says greys(tile) === true', /if \(moduleNs\.get\(id\)\?\.greys\?\.\(tile\) === true\) card\.classList\.add\('card-degraded'\);/.test(APP));
    check('shell: the status pill stays the status\u2019s own', /degraded \? pill\(status/.test(APP));
  }

  // -- WT19 + the retired field ---------------------------------------------------
  console.log('\nno age, no "still", no stale (WT19)');
  {
    check('source scan: `stale` is gone from the module', !/stale/i.test(SRC));
    check('source scan: rule 7 — no new Date / Date.parse / Date.now', !/new Date\b|Date\.(parse|now)|performance\.now/.test(CODE));
    check('source scan: no composed age copy — no "day ", "still", "ago"', !/day |\bstill\b|\bago\b/i.test(CODE.replace(/'Talk'|'Draft'/g, '')));
    check('source scan: the face reads carried / silent, nothing else of time', !/generated_at|last_at/.test(CODE));
  }

  // -- the sheet + the Brief tab -------------------------------------------------
  console.log('\nthe sheet: four faces, Brief in full');
  {
    const h = harness();
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS }), h.ctx);
    const s = h.panel.body;
    check('tabs Brief · Questions · Talk · Draft', s.querySelectorAll('.wren-tab').map((b) => b.textContent).join('|') === 'Brief|Questions|Talk|Draft');
    check('Brief is the default', visible(pane(s, 'brief')) && !visible(pane(s, 'draft')));
    check('the Draft face is not built until it is opened', !one(s, '.yeo-sheet'));
    const heads = pane(s, 'brief').querySelectorAll('.wren-head').map((n) => n.textContent);
    check('sections headed as the spec names them, plus an extra', heads.join('|') === 'Worth your attention|People|For the record|A question for you|For the crew', heads.join('|'));
    check('all four attention lines in the sheet', /FOURTH LINE only in the sheet\./.test(pane(s, 'brief').textContent));
    check('the title and the source path, verbatim', one(s, '.wren-title')?.textContent === BRIEF.title && one(s, '.wren-source')?.textContent === BRIEF.path);
    const crew = pane(s, 'brief').querySelectorAll('li').find((li) => /MC →/.test(li.textContent));
    check('a multi-line crew item keeps its newline as text', crew?.textContent === 'MC → the Architect — invented.\n> paste block');
    check('no "**" reaches the DOM', !/\*\*/.test(s.textContent));

    const empty = harness();
    Y.openSheet(tileOf({ brief: { ...BRIEF, people: [], record: [], extra: [] }, questions: [] }), empty.ctx);
    check('an empty section is not drawn', !pane(empty.panel.body, 'brief').querySelectorAll('.wren-head').some((n) => n.textContent === 'People'));

    tap(tabBtn(s, 'Draft'));
    check('Draft builds the Yeoman sheet under its tab', visible(pane(s, 'draft')) && !!one(pane(s, 'draft'), '.yeo-sheet') && !visible(pane(s, 'brief')));
    check('…which opens in Reply, as it always has', one(pane(s, 'draft'), '.yeo-seg-btn')?.getAttribute('aria-pressed') === 'true');
    tap(tabBtn(s, 'Brief'));
    tap(tabBtn(s, 'Draft'));
    check('switching back does not build it twice', pane(s, 'draft').querySelectorAll('.yeo-sheet').length === 1);
  }

  // -- bold via split text -----------------------------------------------------
  console.log('\nbold is split text (rule 10)');
  {
    const n = Y.rich('p', 'x', 'a **b** c **d**');
    check('two strongs', n.querySelectorAll('strong').map((s) => s.textContent).join('|') === 'b|d');
    check('the text reads clean', n.textContent === 'a b c d');
    const u = Y.rich('p', 'x', 'open **never closed');
    check('an unclosed marker stays literal', u.textContent === 'open **never closed' && u.querySelectorAll('strong').length === 0);
    const html = Y.rich('p', 'x', '**<img src=x onerror=alert(1)>**');
    check('markup inside bold is text, not an element', html.querySelectorAll('strong')[0]?.textContent === '<img src=x onerror=alert(1)>' && html.querySelectorAll('img').length === 0);
    check('source scan: no innerHTML / outerHTML / insertAdjacentHTML in the module', !/innerHTML|outerHTML|insertAdjacentHTML/.test(SRC));
    check('source scan: bold is split on the marker and built with createTextNode', /\.split\('\*\*'\)/.test(CODE) && /document\.createTextNode\(/.test(CODE));
    check('source scan: rule 7 — no clock in the module', !/new Date\(|Date\.(parse|now)/.test(CODE));
    check('source scan: the module fetches nothing itself', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon/.test(CODE));
  }

  // -- H2-45: what was just filed, in a sheet opened again ---------------------
  console.log('\na sheet reopened after a quiet send (H2-45)');
  {
    // tileCard and openFromQuery are app.js, so their ctx's `pending` is read off the source as it ships.
    const pend = [...APP.matchAll(/snapshot: state\.snapshot, ((?:get )?pending[^,]*(?:\{[^}]*\})?), actions: tileActions\(id\)/g)].map((m) => m[1]);
    check('both contexts the shell builds were found', pend.length === 2, pend.join(' | '));
    for (const src of pend) {
      const state = { pending: [] };
      const h = harness({ submit: (ev) => { const s = { id: 'evt1', actor: 'Matt', ...ev }; state.pending = [...state.pending, s]; return s; } });
      const live = Object.defineProperties({ id: 'yeoman', title: 'Comms', actions: h.ctx.actions, readout: h.readout }, Object.getOwnPropertyDescriptors(new Function('state', `return { ${src} };`)(state)));
      const t = tileOf({ brief: BRIEF, questions: QUESTIONS });
      Y.openSheet(t, live, 'questions');
      const row = pane(h.panel.body, 'questions').querySelectorAll('.wren-q')[0];
      tap(one(row, '.wren-tap'));
      one(row, '.wren-answer').value = 'An invented answer.';
      tap(one(row, '.wren-send'));
      await flush();
      Y.openSheet(t, live, 'questions');
      const again = pane(h.panel.body, 'questions').querySelectorAll('.wren-q')[0];
      check('opened again, the question shows the answer pending and no empty box', !!one(again, '.wren-pending') && one(again, '.wren-said').textContent === 'An invented answer.' && !one(again, '.wren-answer'));
    }
  }

  // -- Questions ----------------------------------------------------------------
  console.log('\nQuestions: answer, pending, undo (WT10, rule 5)');
  {
    const h = harness();
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS }), h.ctx, 'questions');
    const p = pane(h.panel.body, 'questions');
    const rows = p.querySelectorAll('.wren-q');
    check('one row per open question', rows.length === 2);
    check('each with its date and text, verbatim', one(rows[0], '.wren-q-date')?.textContent === '2026-10-25' && one(rows[0], '.wren-q-text')?.textContent === QUESTIONS[0].text);
    check('the answer box waits for a tap', !visible(one(rows[0], '.wren-answer')) && !visible(one(rows[0], '.wren-send')));
    tap(one(rows[0], '.wren-tap'));
    check('tap → a textarea and Send', visible(one(rows[0], '.wren-answer')) && visible(one(rows[0], '.wren-send')));
    check('the box is capped at 2,000', one(rows[0], '.wren-answer').getAttribute('maxlength') === '2000');

    tap(one(rows[0], '.wren-send'));
    await flush();
    check('an empty answer sends nothing', h.calls.submit.length === 0);

    one(rows[0], '.wren-answer').value = '  Leave weekends quiet.  ';
    tap(one(rows[0], '.wren-send'));
    await flush();
    const [ev, opts] = h.calls.submit[0] || [];
    check('Send files exactly one event', h.calls.submit.length === 1);
    check('wren_answer {qid, question, answer} — the spec shape, trimmed',
      JSON.stringify(ev) === JSON.stringify({ type: 'wren_answer', payload: { qid: '3fa1c92b0e', question: QUESTIONS[0].text, answer: 'Leave weekends quiet.' } }), JSON.stringify(ev));
    check('filed quietly, so the sheet stays open', opts && opts.quiet === true);
    const row0 = p.querySelectorAll('.wren-q')[0];
    check('the question now wears the pending badge', row0.querySelectorAll('.pill').some((n) => n.textContent === 'pending' && n.classList.contains('pill-pending')));
    check('with what Matt said, as text', one(row0, '.wren-said')?.textContent === 'Leave weekends quiet.');
    check('and never as answered', !/answered|applied|done/i.test(row0.textContent));
    check('the other question is untouched', !p.querySelectorAll('.wren-q')[1].querySelectorAll('.pill').length);

    tap(one(row0, '.wren-undo'));
    await flush();
    check('undo withdraws that one event, quietly', h.calls.withdraw.length === 1 && h.calls.withdraw[0][0] === '2026-10-27T10:00:01.000Z:evt001' && h.calls.withdraw[0][1]?.quiet === true);
    check('and the question is answerable again', !p.querySelectorAll('.wren-q')[0].querySelectorAll('.pill').length && !!one(p.querySelectorAll('.wren-q')[0], '.wren-tap'));

    // Seeded from what the Worker already holds: the page shows pending until
    // the snapshot stops listing the qid.
    const held = { id: '2026-10-27T09:00:00.000Z:abc123', type: 'wren_answer', payload: { qid: '0ddfa170fc', question: QUESTIONS[1].text, answer: 'leave her to me' } };
    const other = { id: 'x', type: 'field_note', payload: { text: 'unrelated' } };
    const s2 = harness({ pending: [held, other] });
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS }), s2.ctx, 'questions');
    const r2 = pane(s2.panel.body, 'questions').querySelectorAll('.wren-q');
    check('a pending answer from /api/data shows on load', r2[1].querySelectorAll('.pill').some((n) => n.textContent === 'pending') && one(r2[1], '.wren-said')?.textContent === 'leave her to me');
    check('other event types are ignored', !r2[0].querySelectorAll('.pill').length);
    tap(one(r2[1], '.wren-undo'));
    await flush();
    check('and its undo is the DELETE of that id', s2.calls.withdraw[0]?.[0] === held.id);
    const gone = harness({ pending: [held] });
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS.slice(0, 1) }), gone.ctx, 'questions');
    check('once the snapshot drops the qid, the row is gone', pane(gone.panel.body, 'questions').querySelectorAll('.wren-q').length === 1 && !/leave her to me/.test(gone.panel.body.textContent));

    const bad = harness({ submit: () => Promise.reject(new Error('mock mode — events are not sent')) });
    Y.openSheet(tileOf({ brief: null, questions: QUESTIONS }), bad.ctx, 'questions');
    const br = pane(bad.panel.body, 'questions').querySelectorAll('.wren-q')[0];
    tap(one(br, '.wren-tap'));
    one(br, '.wren-answer').value = 'yes';
    tap(one(br, '.wren-send'));
    await flush();
    check('a failed send says so and stays answerable', /couldn’t send that — mock mode/.test(one(br, '.yeo-status')?.textContent || '') && !br.querySelectorAll('.pill').length);
    const long = harness();
    Y.openSheet(tileOf({ brief: null, questions: QUESTIONS }), long.ctx, 'questions');
    const lr = pane(long.panel.body, 'questions').querySelectorAll('.wren-q')[0];
    tap(one(lr, '.wren-tap'));
    one(lr, '.wren-answer').value = 'x'.repeat(2001);
    tap(one(lr, '.wren-send'));
    await flush();
    check('past 2,000 characters nothing is sent', long.calls.submit.length === 0);
    const nq = harness();
    Y.openSheet(tileOf({ brief: BRIEF, questions: [] }), nq.ctx, 'questions');
    check('no open questions → one quiet line', pane(nq.panel.body, 'questions').textContent === 'No open questions.');
  }

  // -- Talk -------------------------------------------------------------------------
  console.log('\nTalk: brain as Hunter (persona wren), the Worker as fallback (WT9)');
  {
    const data = { brief: BRIEF, questions: QUESTIONS };
    const h = harness();
    Y.openSheet(tileOf(data), h.ctx, 'talk');
    const p = pane(h.panel.body, 'talk');
    const input = one(p, '.ask-input');
    const send = byText(p, 'button', 'Send');
    check('no note button before Matt has said anything', !visible(one(p, '.wren-note')));
    input.value = 'How should I answer Pat?';
    tap(send);
    await flush();
    const a = h.calls.ask[0];
    check('one ask', h.calls.ask.length === 1);
    check('persona "wren", pinned to this tile with its data', a?.persona === 'wren' && a?.tile_id === 'yeoman' && JSON.stringify(a?.tile_data) === JSON.stringify(data));
    check('q is Matt’s words, history empty on the first turn', a?.q === 'How should I answer Pat?' && Array.isArray(a?.history) && a.history.length === 0);
    const bubbles = p.querySelectorAll('.bubble').map((b) => b.textContent);
    check('the transcript, as text', bubbles.join('|') === 'How should I answer Pat?|reply 1', bubbles.join('|'));
    check('the chip says vault', one(p, '.pill-mode')?.textContent === 'vault');

    for (let i = 2; i <= 8; i++) {
      input.value = `turn ${i}`;
      tap(send);
      await flush();
    }
    const last = h.calls.ask[h.calls.ask.length - 1];
    check('history sent is ≤ 10, role + content only', last.history.length <= 10 && last.history.every((m) => Object.keys(m).join() === 'role,content'), String(last.history.length));
    check('the transcript in memory stays ≤ 10', p.querySelectorAll('.bubble').length <= 10, String(p.querySelectorAll('.bubble').length));

    tap(one(p, '.wren-note-btn'));
    await flush();
    const [note, nopts] = h.calls.submit[0] || [];
    check('Send as note files wren_note {text} with MATT’s last message', JSON.stringify(note) === JSON.stringify({ type: 'wren_note', payload: { text: 'turn 8' } }), JSON.stringify(note));
    check('never the model’s text', !/reply/.test(JSON.stringify(note)));
    check('quietly', nopts?.quiet === true);
    check('the note shows pending, with undo', one(p, '.wren-note').querySelectorAll('.pill').some((n) => n.textContent === 'pending') && !!one(p, '.wren-undo'));
    tap(one(p, '.wren-undo'));
    await flush();
    check('undo withdraws the note', h.calls.withdraw[0]?.[0] === '2026-10-27T10:00:01.000Z:evt001' && !!one(p, '.wren-note-btn'));

    // The fallback chip: the shell's ask() tags a Worker answer "snapshot".
    const fb = harness({ ask: () => ({ answer: 'from the snapshot', mode: 'snapshot', usd: 0.002 }) });
    Y.openSheet(tileOf(data), fb.ctx, 'talk');
    const fp = pane(fb.panel.body, 'talk');
    one(fp, '.ask-input').value = 'hi';
    tap(byText(fp, 'button', 'Send'));
    await flush();
    check('a Worker answer reads "snapshot"', one(fp, '.pill-mode')?.textContent === 'snapshot');

    for (const [reason, chip] of [['cap', 'cap'], ['signin', 'sign in'], ['timeout', 'slow'], ['upstream', 'off']]) {
      const x = harness({ ask: () => Promise.reject(Object.assign(new Error(reason), { reason, login: 'https://brain.example.invalid/health' })) });
      Y.openSheet(tileOf(data), x.ctx, 'talk');
      const xp = pane(x.panel.body, 'talk');
      one(xp, '.ask-input').value = 'hi';
      tap(byText(xp, 'button', 'Send'));
      await flush();
      const shown = reason === 'signin' ? (visible(one(xp, '.ask-signin')) ? 'sign in' : '') : one(xp, '.pill-mode')?.textContent;
      check(`${reason} → chip "${chip}" (the ask tile's state)`, shown === chip && FAILURES[reason][1] === chip, shown);
      check(`${reason} → the ask tile's words in the transcript`, xp.querySelectorAll('.bubble').some((b) => b.textContent === failureOf({ reason })[0]));
    }

    {
      // H2-56: Hunter's voice, when nothing better is known.
      const x = harness({ ask: () => Promise.reject(new Error('')) });
      Y.openSheet(tileOf(data), x.ctx, 'talk');
      const xp = pane(x.panel.body, 'talk');
      check('H2-56: the empty Talk pane invites a question for Hunter', /^Ask Hunter about the brief/.test(one(xp, '.ask-hint')?.textContent || ''));
      one(xp, '.ask-input').value = 'hi';
      tap(byText(xp, 'button', 'Send'));
      await flush();
      check('H2-56: a failure with no reason is Hunter’s', xp.querySelectorAll('.bubble').some((b) => b.textContent === 'Hunter can’t be reached right now.'));
    }

    // The brain call itself: persona rides to the brain; the Worker answers
    // the same payload when the brain is down, and the chip says snapshot.
    const sent = [];
    const fetchDown = async (url, init) => {
      sent.push(JSON.parse(init.body));
      return { status: 502, ok: false, type: 'basic', url, json: async () => ({ reason: 'upstream' }) };
    };
    let workerGot = null;
    const r = await askBrainFirst({ q: 'hi', history: [], persona: 'wren', tile_id: 'yeoman', tile_data: data }, {
      brainBase: 'https://brain.example.invalid', fetchImpl: fetchDown, timeoutMs: 1000,
      workerAsk: async (b) => ((workerGot = b), { answer: 'snap', mode: 'snapshot', usd: 0 }),
    });
    check('lib/brain.js sends persona to the brain', sent[0]?.persona === 'wren');
    check('a brain 5xx falls back to the Worker with the tile pinned', workerGot?.tile_id === 'yeoman' && r.mode === 'snapshot');
  }

  // -- ?tile= --------------------------------------------------------------------
  console.log('\n?tile=yeoman (WT5)');
  {
    const fnSrc = (APP.match(/function openFromQuery\(\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    check('the shell has openFromQuery', fnSrc.length > 0);
    check('boot calls it after the first load', /await refresh\(\);\s*startLiveBand\(\);\s*openFromQuery\(\);/.test(APP));
    const run = (search, { snapshot } = {}) => {
      const params = new URLSearchParams(search);
      const replaced = [];
      const opens = [];
      const moduleNs = new Map([['yeoman', { openSheet: (tile, ctx) => opens.push({ tile, ctx }) }], ['dinner', {}]]);
      const state = { snapshot: snapshot || { tiles: { yeoman: tileOf({ brief: BRIEF, questions: QUESTIONS }) } }, pending: [], live: null, weather: null };
      const fn = new Function('params', 'history', 'location', 'moduleNs', 'REGISTRY', 'state', 'tileActions', `${fnSrc}\nreturn openFromQuery;`)(
        // v1.40.0: the sheet gets the per-tile actions (openPanel tags the panel, WT14)
        params, { replaceState: (_a, _b, u) => replaced.push(u) }, { pathname: '/', hash: '' }, moduleNs, REGISTRY, state, (id) => ({ tag: 'actions', id })
      );
      fn();
      return { opens, replaced };
    };
    const a = run('?tile=yeoman');
    check('opens the yeoman sheet once', a.opens.length === 1);
    check('with its snapshot tile and the registry title', a.opens[0]?.tile?.data?.brief?.title === BRIEF.title && a.opens[0]?.ctx?.title === 'Comms' && a.opens[0]?.ctx?.actions?.tag === 'actions' && a.opens[0]?.ctx?.actions?.id === 'yeoman');
    check('and strips the param', a.replaced.join() === '/');
    const b = run('?mock=1&tile=yeoman');
    check('other params survive', b.replaced.join() === '/?mock=1' && b.opens.length === 1);
    check('no param → nothing touched', (({ opens, replaced }) => !opens.length && !replaced.length)(run('?mock=1')));
    for (const bad of ['ask', 'dinner', 'nope', '../x', 'YEOMAN']) {
      const x = run(`?tile=${encodeURIComponent(bad)}`);
      check(`?tile=${bad} opens nothing, still stripped`, x.opens.length === 0 && x.replaced.length === 1);
    }
    const c = run('?tile=yeoman', { snapshot: { tiles: {} } });
    check('no snapshot entry → the ASK stand-in, still opens', c.opens.length === 1 && c.opens[0].tile?.data === null);
    check('no new URL scheme in the shell for it', !/['"`](sms|mailto|tel|intent|helm):/.test(fnSrc));

    const h = harness();
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS }), h.ctx);
    check('Y.openSheet opens the Brief face', h.panel.title === 'Comms' && visible(pane(h.panel.body, 'brief')));
  }

  // -- the shell's quiet events ---------------------------------------------------
  console.log('\nshell + SW');
  {
    check('submitEvent takes {quiet} and then repaints the header only', /async submitEvent\(event, \{ quiet = false \} = \{\}\)[\s\S]*?if \(quiet\) renderHeader\(\);\s*else renderAll\(\);/.test(APP));
    check('withdrawEvent takes {quiet} too', /async withdrawEvent\(id, \{ quiet = false \} = \{\}\)[\s\S]*?if \(quiet\) renderHeader\(\);\s*else renderAll\(\);/.test(APP));
    // At-least, not equal (the test-brain pattern): a later ship must not fail Wren's suite.
    const ver = ((CONFIG.match(/APP_VERSION = '(\d+)\.(\d+)\.(\d+)'/) || []).slice(1).map(Number));
    check('APP_VERSION at least 1.41.0', ver.length === 3 && (ver[0] > 1 || (ver[0] === 1 && ver[1] >= 41)), ver.join('.'));
    check('CACHE_VERSION at least helm-v62', Number((SW.match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]) >= 62);
    check('/api/ask, /api/draft and the brain still bypass the cache', /url\.hostname === 'brain\.lannyai\.com'/.test(SW) && /endsWith\('\/api\/ask'\)/.test(SW) && /endsWith\('\/api\/draft'\)/.test(SW));
    const mock = JSON.parse(read('docs', 'mock', 'helm-data.json'));
    const m = mock.tiles.yeoman;
    check('the mock carries a yeoman tile in the producer’s shape', m?.band === 'DAILY' && !!m.data?.brief && Array.isArray(m.data?.questions));
    check('the mock questions carry 10-hex qids', m.data.questions.every((q) => /^[0-9a-f]{10}$/.test(q.qid)));
    check('the payload carries lines, never a count (W1)', !Object.keys(m.data).some((k) => /count|total|n_/.test(k)) && !Object.keys(m.data.brief).some((k) => /count|total|items$/.test(k)));
    const h = harness();
    Y.render(h.face, m, h.ctx);
    check('the mock is carried, so ?mock=1 shows the carried face', m.data.brief.carried === true && m.data.pass?.silent === false && typeof m.data.pass?.last_label === 'string' && typeof m.data.brief.when_label === 'string' && !('stale' in m.data.brief));
    check('and renders it', !!one(h.face, '.wren-carried-line') && !one(h.face, '.wren-opening') && one(h.face, '.wren-badge')?.textContent === `${m.data.questions.length} questions`);
  }

  // -- her lamp stays hers (WT14) ---------------------------------------------------
  console.log('\nthe peacock pass: --wren is scoped to her card and her sheet (WT14)');
  {
    const CSS = fs.readFileSync(path.join(__dirname, '..', 'docs', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Innermost rule blocks only — a selector can never span a brace, so a
    // rule inside @media is read with its own selector, not the query's.
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const uses = rules.filter((r) => /--wren\b/.test(r.body));
    const stray = uses.filter((r) => !(r.sel === ':root' || r.sel.split(',').every((p) => p.includes('[data-tile="yeoman"]'))));
    check(
      'every --wren use is the :root declaration or under [data-tile="yeoman"]',
      uses.length >= 6 && stray.length === 0,
      stray.map((r) => r.sel).join(' | ') || `${uses.length} uses`
    );
    // HS14: the lighter frame — a plain line, brackets, no glow.
    const hers = rules.filter((r) => r.sel.includes('.card[data-tile="yeoman"]'));
    const frame = hers.find((r) => /border: 1px solid/.test(r.body));
    check('her card is framed in the plain --line, not her lamp', !!frame && /border: 1px solid var\(--line\)/.test(frame.body));
    // v1.67.1: all four brackets, the shared rule; no cut of her own.
    check('four brackets: no ::before rule of her own overrides the shared frame', !rules.some((r) => r.sel === '.card[data-tile="yeoman"]::before'));
    check('no glow rule on her card', hers.length > 4 && !hers.some((r) => /box-shadow|text-shadow|drop-shadow|gradient/.test(r.body)));
    const base = rules.find((r) => r.sel === '.card-title');
    // v1.46: the nameplate's leading dash is gone (the title is plain system
    // type now), so there is no ::before left to tint — and none may come back.
    check(
      '.card-title outside her scope still resolves to --brass',
      !!base && /color:\s*var\(--brass\)/.test(base.body) && !/Helm (Display|Console)/.test(base.body) && !rules.some((r) => r.sel === '.card-title::before')
    );
    const APP = fs.readFileSync(path.join(__dirname, '..', 'docs', 'app.js'), 'utf8');
    check('the shell tags the panel with the tile that opened it', /panel\.setAttribute\('data-tile'/.test(APP) && /tileActions\(id\)/.test(APP));
  }

  // -- the Worker's closed list ----------------------------------------------------
  console.log('\nthe Worker takes exactly the two new shapes (WT4/WT10)');
  {
    const W = await import('../worker/worker.js');
    const E = W.eventShapeError;
    const ok = { qid: '3fa1c92b0e', question: 'q?', answer: 'a' };
    check('wren_answer ok', E('wren_answer', ok) === null);
    check('wren_note ok', E('wren_note', { text: 'a note' }) === null);
    check('H2-73: a type that is not a string is refused by the shared check', typeof E(['wren_note'], { text: 'a note' }) === 'string');
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'worker', 'worker.js'), 'utf8');
    const route = workerSrc.slice(workerSrc.indexOf('async function handlePostEvent('), workerSrc.indexOf('async function handleDeleteEvent('));
    check('H2-73: POST /api/event runs eventShapeError and has no check of its own', route.includes('eventShapeError(type, body.payload)') && !route.includes('EVENT_VALIDATORS'));
    check('answer at 2,000 ok, 2,001 refused', E('wren_answer', { ...ok, answer: 'x'.repeat(2000) }) === null && typeof E('wren_answer', { ...ok, answer: 'x'.repeat(2001) }) === 'string');
    check('text at 2,000 ok, 2,001 refused', E('wren_note', { text: 'x'.repeat(2000) }) === null && typeof E('wren_note', { text: 'x'.repeat(2001) }) === 'string');
    check('question at 500 ok, 501 refused', E('wren_answer', { ...ok, question: 'x'.repeat(500) }) === null && typeof E('wren_answer', { ...ok, question: 'x'.repeat(501) }) === 'string');
    for (const qid of ['3FA1C92B0E', '3fa1c92b0', '3fa1c92b0e1', 'zzzzzzzzzz', 1234567890, null]) check(`qid ${JSON.stringify(qid)} refused`, typeof E('wren_answer', { ...ok, qid }) === 'string');
    check('empty / blank / non-string answer refused', ['', '   ', 7, null].every((a) => typeof E('wren_answer', { ...ok, answer: a }) === 'string'));
    check('missing question refused', typeof E('wren_answer', { qid: ok.qid, answer: 'a' }) === 'string');
    check('empty note refused', typeof E('wren_note', { text: '  ' }) === 'string' && typeof E('wren_note', {}) === 'string' && typeof E('wren_note', null) === 'string');
    check('the four old types still validate', E('field_note', { text: 'x' }) === null && E('meal_verdict', { date: '2026-10-27', verdict: 'HIT' }) === null);
    check('anything else is still refused', /type must be one of/.test(E('wren_send_mail', {}) || '') && /type must be one of/.test(E('__proto__', {}) || ''));
    check('the closed list names seven types (invoice_ignore joined it, Invoices-Out IO4)', /meal_verdict, build_request, field_note, mileage, wren_answer, wren_note, invoice_ignore$/.test(E('nope', {})));
  }

  console.log('\nComms (Comms-Card-Spec CM1–CM3): the card is Comms, Talk is Hunter');
  {
    // Source scan: no string literal in the module says "Wren" (comments and
    // identifiers excluded — `buildWren`, `wren-*` classes and `persona: 'wren'`
    // are plumbing, CM4).
    const SRC = read('docs', 'tiles', 'yeoman.js')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const strings = SRC.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) || [];
    check('the module has string literals to scan', strings.length > 50, String(strings.length));
    const named = strings.filter((x) => /Wren/.test(x));
    check('no user-visible string in yeoman.js says "Wren"', named.length === 0, named.join(' | '));
    const old = strings.filter((x) => /\bYeoman\b|\b[Ss]he\b|\b[Hh]er\b/.test(x));
    check('H2-56: nor "Yeoman", "she" or "her"', old.length === 0, old.join(' | '));
    check('the shell-less fallback title is Comms', /\(ctx && ctx\.title\) \|\| 'Comms'/.test(SRC));

    // The same, as Matt's thumb and a screen reader meet it.
    const h = harness();
    Y.render(h.face, tileOf({ brief: BRIEF, questions: QUESTIONS, pass: { last_label: 'Fri 2:30 PM', silent: true } }), h.ctx);
    check('the badge is from Hunter', /^\d+ open questions? from Hunter$/.test(one(h.face, '.wren-badge')?.getAttribute('aria-label') || ''), one(h.face, '.wren-badge')?.getAttribute('aria-label'));
    Y.openSheet(tileOf({ brief: BRIEF, questions: QUESTIONS }), h.ctx, 'talk');
    const p = pane(h.panel.body, 'talk');
    check('the sheet is titled Comms', h.panel.title === 'Comms');
    check('the tab list is labelled Comms', one(h.panel.body, '.wren-tabs')?.getAttribute('aria-label') === 'Comms');
    check('the Talk box speaks to Hunter', one(p, '.ask-input')?.getAttribute('placeholder') === 'Talk to Hunter\u2026' && one(p, '.ask-input')?.getAttribute('aria-label') === 'Talk to Hunter');
    check('the Talk pane is headed Hunter', one(p, '.ask-title')?.textContent === 'Hunter');
    const seen = [];
    const walk = (n) => {
      if (!n || typeof n !== 'object') return;
      if (typeof n.textContent === 'string' && !(n.childNodes || []).length) seen.push(n.textContent);
      for (const k of ['aria-label', 'placeholder', 'title']) { const v = n.getAttribute?.(k); if (v) seen.push(v); }
      (n.childNodes || []).forEach(walk);
    };
    walk(h.face);
    walk(h.panel.body);
    const leaks = seen.filter((t) => /Wren/.test(t) && !t.includes(BRIEF.path));
    check('nothing the face or the sheet renders says "Wren"', leaks.length === 0, leaks.join(' | '));
    const ver = ((CONFIG.match(/APP_VERSION = '(\d+)\.(\d+)\.(\d+)'/) || []).slice(1).map(Number));
    check('APP_VERSION at least 1.60.0 (CM7)', ver.length === 3 && (ver[0] > 1 || (ver[0] === 1 && ver[1] >= 60)), ver.join('.'));
    check('CACHE_VERSION at least helm-v97 (CM7)', Number((SW.match(/CACHE_VERSION = 'helm-v(\d+)'/) || [])[1]) >= 97);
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
