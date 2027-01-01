/**
 * A suspended game (H-40, Matt's ruling): not dead and not graded. Its tickets
 * read N/A with `suspended`, add no units, and grade again once ESPN reports
 * the game in play or final. Also H-39's ticket ids on the page: nothing here
 * reads an id as anything but a name.
 *
 *   node tools/test-suspended.js
 */

const { El } = require('./dom-shim.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.error('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const MLB = 'baseball/mlb';
const NFL = 'football/nfl';
const KICK = '2026-10-03 13:10';
const STATUS = {
  live: { name: 'STATUS_IN_PROGRESS', state: 'in', detail: 'Top 6th', shortDetail: 'Top 6th' },
  final: { name: 'STATUS_FINAL', state: 'post', completed: true, detail: 'Final', shortDetail: 'Final' },
  pre: { name: 'STATUS_SCHEDULED', state: 'pre', detail: '1:10 PM EDT', shortDetail: '1:10 PM EDT' },
  // No real payload of one is in hand, so each of ESPN's three states is tried.
  'suspended (in)': { name: 'STATUS_SUSPENDED', state: 'in', detail: 'Suspended', shortDetail: 'Suspended' },
  'suspended (post)': { name: 'STATUS_SUSPENDED', state: 'post', detail: 'Suspended', shortDetail: 'Suspended' },
  'suspended (pre)': { name: 'STATUS_SUSPENDED', state: 'pre', detail: 'Suspended', shortDetail: 'Suspended' },
};
const SUSPENDED = Object.keys(STATUS).filter((k) => /^suspended/.test(k));
const event = (id, type, home = 5, away = 2) => ({
  id, date: '2026-10-03T18:10Z',
  competitions: [{
    status: { period: 6, displayClock: '0:00', type: STATUS[type] },
    competitors: [
      { homeAway: 'home', score: String(home), team: { abbreviation: 'HRK' } },
      { homeAway: 'away', score: String(away), team: { abbreviation: 'FND' } },
    ],
  }],
});
const ticket = (over) => ({
  id: 'bk-2026-10-03-0a1b2c3d', league: MLB, espn_event_id: 'g1', game: 'Founders @ Hawks', kick_ct: KICK, sport: '⚾', class: 'core',
  market: 'ml', side: 'home', line: null, player: null, label: 'Hawks ML', stake_u: 1, price: '-120', to_win_u: 0.83, p0: 0.545, ...over,
});

(async () => {
  const { normalizeEvent, scoreLine } = await import('../docs/live/espn.js');
  const { gradeTicket, gradeParlay } = await import('../docs/live/graders.js');
  const { leanProb } = await import('../docs/live/lean.js');
  const { createLiveBand, nextDelay, PRE_MS } = await import('../docs/live/band.js');
  const bets = await import('../docs/tiles/bets_live.js');
  const { ctToday } = await import('../docs/lib/fmt.js');

  console.log('the grade');
  const MARKETS = ['ml', 'spread', 'spread_1h', 'total_over', 'total_under', 'team_total_over', 'team_total_under', 'draw', 'dc', 'btts', 'anytime_td', 'anytime_goal'];
  for (const s of SUSPENDED) {
    const g = normalizeEvent(event('g1', s), MLB);
    check(`${s}: not dead, not in play, not final`, g.dead === false && !['in', 'post', 'pre'].includes(g.state), `${g.dead} ${g.state}`);
    const said = MARKETS.map((m) => gradeTicket(ticket({ market: m, line: 1.5, player: 'Okafor' }), g, { scoringPlays: [], keyEvents: [] }));
    check(`${s}: every market reads N/A, suspended`, said.every((x) => x.state === 'unsupported' && x.label === 'N/A' && x.why === 'suspended' && x.margin === null), said.map((x) => `${x.state}:${x.why}`).join());
    check(`${s}: no chance is priced and no units count`, leanProb(ticket(), said[0], g) === null && bets.ticketUnits(ticket(), said[0], g).value === 0);
  }
  const graded = (type, t = ticket()) => gradeTicket(t, normalizeEvent(event('g1', type), MLB)).state;
  check('back in play it leads, at the final it wins', graded('live') === 'lead' && graded('final') === 'win');
  check('postponed is still dead', normalizeEvent({ ...event('g1', 'pre'), competitions: [{ ...event('g1', 'pre').competitions[0], status: { type: { name: 'STATUS_POSTPONED', state: 'post' } } }] }, MLB).dead === true);

  console.log('\na parlay');
  const box = (name, yds) => ({ players: [{ team: { abbreviation: 'HRK' }, statistics: [{ name: 'rushing', keys: ['rushingAttempts', 'rushingYards'], athletes: [{ athlete: { id: '1', displayName: name }, stats: ['9', String(yds)] }] }] }] });
  const leg = (player) => ({ label: `${player} O49.5`, market: 'player_rush_yds', player, side: 'over', line: 49.5 });
  const slot = (id, type, summary) => ({ game: normalizeEvent(event(id, type), NFL), summary });
  const say = (legs, games) => { const g = gradeParlay({ market: 'parlay', legs }, games); return [g.state, g.label, ...g.legs.map((l) => `${l.state}/${l.why}`)].join(' | '); };
  const S = 'suspended (in)';
  check('its one game suspended: N/A, leg and ticket', say([leg('Kenneth Okafor')], [slot('a', S, box('Kenneth Okafor', 80))]) === 'unsupported | N/A | unsupported/suspended', say([leg('Kenneth Okafor')], [slot('a', S, box('Kenneth Okafor', 80))]));
  check('  with no box score too', say([leg('Kenneth Okafor')], [slot('a', S)]) === 'unsupported | N/A | unsupported/suspended', say([leg('Kenneth Okafor')], [slot('a', S)]));
  const won = slot('b', 'final', box('Tobias Varga', 90));
  const lost = slot('b', 'final', box('Tobias Varga', 10));
  const two = [leg('Kenneth Okafor'), leg('Tobias Varga')];
  check('the other leg won: the ticket waits on N/A', /^unsupported \| N\/A \| unsupported\/suspended \| win\//.test(say(two, [slot('a', S, box('Kenneth Okafor', 80)), won])), say(two, [slot('a', S, box('Kenneth Okafor', 80)), won]));
  check('the other leg lost: DEAD, whatever the suspended game does', /^dead \| DEAD \| unsupported\/suspended \| lose\//.test(say(two, [slot('a', S, box('Kenneth Okafor', 80)), lost])));
  check('a player in no box score is not given a zero', /unsupported\/suspended/.test(say([leg('Kenneth Okafor')], [slot('a', S, box('Someone Else', 3)), won])), say([leg('Kenneth Okafor')], [slot('a', S, box('Someone Else', 3)), won]));
  check('resumed and final it grades', /^win \| WIN/.test(say(two, [slot('a', 'final', box('Kenneth Okafor', 80)), won])));

  // ------------------------------------------------------------ the board
  const pass = async (band, tickets, type) => {
    band.type = type;
    return band.run({ schema: 1, tiles: { bets_live: { data: { tickets } } } });
  };
  const makeBand = () => {
    const box2 = { type: '', live: null, summaries: 0 };
    const b = createLiveBand((x) => (box2.live = x), {
      fetchScoreboard: async (league) => [normalizeEvent(event('g1', box2.type), league)],
      fetchSummary: async () => { box2.summaries++; return {}; },
    });
    box2.run = (snap) => b.runOnce(snap);
    return box2;
  };
  const draw = (tickets, live, actions = {}) => {
    const root = new El('div');
    const readout = new El('span');
    const tile = { status: 'ok', data: { net_u: 0, open_u: 1, record: '0-0', tickets } };
    const stop = bets.render(root, tile, { id: 'bets_live', readout, live, snapshot: { tiles: { bets_live: tile } }, actions });
    if (typeof stop === 'function') stop();
    const stats = Object.fromEntries(root.querySelectorAll('.stat').map((s) => [s.querySelector('.stat-label').textContent, s.querySelector('.stat-value').textContent]));
    return { root, stats, readout, text: root.textContent };
  };

  console.log('\nthe card, through a suspension and back');
  {
    const band = makeBand();
    const T = [ticket()];
    await pass(band, T, 'live');
    draw(T, band.live);
    const cadence = await pass(band, T, S);
    check('the band keeps looking, every five minutes, and fetches no summary', nextDelay(cadence) === PRE_MS && band.summaries === 0, `${nextDelay(cadence)} ${band.summaries}`);
    const sheets = [];
    let asked = 0;
    const r = draw(T, band.live, { fetchSummary: async () => { asked++; throw new Error('down'); }, openPanel: (title, build) => { const body = new El('div'); sheets.push({ title, body, stop: build(body) }); } });
    check('the row: N/A, suspended', r.root.querySelector('.ticket').querySelector('.pill').textContent === 'N/A' && r.root.querySelector('.ticket-why').textContent === 'suspended');
    check('lean now and closed are flat', r.stats['lean now'] === '0.00u' && r.stats.closed === '0.00u', JSON.stringify(r.stats));
    check('the header prints the score, not a final and not a kick', r.root.querySelector('.game-status').textContent === `${scoreLine(band.live.games.get('g1'))}  ·  suspended`, r.root.querySelector('.game-status').textContent);
    check('nothing glows and no game counts as live', !/flip-/.test(r.root.querySelector('.ticket').className) && !/LIVE/.test(r.readout.textContent), r.root.querySelector('.ticket').className);
    r.root.querySelector('.game').listeners.click[0]({ stopPropagation() {} });
    await new Promise((done) => setTimeout(done, 0));
    check('the sheet says suspended and asks for the plays once', asked === 1 && sheets[0].body.querySelector('.game-status').textContent === 'suspended' && sheets[0].body.querySelector('.gs-need').textContent === 'suspended' && !/Fetching/.test(sheets[0].body.textContent), sheets[0].body.textContent);
    sheets[0].stop();
    await pass(band, T, 'live');
    const back = draw(T, band.live);
    check('play resumes: LEADING, with a figure, and still no glow', back.root.querySelector('.ticket').querySelector('.pill').textContent === 'LEADING' && back.stats['lean now'] !== '0.00u' && !/flip-/.test(back.root.querySelector('.ticket').className));
    await pass(band, T, 'final');
    const end = draw(T, band.live);
    check('at the final: WIN, and closed counts it', end.root.querySelector('.ticket').querySelector('.pill').textContent === 'WIN' && end.stats.closed === '+0.83u', JSON.stringify(end.stats));
  }
  {
    const P = [ticket({ id: 'bk-2026-10-03-9f8e7d6c', market: 'parlay', side: null, p0: undefined, label: 'two legs', legs: [leg('Kenneth Okafor')], games: [{ game: 'Founders @ Hawks', league: NFL, espn_event_id: 'g1', home: 'HRK', away: 'FND', kick_ct: KICK }] })];
    const band = makeBand();
    await pass(band, P, S);
    const r = draw(P, band.live);
    const chip = r.root.querySelector('.parlay-dot');
    check('a parlay card: N/A on the foot, a suspended game on its chip, no units', r.root.querySelector('.parlay-foot').querySelector('.pill').textContent === 'N/A' && chip.getAttribute('aria-label') === 'suspended' && r.root.querySelectorAll('.parlay-kick').length === 0 && r.stats['lean now'] === '0.00u', r.text);
  }

  console.log('\nthe board');
  {
    const { openLeague, readBoard } = await import('../docs/tiles/today_games.js');
    const game = normalizeEvent(event('g1', S), MLB);
    const league = { id: 'mlb', slug: MLB, label: 'MLB', emoji: '⚾' };
    const tile = { status: 'ok', data: { date_ct: ctToday(), leagues: [league], watch_map: {}, local_teams: {} } };
    const ctx = { live: { today: { date_ct: ctToday(), leagues: new Map([[MLB, { games: [game], ok: true }]]) } }, snapshot: { tiles: { today_games: tile } }, actions: {} };
    let body = null;
    ctx.actions.openPanel = (_, build) => { body = new El('div'); build(body); };
    openLeague(readBoard(tile, ctx), readBoard(tile, ctx).leagues[0], ctx);
    check('a slate row reads the score and suspended', body && body.querySelector('.tg-status').textContent === 'FND 2 – 5 HRK  ·  suspended', body && body.textContent);
  }

  console.log('\nticket ids from the bet (H-39)');
  {
    // Two of the same bet, then a new row above them: an id still names its own ticket.
    const a = ticket();
    const b = ticket({ id: 'bk-2026-10-03-0a1b2c3d-2', side: 'away', label: 'Founders ML', stake_u: 2 });
    const fresh = ticket({ id: 'bk-2026-10-03-77777777', label: 'Hawks ML again' });
    const band = makeBand();
    await pass(band, [a, b], 'live');
    draw([a, b], band.live);
    await pass(band, [fresh, a, b], 'live');
    const r = draw([fresh, a, b], band.live);
    check('each row keeps its own grade, suffix and all', r.root.querySelectorAll('.ticket').map((n) => n.querySelector('.pill').textContent).join() === 'LEADING,LEADING,TRAILING');
    check('a row added above moves nothing: no glow', r.root.querySelectorAll('.ticket').every((n) => !/flip-/.test(n.className)));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
