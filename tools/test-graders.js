#!/usr/bin/env node
/**
 * The Helm — grader unit tests. Node, zero deps.
 *
 *   node tools/test-graders.js
 *
 * Graders are pure functions, so every market is tested against fixture games
 * across pre / in / post / push.
 *
 * The fixtures in tools/fixtures/espn-real.json are REAL ESPN payloads
 * captured on 2026-09-17 (public sports data; no personal data anywhere near
 * this repo). Inventing fixtures would only prove the graders agree with my
 * guess about ESPN's shape — which is the exact thing that needs testing.
 * In-progress variants are derived from the real finals by rewinding the
 * clock, and every derivation is marked.
 *
 * Real numbers in play below:
 *   NFL  TB 27 @ CIN 33   (total 60; first half CIN 24, TB 10)
 *   MLB  SF 6 @ STL 5     (10 innings)
 *   SOC  BHA 5 @ COV 0    (a real shutout, for both-teams-to-score)
 */

const fs = require('node:fs');
const path = require('node:path');

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'espn-real.json'), 'utf8'));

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

(async () => {
  const { normalizeEvent } = await import('../docs/live/espn.js');
  const G = await import('../docs/live/graders.js');
  const { gradeTicket } = G;

  const NFL = normalizeEvent(FIX.nfl_post_raw, 'football/nfl');
  const NFL_PRE = normalizeEvent(FIX.nfl_pre_raw, 'football/nfl');
  const MLB = normalizeEvent(FIX.mlb_post_raw, 'baseball/mlb');
  const SOC = normalizeEvent(FIX.soccer_post_shutout_raw, 'soccer/eng.1');
  const PLAYS = { scoringPlays: FIX.nfl_scoring_plays };

  /** Derive an in-progress game from a real final. */
  const live = (g, over = {}) => ({ ...g, state: 'in', completed: false, detail: 'Q3 4:12', ...over });
  const st = (t, g, x) => gradeTicket(t, g, x).state;
  const lb = (t, g, x) => gradeTicket(t, g, x).label;

  // ---------------------------------------------------------- normalizer
  console.log('normalizer (real payloads)');
  check('reads state from a completed game', NFL.state === 'post' && NFL.completed === true);
  check('coerces the STRING score to a number', NFL.home.score === 33 && typeof NFL.home.score === 'number');
  check('reads the away score', NFL.away.score === 27);
  check('maps linescore objects to numbers', JSON.stringify(NFL.home.linescores) === '[14,10,3,6]');
  check('a pre-game event has state pre', NFL_PRE.state === 'pre');
  check('absent linescores become [] not undefined', Array.isArray(NFL_PRE.home.linescores) && NFL_PRE.home.linescores.length === 0);
  check('soccer (no linescores key) still normalizes', SOC.state === 'post' && Array.isArray(SOC.home.linescores));
  check('extra-innings period is read', MLB.period === 10);
  check('normalizeEvent(null) returns null, does not throw', normalizeEvent(null) === null);
  check('normalizeEvent({}) returns null', normalizeEvent({}) === null);

  // ---------------------------------------------------------------- ml
  console.log('\nmoneyline');
  const mlHome = { id: 'a', market: 'ml', side: 'home' };
  const mlAway = { id: 'b', market: 'ml', side: 'away' };
  check('pre-game is PRE', st(mlHome, NFL_PRE) === 'pre');
  check('home winner is WIN', st(mlHome, NFL) === 'win');
  check('away loser is LOSS', st(mlAway, NFL) === 'lose');
  check('away winner is WIN (MLB, SF won 6-5)', st(mlAway, MLB) === 'win');
  check('in-progress leader is LEADING', lb(mlHome, live(NFL)) === 'LEADING');
  check('in-progress trailer is TRAILING', lb(mlAway, live(NFL)) === 'TRAILING');
  check('a tie mid-game is TIED, not leading', lb(mlHome, live(NFL, { home: { ...NFL.home, score: 27 } })) === 'TIED');
  check('a drawn final is PUSH', st(mlHome, { ...NFL, home: { ...NFL.home, score: 27 } }) === 'push');
  check('ml without a side is unsupported', st({ id: 'c', market: 'ml' }, NFL) === 'unsupported');

  // ------------------------------------------------------------ spread
  console.log('\nspread (CIN won by exactly 6)');
  const sp = (side, line) => ({ id: 's', market: 'spread', side, line });
  check('CIN -5.5 covers', st(sp('home', -5.5), NFL) === 'win');
  check('CIN -6.5 misses by a half point', st(sp('home', -6.5), NFL) === 'lose');
  check('CIN -6 lands exactly on the number: PUSH', st(sp('home', -6), NFL) === 'push');
  check('TB +6.5 wins', st(sp('away', 6.5), NFL) === 'win');
  check('TB +5.5 loses', st(sp('away', 5.5), NFL) === 'lose');
  check('TB +6 pushes', st(sp('away', 6), NFL) === 'push');
  check('in-progress cover reads COVERING', lb(sp('home', -5.5), live(NFL)) === 'COVERING');
  check('in-progress miss reads TRAILING', lb(sp('home', -6.5), live(NFL)) === 'TRAILING');
  check('in-progress exactly on the number', lb(sp('home', -6), live(NFL)) === 'ON THE NUMBER');
  check('pre-game spread is PRE', st(sp('home', -6), NFL_PRE) === 'pre');
  check('spread without a line is unsupported', st({ id: 's', market: 'spread', side: 'home' }, NFL) === 'unsupported');
  check('the why explains the margin', /covers by/.test(gradeTicket(sp('home', -5.5), NFL).why));

  // --------------------------------------------------------- spread_1h
  console.log('\nfirst-half spread (CIN 24, TB 10 at the half)');
  const h1 = (side, line) => ({ id: 'h', market: 'spread_1h', side, line });
  check('CIN -13.5 covers the half', st(h1('home', -13.5), NFL) === 'win');
  check('CIN -14.5 misses the half', st(h1('home', -14.5), NFL) === 'lose');
  check('CIN -14 pushes the half', st(h1('home', -14), NFL) === 'push');
  check('TB +13.5 loses the half', st(h1('away', 13.5), NFL) === 'lose');
  // Decided at period >= 3 even though the game is still running.
  const q3 = live(NFL, { period: 3 });
  const q2 = live(NFL, { period: 2, detail: 'Q2 0:41' });
  check('settles once Q3 starts, mid-game', st(h1('home', -13.5), q3) === 'win');
  check('still a lean during Q2', ['lead', 'trail', 'even'].includes(st(h1('home', -13.5), q2)));
  check('Q2 lean reads COVERING not WIN', lb(h1('home', -13.5), q2) === 'COVERING');
  check('a feed with no period scores is unsupported', st(h1('home', -1), { ...SOC, state: 'in' }) === 'unsupported');

  // ------------------------------------------------------------ totals
  console.log('\ntotals (TB 27 + CIN 33 = 60)');
  const tot = (market, line) => ({ id: 't', market, line });
  check('over 48.5 wins', st(tot('total_over', 48.5), NFL) === 'win');
  check('under 48.5 loses', st(tot('total_under', 48.5), NFL) === 'lose');
  check('over 60 pushes exactly', st(tot('total_over', 60), NFL) === 'push');
  check('under 60 pushes exactly', st(tot('total_under', 60), NFL) === 'push');
  check('over 63.5 loses', st(tot('total_over', 63.5), NFL) === 'lose');
  check('under 63.5 wins', st(tot('total_under', 63.5), NFL) === 'win');
  // B3, the lock: scores cannot go down, so a cleared number is final maths
  // and the pill stops moving mid-game.
  check('over already past the number WINS mid-game', lb(tot('total_over', 48.5), live(NFL)) === 'WIN');
  check('under already past the number LOSES mid-game', lb(tot('total_under', 48.5), live(NFL)) === 'LOSS');
  check('says it is already past the number', /already past/.test(gradeTicket(tot('total_under', 48.5), live(NFL)).why));
  check('over still short says how much it needs', /needs 5 more/.test(gradeTicket(tot('total_over', 65), live(NFL)).why));
  check('level with the number is not past it (over)', lb(tot('total_over', 60), live(NFL)) === 'TRAILING');
  check('nor for the under', lb(tot('total_under', 60), live(NFL)) === 'LEADING');
  check('and says so in words, not "needs 0 more"', /level with 60/.test(gradeTicket(tot('total_over', 60), live(NFL)).why));
  check('total without a line is unsupported', st({ id: 't', market: 'total_over' }, NFL) === 'unsupported');

  // -------------------------------------------------------- anytime TD
  console.log('\nanytime touchdown (real scoring plays)');
  const td = (player) => ({ id: 'td', market: 'anytime_td', player });
  check('the receiver who scored WINS (Gesicki)', st(td('M. Gesicki'), NFL, PLAYS) === 'win');
  check('a rushing scorer WINS (Chase Brown)', st(td('Chase Brown'), NFL, PLAYS) === 'win');
  check('a QB who ran it in WINS (Mayfield)', st(td('Baker Mayfield'), NFL, PLAYS) === 'win');
  check('an interception-return TD WINS (Trotter)', st(td('Josiah Trotter'), NFL, PLAYS) === 'win');
  // The SFOP case: a fumble-return TD whose type.abbreviation is NOT "TD".
  check('a fumble-return TD counts although its abbr is SFOP (Knight)', st(td('Demetrius Knight Jr.'), NFL, PLAYS) === 'win');
  check('the Jr. suffix does not become the surname', G.surname('Demetrius Knight Jr.') === 'knight');
  // The false-positive that a whole-text match would produce:
  check('the PASSER does not win on his receiver TD (Burrow)', st(td('Joe Burrow'), NFL, PLAYS) === 'lose');
  check('the KICKER named in TD text does not win (McPherson)', st(td('Evan McPherson'), NFL, PLAYS) === 'lose');
  check('a kicker with only field goals does not win (McLaughlin)', st(td('Chase McLaughlin'), NFL, PLAYS) === 'lose');
  check('a player who never scored LOSES', st(td('Nobody Atall'), NFL, PLAYS) === 'lose');
  check('mid-game scorer WINS on the play, not at the whistle (B3)', lb(td('Chase Brown'), live(NFL), PLAYS) === 'WIN');
  check('mid-game non-scorer reads TRAILING not LOSS', lb(td('Nobody Atall'), live(NFL), PLAYS) === 'TRAILING');
  check('pre-game is PRE', st(td('Chase Brown'), NFL_PRE, PLAYS) === 'pre');
  check('missing scoring plays waits rather than calling a loss', st(td('Chase Brown'), live(NFL), undefined) === 'pre');
  check('missing plays says it is waiting', /waiting on scoring plays/.test(gradeTicket(td('C. Brown'), live(NFL)).why));
  check('anytime_td without a player is unsupported', st({ id: 'x', market: 'anytime_td' }, NFL, PLAYS) === 'unsupported');

  // Surname collisions inside ONE fixture. These are real names taken from two
  // NFL rosters (public data) precisely because invented ones would be too
  // tidy: one fixture really can contain three unrelated players called Brown,
  // two of whose given names start with the same letter.
  console.log('\nsurname collisions (three Browns in one fixture)');
  const play = (text) => ({
    scoringPlays: [{ type: { abbreviation: 'TD', text: 'Passing Touchdown' }, text, awayScore: 7, homeScore: 0, period: { number: 1 } }],
  });
  const brownTkt = td('Amon-Ra St. Brown');
  check('the right Brown scoring is a WIN',
    st(brownTkt, NFL, play('Amon-Ra St. Brown 19 Yd pass from Jared Goff (Jake Bates Kick)')) === 'win');
  // H2-27: another man of the surname is never a WIN, and never a LOSS either.
  check('a DIFFERENT Brown does not win it (Aamaris, pick-six)',
    st(brownTkt, NFL, play('Aamaris Brown 31 Yd Interception Return (Jake Bates Kick)')) === 'unsupported');
  check('nor a third Brown on the other team (Spencer)',
    st(brownTkt, NFL, play('Spencer Brown 1 Yd Fumble Recovery (Matt Prater Kick)')) === 'unsupported');
  check('first initials alone would not have saved it (Amon-Ra vs Aamaris both "A")',
    'amon-ra'[0] === 'aamaris'[0]);
  check('a second player still grades normally',
    st(td('Rhys Calloway'), NFL, play('Rhys Calloway 4 Yd pass from Kyle Denner (Sam Prater Kick)')) === 'win');
  check('a same-surname teammate does not take his place',
    st(td('Rhys Calloway'), NFL, play('Tomas Calloway 4 Yd Rush (Sam Prater Kick)')) === 'unsupported');
  check('an initialled first name still matches ("D. Vasquez" / "Devin Vasquez")',
    st(td('D. Vasquez'), NFL, play('Devin Vasquez 8 Yd Rush (Kicker Kick)')) === 'win');
  check('an initial does not match a different first letter',
    st(td('D. Vasquez'), NFL, play('Marco Vasquez 8 Yd Rush (Kicker Kick)')) === 'lose');
  check('a surname-only ticket still matches on the surname',
    st(td('Calloway'), NFL, play('Rhys Calloway 4 Yd pass from Kyle Denner (Sam Prater Kick)')) === 'win');
  check('and the full-name path is exact, not substring-sloppy',
    st(td('Amon-Ra St. Brown'), NFL, play('Amon-Ra St. Brown 2 Yd Rush (Jake Bates Kick)')) === 'win');

  console.log('\ntouchdown detection');
  const tds = G.touchdownPlays(FIX.nfl_scoring_plays);
  // Six: five abbreviated "TD", plus the fumble return abbreviated "SFOP".
  // The real game's 12 scoring plays are 6 touchdowns and 6 field goals, and
  // 33-27 only reconciles if the SFOP play is counted.
  check('finds all 6 touchdowns in the real game', tds.length === 6, `found ${tds.length}`);
  check('finds the 5 plays ESPN abbreviates TD', tds.filter((p) => p.type.abbreviation === 'TD').length === 5);
  check('plus the one it does not (SFOP)', tds.filter((p) => p.type.abbreviation !== 'TD').length === 1);
  check('field goals are not touchdowns', !tds.some((p) => /Field Goal/i.test(p.text)));
  check('the SFOP fumble return is included', tds.some((p) => /Fumble Return/i.test(p.text)));
  check('the 6 remaining scoring plays are all field goals',
    FIX.nfl_scoring_plays.length - tds.length === 6 &&
      FIX.nfl_scoring_plays.filter((p) => p.type.abbreviation === 'FG').length === 6);
  check('empty input is safe', G.touchdownPlays([]).length === 0);
  check('undefined input is safe', G.touchdownPlays(undefined).length === 0);

  console.log('\nscorer extraction');
  check('strips the passer', G.scorerText('Mike Gesicki 2 Yd pass from Joe Burrow (Evan McPherson Kick)').trim() === 'Mike Gesicki');
  check('strips the kicker', G.scorerText('Chase Brown 5 Yd Rush (Evan McPherson Kick)').trim() === 'Chase Brown');
  check('keeps a Jr. in the scorer', G.scorerText('Demetrius Knight Jr. 27 Yd Fumble Return (Evan McPherson Kick)').trim() === 'Demetrius Knight Jr.');
  check('falls back to text before the paren', G.scorerText('Some Player Safety (Team)').trim() === 'Some Player Safety');
  check('surname of "D. Vasquez"', G.surname('D. Vasquez') === 'vasquez');
  check('surname of a hyphenated first name', G.surname('Amon-Ra St. Brown') === 'brown');
  check('surname of empty is empty', G.surname('') === '');

  // -------------------------------------------------------------- btts
  console.log('\nboth teams to score');
  const btts = { id: 'bt', market: 'btts' };
  check('both scored: WIN (SF 6 - STL 5)', st(btts, MLB) === 'win');
  check('a real shutout: LOSS (BHA 5 - COV 0)', st(btts, SOC) === 'lose');
  check('mid-game with both on the board WINS (B3)', lb(btts, live(MLB)) === 'WIN');
  check('mid-game 0-0 TRAILS', lb(btts, live(MLB, { home: { ...MLB.home, score: 0 }, away: { ...MLB.away, score: 0 } })) === 'TRAILING');
  check('names who has yet to score', /yet to score/.test(gradeTicket(btts, live(SOC)).why));
  const bttsNo = { id: 'btn', market: 'btts', side: 'no' };
  check('BTTS No: a shutout at the final is a WIN (BHA 5 - COV 0)', st(bttsNo, SOC) === 'win');
  check('BTTS No: both scored at the final is a LOSS', st(bttsNo, MLB) === 'lose');
  check('BTTS No: LOCKS to LOSS the moment both have scored (B3)', st(bttsNo, live(MLB)) === 'lose');
  check('BTTS No: one side blanked mid-game LEADS', lb(bttsNo, live(SOC)) === 'LEADING');
  check('BTTS No: 0-0 mid-game LEADS', lb(bttsNo, live(MLB, { home: { ...MLB.home, score: 0 }, away: { ...MLB.away, score: 0 } })) === 'LEADING');

  // ------------------------------------------------- soccer anytime goal
  console.log('\nanytime goal (A142, on since v1.49.1)');
  check('the flag is ON', G.ANYTIME_GOAL_ENABLED === true);
  const goalT = { id: 'g', market: 'anytime_goal', player: 'Kostoulas' };
  const KE = { keyEvents: FIX.soccer_key_events };
  const goals = G.goalEvents(FIX.soccer_key_events);
  check('every scoring play in the real fixture is a goal, penalty included', goals.length === 5, `found ${goals.length}`);
  check('surname ticket WINS off the real fixture', st(goalT, SOC, KE) === 'win');
  check('full-name ticket survives the Charalampos/Charalambos drift', st({ ...goalT, player: 'Charalambos Kostoulas' }, SOC, KE) === 'win');
  check('a penalty scorer WINS (Pascal Gross, "Penalty - Scored")', st({ ...goalT, player: 'Pascal Gross' }, SOC, KE) === 'win');
  check('a non-scorer LOSES at the whistle', st({ ...goalT, player: 'Danny Welbeck' }, SOC, KE) === 'lose');
  check('a non-scorer TRAILS live', st({ ...goalT, player: 'Danny Welbeck' }, live(SOC), KE) === 'trail');
  check('a scorer WINS live, locked on the goal (B3)', st(goalT, live(SOC), KE) === 'win');
  check('no player: unsupported', st({ ...goalT, player: null }, SOC, KE) === 'unsupported');
  // Shapes copied from finished summaries 401879240 (eng.1) and 761934 (usa.1).
  const ev = (text, shortText, names, period = 1, scoringPlay = true) => ({
    type: { text }, shortText, scoringPlay, period: { number: period },
    participants: names.map((n) => ({ athlete: { displayName: n } })),
  });
  const MORE = { keyEvents: [
    ev('Goal', 'Alysson Goal', ['Alysson', 'John McGinn']),
    ev('Penalty - Scored', 'Bruno Fernandes Penalty - Scored', ['Bruno Fernandes'], 1),
    ev('Goal', 'Cheick Sabaly Goal', ['Cheick Sabaly'], 2),
    ev('Own Goal', 'Lewis Dunk Own Goal', ['Lewis Dunk'], 2),
    ev('Goal', 'Yasin Ayari Goal', ['Yasin Ayari'], 3),
    ev('Penalty - Scored', 'Joao Pedro Penalty - Scored', ['Joao Pedro'], 5),
    ev('Penalty - Missed', 'Danny Welbeck Penalty - Missed', ['Danny Welbeck'], 2, false),
  ] };
  const ag = (player) => st({ ...goalT, player }, SOC, MORE);
  check('participants[0] is credited', ag('Alysson') === 'win');
  check('the assister, participants[1], is NOT credited', ag('John McGinn') === 'lose');
  check('penalty scorer credited', ag('Bruno Fernandes') === 'win');
  check('participants spelling credits the ESPN name', ag('Cheick Sabaly') === 'win');
  check('own goal credits nobody', ag('Lewis Dunk') === 'lose');
  check('extra time does not count', ag('Yasin Ayari') === 'lose');
  check('a shootout penalty does not count', ag('Joao Pedro') === 'lose');
  check('a missed penalty does not count', ag('Danny Welbeck') === 'lose');
  check('goalScorerNames never reads text', G.goalScorerNames({ text: 'Assisted by X', shortText: 'A B Goal' }).join('|') === 'A B Goal');

  // -------------------------------------------------------- degradation
  console.log('\ndegradation');
  check('no matching ESPN event is PRE, not an error', st(mlHome, null) === 'pre');
  check('and says why', /no ESPN event matched/.test(gradeTicket(mlHome, null).why));
  check('a postponed game is DEAD', st(mlHome, { ...NFL, dead: true }) === 'dead');
  check('an unknown market is unsupported', st({ id: 'z', market: 'moon_landing' }, NFL) === 'unsupported');
  check('and names the market', /moon_landing/.test(gradeTicket({ id: 'z', market: 'moon_landing' }, NFL).why));
  check('a garbage ticket does not throw', st(null, NFL) === 'unsupported');
  check('every grade carries state, label and why', ['ml', 'spread', 'total_over', 'btts'].every((m) => {
    const g = gradeTicket({ id: 'q', market: m, side: 'home', line: 1 }, NFL, PLAYS);
    return g.state && g.label && typeof g.why === 'string' && g.why.length > 0;
  }));

  // ------------------------------------------------------- B3: early locks
  //
  // One test per market for the LOCK (mid-game, the game still running) and
  // one for NO REGRESSION (the same ticket on a later pass, and at the final
  // whistle, must still read the same). The second half is the one that
  // matters: a pill that says WIN and later says LEADING is worse than one
  // that never locked at all.
  console.log('\nearly locks (B3) — lock mid-game, never regress');
  const q4 = live(NFL, { period: 4, detail: 'Q4 1:02' });

  check('total_over locks to WIN mid-game', st(tot('total_over', 48.5), live(NFL)) === 'win');
  check('and is still WIN a pass later', st(tot('total_over', 48.5), q4) === 'win');
  check('and still WIN at the whistle', st(tot('total_over', 48.5), NFL) === 'win');

  check('total_under locks to LOSS mid-game', st(tot('total_under', 48.5), live(NFL)) === 'lose');
  check('and is still LOSS a pass later', st(tot('total_under', 48.5), q4) === 'lose');
  check('and still LOSS at the whistle', st(tot('total_under', 48.5), NFL) === 'lose');

  check('spread_1h locks once Q3 starts', st(h1('home', -13.5), q3) === 'win');
  check('and is still WIN in Q4', st(h1('home', -13.5), q4) === 'win');
  check('and still WIN at the whistle', st(h1('home', -13.5), NFL) === 'win');
  // ESPN spends the interval on period 2, and a bet whose maths is finished
  // must not read as a lean for fifteen minutes.
  const half = live(NFL, { period: 2, detail: 'Halftime', statusName: 'STATUS_HALFTIME' });
  check('and locks at halftime, still on period 2', st(h1('home', -13.5), half) === 'win');
  check('the losing side of the same half locks too', st(h1('away', 13.5), half) === 'lose');
  check('a halftime told only by the detail line still counts', st(h1('home', -13.5), live(NFL, { period: 2, detail: 'Halftime' })) === 'win');
  check('but Q2 with a clock running is still a lean', lb(h1('home', -13.5), q2) === 'COVERING');

  check('anytime_td locks to WIN on the scoring play', st(td('Chase Brown'), live(NFL), PLAYS) === 'win');
  check('and is still WIN a pass later', st(td('Chase Brown'), q4, PLAYS) === 'win');
  check('and still WIN at the whistle', st(td('Chase Brown'), NFL, PLAYS) === 'win');
  // The other half of B3: a LOSS on this market waits for the final, because
  // there is always another drive.
  check('a non-scorer is NOT locked mid-game', st(td('Nobody Atall'), live(NFL), PLAYS) === 'trail');
  check('and only becomes a LOSS at the whistle', st(td('Nobody Atall'), NFL, PLAYS) === 'lose');

  check('btts locks to WIN once both have scored', st(btts, live(MLB)) === 'win');
  check('and is still WIN at the final', st(btts, MLB) === 'win');
  check('a 0-0 board is not locked', st(btts, live(MLB, { home: { ...MLB.home, score: 0 }, away: { ...MLB.away, score: 0 } })) === 'trail');
  check('and only becomes a LOSS at the final', st(btts, SOC) === 'lose');

  // Deliberately NOT locked: a lead is not final maths.
  check('ml stays a lean while the game runs', st(mlHome, live(NFL)) === 'lead');
  check('even a two-score lead', st(mlHome, live(NFL, { away: { ...NFL.away, score: 0 } })) === 'lead');
  check('full-game spread stays a lean too', st(sp('home', -5.5), live(NFL)) === 'lead');
  check('and only WINS at the whistle', st(sp('home', -5.5), NFL) === 'win');

  // anytime_goal shares the touchdown's lock (B3): a goal is not taken back.
  check('anytime_goal locks WIN in play', st(goalT, live(SOC), { keyEvents: FIX.soccer_key_events }) === 'win');

  // ------------------------------------------------------- B4: no odds math
  //
  // The Bookie logs the price and publishes `to_win_u`; the page renders it.
  // A payout helper here is how the two drift apart, so there is not one.
  console.log('\nno odds arithmetic in the page (B4)');
  check('graders.js exports no payout helper', G.payoutMultiple === undefined);
  const GSRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'live', 'graders.js'), 'utf8');
  check('and none is hiding in the module', !/function payoutMultiple/.test(GSRC));
  const TILESRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', 'bets_live.js'), 'utf8');
  check('the tile does no odds math either', !/payoutMultiple|price\s*[/*]|\/\s*100/.test(TILESRC.replace(/\/\*[\s\S]*?\*\//g, '')));

  // ---------------------------------------------------- margin (B11)
  //
  // The cover bar draws `margin`; the grade itself never reads it. So the
  // checks are the arithmetic, the SIGN (positive = good for the ticket), and
  // that every state/label above came out exactly as before — which the rest
  // of this file already holds untouched.
  console.log('\nmargin — signed, positive = good for the ticket (B11)');
  const mg = (t, g, x) => gradeTicket(t, g, x).margin;
  // CIN 33 – TB 27 final; first half CIN 24 – TB 10.
  check('spread: CIN -5.5 covers by +0.5', mg(sp('home', -5.5), NFL) === 0.5, String(mg(sp('home', -5.5), NFL)));
  check('spread: CIN -6.5 short is −0.5', mg(sp('home', -6.5), NFL) === -0.5);
  check('spread: TB +6.5 is +0.5 from the other side', mg(sp('away', 6.5), NFL) === 0.5);
  check('spread: TB +5.5 is −0.5', mg(sp('away', 5.5), NFL) === -0.5);
  check('spread: a push is exactly 0', mg(sp('home', -6), NFL) === 0);
  check('spread: live, the same number the why prints', mg(sp('home', -5.5), live(NFL)) === 0.5);
  check('spread_1h uses the first-half sums: CIN -13.5 → 24−10−13.5 = +0.5', mg(h1('home', -13.5), NFL) === 0.5, String(mg(h1('home', -13.5), NFL)));
  check('spread_1h: TB +13.5 → 10−24+13.5 = −0.5', mg(h1('away', 13.5), NFL) === -0.5);
  check('spread_1h: mid-Q2 lean carries the half margin too', mg(h1('home', -13.5), q2) === 0.5);
  check('ml: CIN leads by +6', mg(mlHome, NFL) === 6);
  check('ml: TB is −6', mg(mlAway, NFL) === -6);
  check('ml: live, same sign', mg(mlHome, live(NFL)) === 6 && mg(mlAway, live(NFL)) === -6);
  check('ml: MLB SF won 6-5 away → +1', mg(mlAway, MLB) === 1);
  check('ml: tied is 0', mg(mlHome, live(NFL, { home: { ...NFL.home, score: 27 } })) === 0);
  check('total_over 48.5 at 60 → +11.5', mg(tot('total_over', 48.5), NFL) === 11.5);
  check('total_under 48.5 at 60 → −11.5', mg(tot('total_under', 48.5), NFL) === -11.5);
  check('total_over 65 live → −5', mg(tot('total_over', 65), live(NFL)) === -5);
  check('total_under 63.5 → +3.5', mg(tot('total_under', 63.5), NFL) === 3.5);
  check('total level with the number is 0 both ways', mg(tot('total_over', 60), live(NFL)) === 0 && mg(tot('total_under', 60), live(NFL)) === 0);
  check('anytime TD has no margin (binary)', mg(td('M. Gesicki'), NFL, PLAYS) === null && mg(td('Nobody Here'), live(NFL), PLAYS) === null);
  check('btts has no margin (binary)', mg({ id: 'b', market: 'btts' }, SOC) === null && mg({ id: 'b', market: 'btts' }, live(NFL)) === null);
  check('anytime goal has no margin', mg({ id: 'g', market: 'anytime_goal', player: 'X Y' }, live(SOC)) === null);
  check('unsupported has no margin', mg({ id: 'u', market: 'parlay' }, NFL) === null && mg({ id: 'c', market: 'ml' }, NFL) === null);
  check('dead has no margin', mg(mlHome, { ...NFL, dead: true }) === null);
  check('no game has no margin', mg(mlHome, null) === null);
  check('pre-game has no margin (0–0 against a line is not a distance)', mg(sp('home', -6), NFL_PRE) === null);
  check('every grade carries the field, even when null', 'margin' in gradeTicket(td('X'), NFL_PRE, PLAYS));

  // --------------------------------------------- gameProgress (B13)
  //
  // NFL and MLB are the real fixtures; basketball and hockey reuse the NFL
  // shape with the league and clock rewound (derived, marked).
  console.log('\ngameProgress — how much of the game is gone (B13)');
  const { gameProgress } = G;
  const at = (g, over) => ({ ...g, state: 'in', ...over });
  const near = (a, b) => a !== null && Math.abs(a - b) < 1e-9;
  check('exported as a function', typeof gameProgress === 'function');
  check('pre is 0', gameProgress(NFL_PRE) === 0);
  check('post is 1', gameProgress(NFL) === 1 && gameProgress(MLB) === 1 && gameProgress(SOC) === 1);
  check('football reads the league off the normalised game', NFL.league === 'football/nfl');
  check('football Q1 15:00 is 0', near(gameProgress(at(NFL, { period: 1, clock: '15:00' })), 0));
  check('football Q3 7:30 is 0.625', near(gameProgress(at(NFL, { period: 3, clock: '7:30' })), 0.625));
  check('football halftime (Q2 0:00) is 0.5', near(gameProgress(at(NFL, { period: 2, clock: '0:00' })), 0.5));
  check('football OT is 1', gameProgress(at(NFL, { period: 5, clock: '8:12' })) === 1);
  check('college football is the same shape', near(gameProgress(at(NFL, { league: 'football/college-football', period: 4, clock: '15:00' })), 0.75));
  check('NBA Q2 6:00 is 0.375', near(gameProgress(at(NFL, { league: 'basketball/nba', period: 2, clock: '6:00' })), 0.375));
  check('NBA sub-minute clock ("30.0") parses', near(gameProgress(at(NFL, { league: 'basketball/nba', period: 4, clock: '30.0' })), (3 + (1 - 30 / 720)) / 4));
  check('NBA OT is 1', gameProgress(at(NFL, { league: 'basketball/nba', period: 5, clock: '2:00' })) === 1);
  check('college basketball 2H 10:00 is 0.75', near(gameProgress(at(NFL, { league: 'basketball/mens-college-basketball', period: 2, clock: '10:00' })), 0.75));
  check('college basketball OT (period 3) is 1', gameProgress(at(NFL, { league: 'basketball/mens-college-basketball', period: 3, clock: '4:00' })) === 1);
  check('hockey P2 10:00 is 0.5', near(gameProgress(at(NFL, { league: 'hockey/nhl', period: 2, clock: '10:00' })), 0.5));
  check('hockey OT is 1', gameProgress(at(NFL, { league: 'hockey/nhl', period: 4, clock: '3:00' })) === 1);
  check('baseball 3rd inning is 3/9', near(gameProgress(at(MLB, { period: 3 })), 3 / 9));
  check('baseball extras (the real 10-inning game, live) cap at 1', MLB.period === 10 && gameProgress(at(MLB, {})) === 1);
  check('soccer 67\' is 67/90', near(gameProgress(at(SOC, { clock: "67'" })), 67 / 90));
  check('soccer stoppage 90\'+3\' is 1', gameProgress(at(SOC, { clock: "90'+3'" })) === 1);
  check('the league can be passed by the caller', near(gameProgress({ state: 'in', period: 3, clock: '7:30' }, 'football/nfl'), 0.625));
  check('unknown league is null', gameProgress({ state: 'in', period: 2, clock: '5:00', league: 'cricket/ipl' }) === null);
  check('an unlisted basketball league is null, not a guess', gameProgress(at(NFL, { league: 'basketball/fiba', period: 2, clock: '5:00' })) === null);
  check('an unparseable clock is null', gameProgress(at(NFL, { period: 2, clock: 'Halftime' })) === null);
  check('soccer with no clock is null', gameProgress(at(SOC, { clock: '' })) === null);
  check('null game is null, never a throw', gameProgress(null) === null);
  check('a dead or odd state is null', gameProgress({ state: 'weird', league: 'football/nfl' }) === null);
  const GSRC2 = GSRC.slice(GSRC.indexOf('export function gameProgress'));
  check('gameProgress reads no clock and fetches nothing', !/Date\.now|new Date|fetch\(|document\./.test(GSRC2));

  // ------------------------------------- B32: the markets the engine now names
  //
  // Real finals: NFL CIN 33 – TB 27 (home CIN), soccer COV 0 – BHA 5 (home
  // COV). In-play and level variants are derived from them, and marked.
  console.log('\nteam totals, draw, double chance (B32)');
  const tt = (market, side, line) => ({ id: 'tt', league: 'football/nfl', market, side, line });
  const ttO = (side, line) => tt('team_total_over', side, line);
  const ttU = (side, line) => tt('team_total_under', side, line);
  check('team total: pre is PRE', st(ttO('home', 20.5), NFL_PRE) === 'pre');
  check('team total over: CIN 33 final over 30.5 is WIN', st(ttO('home', 30.5), NFL) === 'win');
  check('team total over: TB 27 final over 30.5 is LOSS — only the pick side counts', st(ttO('away', 30.5), NFL) === 'lose');
  check('team total over: the GAME total (60) never decides it', st(ttO('away', 44.5), NFL) === 'lose');
  check('team total over: lands on 27 is PUSH', st(ttO('away', 27), NFL) === 'push' && st(ttU('away', 27), NFL) === 'push');
  check('team total under: TB 27 under 30.5 is WIN', st(ttU('away', 30.5), NFL) === 'win');
  const ttLive = live(NFL, { home: { ...NFL.home, score: 17 }, away: { ...NFL.away, score: 14 } });
  check('team total over in play, short: TRAILING with the gap', st(ttO('home', 20.5), ttLive) === 'trail' && /needs 3\.5 more/.test(gradeTicket(ttO('home', 20.5), ttLive).why), gradeTicket(ttO('home', 20.5), ttLive).why);
  check('team total under in play, short: LEADING', st(ttU('home', 20.5), ttLive) === 'lead');
  check('team total over LOCKS the moment the side clears the line', st(ttO('home', 16.5), ttLive) === 'win');
  check('team total under BUSTS the moment the side clears the line', st(ttU('home', 16.5), ttLive) === 'lose');
  check('team total level in play: over trails, under leads', st(ttO('home', 17), ttLive) === 'trail' && st(ttU('home', 17), ttLive) === 'lead');
  check('team total margin: over pick − line, under line − pick', mg(ttO('home', 20.5), ttLive) === -3.5 && mg(ttU('home', 20.5), ttLive) === 3.5 && mg(ttO('home', 30.5), NFL) === 2.5);
  check('team total: side null is unsupported (the engine could not tie it)', st(ttO(null, 20.5), ttLive) === 'unsupported');
  check('team total: no line is unsupported', st(ttO('home', null), ttLive) === 'unsupported');

  const SOC_LEVEL = live(SOC, { detail: "70'", clock: "70'", home: { ...SOC.home, score: 1 }, away: { ...SOC.away, score: 1 } });
  const SOC_FINAL_LEVEL = { ...SOC, home: { ...SOC.home, score: 2 }, away: { ...SOC.away, score: 2 } };
  const draw = { id: 'dr', league: 'soccer/eng.1', market: 'draw', side: null, line: null };
  check('draw: pre is PRE', st(draw, { ...SOC, state: 'pre' }) === 'pre');
  check('draw: level in play is LEADING', st(draw, SOC_LEVEL) === 'lead');
  check('draw: apart in play is TRAILING', st(draw, live(SOC)) === 'trail');
  check('draw: a level final is WIN', st(draw, SOC_FINAL_LEVEL) === 'win');
  check('draw: the real 5–0 final is LOSS', st(draw, SOC) === 'lose');
  check('draw: never a push', ![SOC, SOC_LEVEL, SOC_FINAL_LEVEL].some((g) => st(draw, g) === 'push'));
  check('draw margin: 0 level, −|gap| apart', mg(draw, SOC_LEVEL) === 0 && mg(draw, SOC) === -5);

  const dc = (side) => ({ id: 'dc', league: 'soccer/eng.1', market: 'dc', side, line: null });
  check('dc: pre is PRE', st(dc('home'), { ...SOC, state: 'pre' }) === 'pre');
  check('dc: level in play is LEADING (side or draw)', st(dc('home'), SOC_LEVEL) === 'lead');
  check('dc: behind in play is TRAILING', st(dc('home'), live(SOC)) === 'trail');
  check('dc: ahead in play is LEADING', st(dc('away'), live(SOC)) === 'lead');
  check('dc: a level final is WIN', st(dc('home'), SOC_FINAL_LEVEL) === 'win' && st(dc('away'), SOC_FINAL_LEVEL) === 'win');
  check('dc: the 5–0 loser is LOSS, the winner WIN', st(dc('home'), SOC) === 'lose' && st(dc('away'), SOC) === 'win');
  check('dc: never a push', ![SOC, SOC_LEVEL, SOC_FINAL_LEVEL].some((g) => st(dc('home'), g) === 'push'));
  check('dc: side null is unsupported', st(dc(null), SOC_LEVEL) === 'unsupported');
  check('dc margin: pick − opp', mg(dc('away'), SOC) === 5 && mg(dc('home'), SOC_LEVEL) === 0);

  console.log('\nsoccer moneyline is three-way (B32b)');
  const socMl = (side) => ({ id: 'sm', league: 'soccer/eng.1', market: 'ml', side });
  check('a soccer ML level at the whistle is LOSS, not PUSH', st(socMl('home'), SOC_FINAL_LEVEL) === 'lose' && st(socMl('away'), SOC_FINAL_LEVEL) === 'lose');
  check('…and says it was drawn', /drawn/.test(gradeTicket(socMl('home'), SOC_FINAL_LEVEL).why));
  check('a soccer ML read off the game\'s league alone (ticket league missing) is still three-way', st({ id: 's', market: 'ml', side: 'home' }, SOC_FINAL_LEVEL) === 'lose');
  check('a soccer ML still wins and loses as before', st(socMl('away'), SOC) === 'win' && st(socMl('home'), SOC) === 'lose');
  check('level in play is still TIED, not a loss', st(socMl('home'), SOC_LEVEL) === 'even');
  const NFL_TIE = { ...NFL, home: { ...NFL.home, score: 27 } };
  check('no regression: an NFL ML tied at the final is still PUSH', st({ ...mlHome, league: 'football/nfl' }, NFL_TIE) === 'push');
  check('no regression: a hockey ML level at a final is still PUSH', st({ id: 'h', league: 'hockey/nhl', market: 'ml', side: 'home' }, { ...NFL_TIE, league: 'hockey/nhl' }) === 'push');
  check('no regression: a baseball ML level at a final is still PUSH', st({ id: 'b', league: 'baseball/mlb', market: 'ml', side: 'home' }, { ...MLB, home: { ...MLB.home, score: 6 } }) === 'push');

  // ----------------------------------------- college first half (H-14)
  //
  // Men's college basketball plays two halves, so ITS first half is period 1
  // alone. Invented numbers, marked as such: HCG 40–30 RFO at the half, RFO
  // wins the second half 45–30, 75–70 final. HCG −5.5 for the half won by 4.5
  // and must read WIN at the half, through the second half and at the final;
  // RFO +5.5 for the half lost and must stay LOSS — the old sum of two
  // periods read the whole game and flipped both by the final.
  console.log('\ncollege basketball first half (H-14) — invented HCG 40–30 RFO at the half, 70–75 final');
  const CBB = 'basketball/mens-college-basketball';
  const cbb = (state, period, hLs, aLs, over = {}) => ({
    ...NFL, league: CBB, state, completed: state === 'post', period, clock: over.clock || '0:00', detail: over.detail || '', statusName: over.statusName || '',
    home: { ...NFL.home, abbr: 'HCG', score: hLs.reduce((a, b) => a + b, 0), linescores: hLs },
    away: { ...NFL.away, abbr: 'RFO', score: aLs.reduce((a, b) => a + b, 0), linescores: aLs },
  });
  const C_MID1 = cbb('in', 1, [22], [18], { clock: '5:00', detail: '1st 5:00' });
  const C_HALF = cbb('in', 1, [40], [30], { detail: 'Halftime', statusName: 'STATUS_HALFTIME' });
  const C_MID2 = cbb('in', 2, [40, 12], [30, 25], { clock: '11:20', detail: '2nd 11:20' });
  const C_FINAL = cbb('post', 2, [40, 30], [30, 45], { detail: 'Final' });
  const C_OT = cbb('post', 3, [40, 28, 9], [30, 38, 11], { detail: 'Final/OT' });
  const c1 = (side, line) => ({ id: 'c1', league: CBB, market: 'spread_1h', side, line });
  check('halfPeriods: college basketball is 1, the NBA and NFL 2, unknown 2',
    G.halfPeriods(CBB) === 1 && G.halfPeriods('basketball/nba') === 2 && G.halfPeriods('football/nfl') === 2 && G.halfPeriods('') === 2);
  check('mid first half: a lean off period 1 (22−18−2.5 = +1.5)', lb(c1('home', -2.5), C_MID1) === 'COVERING' && mg(c1('home', -2.5), C_MID1) === 1.5);
  check('halftime: HCG −5.5 WIN (40−30−5.5 = +4.5)', st(c1('home', -5.5), C_HALF) === 'win' && mg(c1('home', -5.5), C_HALF) === 4.5);
  check('halftime: RFO +5.5 LOSS', st(c1('away', 5.5), C_HALF) === 'lose');
  check('mid second half: the WIN stays WIN, off the first half alone', st(c1('home', -5.5), C_MID2) === 'win' && mg(c1('home', -5.5), C_MID2) === 4.5,
    `${st(c1('home', -5.5), C_MID2)} ${mg(c1('home', -5.5), C_MID2)}`);
  check('mid second half: the LOSS stays LOSS', st(c1('away', 5.5), C_MID2) === 'lose');
  check('final: still WIN for the bet that won the half', st(c1('home', -5.5), C_FINAL) === 'win' && /first half/.test(gradeTicket(c1('home', -5.5), C_FINAL).why));
  check('final: still LOSS for the bet that lost it', st(c1('away', 5.5), C_FINAL) === 'lose');
  check('overtime final: still the first half', st(c1('home', -5.5), C_OT) === 'win' && mg(c1('home', -5.5), C_OT) === 4.5);
  check('the game\'s league alone decides it when the ticket carries none', st({ id: 'c', market: 'spread_1h', side: 'home', line: -5.5 }, C_MID2) === 'win');
  // NBA and NFL keep two periods.
  const nba = (state, period, hLs, aLs, over = {}) => ({ ...cbb(state, period, hLs, aLs, over), league: 'basketball/nba' });
  const n1 = (side, line) => ({ id: 'n1', league: 'basketball/nba', market: 'spread_1h', side, line });
  check('NBA Q2: the half is two quarters and still a lean', lb(n1('home', -3.5), nba('in', 2, [28, 20], [25, 18], { clock: '6:00', detail: 'Q2 6:00' })) === 'COVERING'
    && mg(n1('home', -3.5), nba('in', 2, [28, 20], [25, 18], { clock: '6:00' })) === 1.5);
  check('NBA Q3: decided off Q1+Q2', st(n1('home', -3.5), nba('in', 3, [28, 30, 5], [25, 30, 9], { clock: '9:00' })) === 'lose'
    && mg(n1('home', -3.5), nba('in', 3, [28, 30, 5], [25, 30, 9])) === -0.5);
  check('NFL unchanged: Q2 lean, Q3 WIN off 24–10', lb(h1('home', -13.5), q2) === 'COVERING' && st(h1('home', -13.5), q3) === 'win' && mg(h1('home', -13.5), q3) === 0.5);

  // ------------------------------------- folded scorer names (H-15)
  //
  // Invented players and plays. The play text is folded (accents off,
  // apostrophes out); the wanted surname now is too, so an apostrophe or an
  // accent on either side still meets.
  console.log('\nscorer names with apostrophes and accents (H-15) — invented plays');
  const INV_PLAYS = { scoringPlays: [
    { type: { abbreviation: 'TD', text: 'Passing Touchdown' }, text: "Dylan O'Brien 12 Yd pass from Invented Passer (Invented Kicker Kick)", homeScore: 7, awayScore: 0, period: { number: 1 } },
    { type: { abbreviation: 'TD', text: 'Rushing Touchdown' }, text: 'Javier Ibáñez 3 Yd Run (Invented Kicker Kick)', homeScore: 14, awayScore: 0, period: { number: 2 } },
  ] };
  for (const name of ["D. O'Brien", "O'Brien", 'Dylan O’Brien', "Dylan O'Brien", 'J. Ibáñez', 'Ibáñez', 'Ibanez', 'Javier Ibanez']) {
    check(`anytime TD on "${name}" is a WIN`, st(td(name), NFL, INV_PLAYS) === 'win', gradeTicket(td(name), NFL, INV_PLAYS).why);
  }
  check('a different apostrophe surname is not credited ("D. O\'Neil")', st(td("D. O'Neil"), NFL, INV_PLAYS) === 'lose');
  check('a different first name on the same surname is not credited ("Kevin O\'Brien")', st(td("Kevin O'Brien"), NFL, INV_PLAYS) === 'unsupported');
  check('the passer named in the text is still not credited', st(td('Invented Passer'), NFL, INV_PLAYS) === 'lose');
  const goalOf = (name) => ({ keyEvents: [{ scoringPlay: true, type: { text: 'Goal' }, period: { number: 1 }, clock: { displayValue: "23'" },
    participants: [{ athlete: { displayName: name } }], shortText: `${name} Goal` }] });
  const ag2 = (player) => ({ id: 'ag', league: 'soccer/eng.1', market: 'anytime_goal', player });
  check('anytime goal: "Luis Ibañez" on the slip, "Luis Ibáñez" in the feed', st(ag2('Luis Ibañez'), SOC, goalOf('Luis Ibáñez')) === 'win');
  check('anytime goal: "S. O\'Hara" on the slip, "Sean O’Hara" in the feed', st(ag2("S. O'Hara"), SOC, goalOf('Sean O’Hara')) === 'win');

  // --------------------------------------- what already works, in one table
  //
  // Pinned on the code before review 2 job 4a touched the graders (H2-20,
  // H2-27), invented games: every market at a 90-minute final, level and
  // decided, in play at 70', and the same markets on a football overtime
  // final, which the 90-minute ruling must never reach.
  console.log('\nthe pinned table: 90-minute soccer, and football past regulation');
  const inv = (league, state, period, home, away, over = {}) => ({
    id: 'inv', league, state, dead: false, detail: state === 'post' ? 'FT' : "70'", statusName: '', period, clock: '',
    home: { abbr: 'HRK', score: home, linescores: [] }, away: { abbr: 'FND', score: away, linescores: [] }, ...over,
  });
  const SOCCER = 'soccer/usa.1';
  const NINETY = ['ml', 'spread', 'total_over', 'total_under', 'team_total_over', 'team_total_under', 'draw', 'dc', 'btts'];
  const on90 = (market, league = SOCCER) => ({ id: market, league, market, side: 'home', line: /total/.test(market) ? 1.5 : /spread/.test(market) ? -0.5 : null });
  const row = (game, league) => NINETY.map((m) => st(on90(m, league), game)).join(' ');
  const PINNED = [
    ['2–1 at 90', inv(SOCCER, 'post', 2, 2, 1), 'win win win lose win lose lose win win'],
    ['1–1 at 90', inv(SOCCER, 'post', 2, 1, 1), 'lose lose win lose lose win win win win'],
    ['0–2 at 90', inv(SOCCER, 'post', 2, 0, 2), 'lose lose win lose lose win lose lose lose'],
    ["1–0 at 70'", inv(SOCCER, 'in', 2, 1, 0), 'lead lead trail lead trail lead trail lead trail'],
    ["1–1 at 70'", inv(SOCCER, 'in', 2, 1, 1), 'even trail win lose trail lead lead lead win'],
  ];
  for (const [name, game, want] of PINNED) check(`soccer, ${name}`, row(game) === want, row(game));
  const OT = inv('football/nfl', 'post', 5, 26, 20);
  check('football, an overtime final grades off the final score', row(OT, 'football/nfl') === 'win win win lose win lose lose win win', row(OT, 'football/nfl'));

  const scored = (name) => ({ keyEvents: [{ scoringPlay: true, type: { text: 'Goal' }, period: { number: 1 }, clock: { displayValue: "23'" }, participants: [{ athlete: { displayName: name } }], shortText: `${name} Goal` }] });
  const ran = (name) => ({ scoringPlays: [{ type: { abbreviation: 'TD' }, text: `${name} 4 Yd Run (Invented Kicker Kick)`, homeScore: 7, awayScore: 0, period: { number: 1 } }] });
  const FT = inv(SOCCER, 'post', 2, 1, 0);
  const NFL_FT = inv('football/nfl', 'post', 4, 7, 0);
  const goalBet = (player, name, game = FT) => st({ id: 'g', league: SOCCER, market: 'anytime_goal', player }, game, scored(name));
  const tdBet = (player, name, game = NFL_FT) => st({ id: 't', league: 'football/nfl', market: 'anytime_td', player }, game, ran(name));
  for (const [player, scorer, want] of [
    ['Kenneth Okafor', 'Kenneth Okafor', 'win'], ['K. Okafor', 'Kenneth Okafor', 'win'], ['Okafor', 'Kenneth Okafor', 'win'],
    ['D. Okafor', 'Kenneth Okafor', 'lose'], ['Ken Varga', 'Kenneth Okafor', 'lose'], ['James Thomas', 'Thomas Okafor', 'lose'],
    ['Geno Smith', 'Jaxon Smith-Varga', 'lose'],
  ]) check(`scorer bet on "${player}", "${scorer}" scored: ${want}`, goalBet(player, scorer) === want && tdBet(player, scorer) === want, `${goalBet(player, scorer)} ${tdBet(player, scorer)}`);

  // ------------------------------------------------- past 90 minutes (H2-20)
  console.log('\nsoccer past 90 minutes (H2-20)');
  for (const [name, game] of [
    ['a final after extra time', inv(SOCCER, 'post', 4, 2, 1)],
    ['a final on penalties', inv(SOCCER, 'post', 5, 1, 1)],
    ['extra time in play', inv(SOCCER, 'in', 3, 2, 1)],
  ]) {
    for (const m of NINETY) {
      const g = gradeTicket(on90(m), game);
      check(`${name}: ${m} is not graded`, g.state === 'unsupported' && g.why === 'settles on 90 minutes', `${g.state} ${g.why}`);
    }
    check(`${name}: the goalscorer market grades as ever`, goalBet('Kenneth Okafor', 'Kenneth Okafor', game) === 'win' && goalBet('Ken Varga', 'Kenneth Okafor', game) === (game.state === 'post' ? 'lose' : 'trail'));
  }

  // ------------------------------------- the surname under another name (H2-27)
  console.log('\na scorer with the surname and another first name (H2-27)');
  for (const [player, scorer] of [['Ken Okafor', 'Kenneth Okafor'], ['Tobias Okafor', 'Kenneth Okafor'], ['Ken Okafor', 'Okafor']]) {
    check(`"${player}", "${scorer}" scored: no goal result`, goalBet(player, scorer) === 'unsupported', goalBet(player, scorer));
    check(`"${player}", "${scorer}" scored: no touchdown result`, tdBet(player, scorer) === 'unsupported', tdBet(player, scorer));
  }
  check('in play it still trails: he may yet score', goalBet('Ken Okafor', 'Kenneth Okafor', inv(SOCCER, 'in', 2, 1, 0)) === 'trail' && tdBet('Ken Okafor', 'Kenneth Okafor', inv('football/nfl', 'in', 3, 7, 0)) === 'trail');

  // ---------------------------------------------------- abandoned (H2-28)
  {
    const { normalizeEvent } = await import('../docs/live/espn.js');
    const ev = (name) => normalizeEvent({ id: '1', date: '2026-10-03T14:00Z', status: { type: { name, state: 'post', detail: name } }, competitions: [{ status: { type: { name, state: 'post', detail: name } }, competitors: [
      { homeAway: 'home', score: '1', team: { abbreviation: 'HRK' } }, { homeAway: 'away', score: '0', team: { abbreviation: 'FND' } }] }] }, SOCCER);
    check('an abandoned match is dead, as a postponed one is (H2-28)', ev('STATUS_ABANDONED').dead === true && ev('STATUS_POSTPONED').dead === true && ev('STATUS_FULL_TIME').dead === false);
    check('  and is not graded from its score', st(on90('ml'), ev('STATUS_ABANDONED')) === 'dead');
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})();
