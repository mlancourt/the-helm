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
  check('H2-33: failed tickets read unavailable, never an empty book', /Tickets unavailable/.test(ticketsDown.text) && !/No open tickets|0\.00u/.test(ticketsDown.text), ticketsDown.text.slice(0, 120));
  {
    // H2-68: one hostile entry in the list must not take the card down.
    let out = null;
    try { out = draw({ ...T, bets_live: { ...T.bets_live, data: { ...T.bets_live.data, tickets: [null, 'x', ...T.bets_live.data.tickets] } } }, LIVE); } catch (e) { out = { text: e.message, count: () => 0 }; }
    check('H2-68: a null in the ticket list draws every real ticket', out.count('ticket') === full.count('ticket') && out.count('bets-stats') === 1, out.text.slice(0, 120));
  }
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

  console.log('\nopen tickets a day at a time (WD1–WD13)');
  {
    const { ctToday, units } = await import('../docs/lib/fmt.js');
    const today = ctToday();
    const face = (f) => JSON.parse(read('mock', `wager-${f}.json`));
    const copy = (x) => JSON.parse(JSON.stringify(x));
    // A module of its own per case: the open day is module state (WD5), and one case must not choose for the next.
    let copies = 0;
    const fresh = async () => {
      const url = `../docs/tiles/bets_live.js?days=${++copies}`;
      const mod = await import(url);
      return (tiles, live) => {
        const root = new El('div');
        const readout = new El('span');
        const stop = mod.render(root, tiles.bets_live, { id: 'bets_live', readout, live, snapshot: { tiles }, actions: { openPanel() {} } });
        if (typeof stop === 'function') stop();
        return { root, readout };
      };
    };
    // The fixtures were written on some earlier day: move the first entry's date to today's, with its tickets.
    const onToday = (snap) => {
      const d = snap.tiles.bets_live.data;
      const was = d.days[0].date;
      d.days[0].date = today;
      for (const t of d.tickets) if (t.day === was) t.day = today;
      return snap;
    };
    const rowsOf = (r) => r.root.querySelectorAll('.bets-day');
    const openOf = (r) => rowsOf(r).map((b) => b.getAttribute('aria-expanded')).join();
    const labelOf = (b) => b.querySelector('.bets-day-label').textContent;
    const sumOf = (b) => b.querySelector('.bets-day-sum').textContent;
    const cardsOf = (r) => r.root.querySelectorAll('.game').map((g) => g.querySelector('.game-title').textContent);
    const statOf = (r, name) => r.root.querySelectorAll('.stat').filter((s) => s.querySelector('.stat-label').textContent === name).map((s) => s.querySelector('.stat-value').textContent).join();
    const tap = (row, r) => row.listeners.click[0]({
      stopPropagation() {},
      currentTarget: { getBoundingClientRect: () => { const kids = r.root.querySelector('.bets-days').childNodes; return { top: 100 * kids.slice(0, kids.indexOf(row)).reduce((n, k) => n + k.childNodes.filter((c) => c.className.split(' ').includes('game')).length, 0) }; } },
    });
    const flips = (r) => r.root.querySelectorAll('.flip-up,.flip-down').length;

    const BOOK = onToday(face('book-days'));
    const live = await band(BOOK);
    const D = BOOK.tiles.bets_live.data;
    const show = await fresh();
    const one = show(BOOK.tiles, live);
    check('WD3: a row per entry, in order, the label as sent, TODAY on today\'s alone', rowsOf(one).map(labelOf).join('|') === D.days.map((d, i) => (i ? '' : 'TODAY · ') + d.label).join('|') && D.days.length === 3, rowsOf(one).map(labelOf).join('|'));
    check('  the count and stake as sent, one bet in the singular', rowsOf(one).map(sumOf).join('|') === D.days.map((d) => `${d.n} ${d.n === 1 ? 'bet' : 'bets'} · ${units(d.stake_u)}`).join('|') && sumOf(rowsOf(one)[2]).startsWith('1 bet ·'), rowsOf(one).map(sumOf).join('|'));
    check('  each row a button; its label a readout, its count and stake not', rowsOf(one).every((b) => b.tagName === 'BUTTON' && b.getAttribute('type') === 'button' && b.querySelector('.bets-day-label').classList.contains('readout') && !b.querySelector('.bets-day-sum').classList.contains('readout')));
    check('WD4: the first is open with no choice made', openOf(one) === 'true,false,false');
    check('  under OPEN TICKETS, over THE BOARD', (() => { const k = one.root.childNodes.map((n) => n.className); const i = k.indexOf('bets-days'); return /wager-sec/.test(k[i - 1]) && k.lastIndexOf('wager-sec readout') > i; })());

    // Every card there is, in B7 order, as the same payload without `days` draws them.
    const flat = copy(BOOK);
    delete flat.tiles.bets_live.data.days;
    const old = (await fresh())(flat.tiles, live);
    const dayOfGame = new Map(D.tickets.map((t) => [t.market === 'parlay' ? `🎟️${t.game}` : `${t.sport}${t.game}`, t.day]).reverse());
    const inOrder = (date) => cardsOf(old).filter((c) => dayOfGame.get(c) === date).join('|');
    const under = (r, i) => { const kids = r.root.querySelector('.bets-days').childNodes; return kids[i * 2 + 1].querySelectorAll('.game').length; };
    check('WD6: only the open day\'s cards are drawn, in B7 order, under its row', cardsOf(one).join('|') === inOrder(today) && cardsOf(one).length > 1 && under(one, 0) === cardsOf(one).length, cardsOf(one).join('|'));
    const lean = [statOf(one, 'lean now'), statOf(one, 'closed')].join();
    let rowSum = 0;
    const addRows = (r) => { for (const n of r.root.querySelectorAll('.ticket-units')) if (!/idle/.test(n.className) && n.textContent !== '—') rowSum += Number(n.textContent.replace('−', '-').replace('u', '')); };
    addRows(one);

    check('WD8: no dot on the open row, nor on a day with nothing in play', one.root.querySelector('.bets-days').querySelectorAll('.tg-dot').length === 0 && cardsOf(one).length > 0);
    tap(rowsOf(one)[1], one);
    check('WD4: a tap opens that day and leaves the other open', openOf(one) === 'true,true,false' && under(one, 0) > 1 && under(one, 1) > 0 && under(one, 0) + under(one, 1) === cardsOf(one).length);
    tap(rowsOf(one)[0], one);
    check('  a tap on an open row folds it', openOf(one) === 'false,true,false' && cardsOf(one).join('|') === inOrder(D.days[1].date) && under(one, 1) === cardsOf(one).length);
    check('WD8: the folded day with a game in play wears the dot, and no other row', rowsOf(one).map((b) => b.querySelectorAll('.tg-dot').length).join() === '1,0,0');
    check('WD7: opening a day replays no flip', flips(one) === 0);
    addRows(one);
    tap(rowsOf(one)[1], one);
    check('  every day can be folded at once', openOf(one) === 'false,false,false' && cardsOf(one).length === 0);
    tap(rowsOf(one)[1], one);

    const tick = show(BOOK.tiles, { ...live, fetched_at: new Date(Date.parse(live.fetched_at) + 20000).toISOString() });
    check('WD5: the choice survives a feed tick', openOf(tick) === 'false,true,false');
    check('WD7: lean now and closed are the same figures whichever day is open', [statOf(tick, 'lean now'), statOf(tick, 'closed')].join() === lean && statOf(old, 'lean now') === statOf(one, 'lean now'), lean);
    check('  and the head counts the games on every day', tick.readout.textContent.split(' ·')[0] === old.readout.textContent.split(' ·')[0] && /LIVE/.test(tick.readout.textContent));
    const next = copy(BOOK);
    next.generated_at = 'later';
    check('  and a new snapshot', openOf(show(next.tiles, live)) === 'false,true,false');
    tap(rowsOf(tick)[1], tick);
    tap(rowsOf(tick)[2], tick);
    check('a parlay is under its own day', openOf(tick) === 'false,false,true' && tick.root.querySelectorAll('.game-parlay').length === 1 && cardsOf(tick).length === 1);
    addRows(tick);
    check('  lean now is still the sum of every row, across the days', Math.abs(rowSum - Number(lean.split(',')[0].replace('−', '-').replace('u', ''))) < 0.005, `${rowSum} vs ${lean}`);
    const without = copy(BOOK);
    without.tiles.bets_live.data.days.pop();
    without.tiles.bets_live.data.tickets = D.tickets.filter((t) => t.day !== D.days[2].date);
    check('a day that is gone changes nothing for the rest', openOf(show(without.tiles, live)) === 'false,false');

    // A ticket on a folded day turns: its day opened afterwards is old news.
    {
      const s = await fresh();
      const r = s(BOOK.tiles, live);
      tap(rowsOf(r)[0], r);
      const grades = new Map(live.grades);
      const t = D.tickets.find((x) => x.day === today && x.market === 'spread' && grades.get(x.id).state !== 'pre');
      grades.set(t.id, { ...grades.get(t.id), state: grades.get(t.id).state === 'lose' ? 'win' : 'lose' });
      const turned = s(BOOK.tiles, { ...live, grades });
      tap(rowsOf(turned)[0], turned);
      check('WD7: a flip on a folded day is remembered, not replayed when it opens', flips(turned) === 0 && cardsOf(turned).length > 1);
      const control = await fresh();
      control(BOOK.tiles, live);
      check('  the same flip on the open day still glows', flips(control(BOOK.tiles, { ...live, grades })) === 1);
      const after = s(BOOK.tiles, { ...live, grades });
      check('  and the tick after the tap glows nothing either', flips(after) === 0);
    }
    // recordSweat: two passes with today folded, and today's rows still have their lines.
    {
      const s = await fresh();
      const first = s(BOOK.tiles, live);
      tap(rowsOf(first)[0], first);
      const r = s(BOOK.tiles, { ...live, fetched_at: new Date(Date.parse(live.fetched_at) + 20000).toISOString() });
      tap(rowsOf(r)[0], r);
      check('WD7: a folded day\'s sweat lines kept their points', r.root.querySelectorAll('.bets-sweat').length > 0);
    }

    const stray = copy(BOOK);
    stray.tiles.bets_live.data.tickets.find((t) => t.market === 'parlay' && t.day !== today).day = '1999-01-01';
    delete stray.tiles.bets_live.data.tickets.find((t) => t.day === D.days[1].date).day;
    const strays = (await fresh())(stray.tiles, live);
    check('WD6: a ticket whose day has no row is drawn with the first', cardsOf(strays).length === cardsOf((await fresh())(BOOK.tiles, live)).length + 2, String(cardsOf(strays).length));

    const LATER = face('book-later');
    LATER.tiles.bets_live.data.days.forEach((d, i) => { d.date = `2999-01-0${i + 1}`; });
    LATER.tiles.bets_live.data.tickets.forEach((t) => { t.day = t.market === 'parlay' ? '2999-01-02' : '2999-01-01'; });
    const later = (await fresh())(LATER.tiles, live);
    check('nothing on today: two rows, neither TODAY, the first open', openOf(later) === 'true,false' && !rowsOf(later).some((b) => /TODAY/.test(labelOf(b))));

    console.log('  the today cell (WD9)');
    check('the entry\'s stake, straight after open', one.root.querySelectorAll('.stat-label').map((n) => n.textContent).join() === 'net,open,today,lean now,closed,record' && statOf(one, 'today') === units(D.days[0].stake_u), statOf(one, 'today'));
    check('  in open\'s style and tone', one.root.querySelectorAll('.stat').slice(1, 3).every((s) => s.className === 'stat'));
    check('no entry for today: units(0)', statOf(later, 'today') === units(0));
    const none = (await fresh())(face('no-tickets').tiles, live);
    check('WD12: an empty book keeps the cell and has no rows', statOf(none, 'today') === units(0) && rowsOf(none).length === 0 && /No open tickets\./.test(none.root.textContent));

    console.log('  an older or broken payload (WD11)');
    const OLD = face('book-old');
    check('the mock\'s old face has neither key', !('days' in OLD.tiles.bets_live.data) && OLD.tiles.bets_live.data.tickets.every((t) => !('day' in t)));
    for (const [name, days] of [['absent', undefined], ['not an array', { date: today }], ['empty with tickets', []], ['holding junk', [{ date: today, label: 'x', n: 1, stake_u: 1 }, null]], ['holding no date', [{ label: 'x' }]], ['holding a numeric date', [{ date: 7 }]]]) {
      const snap = copy(BOOK);
      if (days === undefined) delete snap.tiles.bets_live.data.days;
      else snap.tiles.bets_live.data.days = days;
      let r = null;
      let err = null;
      try { r = (await fresh())(snap.tiles, live); } catch (e) { err = e; }
      check(`days ${name}: every card on the face, no rows, no today cell`, !err && rowsOf(r).length === 0 && statOf(r, 'today') === '' && r.root.querySelectorAll('.stat').length === 5 && cardsOf(r).join('|') === cardsOf(old).join('|') && r.root.querySelectorAll('.game').length > cardsOf(one).length, err && err.stack);
    }
    const mean = copy(BOOK);
    mean.tiles.bets_live.data.days = [{ date: today }, { date: 'x', label: '<b>x</b>', n: null, stake_u: 'y' }];
    let meanErr = null;
    try { (await fresh())(mean.tiles, live); } catch (e) { meanErr = e; }
    check('entries with only a date never throw', !meanErr, meanErr && meanErr.stack);
  }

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
  const allowed = ['.card[data-tile="bets_live"]::before', '.card[data-tile="bets_live"] .card-title', '.panel[data-tile="bets_live"]:has(.wager-sheet) .panel-title', '.wager-ledger', '.wager-day[aria-pressed="true"]', '.card[data-tile="bets_live"] .bets-day[aria-expanded="true"] .bets-day-label'];
  check('the lamp is on the brackets, the titles, LEDGER ›, the selected day and the open day\'s label alone', lamp.every((s) => allowed.includes(s)) && allowed.every((s) => lamp.includes(s)), lamp.join(' | '));
  check('the game sheet keeps its own head (CW2)', !rules.some((r) => r.sel.split(/,\s*/).includes('.panel[data-tile="bets_live"] .panel-title')));
  check('the retired cards\' rules live under this card', rules.flatMap((r) => r.sel.split(/,\s*/)).filter((s) => /\.(ledger|tg)-/.test(s) && !/::first-letter$/.test(s)).every((s) => s.trim().startsWith('[data-tile="bets_live"] ')));
  check('CW14: no animation of its own', !rules.some((r) => /wager/.test(r.sel) && /animation|transition/.test(r.body)));

  const dayRules = rules.filter((r) => /\.bets-day/.test(r.sel));
  check('WD: the rows are scoped to the card, tokens only, no motion', dayRules.length > 0 && dayRules.every((r) => r.sel.split(/,\s*/).every((s) => /^(\.card)?\[data-tile="bets_live"\] /.test(s)) && !/#[0-9a-f]{3}|rgb|animation|transition/i.test(r.body)));
  check('WD3: 44px to the thumb, tabular figures', dayRules.some((r) => /min-height: 44px/.test(r.body)) && dayRules.some((r) => /bets-day-sum/.test(r.sel) && /tabular-nums/.test(r.body)));

  const woff = Buffer.from(/font-family: 'Helm Console';[\s\S]*?base64,([^)'"]+)/.exec(read('style.css'))[1], 'base64');
  check('the console face is under 15 KB', woff.length < 15 * 1024, String(woff.length));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
