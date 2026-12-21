#!/usr/bin/env node
/**
 * The Helm — hunter (Hunter's messages). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-hunter.js
 *
 * Vault spec `Hunter-Messages-Spec.md` Part 3. The rulings with teeth:
 *
 *   registry  hunter, DAILY, position 7, title Hunter, no feed.
 *   face      the newest message's when_label, its text held to three lines, a play
 *             control when it has audio, a dot while the newest id is unseen; none →
 *             `Nothing from Hunter yet.`
 *   sheet     every message newest first, label + control + full text; opening it
 *             stores the newest id under helm.hunter.seen and clears the dot.
 *   HM13      the purchase guard is the engine's: no cap, count or limit in the page.
 *   rule 10 / 7 / 9 — textContent only, no clock, hostile shapes draw nothing.
 *
 * Fixtures come straight from tools/make-mock-data.js (invented messages), run per
 * flag so they always carry Central today.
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
const mock = (flag) => snap(flag).tiles.hunter;
const clone = (o) => JSON.parse(JSON.stringify(o));
const text = (n) => (n ? n.textContent : '');

/** A localStorage that lives for one test. */
function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

class FakeAudio {
  constructor(src) {
    this.src = src;
    this.listeners = {};
    this.paused = true;
    FakeAudio.made.push(this);
  }
  addEventListener(t, fn) {
    (this.listeners[t] ||= []).push(fn);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}
FakeAudio.made = [];
global.Audio = FakeAudio;

(async () => {
  const mod = await import('../docs/tiles/hunter.js');
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  const SRC = read('docs', 'tiles', 'hunter.js');
  const CODE = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const CSS = read('docs', 'style.css');
  const spokenSrc = (slot, hash) => `https://worker.invalid/api/spoken/${slot}?t=invented-token&h=${hash}`;

  /** Render a tile; returns {root, opened, sheet()} — sheet() taps the face and builds the panel body. */
  function render(tile, actions = {}) {
    const root = new El('div');
    const opened = [];
    mod.render(root, tile, { id: 'hunter', actions: { openPanel: (title, build) => opened.push({ title, build }), spokenSrc, ...actions } });
    return {
      root,
      opened,
      face: root.querySelector('.hunter-face'),
      sheet() {
        root.querySelector('.hunter-face').listeners.click[0]({});
        const body = new El('div');
        opened[opened.length - 1].build(body);
        return body;
      },
    };
  }

  console.log('registry');
  const e = REGISTRY.hunter;
  check('hunter: DAILY, position 7, title Hunter, the module, no feed', e && e.band === 'DAILY' && e.position === 7 && e.title === 'Hunter'
    && e.module === './tiles/hunter.js' && !('feed' in e), JSON.stringify(e));
  check('straight after Comms (5), before Calendar (10)', REGISTRY.yeoman.position < e.position && e.position < REGISTRY.calendar.position);

  console.log('\nnone');
  global.localStorage = storage();
  {
    const r = render(mock('--hunter-none'));
    check('one dim line, Nothing from Hunter yet.', text(r.root) === 'Nothing from Hunter yet.' && r.root.querySelectorAll('.hunter-quiet').length === 1);
    check('no face to tap, no dot, no control', !r.face && r.root.querySelectorAll('.hunter-dot').length === 0 && r.root.querySelectorAll('.spoken-btn').length === 0);
    check('the error tile is the shell\'s: nothing drawn', (() => { const x = render({ status: 'error', error: 'invented', data: {} }); return x.root.childNodes.length === 0; })());
  }

  console.log('\none');
  {
    const t = mock('--hunter-one');
    const m = t.data.messages[0];
    const r = render(t);
    check('the face carries the when_label', text(r.face.querySelector('.hunter-when')) === m.when_label, text(r.face.querySelector('.hunter-when')));
    check('and the text, held to three lines by the stylesheet', text(r.face.querySelector('.hunter-text')) === m.text
      && /\.hunter-text \{[^}]*-webkit-line-clamp: 3;[^}]*line-clamp: 3;/.test(CSS));
    check('one play control on the face', r.face.querySelectorAll('.spoken-btn').length === 1);
    check('the face is a role=button div, labelled', r.face.tagName === 'DIV' && r.face.getAttribute('role') === 'button' && r.face.getAttribute('tabindex') === '0'
      && r.face.getAttribute('aria-label') === 'Open every message from Hunter');
    const body = r.sheet();
    check('the sheet is titled Hunter', r.opened[0].title === 'Hunter');
    check('the sheet: one message, its label, its control, its full text', body.querySelectorAll('.hunter-msg').length === 1
      && text(body.querySelector('.hunter-when')) === m.when_label && body.querySelectorAll('.spoken-btn').length === 1 && text(body.querySelector('.hunter-full')) === m.text);
  }

  console.log('\nseveral');
  {
    const t = mock();
    const list = t.data.messages;
    check('the mock board carries three, the middle one text only', list.length === 3 && list[0].slot && !list[1].slot && list[2].slot);
    const r = render(t);
    check('the face is the newest only', text(r.face.querySelector('.hunter-text')) === list[0].text && r.face.querySelectorAll('.hunter-text').length === 1);
    const body = r.sheet();
    const rows = body.querySelectorAll('.hunter-msg');
    check('the sheet: every message, newest first', rows.length === 3 && rows.map((x) => text(x.querySelector('.hunter-full'))).join('|') === list.map((x) => x.text).join('|'));
    check('  each with its when_label', rows.map((x) => text(x.querySelector('.hunter-when'))).join('|') === list.map((x) => x.when_label).join('|'));
    check('  a control on each message with audio, none on the text-only one', rows.map((x) => x.querySelectorAll('.spoken-btn').length).join() === '1,0,1');
  }

  console.log('\nwithout audio');
  {
    const r = render(mock('--hunter-text-only'));
    check('a message without slot draws its text and no control', text(r.face.querySelector('.hunter-text')).length > 10 && r.root.querySelectorAll('.spoken-btn').length === 0);
    check('  in the sheet too', r.sheet().querySelectorAll('.spoken-btn').length === 0);
  }

  console.log('\nthe dot');
  {
    const t = mock();
    const ls = storage();
    global.localStorage = ls;
    const r = render(t);
    check('an unseen newest message shows the dot', r.root.querySelectorAll('.hunter-dot').length === 1);
    r.sheet();
    check('opening the sheet stores the newest id under helm.hunter.seen', ls.getItem('helm.hunter.seen') === t.data.messages[0].id, ls.getItem('helm.hunter.seen'));
    check('  and clears the dot on the face', r.root.querySelectorAll('.hunter-dot').length === 0);
    check('a render after that shows no dot', render(t).root.querySelectorAll('.hunter-dot').length === 0);
    const newer = clone(t);
    newer.data.messages.unshift({ ...newer.data.messages[0], id: '2099-01-01 0000', slot: null, hash: null });
    check('a newer id brings the dot back', render(newer).root.querySelectorAll('.hunter-dot').length === 1);
    check('an older seen id is not the newest: the dot shows', (global.localStorage = storage({ 'helm.hunter.seen': t.data.messages[2].id }), render(t).root.querySelectorAll('.hunter-dot').length === 1));
    global.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    let threw = null;
    try {
      render(t).sheet();
    } catch (err) {
      threw = err;
    }
    check('blocked storage never throws', !threw, threw && threw.message);
    delete global.localStorage;
    check('no storage at all: the dot shows, nothing throws', render(t).root.querySelectorAll('.hunter-dot').length === 1);
    global.localStorage = storage();
  }

  console.log('\nthe control');
  {
    const t = mock('--hunter-one');
    const m = t.data.messages[0];
    FakeAudio.made.length = 0;
    const r1 = render(t);
    const b1 = r1.face.querySelector('.spoken-btn');
    let stopped = 0;
    b1.listeners.click[0]({ stopPropagation: () => stopped++ });
    check('the tap stops at the button (the face does not open)', stopped === 1 && r1.opened.length === 0);
    check('the src carries the slot and the hash, from the shell\'s spokenSrc', FakeAudio.made.length === 1
      && FakeAudio.made[0].src === `https://worker.invalid/api/spoken/${m.slot}?t=invented-token&h=${m.hash}`, FakeAudio.made[0] && FakeAudio.made[0].src);
    const r2 = render(t);
    const b2 = r2.face.querySelector('.spoken-btn');
    check('a rebuilt board keeps the same Audio, still playing', FakeAudio.made.length === 1 && FakeAudio.made[0].paused === false && b2.textContent === 'Pause');
    check('no actions.spokenSrc: no control, no throw', render(t, { spokenSrc: undefined }).root.querySelectorAll('.spoken-btn').length === 0);
  }

  console.log('\nhostile shapes');
  {
    const base = mock('--hunter-one');
    const bad = (over) => {
      const t = clone(base);
      Object.assign(t.data.messages[0], over);
      return t;
    };
    const cases = [
      ['slot with a capital', bad({ slot: 'Hunter_1' })],
      ['slot too long', bad({ slot: 'a'.repeat(41) })],
      ['slot an array', bad({ slot: ['hunter_1'] })],
      ['hash not hex', bad({ hash: 'NOT-HEX' })],
      ['hash missing', bad({ hash: undefined })],
      ['hash an object', bad({ hash: { toString: () => 'ab' } })],
    ];
    for (const [label, t] of cases) {
      let threw = null;
      let r;
      try {
        r = render(t);
      } catch (err) {
        threw = err;
      }
      check(`${label}: no control, the text still drawn, no throw`, !threw && r.root.querySelectorAll('.spoken-btn').length === 0 && text(r.root.querySelector('.hunter-text')).length > 0, threw && threw.message);
    }
    const shapes = [
      ['messages a string', { messages: 'x' }],
      ['messages an object', { messages: { a: 1 } }],
      ['messages of junk', { messages: [null, 7, 'x', []] }],
      ['no messages key', {}],
      ['data null', null],
      ['data an array', [1, 2]],
    ];
    for (const [label, data] of shapes) {
      let threw = null;
      let r;
      try {
        r = render({ status: 'ok', data });
      } catch (err) {
        threw = err;
      }
      check(`${label}: the empty line, nothing else, no throw`, !threw && text(r.root) === 'Nothing from Hunter yet.', threw ? threw.message : text(r.root));
    }
    const junk = render({ status: 'ok', data: { messages: [{ id: 7, when_label: { x: 1 }, text: ['a'] }] } });
    check('a message of wrong types draws empty strings, no dot, no throw', junk.root.querySelectorAll('.hunter-dot').length === 0 && text(junk.face) === '');
    const html = render({ status: 'ok', data: { messages: [{ id: '2026-01-01 0900', when_label: '<i>x</i>', text: '<b>bold</b> <img src=x>' }] } });
    check('rule 10: words land as text, never as markup', text(html.root.querySelector('.hunter-text')) === '<b>bold</b> <img src=x>'
      && html.root.querySelector('.hunter-text').childNodes.length === 0 && html.root.querySelectorAll('b, img, i').length === 0);
  }

  console.log('\nno card but this one draws a control');
  {
    const board = snap();
    const ids = Object.keys(REGISTRY).filter((id) => id !== 'ask');
    const drew = [];
    for (const id of ids) {
      const tile = board.tiles[id];
      if (!tile) continue;
      const m = await import(path.join(ROOT, 'docs', REGISTRY[id].module));
      const root = new El('div');
      try {
        m.render(root, tile, { id, actions: { openPanel() {}, spokenSrc }, snapshot: board, pending: [], live: null, weather: null });
      } catch {
        /* another tile's own test owns its failures */
      }
      if (root.querySelectorAll('.spoken-btn').length) drew.push(id);
    }
    check('across the mock board, only hunter draws a play control', drew.join() === 'hunter', drew.join());
  }

  console.log('\nsource');
  {
    check('rule 10: no innerHTML', !/innerHTML|insertAdjacentHTML|outerHTML/.test(SRC));
    check('rule 7: no new Date( or Date.parse', !/new Date\(|Date\.parse/.test(SRC));
    check('HM13: no cap, count or limit in the page', !/max_buys|\bcap\b|limit|\.length\s*[<>]=?\s*\d/.test(CODE));
    check('no event, no fetch, no write', !/submitEvent|\/api\/|fetch\(|withdrawEvent/.test(CODE));
    check('no token literal: the address is the shell\'s', !/[?&]t=|token/i.test(CODE) && /ctx\.actions\.spokenSrc/.test(CODE));
    check('reads no clock and composes no time words', !/Date\.now|setInterval|setTimeout|toLocale/.test(CODE));
    check('the one storage key is helm.hunter.seen', (SRC.match(/'helm\.[a-z.]+'/g) || []).join() === "'helm.hunter.seen'");
    const SW = read('docs', 'sw.js');
    check('the service worker precaches the module', SW.includes("'./tiles/hunter.js'"));
    const block = (CSS.match(/\/\* -{10,} hunter[\s\S]*?\/\* -{10,} \/hunter \*\//) || [''])[0];
    check('the stylesheet block is found and reaches for tokens only', block.length > 300 && !/#[0-9a-f]{3,8}\b|rgb\(/i.test(block), String(block.length));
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
