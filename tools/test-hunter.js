#!/usr/bin/env node
/**
 * The Helm — hunter (Hunter's messages). Node, zero deps, on the shared DOM shim.
 *
 *   node tools/test-hunter.js
 *
 * Vault specs `Hunter-Messages-Spec.md` Part 3 and `Hunter-Station-Spec.md` (HS1–HS15). The rulings with teeth:
 *
 *   registry  hunter, DAILY, position 5 (HS1), title Hunter, no feed.
 *   head      the status readout: INCOMING with the lamp dot, PLAYING, RECEIVED, STANDING BY (HS5).
 *   face      the console row when the newest message has audio (HS7, HS8), its text held to
 *             three lines, the footer's count and the way into the log; none → `Nothing from Hunter yet.`
 *   sheet     every message newest first, label + control + full text; opening it, or
 *             playing the newest, stores the newest id under helm.hunter.seen (HS6).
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
  fire(t) {
    for (const fn of this.listeners[t] || []) fn();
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
    const head = new El('span'); // the card head's slot, ctx.readout
    mod.render(root, tile, { id: 'hunter', readout: head, actions: { openPanel: (title, build) => opened.push({ title, build }), spokenSrc, ...actions } });
    return {
      root,
      opened,
      head,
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
  check('hunter: DAILY, position 5, title Hunter, the module, no feed', e && e.band === 'DAILY' && e.position === 5 && e.title === 'Hunter'
    && e.module === './tiles/hunter.js' && !('feed' in e), JSON.stringify(e));
  check('leads the board, then Comms (7), then Calendar (10)', e.position < REGISTRY.yeoman.position && REGISTRY.yeoman.position === 7 && REGISTRY.yeoman.position < REGISTRY.calendar.position);

  console.log('\nnone');
  global.localStorage = storage();
  {
    const r = render(mock('--hunter-none'));
    check('one dim line, Nothing from Hunter yet.', text(r.root) === 'Nothing from Hunter yet.' && r.root.querySelectorAll('.hunter-quiet').length === 1);
    check('no face to tap, no dot, no control', !r.face && r.head.querySelectorAll('.hunter-dot').length === 0 && r.root.querySelectorAll('.spoken-btn').length === 0);
    check('the head reads STANDING BY', text(r.head) === 'STANDING BY');
    check('the error tile is the shell\'s: nothing drawn', (() => { const x = render({ status: 'error', error: 'invented', data: {} }); return x.root.childNodes.length === 0 && x.head.childNodes.length === 0; })());
  }

  console.log('\none');
  {
    const t = mock('--hunter-one');
    const m = t.data.messages[0];
    const r = render(t);
    check('the head carries the state and the when_label, once', text(r.head) === `INCOMING · ${m.when_label}` && !text(r.face).includes(m.when_label), text(r.head));
    check('the footer: the count, and the way into the log', r.face.querySelector('.hunter-foot').childNodes.map(text).join('|') === '1 IN THE LOG|MESSAGE LOG ›');
    check('HS12: nothing else on the face — the clock, the text, the footer', r.face.childNodes.map(text).join('|') === `Play0:00|${m.text}|1 IN THE LOG` + 'MESSAGE LOG ›', r.face.childNodes.map(text).join('|'));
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
    check('the footer counts the messages in the payload', text(r.face.querySelector('.hunter-foot').childNodes[0]) === `${list.length} IN THE LOG`);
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
    check('  and no console row: no waveform, no clock', r.face.querySelectorAll('.hunter-console, .hunter-wave, .hunter-bar, .hunter-clock').length === 0);
    check('  the head and the footer still drawn', /^INCOMING · /.test(text(r.head)) && r.face.querySelectorAll('.hunter-foot').length === 1);
    check('  in the sheet too', r.sheet().querySelectorAll('.spoken-btn').length === 0);
  }

  console.log('\nthe status readout and the seen mark (HS5, HS6)');
  {
    const t = mock();
    const ls = storage();
    global.localStorage = ls;
    const r = render(t);
    check('an unseen newest message: INCOMING, with the dot in front', /^INCOMING · /.test(text(r.head)) && r.head.querySelector('.hunter-status').childNodes[0].classList.contains('hunter-dot'));
    r.sheet();
    check('opening the sheet stores the newest id under helm.hunter.seen', ls.getItem('helm.hunter.seen') === t.data.messages[0].id, ls.getItem('helm.hunter.seen'));
    check('  and the head reads RECEIVED, no dot', text(r.head) === `RECEIVED · ${t.data.messages[0].when_label}` && r.head.querySelectorAll('.hunter-dot').length === 0, text(r.head));
    check('a render after that is RECEIVED, no dot', /^RECEIVED · /.test(text(render(t).head)) && render(t).head.querySelectorAll('.hunter-dot').length === 0);
    const newer = clone(t);
    newer.data.messages.unshift({ ...newer.data.messages[0], id: '2099-01-01 0000', slot: null, hash: null });
    check('a newer id brings the dot back', render(newer).head.querySelectorAll('.hunter-dot').length === 1);
    check('an older seen id is not the newest: the dot shows', (global.localStorage = storage({ 'helm.hunter.seen': t.data.messages[2].id }), render(t).head.querySelectorAll('.hunter-dot').length === 1));
    global.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    let threw = null;
    try {
      render(t).sheet();
    } catch (err) {
      threw = err;
    }
    check('blocked storage never throws', !threw, threw && threw.message);
    delete global.localStorage;
    check('no storage at all: the dot shows, nothing throws', render(t).head.querySelectorAll('.hunter-dot').length === 1);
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
    b2.listeners.click[0]({ stopPropagation() {} }); // leave it paused for the section below
    check('no actions.spokenSrc: no control, no throw', render(t, { spokenSrc: undefined }).root.querySelectorAll('.spoken-btn').length === 0);
  }

  console.log('\nthe console row: state, clock, waveform (HS5–HS8, HS11)');
  {
    const t = mock('--hunter-one');
    const m = t.data.messages[0];
    m.slot = 'invented_console'; // a player of its own
    const ls = storage();
    global.localStorage = ls;
    FakeAudio.made.length = 0;
    const r = render(t);
    const row = r.face.querySelector('.hunter-console');
    const btn = row.querySelector('.spoken-btn');
    const clock = () => text(row.querySelector('.hunter-clock'));
    const bars = row.querySelectorAll('.hunter-bar');
    const lit = () => row.querySelectorAll('.hunter-lit').length;
    const tapBtn = () => btn.listeners.click[0]({ stopPropagation() {} });
    check('button, waveform, clock, in that order', row.childNodes[0] === btn && row.childNodes[1].classList.contains('hunter-wave') && row.childNodes[2].classList.contains('hunter-clock'));
    check('before play: 0:00 alone, no bar lit, nothing fetched', clock() === '0:00' && lit() === 0 && FakeAudio.made.length === 0);
    tapBtn();
    const a = FakeAudio.made[0];
    check('play on the newest: PLAYING, no dot, and the id is stored as seen', text(r.head) === `PLAYING · ${m.when_label}` && r.head.querySelectorAll('.hunter-dot').length === 0 && ls.getItem('helm.hunter.seen') === m.id, text(r.head));
    check('the transmit button does not open the sheet', r.opened.length === 0);
    Object.assign(a, { currentTime: 3.2, duration: NaN });
    a.fire('timeupdate');
    check('a length not yet known: the elapsed time alone, no bar lit', clock() === '0:03' && lit() === 0, clock());
    Object.assign(a, { currentTime: 12.9, duration: Infinity });
    a.fire('timeupdate');
    check('an endless length is not a length', clock() === '0:12' && lit() === 0, clock());
    Object.assign(a, { currentTime: 10.25, duration: 41 });
    a.fire('durationchange');
    check('the length arrives: 0:10 / 0:41, a quarter of the bars', clock() === '0:10 / 0:41' && lit() === bars.length / 4, `${clock()} ${lit()}`);
    check('  the lit bars are the first ones', bars.slice(0, lit()).every((b) => b.classList.contains('hunter-lit')));
    tapBtn();
    a.paused = false;
    a.fire('play');
    check('H2-46: played from the lock screen, the tile says PLAYING', /^PLAYING · /.test(text(r.head)), text(r.head));
    a.paused = true;
    a.fire('pause');
    check('paused: RECEIVED, the clock and the bars hold', /^RECEIVED · /.test(text(r.head)) && clock() === '0:10 / 0:41' && lit() === bars.length / 4);
    tapBtn();
    const again = render(t);
    check('a rebuilt board draws the same place: PLAYING, 0:10 / 0:41', /^PLAYING · /.test(text(again.head)) && text(again.face.querySelector('.hunter-clock')) === '0:10 / 0:41' && FakeAudio.made.length === 1);
    a.currentTime = 41;
    a.fire('ended');
    check('ended: RECEIVED, the whole signature lit', /^RECEIVED · /.test(text(r.head)) && lit() === bars.length && clock() === '0:41 / 0:41');
    a.fire('error');
    check('an error: the clock says unavailable, never NaN', clock() === 'unavailable' && /^RECEIVED · /.test(text(r.head)));

    const key = (target) => {
      let kept = 0;
      r.face.listeners.keydown[0]({ key: 'Enter', target, currentTarget: r.face, preventDefault: () => kept++ });
      return kept;
    };
    check('Enter on the transmit button is left to it', key(btn) === 0 && r.opened.length === 0);
    check('Enter on the face opens the sheet, once', key(r.face) === 1 && r.opened.length === 1);
    r.face.listeners.click[0]({});
    check('a tap on the face opens it, once', r.face.listeners.click.length === 1 && r.opened.length === 2);
    r.head.listeners.click[0]({});
    check('a tap on the head\'s readout too', r.head.listeners.click.length === 1 && r.opened.length === 3);
    check('the page\'s clock text', mod.clockText(0, 41) === '0:00 / 0:41' && mod.clockText(61.9, 600) === '1:01 / 10:00' && mod.clockText(5) === '0:05');
    check('  never NaN, whatever it is handed', [[NaN, NaN], [undefined, undefined], [-1, 0], ['x', {}], [Infinity, null]].every(([x, y]) => mod.clockText(x, y) === '0:00'));

    const N = bars.length;
    const same = (x, y) => x.join() === y.join();
    check('the same seed, the same bars', same(mod.waveBars(m.hash, N), mod.waveBars(m.hash, N)) && mod.waveBars(m.hash, N).length === N);
    check('two seeds differ', !same(mod.waveBars(m.hash, N), mod.waveBars('8192a3b4c5d6e7f8', N)));
    const seeds = [m.hash, m.id, '', null, undefined, 7, {}, ['a'], { toString() { throw new Error('hostile'); } }, '💥'.repeat(500)];
    check('every height is inside 0.15–1, and a hostile seed never throws', seeds.every((x) => mod.waveBars(x, N).length === N && mod.waveBars(x, N).every((h) => h >= 0.15 && h <= 1)));
    check('the drawn bars are the hash\'s', bars.map((b) => b.getAttribute('style')).join() === mod.waveBars(m.hash, N).map((h) => `height:${(h * 100).toFixed(1)}%`).join());
    check('no hash, or a hostile one: drawn from the id', [undefined, null, '', { a: 1 }].every((hash) => mod.waveSeed({ id: m.id, hash }) === m.id) && mod.waveSeed(m) === m.hash);
    global.localStorage = storage();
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
    check('a message of wrong types draws empty strings, no dot, no throw', junk.head.querySelectorAll('.hunter-dot').length === 0 && text(junk.head) === 'RECEIVED' && text(junk.face.querySelector('.hunter-text')) === '');
    const html = render({ status: 'ok', data: { messages: [{ id: '2026-01-01 0900', when_label: '<i>x</i>', text: '<b>bold</b> <img src=x>' }] } });
    check('rule 10: words land as text, never as markup', text(html.root.querySelector('.hunter-text')) === '<b>bold</b> <img src=x>'
      && html.root.querySelector('.hunter-text').childNodes.length === 0 && html.root.querySelectorAll('b, img, i').length === 0
      && text(html.head) === 'INCOMING · <i>x</i>' && html.head.querySelectorAll('i').length === 0);
  }

  console.log('\nno card but this one draws a control');
  {
    const board = snap();
    const ids = Object.keys(REGISTRY).filter((id) => REGISTRY[id].module && id !== 'ask');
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
    const HELPER = read('docs', 'lib', 'spoken.js');
    check('HS8: no Web Audio, no fetch or decode of the sound', !/AudioContext|createMediaElementSource|MediaElementSource|decodeAudioData|fetch\(|crossOrigin/i.test(SRC + HELPER));
    // HS12: what the module can say of its own — the state words, the footer, the empty line.
    const said = (CODE.match(/'[^'\n]*'|`[^`]*`/g) || []).filter((x) => /[A-Z]{4}|[A-Z][a-z]+ [a-z]/.test(x)).map((x) => x.slice(1, -1));
    const fixed = ['INCOMING', 'PLAYING', 'RECEIVED', 'STANDING BY', '${list.length} IN THE LOG', 'MESSAGE LOG ›', 'Nothing from Hunter yet.', 'Open every message from Hunter'];
    check('HS12: no string but the fixed state words, the footer and the empty line', said.length > 0 && said.every((x) => fixed.includes(x)), said.filter((x) => !fixed.includes(x)).join(' | '));

    const bare = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((x) => ({ sel: x[1].trim(), body: x[2] }));
    const inScope = (sel) => sel.split(',').every((p) => /^\.(card|panel)\[data-tile="hunter"\]/.test(p.trim()));
    const uses = rules.filter((x) => /--hunter\b/.test(x.body));
    check('HS2: every --hunter use is :root or under his card or his sheet', uses.length >= 3 && uses.every((x) => x.sel === ':root' || inScope(x.sel)), uses.map((x) => x.sel).join(' | '));
    check('  --hunter is #5fd4e6', /--hunter: #5fd4e6;/.test(rules.find((x) => x.sel === ':root').body));
    const lamps = rules.filter((x) => /--lamp:/.test(x.body)).map((x) => `${x.sel.replace(/,\s+/g, ',')} ${x.body.match(/--lamp: ([^;]+);/)[1]}`);
    check('  --lamp is set on the twelve bracketed cards only, each to its own', lamps.join('|') === '.card[data-tile="hunter"] var(--hunter)|.card[data-tile="calendar"] var(--text)|.card[data-tile="bets_live"],.panel[data-tile="bets_live"] var(--wager)|.card[data-tile="captains_log"],.panel[data-tile="captains_log"] var(--architect)|.card[data-tile="cards"],.panel[data-tile="cards"] var(--cardstock)|.card[data-tile="doc"],.panel[data-tile="doc"] var(--vitals)|.card[data-tile="newsstand"],.panel[data-tile="newsstand"] var(--downlink)|.card[data-tile="purser_due"],.panel[data-tile="purser_due"] var(--mint)|.card[data-tile="ship_status"] var(--steel)|.card[data-tile="weather"],.panel[data-tile="weather"] var(--wx)|.card[data-tile="wss_gm"],.panel[data-tile="wss_gm"] var(--wss)|.card[data-tile="yeoman"] var(--wren)', lamps.join('|'));
    const loose = rules.filter((x) => /var\(--lamp\)/.test(x.body) && !x.sel.split(',').every((p) => /^\.card\[data-tile="(bets_live|calendar|captains_log|cards|doc|hunter|newsstand|purser_due|ship_status|weather|wss_gm|yeoman)"\]|^\.hunter-|^\.dl-dot$|^\.dl-tab\[aria-pressed="true"\]$|^\.clog-date$|^\.cards-count$|^\.cards-new-mark$|^\.panel\[data-tile="(cards|doc|newsstand|purser_due|weather|wss_gm)"\] \.panel-title$|^\.panel\[data-tile="bets_live"\]:has\(\.wager-sheet\) \.panel-title$|^\.wager-ledger$|^\.wss-link$|^\.ship-bar-good \.ship-cell-on$|^\.wager-day\[aria-pressed="true"\]$/.test(p.trim())));
    check('  and read only by them', loose.length === 0, loose.map((x) => x.sel).join(' | '));
    const frame = rules.find((x) => /::before$/.test(x.sel) && x.sel.includes('[data-tile="hunter"]') && /clip-path/.test(x.body));
    check('HS3: four 12px brackets, 2px, in the lamp colour, one shared rule', !!frame && frame.sel.includes('[data-tile="yeoman"]') && /border: 2px solid var\(--lamp\)/.test(frame.body)
      && ['0 12px', '100% 12px', '100% calc(100% - 12px)', '0 calc(100% - 12px)'].every((x) => frame.body.includes(x)));
    check('HS12: one readout rule, the console face over mono, 11px, uppercase, dim', rules.filter((x) => x.sel === '.readout').length === 1
      && /font: 11px[^;]*'Helm Console',[^;]*monospace;[\s\S]*uppercase;[\s\S]*var\(--text-dim\)/.test(rules.find((x) => x.sel === '.readout').body));
    const mine = rules.filter((x) => /hunter/.test(x.sel));
    const moving = mine.filter((x) => /animation:|transition:/.test(x.body)).map((x) => `${x.sel}:${/none/.test(x.body)}`);
    check('HS13: one animation, the dot, and it is off under reduced motion', moving.join() === '.hunter-dot:false,.hunter-dot:true'
      && /@media \(prefers-reduced-motion: reduce\) \{ \.hunter-dot \{ animation: none; \} \}/.test(bare), moving.join());
    check('HS13: no gradient, glow or picture', !mine.some((x) => /gradient|shadow|url\(|filter:/.test(x.body)));
    check('the button is 56px and it and the clock never shrink', /\.hunter-console \.spoken-btn \{[^}]*width: 56px;[^}]*height: 56px;/.test(bare) && /\.spoken-btn \{[^}]*flex: 0 0 auto;/.test(bare) && /\.hunter-clock \{ flex: 0 0 auto; white-space: nowrap;/.test(bare));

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
