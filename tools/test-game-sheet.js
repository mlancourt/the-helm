#!/usr/bin/env node
/**
 * The Helm — the bets_live game sheet (vault spec
 * `Bets-Live-Game-Sheet-Spec.md`, B36–B46). Node, zero deps, on the shared DOM
 * shim. Every team, player, play and ticket here is invented (rule 1).
 *
 *   node tools/test-game-sheet.js
 *
 * Under test: the summary reader per sport, the need and pace lines, the
 * replay against leanProb(), the tint and emoji tables cell by cell, and the
 * sheet itself — what it fetches, what it keeps across a refetch, its teardown.
 */

const fs = require('node:fs');
const path = require('node:path');
const { El } = require('./dom-shim.js');
const { slate, COLLEGE_EVT, PARLAY_EVT } = require('./mock-espn.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}
const eq = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const settle = () => new Promise((r) => setImmediate(r));

const NFL = 'football/nfl';
const NBA = 'basketball/nba';
const CBB = 'basketball/mens-college-basketball';
const EPL = 'soccer/eng.1';

const header = (state = 'in', period = 3, displayClock = '8:00') => ({
  competitions: [{
    status: { type: { state }, period, displayClock },
    competitors: [
      { id: 'H1', homeAway: 'home', team: { id: 'H1', abbreviation: 'OAK' } },
      { id: 'A1', homeAway: 'away', team: { id: 'A1', abbreviation: 'ELM' } },
    ],
  }],
});
const TEAMS = { home: { id: 'H1', abbr: 'OAK' }, away: { id: 'A1', abbr: 'ELM' } };
const game = (over = {}) => ({
  id: 'g1', league: NFL, state: 'in', dead: false, detail: '8:00 - 3rd', period: 3, clock: '8:00',
  home: { abbr: 'OAK', score: 17, linescores: [7, 7, 3] },
  away: { abbr: 'ELM', score: 20, linescores: [10, 7, 3] },
  ...over,
});
const ticket = (over = {}) => ({
  id: 't1', league: NFL, espn_event_id: 'g1', game: 'Elm at Oak', kick_ct: '2030-01-06 12:00', market: 'spread', side: 'away',
  line: -3.5, player: null, label: 'Elm -3.5', stake_u: 1, price: -110, class: 'core', sport: '🏈', to_win_u: 0.91, p0: 0.52, ...over,
});

(async () => {
  const E = await import('../docs/live/espn.js');
  const G = await import('../docs/live/graders.js');
  const L = await import('../docs/live/lean.js');
  const P = await import('../docs/live/plays.js');

  // ------------------------------------------------------------- the reader
  console.log('\nB37 — the summary reader');
  {
    const fp = (id, over = {}) => ({
      id, type: { text: 'Rush' }, text: `play ${id}`, period: { number: 1 }, clock: { displayValue: '14:00' }, homeScore: 0, awayScore: 0,
      scoringPlay: false, isTurnover: false, isPenalty: false, statYardage: 4, start: { team: { id: 'A1' } }, end: { downDistanceText: '2nd & 6 at ELM 40' }, ...over,
    });
    const cur = { description: '2 plays, 9 yards', team: { abbreviation: 'ELM' }, plays: [fp('2'), fp('3', { statYardage: 5 })] };
    const f = E.normalizeSummary({ header: header(), scoringPlays: [{ id: 's' }], boxscore: { players: [{ x: 1 }] }, drives: { previous: [{ plays: [fp('1')] }, cur], current: cur } }, NFL);
    eq('football: a play in previous and current is read once, in order', f.plays.map((p) => p.id), ['1', '2', '3']);
    eq('  …every field of a play', f.plays[0], { id: '1', period: 1, clock: '14:00', text: 'play 1', type: 'Rush', teamId: 'A1', home: 0, away: 0, scoring: false, turnover: false, penalty: false, yards: 4, down: '2nd & 6 at ELM 40', value: null });
    eq('  …the drive in progress; no spots sent, no numbers', f.drive, { abbr: 'ELM', description: '2 plays, 9 yards', toGo: null, distance: null, from: null });
    {
      // B59, as ESPN sends it: the kickoff leads the drive, measured for the kicking team.
      const spot = (id, yardsToEndzone, distance) => ({ team: { id }, yardsToEndzone, distance });
      const kick = fp('k', { type: { text: 'Kickoff' }, start: spot('H1', 65, 0), end: spot('A1', 75, 10) });
      const run = fp('r', { start: spot('A1', 75, 10), end: spot('A1', 69, 4) });
      const punt = fp('u', { type: { text: 'Punt' }, start: spot('A1', 69, 4), end: spot('H1', 80, 10) });
      const drive = (...plays) => { const d = E.normalizeSummary({ header: header(), drives: { current: { team: { id: 'A1', abbreviation: 'ELM' }, plays } } }, NFL).drive; return [d.toGo, d.distance, d.from]; };
      eq('  …its three spots, the start off the offense’s own first play', drive(kick, run), [69, 4, 75]);
      eq('  …a punt ends in the other team’s yards: not read', drive(kick, run, punt), [null, null, 75]);
      eq('  …no plays at all', drive(), [null, null, null]);
    }
    eq('  …teams', f.teams, TEAMS);
    eq('  …status', f.status, { state: 'in', period: 3, clock: '8:00' });
    check('  …the three old keys are ESPN’s own', f.scoringPlays[0].id === 's' && f.players[0].x === 1 && f.keyEvents.length === 0);
    check('  …no drive once it is over', E.normalizeSummary({ header: header('post'), drives: { current: cur } }, NFL).drive === null);

    const b = E.normalizeSummary({ header: header(), plays: [
      { id: 'b1', type: { text: 'JumpShot' }, text: 'makes three', period: { number: 1 }, clock: { displayValue: '11:00' }, homeScore: 3, awayScore: 0, scoringPlay: true, scoreValue: 3, team: { id: 'H1' } },
      { id: 'b2', type: { text: 'Bad Pass\nTurnover' }, text: 'bad pass', period: { number: 1 }, clock: { displayValue: '10:40' }, homeScore: 3, awayScore: 0, team: { id: 'A1' } },
    ] }, NBA);
    eq('basketball: score, team, value', [b.plays[0].home, b.plays[0].teamId, b.plays[0].value, b.plays[0].scoring], [3, 'H1', 3, true]);
    eq('  …a turnover by its type; no yards, no drive', [b.plays[0].turnover, b.plays[1].turnover, b.plays[1].yards, b.drive], [false, true, null, null]);

    const s = E.normalizeSummary({ header: header('in', 2, "61'"), keyEvents: [{ id: 'k', type: { text: 'Goal' }, text: 'Goal!', period: { number: 1 }, clock: { displayValue: "23'" }, scoringPlay: true, team: { id: 'H1' } }], commentary: [{ time: { displayValue: "2'" }, text: 'Corner.' }] }, EPL);
    eq('soccer: key events, no running score', [s.plays.length, s.plays[0].scoring, s.plays[0].home, s.plays[0].teamId], [1, true, null, 'H1']);
    eq('  …the commentary', s.commentary, [{ clock: "2'", text: 'Corner.' }]);
    for (const sport of [NFL, NBA, EPL, 'baseball/mlb', 'hockey/nhl', '']) {
      for (const j of [{}, null, { plays: 7, drives: 'x', header: { competitions: [null] }, keyEvents: null }]) {
        let r = null;
        try { r = E.normalizeSummary(j, sport); } catch { /* r stays null */ }
        check(`${sport || 'no league'}: ${JSON.stringify(j)} → every key defaulted`, r && [r.plays, r.scoringPlays, r.keyEvents, r.players].every((a) => Array.isArray(a) && !a.length) && r.drive === null && r.teams === null && r.status === null);
      }
    }
  }

  // ----------------------------------------------------------- need and pace
  console.log('\nB40 — the need line, every row');
  const need = (t, g = game()) => P.needLine(ticket(t), g, G.gradeTicket(ticket(t), g));
  const at = (away, home, over = {}) => game({ away: { abbr: 'ELM', score: away }, home: { abbr: 'OAK', score: home }, ...over });
  eq('ml, ahead', need({ market: 'ml', line: null }), 'ELM to win · up 3');
  eq('ml, behind', need({ market: 'ml', line: null }, at(13, 17)), 'ELM to win · down 4');
  eq('ml, level', need({ market: 'ml', line: null }, at(17, 17)), 'ELM to win · level');
  eq('spread −3.5', need({ line: -3.5 }), 'ELM by 4+ · up 3');
  eq('spread +3.5', need({ line: 3.5 }, at(13, 17)), 'ELM to win, or lose by 3 or fewer · down 4');
  eq('spread −3, the whole-number push', need({ line: -3 }), 'ELM by 4+ (3 pushes) · up 3');
  eq('spread off the home side', need({ side: 'home', line: -6.5 }), 'OAK by 7+ · down 3');
  eq('total_over 44.5', need({ market: 'total_over', side: null, line: 44.5 }), '45+ points · 37 so far, 8 to go');
  eq('total_under 44.5', need({ market: 'total_under', side: null, line: 44.5 }), '44 or fewer · 37 so far, 7 to spare');
  eq('total_over 44, the push', need({ market: 'total_over', side: null, line: 44 }), '45+ points (44 pushes) · 37 so far, 8 to go');
  eq('total_under 44, the push', need({ market: 'total_under', side: null, line: 44 }), '43 or fewer (44 pushes) · 37 so far, 6 to spare');
  eq('team_total_over: the pick’s score only', need({ market: 'team_total_over', line: 24.5 }), 'ELM 25+ points · 20 so far, 5 to go');
  eq('team_total_under', need({ market: 'team_total_under', side: 'home', line: 24.5 }), 'OAK 24 or fewer · 17 so far, 7 to spare');
  eq('soccer says goals', need({ market: 'total_over', side: null, line: 2.5, league: EPL }, at(1, 0, { league: EPL, clock: "60'", period: 2 })), '3+ goals · 1 so far, 2 to go');
  {
    const t = ticket({ market: 'total_over', side: null, line: 30.5 });
    const g = G.gradeTicket(t, game());
    check('locked → the grader’s why', g.state === 'win' && P.needLine(t, game(), g) === g.why, g.why);
    const extra = ticket({ market: 'ml', side: 'home', line: null, league: EPL });
    const aet = at(1, 2, { league: EPL, state: 'post', period: 4, clock: '' });
    eq('past 90 minutes → the words, not a need (H2-20)', P.needLine(extra, aet, G.gradeTicket(extra, aet)), 'settles on 90 minutes');
    const label = ticket({ label: 'nothing to parse 99' });
    eq('the label is never read', P.needLine(label, game(), G.gradeTicket(label, game())), 'ELM by 4+ · up 3');
  }

  console.log('\nB41 — the pace line');
  {
    const over = ticket({ market: 'total_over', side: null, line: 44.5 });
    eq('a total at 60%', P.paceLine(over, game(), 0.6), '37 scored · need 44.5 · pace 62');
    eq('  …at exactly 10%', P.paceLine(over, game(), 0.1), '37 scored · need 44.5 · pace 370');
    eq('  …before 10%', P.paceLine(over, game(), 0.09), null);
    eq('  …progress unknown', P.paceLine(over, game(), null), null);
    eq('  …a team total', P.paceLine(ticket({ market: 'team_total_under', line: 24.5 }), game(), 0.5), '20 scored · need 24.5 · pace 40');
    eq('  …not a spread', P.paceLine(ticket(), game(), 0.6), null);
    eq('  …not soccer', P.paceLine({ ...over, league: EPL }, game({ league: EPL }), 0.6), null);
  }

  // ----------------------------------------------------------------- replay
  console.log('\nB42 — the replay is leanProb(), play by play');
  const play = (over = {}) => ({ id: 'p', period: 1, clock: '10:00', text: '', type: 'Rush', teamId: 'A1', home: 0, away: 0, scoring: false, turnover: false, penalty: false, yards: 5, down: null, value: null, ...over });
  const steps = [play(), play({ away: 7, clock: '9:00', scoring: true }), play({ home: null }), play({ clock: '' }), play({ home: 17, away: 20, period: 3, clock: '8:00' })];
  for (const over of [{}, { side: 'home', line: 3.5 }, { market: 'ml', line: null }, { market: 'total_over', side: null, line: 44.5 }, { market: 'total_under', side: null, line: 44.5 }, { market: 'team_total_over', line: 24.5 }]) {
    const t = ticket(over);
    const vals = P.replay(t, game(), steps);
    const now = L.leanProb(t, G.gradeTicket(t, game()), game());
    check(`${t.market} ${t.side}: starts at p0, one per priced play, ends on the live lean`, vals.length === 4 && vals[0] === t.p0 && now && vals[3] === now.p, JSON.stringify(vals));
  }
  {
    const t = ticket({ market: 'ml', line: null, league: NBA });
    const g = game({ league: NBA });
    check('basketball too', P.replay(t, g, steps).at(-1) === L.leanProb(t, G.gradeTicket(t, g), g).p);
    for (const [why, over] of [['no p0', { p0: undefined }], ['p0 of 1', { p0: 1 }], ['anytime_td', { market: 'anytime_td' }], ['btts', { market: 'btts' }], ['parlay', { market: 'parlay' }]]) {
      eq(`${why} → null`, P.replay(ticket(over), game(), steps), null);
    }
    eq('no plays → null', P.replay(ticket(), game(), []), null);
    eq('hostile plays → null', P.replay(ticket(), game(), null), null);
    const before = JSON.stringify(game());
    const g2 = game();
    P.replay(ticket(), g2, steps);
    check('the band’s game is not touched', JSON.stringify(g2) === before);
  }
  eq('a swing in whole points', [P.swingAt([0.5, 0.594], 1), P.swingAt([0.5, 0.36], 1), P.swingAt([0.5, null, 0.6], 2), P.swingAt(null, 1), P.swingAt([0.5], undefined)], [9, -14, null, null, null]);
  eq('  …printed', [P.swingText(9), P.swingText(-14)], ['+9', '−14']);

  console.log('\nB57, B58 — hot, cold and the flash');
  {
    const run = (points, n = 10) => [0.5, ...Array(n - 1).fill(0.5), 0.5 + points / 100];
    eq('ten points up, down', [10, -10].map((p) => P.heat(run(p))), ['🔥', '🧊']);
    eq('nine is neither', [9, -9, 0].map((p) => P.heat(run(p))), [null, null, null]);
    eq('a move eleven plays back is out of the run', P.heat([0.3, 0.5, ...Array(10).fill(0.5)]), null);
    eq('  …ten back is in it', P.heat([0.3, 0.3, ...Array(10).fill(0.5)].slice(1)), '🔥');
    eq('early on, from the price', P.heat([0.5, 0.55, 0.62]), '🔥');
    eq('no replay, no last point → nothing', [P.heat(null), P.heat([0.5, null])], [null, null]);
    eq('the flash: eight, not seven', [8, -8, 7, -7].map((p) => P.flash([0.2, 0.5, 0.5 + p / 100], 1)), [8, -8, null, null]);
    eq('  …the newest play only', P.flash([0.2, 0.5, 0.5], 1), null);
    eq('  …B64: a 12 under two quiet plays, all three fresh; on a first look, one', [P.flash([0.5, 0.62, 0.62, 0.62], 3), P.flash([0.5, 0.62, 0.62, 0.62], 1)], [12, null]);
    eq('  …the largest of them, either way, and none past the start', [P.flash([0.5, 0.6, 0.4, 0.49], 3), P.flash([0.5, 0.6], 9)], [-20, 10]);
    eq('  …and nothing without a replay', P.flash(null, 3), null);
  }

  console.log('\nStep 7 — soccer, one point a minute');
  {
    const goal = (clock, teamId, period = 1) => play({ clock, teamId, period, scoring: true, type: 'Goal', home: null, away: null });
    const scored = P.withSoccerScores([goal("23'", 'H1'), goal("45'+2'", 'A1'), goal("70'", 'H1', 2), goal("104'", 'A1', 3)], TEAMS);
    eq('the score runs off team.id', scored.map((p) => [p.home, p.away]), [[1, 0], [1, 1], [2, 1], [2, 2]]);
    const done = P.soccerMinutes(scored, { state: 'post', clock: '' });
    eq('a finished match is 90 points; extra time is not in it', [done.length, done[21].home, done[22].home, done[44].away, done[89].home, done[89].away], [90, 0, 1, 1, 2, 1]);
    eq('a live one stops at its minute', P.soccerMinutes(scored, { state: 'in', clock: "61'" }).length, 61);
    eq('  …and at 90', P.soccerMinutes(scored, { state: 'in', clock: "90'+4'" }).length, 90);
    const t = ticket({ market: 'ml', side: 'home', line: null, league: EPL });
    const g = game({ league: EPL, period: 2, clock: "61'", home: { abbr: 'OAK', score: 1 }, away: { abbr: 'ELM', score: 1 } });
    const vals = P.replay(t, g, P.soccerMinutes(scored, { state: 'in', clock: "61'" }));
    check('  …its last point is the live lean', vals.at(-1) === L.leanProb(t, G.gradeTicket(t, g), g).p);
    const story = P.gameStory({ plays: [goal("23'", 'H1')], teams: TEAMS, status: { state: 'in', clock: "61'" } }, 'soccer');
    eq('a goal lands on its minute', [P.swingAt(vals, story.indexOf(story.plays[0])) > 0, story.points.length], [true, 61]);
  }

  // ------------------------------------------------------------ tint, emoji
  console.log('\nB44 — the tint table, cell by cell');
  {
    // [pick +, pick −, opponent +, opponent −]; the pick is away (A1).
    const cells = {
      ml: ['good', 'bad', 'bad', 'good'], spread: ['good', 'bad', 'bad', 'good'], spread_1h: ['good', 'bad', 'bad', 'good'], dc: ['good', 'bad', 'bad', 'good'],
      total_over: ['good', 'bad', 'good', 'bad'], total_under: ['bad', 'good', 'bad', 'good'],
      team_total_over: ['good', 'bad', null, null], team_total_under: ['bad', 'good', null, null],
      anytime_td: [null, null, null, null], draw: [null, null, null, null], btts: [null, null, null, null], mystery: [null, null, null, null],
    };
    const four = [play(), play({ yards: -5 }), play({ teamId: 'H1' }), play({ teamId: 'H1', yards: -5 })];
    for (const [market, want] of Object.entries(cells)) {
      eq(`football ${market}`, four.map((p) => P.faintTone(p, ticket({ market }), TEAMS, 'football')), want);
      check(`  …basketball and soccer never`, ['basketball', 'soccer'].every((s) => four.every((p) => P.faintTone(p, ticket({ market }), TEAMS, s) === null)));
    }
    eq('the pick is ticket.side', P.faintTone(play(), ticket({ side: 'home' }), TEAMS, 'football'), 'bad');
    for (const [why, over] of [['zero yards', { yards: 0 }], ['no yards', { yards: null }], ['a penalty', { penalty: true }], ['type Penalty', { type: 'Penalty' }], ['no team', { teamId: null }]]) {
      eq(`${why} → untinted`, P.faintTone(play(over), ticket(), TEAMS, 'football'), null);
    }
    eq('bold: the 2-point line', [2, -2, 1, -1, 0, null].map(P.boldTone), ['good', 'bad', null, null, null, null]);
    const named = play({ text: 'Rory Vandermeer 4 yard run' });
    eq('a named player: a scorer bet or a leg, nothing else', [P.namesPlayer(named, ticket({ market: 'anytime_td', player: 'Rory Vandermeer' })), P.namesPlayer(named, { market: 'player_rush_yds', player: 'Rory Vandermeer' }, true), P.namesPlayer(named, ticket({ player: 'Rory Vandermeer' })), P.namesPlayer(named, ticket({ market: 'anytime_td', player: 'Ola Brandt' }))], [true, true, false, false]);
  }

  console.log('\nB48 — the player, as play-by-play writes it');
  {
    const named = (text, player = 'Remy Okafor') => P.namesPlayer(play({ text }), ticket({ market: 'anytime_td', player }));
    for (const [text, player, want] of [
      ['(8:02) R.Okafor left end for 5 yards (T.Vane).', undefined, true], ['R. Okafor left end', undefined, true], ['R Okafor left end', undefined, true], ['Remy Okafor 4 yard run', undefined, true],
      ['T.Okafor left end', undefined, false], ['Tomas Okafor left end', undefined, false], ['R.Okaforsson left end', undefined, false], ['R.Okafor-Lund left end', undefined, false], ['Okafor left end', undefined, false],
      ['S.Dahl pass short right to R.Okafor for 9 yards', undefined, true],
      ['T.Okafor left end', 'Okafor', true], ['Okaforsson left end', 'Okafor', false],
      ['R.Ibáñez left end', 'Rafa Ibanez', true], ["P.O’Tarrow left end", "Pim O'Tarrow", true],
      ['R.Okafor left end', 'Remy Okafor Jr.', true], ['B.St. Orly left end', 'Bo St. Orly', true], ['C.Dunmere left end', 'C.J. Dunmere', true],
      ['R.Okafor left end', '', false], ['R.Okafor left end', null, false],
    ]) eq(`"${text}" for ${player === undefined ? 'Remy Okafor' : JSON.stringify(player)}`, player === undefined ? named(text) : named(text, player), want);
  }

  console.log('\nB49 — scrimmage plays only');
  for (const type of ['Rush', 'Pass Reception', 'Sack']) eq(`${type} is tinted`, P.faintTone(play({ type }), ticket(), TEAMS, 'football'), 'good');
  for (const type of ['Kickoff', 'Kickoff Return (Offense)', 'Punt', 'Punt Return', 'Pass Interception Return']) eq(`${type} is not`, P.faintTone(play({ type, yards: 30 }), ticket(), TEAMS, 'football'), null);

  console.log('\nB50 — a turnover, by whose it is');
  {
    const [mine, theirs] = [play({ turnover: true }), play({ turnover: true, teamId: 'H1' })];
    const cells = {
      ml: ['bad', 'good'], spread: ['bad', 'good'], spread_1h: ['bad', 'good'], dc: ['bad', 'good'],
      team_total_over: ['bad', null], team_total_under: ['good', null],
      total_over: [null, null], total_under: [null, null], anytime_td: [null, null], draw: [null, null], btts: [null, null], player_rush_yds: [null, null],
    };
    for (const [market, want] of Object.entries(cells)) eq(market, [mine, theirs].map((p) => P.turnoverTone(p, ticket({ market }), TEAMS)), want);
    eq('no side, no team, no teams → grey', [P.turnoverTone(mine, ticket({ side: null }), TEAMS), P.turnoverTone(play({ turnover: true, teamId: null }), ticket(), TEAMS), P.turnoverTone(mine, ticket(), null)], [null, null, null]);
    for (const type of ['Muffed Punt Recovery (Opponent)', 'Punt Return', 'Kickoff Return Fumble']) eq(`B60: ${type} is grey`, P.turnoverTone(play({ turnover: true, type }), ticket(), TEAMS), null);
  }

  console.log('\nB51 — a finished line ends on the result');
  {
    const end = (state, status = 'post') => P.endOnResult([0.5, 0.9], { state: status }, { state });
    eq('win, lose, dead', ['win', 'lose', 'dead'].map((s) => end(s).at(-1)), [1, 0, 0]);
    eq('  …one point more', end('win').length, 3);
    eq('a push adds none', end('push'), [0.5, 0.9]);
    eq('nor does a game still on', end('win', 'in'), [0.5, 0.9]);
    eq('no replay, no point', P.endOnResult(null, { state: 'post' }, { state: 'win' }), null);
  }

  console.log('\nB45 — the emoji table, first match wins');
  for (const [sport, over, want] of [
    ['football', { type: 'Rushing Touchdown' }, '🏈'], ['football', { type: 'Interception Return Touchdown', turnover: true }, '🏈'],
    ['football', { type: 'Field Goal Good' }, '🦵'], ['football', { type: 'Pass Interception Return' }, '🔄'], ['football', { type: 'Sack', turnover: true }, '🔄'],
    ['football', { type: 'Sack' }, '💥'], ['football', { type: 'Rush' }, '🏃'], ['football', { type: 'Rush', penalty: true }, '🏃'], ['football', { type: 'Pass Reception' }, '🎯'],
    ['football', { type: 'Penalty' }, '🚩'], ['football', { type: 'Punt', penalty: true }, '🚩'], ['football', { type: 'Punt' }, '·'],
    ['basketball', { type: 'JumpShot', scoring: true, value: 3 }, '3️⃣'], ['basketball', { type: 'LayUpShot', scoring: true, value: 2 }, '🏀'], ['basketball', { type: 'MadeFreeThrow', scoring: true, value: 1 }, '🏀'],
    ['basketball', { type: 'Lost Ball Turnover' }, '🔄'], ['basketball', { type: 'Offensive Foul Turnover' }, '🔄'], ['basketball', { type: 'PersonalFoul' }, '🚩'], ['basketball', { type: 'JumpShot' }, '·'],
    ['soccer', { type: 'Goal', scoring: true }, '⚽'], ['soccer', { type: 'Yellow Card' }, '🟨'], ['soccer', { type: 'Red Card' }, '🟥'], ['soccer', { type: 'Substitution' }, '·'],
  ]) eq(`${sport} ${JSON.stringify(over)}`, P.playEmoji(play({ ...over }), sport), want);

  console.log('\nB43 — what is on the feed');
  for (const t of ['Timeout', 'Official Timeout', 'Two-minute warning', 'End Period', 'End of Half', 'End of Game']) check(`football drops ${t}`, !P.inFeed(play({ type: t }), 'football', false));
  for (const t of ['End of Regulation', 'End Period', 'End Game', 'End of Half']) check(`football and basketball drop ${t}`, !P.inFeed(play({ type: t }), 'football', false) && !P.inFeed(play({ type: t }), 'basketball', false));
  for (const t of ['Substitution', 'Full Timeout', 'OfficialTVTimeOut']) check(`basketball drops ${t}`, !P.inFeed(play({ type: t }), 'basketball', false));
  check('Scores keeps scoring plays only', P.inFeed(play({ scoring: true }), 'football', true) && !P.inFeed(play({ turnover: true }), 'football', true));
  check('  …and soccer’s cards', P.inFeed(play({ type: 'Red Card' }), 'soccer', true) && !P.inFeed(play({ type: 'Substitution' }), 'soccer', true));

  // -------------------------------------------------------------- the sheet
  console.log('\nB36–B39 — the sheet');
  global.document = {
    createElement: (t) => new El(t),
    createElementNS: (_, t) => new El(t),
    createTextNode: (t) => { const n = new El('#text'); n._text = t; return n; },
    createDocumentFragment: () => new El('#fragment'),
  };
  global.Node = El;
  const timers = new Map();
  let nextTimer = 1;
  global.setInterval = (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; };
  global.clearInterval = (id) => { timers.delete(id); };
  const T = await import('../docs/tiles/bets_live.js');

  function board({ tickets, games, summary, summaries = new Map(), panel = true, fail = false }) {
    const gradeAll = () => new Map(tickets.map((t) => [t.id, t.market === 'parlay' ? G.gradeParlay(t, (id) => games.get(String(id)), () => ({ scoringPlays: [], players: [] })) : G.gradeTicket(t, games.get(String(t.espn_event_id)))]));
    const calls = [];
    const opened = [];
    const state = { summary, fail };
    const actions = { fetchSummary: async (league, id) => { calls.push([league, id]); if (state.fail) throw new Error('down'); return state.summary; } };
    if (panel) actions.openPanel = (title, build) => { const body = new El('div'); opened.push({ title, body, teardown: build(body) }); };
    // A band tick: the tile rendered again off whatever the two maps now hold.
    const render = () => {
      const root = new El('div');
      T.render(root, { status: 'ok', data: { tickets, record: '0-0' } }, { live: { grades: gradeAll(), games, summaries, fetched_at: null }, actions });
      return root;
    };
    return { root: render(), render, calls, opened, state };
  }
  const click = (n) => n.listeners.click.forEach((f) => f({ stopPropagation() {}, preventDefault() {} }));
  const texts = (n, cls) => n.querySelectorAll('.' + cls).map((x) => x.textContent);

  const { LIVE_MS } = await import('../docs/live/band.js');
  const mock = slate('2030-01-06', '2030-01-07', '2030-01-08');
  const mockGame = (league, id) => E.normalizeEvent(mock.leagues[league].find((e) => String(e.id) === String(id)), league);
  const fbGame = mockGame(NFL, PARLAY_EVT.live);
  const fbSummary = E.normalizeSummary(mock.summaries[PARLAY_EVT.live], NFL);
  const fb = [
    ticket({ id: 'a', espn_event_id: PARLAY_EVT.live, label: 'HRK -3.5' }),
    ticket({ id: 'b', espn_event_id: PARLAY_EVT.live, market: 'total_over', side: null, line: 44.5, label: 'Over 44.5' }),
  ];
  const fbGames = new Map([[String(PARLAY_EVT.live), fbGame]]);

  {
    const held = new Map([[String(PARLAY_EVT.live), fbSummary]]);
    const b = board({ tickets: fb, games: fbGames, summaries: held });
    const card = b.root.querySelector('.bets-tap');
    check('the card is a button', card && card.getAttribute('role') === 'button' && card.getAttribute('tabindex') === '0');
    check('nothing is fetched until it opens', b.calls.length === 0);
    click(card);
    const { title, body, teardown } = b.opened[0];
    eq('titled AWAY @ HOME', title, 'HRK @ FDI');
    check('B55: the band holds the summary, so nothing is fetched and no clock runs', b.calls.length === 0 && timers.size === 0);
    eq('the head', [texts(body, 'gs-score'), texts(body, 'game-status')], [['HRK 17 – 10 FDI'], ['Q3 8:41']]);
    check('the drive line', texts(body, 'game-lastplay')[0] === '4 plays, 38 yards, 2:30');
    const rows = () => body.querySelectorAll('.gs-tickets')[0].querySelectorAll('.ticket');
    eq('both tickets, the first selected', rows().map((r) => r.getAttribute('aria-pressed')), ['true', 'false']);
    eq('its need line', texts(body, 'gs-need'), ['HRK by 4+ · up 7']);
    check('the chart: one line, one faint behind it', body.querySelectorAll('.gs-line-faint').length === 1 && body.querySelectorAll('.gs-line-good').length === 1);
    eq('  …a dot per scoring play', body.querySelectorAll('.gs-dot').length, 5);
    const clocks = texts(body, 'play-clock');
    eq('newest first', [clocks[0], clocks.at(-1)], ['Q3 8:41', 'Q1 15:00']);
    check('no bookkeeping on it', !texts(body, 'play-text').some((t) => /timeout|warning|END QUARTER/i.test(t)));
    check('a score prints on scoring plays only', texts(body, 'play-score').length === 5, texts(body, 'play-score').join());
    check('a swing prints on green and red scoring rows only', body.querySelectorAll('.play').every((r) => !!r.querySelector('.play-swing') === (r.className.includes('play-bold') && /play-(good|bad)/.test(r.className) && !!r.querySelector('.play-score'))));

    // Everything the reader chose survives a refetch.
    click(rows()[1]);
    click(body.querySelectorAll('.gs-btn')[1]);
    eq('Scores: the five scoring plays', body.querySelectorAll('.play').length, 5);
    body.scrollTop = 77;
    held.set(String(PARLAY_EVT.live), { ...fbSummary, plays: [...fbSummary.plays, { ...fbSummary.plays.at(-1), id: 'new', away: 24, scoring: true, type: 'Rushing Touchdown' }] });
    b.render();
    eq('a tick repaints it, keeping the ticket, the switch and the scroll', [rows()[1].getAttribute('aria-pressed'), body.querySelectorAll('.play').length, body.scrollTop, b.calls.length], ['true', 6, 77, 0]);
    eq('the over reads its own need and pace', [texts(body, 'gs-need')[0], /^27 scored · need 44\.5 · pace \d+$/.test(texts(body, 'gs-tempo')[0])], ['45+ points · 27 so far, 18 to go', true]);
    held.clear();
    b.render();
    check('a tick with no summary keeps the plays', body.querySelectorAll('.play').length === 6 && b.calls.length === 0);
    teardown();
    held.set(String(PARLAY_EVT.live), fbSummary);
    b.render();
    eq('closed, it is not repainted', body.querySelectorAll('.play').length, 6);
  }
  {
    const cg = mockGame(CBB, COLLEGE_EVT.cbbRank);
    const t = ticket({ id: 'c', league: CBB, espn_event_id: COLLEGE_EVT.cbbRank, market: 'ml', line: null });
    const b = board({ tickets: [t], games: new Map([[String(COLLEGE_EVT.cbbRank), cg]]), summary: E.normalizeSummary(mock.summaries[COLLEGE_EVT.cbbRank], CBB) });
    click(b.root.querySelector('.bets-tap'));
    await settle();
    const { body, teardown } = b.opened[0];
    eq('basketball: 40 plays, then Show more', [body.querySelectorAll('.play').length, body.querySelectorAll('.gs-btn').at(-1).textContent], [40, 'Show more']);
    check('  …no faint tint, no drive line', !body.querySelector('.play-faint') && !body.querySelector('.game-lastplay'));
    click(body.querySelectorAll('.gs-btn').at(-1));
    const more = body.querySelectorAll('.play').length;
    b.render();
    check('  …and the count survives a tick', more > 40 && body.querySelectorAll('.play').length === more, String(more));
    const plays = E.normalizeSummary(mock.summaries[COLLEGE_EVT.cbbRank], CBB).plays;
    eq('  …the mock plays end on the mock score', [plays.at(-1).away, plays.at(-1).home], [cg.away.score, cg.home.score]);
    teardown();
  }
  {
    const pre = game({ state: 'pre', period: 0, clock: '0:00', detail: '', home: { abbr: 'OAK', score: 0 }, away: { abbr: 'ELM', score: 0 } });
    const b = board({ tickets: [ticket()], games: new Map([['g1', pre]]), summary: fbSummary });
    click(b.root.querySelector('.bets-tap'));
    await settle();
    check('a pre game fetches nothing and runs no clock', b.calls.length === 0 && timers.size === 0);
    eq('  …and still says what the ticket needs', texts(b.opened[0].body, 'gs-need'), ['ELM by 4+']);
    b.opened[0].teardown();

    const done = board({ tickets: [ticket()], games: new Map([['g1', game({ state: 'post', detail: 'Final' })]]), summary: { ...fbSummary, status: { state: 'post', period: null, clock: '' } } });
    click(done.root.querySelector('.bets-tap'));
    await settle();
    done.render();
    await settle();
    check('a finished game fetches once, no clock', done.calls.length === 1 && timers.size === 0);
    done.opened[0].teardown();

    // Live under the band, then over: one fetch, at the whistle.
    const games = new Map([['g1', game()]]);
    const summaries = new Map([['g1', fbSummary]]);
    const turn = board({ tickets: [ticket()], games, summaries, summary: { ...fbSummary, status: { state: 'post', period: null, clock: '' } } });
    click(turn.root.querySelector('.bets-tap'));
    turn.render();
    await settle();
    const before = turn.calls.length;
    games.set('g1', game({ state: 'post', detail: 'Final' }));
    summaries.clear();
    turn.render();
    turn.render();
    await settle();
    eq('a live game the band covers: none, then one when it turns post', [before, turn.calls.length, texts(turn.opened[0].body, 'game-status')[0]], [0, 1, 'Final']);
    turn.opened[0].teardown();

    // B65: ESPN's summary still says `in` at the whistle.
    {
      const realNow = Date.now;
      let now = realNow();
      Date.now = () => now;
      const over = new Map([['g1', game()]]);
      const band = new Map([['g1', fbSummary]]);
      const lag = board({ tickets: [ticket()], games: over, summaries: band, summary: fbSummary });
      click(lag.root.querySelector('.bets-tap'));
      over.set('g1', game({ state: 'post', detail: 'Final' }));
      band.clear();
      const count = async (ms) => { now += ms; lag.render(); await settle(); return lag.calls.length; };
      const asks = [await count(0), await count(LIVE_MS - 1), await count(1)];
      lag.state.summary = { ...fbSummary, status: { state: 'post', period: null, clock: '' } };
      asks.push(await count(LIVE_MS), await count(LIVE_MS), await count(LIVE_MS));
      eq('B65: asks again after LIVE_MS and not before, and stops at post', asks, [1, 1, 2, 3, 3, 3]);
      check('  …with no interval', timers.size === 0);
      lag.opened[0].teardown();
      Date.now = realNow;
    }

    const down = board({ tickets: [ticket()], games: new Map([['g1', game()]]), fail: true });
    click(down.root.querySelector('.bets-tap'));
    await settle();
    check('a live game the band has nothing for: one fetch on open, and it says so when that fails', down.calls.length === 1 && texts(down.opened[0].body, 'gs-note').includes('feed unavailable'));
    down.opened[0].teardown();

    const late = board({ tickets: [ticket()], games: new Map([['g1', game()]]), summary: fbSummary });
    click(late.root.querySelector('.bets-tap'));
    late.opened[0].teardown();
    await settle();
    check('closed before the answer lands → nothing is painted', !late.opened[0].body.querySelector('.gs-feed'));

    const bare = board({ tickets: [ticket()], games: new Map([['g1', game()]]), summary: fbSummary, panel: false });
    check('no openPanel → no buttons', !bare.root.querySelector('.bets-tap'));

    const mlb = game({ league: 'baseball/mlb', detail: 'Top 5th', period: 5, clock: '0:00' });
    const ball = board({ tickets: [ticket({ league: 'baseball/mlb', market: 'ml', line: null })], games: new Map([['g1', mlb]]), summary: E.normalizeSummary({ header: header() }, 'baseball/mlb') });
    click(ball.root.querySelector('.bets-tap'));
    await settle();
    check('baseball: head, tickets, need line — no feed, no chart', texts(ball.opened[0].body, 'gs-need')[0] === 'ELM to win · up 3' && !ball.opened[0].body.querySelector('.gs-feed') && !ball.opened[0].body.querySelector('.gs-chart'));
    ball.opened[0].teardown();
  }
  {
    // B50 + B51, drawn: a turnover, a turnover that scores, and the last whistle.
    const plays = [
      play({ id: '1', away: 7, clock: '9:00', scoring: true, type: 'Rushing Touchdown' }),
      play({ id: '2', away: 7, clock: '8:00', turnover: true, teamId: 'H1', type: 'Pass Interception Return', text: 'taken' }),
      play({ id: '3', away: 7, clock: '7:00', turnover: true, teamId: 'A1', type: 'Fumble Recovery (Opponent)', text: 'lost' }),
      play({ id: '4', away: 14, clock: '6:00', turnover: true, scoring: true, teamId: 'H1', type: 'Interception Return Touchdown', text: 'both' }),
    ];
    const over = game({ state: 'post', detail: 'Final', home: { abbr: 'OAK', score: 0 }, away: { abbr: 'ELM', score: 14 } });
    const lastY = async (t) => {
      const b = board({ tickets: [ticket(t)], games: new Map([['g1', over]]), summary: { ...fbSummary, teams: TEAMS, plays, status: { state: 'post', period: null, clock: '' } } });
      click(b.root.querySelector('.bets-tap'));
      await settle();
      const { body, teardown } = b.opened[0];
      const d = body.querySelectorAll('.gs-line')[0].getAttribute('d');
      teardown();
      return { body, points: d.match(/[ML]/g).length, y: Number(d.trim().split(/[ ,]/).at(-1)) };
    };
    const won = await lastY({});
    const lost = await lastY({ side: 'home', line: 3.5 });
    const push = await lastY({ line: -14 });
    eq('a win ends at the top, a loss at the foot, a push where the replay left it', [won.points, lost.points, push.points, won.y, lost.y], [6, 6, 5, 10, 100]);
    const row = (text) => won.body.querySelectorAll('.play').find((r) => r.querySelector('.play-text').textContent === text);
    eq('a turnover is bold, toned, no number', ['taken', 'lost'].map((t) => [row(t).className, !!row(t).querySelector('.play-swing')]), [['play play-bold play-good', false], ['play play-bold play-bad', false]]);
    check('one that scores prints its swing', /^\+\d+$/.test(row('both').querySelector('.play-swing').textContent));
  }
  {
    const b = board({ tickets: [ticket()], games: new Map([['g1', game()]]), summary: fbSummary });
    b.root.querySelector('.bets-tap').listeners.keydown.forEach((f) => f({ key: 'Enter', stopPropagation() {}, preventDefault() {} }));
    eq('Enter opens it too', b.opened.length, 1);
    b.opened.forEach((o) => o.teardown());
  }
  {
    const hostile = { ...fbSummary, plays: [play({ text: '<img src=x onerror=alert(1)>', id: 'x' })] };
    const b = board({ tickets: fb, games: fbGames, summary: hostile });
    click(b.root.querySelector('.bets-tap'));
    await settle();
    eq('play text is text', texts(b.opened[0].body, 'play-text'), ['<img src=x onerror=alert(1)>']);
    b.opened[0].teardown();
  }
  {
    const legs = [{ label: 'Renny Okafor O59.5 rush yds', market: 'player_rush_yds', player: 'Renny Okafor', side: 'over', line: 59.5 }];
    const par = ticket({ id: 'p', market: 'parlay', side: null, line: null, game: '1-leg parlay', legs, games: [{ game: 'x', league: NFL, espn_event_id: PARLAY_EVT.live, home: 'FDI', away: 'HRK', kick_ct: '2030-01-06 12:00' }] });
    const b = board({ tickets: [par], games: fbGames, summary: fbSummary });
    const chip = b.root.querySelector('.bets-tap');
    check('a parlay card’s game chip opens the sheet', chip && /HRK@FDI/.test(chip.textContent) && !/Okafor/.test(chip.textContent));
    click(chip);
    await settle();
    eq('  …same title, its leg on it, no chart', [b.opened[0].title, b.opened[0].body.querySelectorAll('.parlay-leg').length, !!b.opened[0].body.querySelector('.gs-chart')], ['HRK @ FDI', 1, false]);
    b.opened[0].teardown();
  }

  console.log('\nB56–B59 — the live card and the field bar');
  {
    const id = String(PARLAY_EVT.live);
    const b = board({ tickets: fb, games: fbGames, summaries: new Map([[id, fbSummary]]) });
    const line = b.root.querySelector('.game-play');
    const newest = fbSummary.plays.at(-1);
    eq('football: situation line, then the newest play in full', [texts(b.root, 'game-situation')[0], texts(b.root, 'game-play-text')[0]], ['HRK ball · 2nd & 7 at FDI 14 · 🔴 RZ', newest.text]);
    click(b.root.querySelector('.bets-tap'));
    const row = b.opened[0].body.querySelectorAll('.play')[0];
    eq('  …the sheet’s own emoji and tone (B61)', [line.className.replace('game-play', 'play'), line.querySelector('.play-emoji').textContent], [row.className, row.querySelector('.play-emoji').textContent]);
    check('  …which is green for the card’s first ticket', /play-faint play-good/.test(line.className), line.className);
    eq('🔥 on the spread, neither on the over', [...b.root.querySelectorAll('.ticket')].map((r) => texts(r, 'ticket-heat').join()), ['🔥', '']);
    eq('  …and the same in the sheet', texts(b.opened[0].body, 'ticket-heat'), ['🔥']);

    const x = (cls, at) => Number(b.opened[0].body.querySelector(`.${cls}`).getAttribute(at));
    const px = (left) => 6 + (328 * (100 - left)) / 100;
    eq('the field bar: ball, first-down line, where it began', [x('gs-field-ball', 'cx'), x('gs-field-first', 'x1'), x('gs-field-from', 'x1'), x('gs-field-red', 'x')], [px(14), px(7), px(52), px(20)]);
    b.opened[0].teardown();
    for (const key of ['toGo', 'distance', 'from']) {
      const s = { ...fbSummary, drive: { ...fbSummary.drive, [key]: null } };
      const n = board({ tickets: fb, games: fbGames, summaries: new Map([[id, s]]) });
      click(n.root.querySelector('.bets-tap'));
      check(`  …no ${key}, no bar; the description stays`, !n.opened[0].body.querySelector('.gs-field') && texts(n.opened[0].body, 'game-lastplay').length === 1);
      n.opened[0].teardown();
    }
    check('  …not on the card', !b.root.querySelector('.gs-field'));

    const book = { ...fbSummary, plays: [...fbSummary.plays, play({ id: 'to', type: 'Timeout', text: 'Timeout #1' })] };
    eq('a timeout is not the newest play', texts(board({ tickets: fb, games: fbGames, summaries: new Map([[id, book]]) }).root, 'game-play-text'), [newest.text]);
    const hostile = { ...fbSummary, plays: [play({ text: '<img src=x>' })] };
    const h = board({ tickets: fb, games: fbGames, summaries: new Map([[id, hostile]]) }).root;
    check('its text is text', texts(h, 'game-play-text')[0] === '<img src=x>' && !h.querySelector('img'));
    check('no summary, no play line', !board({ tickets: fb, games: fbGames }).root.querySelector('.game-play'));
    const ball = game({ league: 'baseball/mlb', detail: 'Top 5th', period: 5, situation: { outs: 1 } });
    const mlb = board({ tickets: [ticket({ league: 'baseball/mlb', market: 'ml', line: null })], games: new Map([['g1', ball]]), summaries: new Map([['g1', E.normalizeSummary({ header: header() }, 'baseball/mlb')]]) }).root;
    check('baseball: its situation line and no play line', texts(mlb, 'game-situation')[0] === 'T5 · 1 out' && !mlb.querySelector('.game-play'));
    const goal = { id: 'k1', type: { text: 'Goal' }, text: 'Goal!', period: { number: 2 }, clock: { displayValue: "61'" }, scoringPlay: true, team: { id: 'A1' } };
    const soc = board({
      tickets: [ticket({ league: EPL, market: 'ml', line: null })],
      games: new Map([['g1', game({ league: EPL, period: 2, clock: "61'", home: { abbr: 'OAK', score: 0 }, away: { abbr: 'ELM', score: 1 } })]]),
      summaries: new Map([['g1', E.normalizeSummary({ header: header('in', 2, "61'"), keyEvents: [goal] }, EPL)]]),
    }).root;
    check('soccer: the goal, bold and green, with its swing on the ticket', /play-bold play-good/.test(soc.querySelector('.game-play').className) && soc.querySelector('.play-emoji').textContent === '⚽' && !!soc.querySelector('.ticket-swing-good') && !!soc.querySelector('.ticket-heat'));
  }
  {
    const id = String(COLLEGE_EVT.cbbRank);
    const cg = mockGame(CBB, id);
    const sum = E.normalizeSummary(mock.summaries[id], CBB);
    const t = ticket({ id: 'flash', league: CBB, espn_event_id: id, market: 'ml', line: null, p0: 0.4545 });
    const held = new Map([[id, sum]]);
    const b = board({ tickets: [t], games: new Map([[id, cg]]), summaries: held });
    const glow = (root) => /flip-(up|down)/.exec(root.querySelector('.ticket').className)?.[0] || '';
    check('the newest play’s swing is on the row, green', /^\+\d+%$/.test(texts(b.root, 'ticket-swing-good')[0]), texts(b.root, 'ticket-swing-good')[0]);
    check('  …and the card’s play line is bold and green', /play-bold play-good/.test(b.root.querySelector('.game-play').className));
    const again = b.render();
    eq('it glows once across two renders; the number stays', [glow(b.root), glow(again), texts(again, 'ticket-swing').length], ['flip-up', '', 1]);
    held.set(id, { ...sum, plays: [...sum.plays, { ...sum.plays.at(-1), id: 'next', home: cg.home.score + 3, teamId: 'x' }] });
    const next = b.render();
    eq('a second big play glows again, its own way', [glow(next), texts(next, 'ticket-swing-bad').length], ['flip-down', 1]);
    held.set(id, { ...sum, plays: [...sum.plays, { ...sum.plays.at(-1), id: 'quiet', scoring: false }] });
    eq('a quiet one takes the number down', texts(b.render(), 'ticket-swing').length, 0);

    // B64: a shot, then a rebound and a substitution, all inside one tick.
    const start = { ...sum, plays: sum.plays.slice(0, -1) };
    const shot = sum.plays.at(-1);
    const quiet = ['q1', 'q2'].map((q) => ({ ...shot, id: q, scoring: false }));
    const burst = { ...sum, plays: [...sum.plays, ...quiet] };
    const fresh = () => board({ tickets: [{ ...t, id: 'burst' }], games: new Map([[id, cg]]), summaries: held });
    const swings = (root) => texts(root, 'ticket-swing').length;
    held.clear();
    board({ tickets: [ticket({ id: 'other', espn_event_id: 'none' })], games: new Map() }); // forget the game
    held.set(id, burst);
    eq('B64: on a first render the shot under two quiet plays does not flash', [swings(fresh().root)], [0]);
    board({ tickets: [ticket({ id: 'other', espn_event_id: 'none' })], games: new Map() });
    held.set(id, start);
    const two = fresh();
    held.set(id, burst);
    const [hit, same] = [two.render(), two.render()];
    eq('  …after a look before it, it does, and glows', [swings(hit), glow(hit)], [1, 'flip-up']);
    eq('  …nothing new: the number stays, no second glow', [texts(same, 'ticket-swing')[0], glow(same)], [texts(hit, 'ticket-swing')[0], '']);
    held.set(id, { ...burst, plays: [...burst.plays, { ...shot, id: 'q3', scoring: false }] });
    const later = two.render();
    eq('  …the next play takes it down', [swings(later), glow(later)], [0, '']);
  }

  // ----------------------------------------------------------------- source
  console.log('\nSource');
  const plays = strip(read('docs/live/plays.js'));
  const tile = strip(read('docs/tiles/bets_live.js'));
  for (const [name, src] of [['plays.js', plays], ['bets_live.js', tile]]) {
    check(`${name}: no innerHTML, no fetch() of its own, no address, no storage`, !/innerHTML|\bfetch\(|https?:\/\/|localStorage|sessionStorage/.test(src));
    check(`${name}: ESPN’s own win probability is never read`, !/winprobability|homeWinPercentage/i.test(src));
  }
  check('nothing on the page reads the scoreboard’s last play (B56)', ['docs/live/espn.js', 'docs/live/plays.js', 'docs/live/band.js', 'docs/tiles/bets_live.js', 'docs/tiles/today_games.js'].every((f) => !/lastPlay|LAST_PLAY/.test(read(...f.split('/')))));
  check('plays.js: pure — no DOM, no clock', !/document|new Date|Date\.now|setInterval|setTimeout/.test(plays));
  check('espn.js still names one origin', new Set(read('docs/live/espn.js').match(/https?:\/\/[a-z.]+/g)).size === 1);

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
