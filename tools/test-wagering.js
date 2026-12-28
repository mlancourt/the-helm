/**
 * Central Wagering (vault spec `Central-Wagering-Spec.md`, CW1–CW14).
 *
 * The board's own rules — chips, slates, the fold, the day strip — are in
 * test-tiles.js, the band's plan in test-band.js, the tickets in the bets
 * tests. This file holds what the one card adds: its frame and lamp, the
 * readout, the way into the Ledger, and a lane failing beside the others.
 *
 *   node tools/test-wagering.js
 */

const fs = require('fs');
const path = require('path');
const { El } = require('./dom-shim.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.error('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'docs', ...p), 'utf8');
const code = (f) => read('tiles', f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

async function main() {
  const bets = await import('../docs/tiles/bets_live.js');
  const { REGISTRY } = await import('../docs/tiles/_registry.js');
  const { createLiveBand } = await import('../docs/live/band.js');
  const { normalizeEvent, normalizeSummary } = await import('../docs/live/espn.js');
  const { ctTime } = await import('../docs/lib/fmt.js');
  const MOCK = JSON.parse(read('mock', 'helm-data.json'));
  const SLATE = JSON.parse(read('mock', 'espn-today.json'));

  const band = async (snap, fail = []) => {
    let live = null;
    await createLiveBand((x) => (live = x), {
      fetchScoreboard: async (league) => {
        if (fail.includes(league)) throw new Error('down');
        return (SLATE.leagues[league] || []).map((e) => normalizeEvent(e, league)).filter(Boolean);
      },
      fetchSummary: async (league, id) => normalizeSummary(SLATE.summaries[id] || {}, league),
    }).runOnce(snap);
    return live;
  };
  const draw = (tiles, live) => {
    const calls = [];
    const root = new El('div');
    const readout = new El('span');
    const stop = bets.render(root, tiles.bets_live, {
      id: 'bets_live', readout, live, snapshot: { tiles },
      actions: { openPanel: (title, build) => { const body = new El('div'); build(body); calls.push({ title, body }); } },
    });
    if (typeof stop === 'function') stop();
    const count = (c) => root.querySelectorAll('.' + c).length;
    return { root, readout, calls, count, text: root.textContent };
  };
  const tap = (n) => n.listeners.click[0]({ stopPropagation() {} });
  const T = MOCK.tiles;
  const LIVE = await band(MOCK);

  console.log('Central Wagering — the card');
  check('CW2: titled Central Wagering, no emoji, at 90, on the live feed', REGISTRY.bets_live.title === 'Central Wagering' && REGISTRY.bets_live.position === 90 && REGISTRY.bets_live.feed === 'live');
  const full = draw(T, LIVE);
  const order = ['bets-stats', 'bets-form', 'bets-lastcard', 'wager-sec', 'games', 'wager-chips', 'wager-days'].map((c) => full.root.childNodes.findIndex((n) => n.className.split(' ').includes(c)));
  check('top to bottom: book, form, last card, tickets, chips, strip', order.every((n, i) => n >= 0 && (!i || n > order[i - 1])), order.join());
  check('CW8: the two section labels, in the readout style', full.root.querySelectorAll('.wager-sec').map((n) => `${n.textContent}:${n.classList.contains('readout')}`).join() === 'OPEN TICKETS:true,THE BOARD:true');

  console.log('\nthe book (CW6)');
  const stats = Object.fromEntries(full.root.querySelectorAll('.stat').map((s) => [s.querySelector('.stat-label').textContent, s.querySelector('.stat-value').textContent]));
  check('five cells, in order', Object.keys(stats).join() === 'net,open,lean now,closed,record', Object.keys(stats).join());
  check('the record is printed as sent', stats.record === T.bets_live.data.record, stats.record);
  const units = full.root.querySelectorAll('.ticket-units').map((n) => Number(n.textContent.replace('−', '-').replace('u', '')));
  check('every row has a units figure', units.length > 0 && units.every(Number.isFinite), units.join());
  check('the labels are readouts and the figures are not', full.root.querySelectorAll('.stat').every((s) => s.querySelector('.stat-label').classList.contains('readout') && !s.querySelector('.stat-value').classList.contains('readout')));

  console.log('\nthe head (CW5)');
  const inPlay = new Set();
  for (const { games } of LIVE.today.leagues.values()) for (const g of games) if (g.state === 'in' && !g.dead) inPlay.add(g.id);
  for (const t of T.bets_live.data.tickets) for (const x of t.market === 'parlay' ? t.games : [t]) if (LIVE.games.get(String(x.espn_event_id))?.state === 'in') inPlay.add(String(x.espn_event_id));
  check('a dot, N LIVE and the fetch time, each game once', inPlay.size > 0 && full.readout.textContent === `●${inPlay.size} LIVE · ${ctTime(LIVE.fetched_at)}`, full.readout.textContent);
  const quiet = draw({ bets_live: { data: { tickets: [] } }, today_games: T.today_games }, { ...LIVE, today: { leagues: new Map() } });
  check('nothing in play: the time alone, no dot', quiet.readout.textContent === ctTime(LIVE.fetched_at), quiet.readout.textContent);
  const dead = draw(T, { ...LIVE, error: 'feed unavailable' });
  check('a failed fetch says FEED UNAVAILABLE', dead.readout.textContent === 'FEED UNAVAILABLE' && dead.readout.querySelectorAll('.wager-down').length === 1);
  const sick = draw(T, { ...LIVE, error: 'some feeds unavailable' });
  check('some feeds down: the readout stays, with one warn mark', sick.readout.textContent.includes('LIVE') && sick.readout.querySelectorAll('.wager-warn').length === 1 && sick.readout.querySelectorAll('.wager-down').length === 0, sick.readout.textContent);
  check('no band yet: nothing in the slot', draw(T, null).readout.childNodes.length === 0);

  console.log('\nthe Ledger (CW7)');
  const link = full.root.querySelector('.wager-ledger');
  check('LEDGER › on the form line', link.textContent === 'LEDGER ›' && full.root.querySelector('.bets-form').querySelectorAll('.wager-ledger').length === 1);
  tap(link);
  const led = full.calls[0].body;
  check('it opens The Ledger', full.calls[0].title === 'The Ledger');
  const parts = ['ledger-net', 'form-streak', 'ledger-spark', 'ledger-win', 'ledger-chip', 'ledger-sport', 'ledger-class', 'ledger-price', 'ledger-receipt', 'tile-foot'];
  check('the old face, then the old sheet', parts.every((c) => led.querySelectorAll('.' + c).length > 0) && led.childNodes[0].childNodes[0].className === 'ledger-face', parts.filter((c) => !led.querySelectorAll('.' + c).length).join());
  check('CW13: nothing on it is a lean', !/lean/i.test(led.textContent));
  for (const [name, tile] of [['no ledger tile', undefined], ['one in error', { ...T.bets_ledger, status: 'error' }], ['an empty one', { status: 'empty', data: null }], ['one with nothing in it', { status: 'ok', data: {} }]]) {
    const r = draw({ ...T, bets_ledger: tile }, LIVE);
    check(`${name}: no link and no word about it`, r.count('wager-ledger') === 0 && !/ledger/i.test(r.text));
  }
  const noForm = draw({ ...T, bets_live: { ...T.bets_live, data: { ...T.bets_live.data, form: null } } }, LIVE);
  check('no form line: the link is still there', noForm.count('wager-ledger') === 1);

  console.log('\none bad lane never blanks the others (CW12)');
  for (const [name, tile] of [['no today_games', undefined], ['one in error', { status: 'error', error: 'the board broke', data: null }]]) {
    const r = draw({ ...T, today_games: tile }, LIVE);
    check(`${name}: Board unavailable, under the tickets`, /Board unavailable ⚠︎/.test(r.text) && r.count('ticket') === full.count('ticket') && r.count('wager-ledger') === 1 && r.count('wager-days') === 0);
    if (tile) check('  its error is the tooltip', r.root.querySelector('.wager-warn').getAttribute('title') === 'the board broke');
  }
  const noTix = draw({ ...T, bets_live: { ...T.bets_live, data: { ...T.bets_live.data, tickets: [] } } }, LIVE);
  check('no tickets: No open tickets. and the whole board', /No open tickets\./.test(noTix.text) && noTix.count('wager-chip') === full.count('wager-chip') && noTix.count('wager-day') === 7);
  const ticketsDown = draw({ ...T, bets_live: { status: 'error', error: 'x', data: null } }, LIVE);
  check('the tickets in error: the board still draws', ticketsDown.count('wager-chip') > 0 && ticketsDown.count('wager-day') === 7);
  const gone = draw({ bets_live: { status: 'error', error: 'x', data: null } }, LIVE);
  check('both gone: the generic card, nothing laid out', gone.count('wager-sec') === 0 && gone.count('bets-stats') === 0 && gone.root.childNodes.length > 0);

  let threw = null;
  try {
    for (const junk of [null, 'x', 7, [], {}, { data: 'x' }, { data: [] }, { data: { leagues: 'x', days_ahead: 5, tickets: 'x', form: 3, curve: 'x' } }, { data: { leagues: [null, 4, { slug: 'a/b', filter: 'x' }], tickets: [null], days_ahead: [null] } }]) {
      draw({ ...T, today_games: junk }, LIVE);
      draw({ ...T, bets_ledger: junk }, LIVE).root.querySelectorAll('.wager-ledger').forEach(tap);
      if (junk && typeof junk === 'object' && !(junk.data && Array.isArray(junk.data.tickets))) draw({ ...T, bets_live: junk }, LIVE);
    }
  } catch (e) { threw = e; }
  check('a hostile shape in any payload never throws', !threw, threw && threw.stack);

  console.log('\nthe sources');
  const SRC = ['bets_live.js', 'today_games.js', 'bets_ledger.js'].map(code).join('\n');
  check('CW11: no Date is constructed and no day worked out', !/new Date\(|864e5|86400|setDate|getDay\(/.test(SRC));
  check('rule 10: no innerHTML', !/innerHTML/.test(SRC));
  check('CW13: the card never says settled of a ticket', !/\bsettled\b/i.test(full.text));

  console.log('\nthe lamp (CW3)');
  const CSS = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const uses = rules.filter((r) => /--wager\b/.test(r.body));
  check('--wager is #ff7a1a, declared in :root and read only by this card and its panel', uses.length === 2 && uses[0].sel === ':root' && /--wager: #ff7a1a;/.test(uses[0].body)
    && uses[1].sel.split(/,\s*/).join() === '.card[data-tile="bets_live"],.panel[data-tile="bets_live"]', uses.map((r) => r.sel).join(' | '));
  const lamp = rules.filter((r) => /var\(--lamp\)/.test(r.body)).flatMap((r) => r.sel.split(/,\s*/)).filter((s) => /bets_live|wager|bets-|stat(?!us)|ticket|ledger|tg-/.test(s));
  const allowed = ['.card[data-tile="bets_live"]::before', '.card[data-tile="bets_live"] .card-title', '.panel[data-tile="bets_live"]:has(.wager-sheet) .panel-title', '.wager-ledger', '.wager-day[aria-pressed="true"]'];
  check('the lamp is on the brackets, the titles, LEDGER › and the selected day alone', lamp.every((s) => allowed.includes(s)) && allowed.every((s) => lamp.includes(s)), lamp.join(' | '));
  check('the game sheet keeps its own head (CW2)', !rules.some((r) => r.sel.split(/,\s*/).includes('.panel[data-tile="bets_live"] .panel-title')));
  check('the retired cards\' rules live under this card', rules.flatMap((r) => r.sel.split(/,\s*/)).filter((s) => /\.(ledger|tg)-/.test(s) && !/::first-letter$/.test(s)).every((s) => s.trim().startsWith('[data-tile="bets_live"] ')));
  check('CW14: no animation of its own', !rules.some((r) => /wager/.test(r.sel) && /animation|transition/.test(r.body)));

  const woff = Buffer.from(/font-family: 'Helm Console';[\s\S]*?base64,([^)'"]+)/.exec(read('style.css'))[1], 'base64');
  check('the console face is under 15 KB', woff.length < 15 * 1024, String(woff.length));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
