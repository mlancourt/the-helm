/**
 * Bet graders. Pure functions: (ticket, game, extras) -> {state, label, why}.
 *
 * WORDING RULE (non-negotiable): these produce a LEAN, never a settlement. A
 * different system settles bets. Even a WIN here is the scoreboard's opinion,
 * not the book's, and the tile's footer says so.
 *
 * EARLY LOCKS (B3, Matt 2026-09-18). A pill stops moving the moment the maths
 * is final — not when ESPN calls the game. Matt's words: "show the bets as
 * winning when technically winning and lost as soon as they are lost". So:
 *
 *   total_over    win   the moment the total clears the line
 *   total_under   lose  the moment the total clears the line
 *   team_total_*  the same, on the pick side's score alone
 *   spread_1h     decided at halftime, or once the second half starts (period 3;
 *                 period 2 in men's college basketball, whose halves ARE periods)
 *   anytime_td    win   on the scoring play; LOSS only at the final whistle
 *   anytime_goal  same (still behind its flag)
 *   btts          win   as soon as both sides are on the board; LOSS at post
 *                 (side 'no': LOSS as soon as both score; WIN at post)
 *   ml / spread   LEADING / TRAILING to the whistle — a lead is not a result
 *
 * Every lock above is one-way BY ARITHMETIC: a score cannot go down, so a
 * locked state cannot regress on the next pass. That is the property the tests
 * pin ("a locked win stays win"), and the reason ml and full-game spreads are
 * deliberately NOT locked — a two-score lead is not final maths, it is a lead.
 * (ESPN does occasionally correct a score downward; if that ever unlocks a
 * pill, the grade is right and the earlier one was wrong.)
 *
 * States: pre | lead | trail | even | win | lose | push | dead | unsupported
 *
 * MARGIN (B11, v1.24.0). Every result also carries `margin`: how far the
 * ticket is on the right side of its number, signed, positive = good for the
 * ticket. It is the same arithmetic the `why` already prints, published as a
 * number so the tile can draw it — never a second opinion, and never read by
 * the state logic above:
 *
 *   spread / spread_1h   pick − opp + line   (1H on the first-half sums)
 *   ml                   pick − opp
 *   total_over           total − line
 *   total_under          line − total
 *   team_total_over      pick − line        (the pick side's score only)
 *   team_total_under     line − pick
 *   dc                   pick − opp         (≥ 0 is covering: side or draw)
 *   draw                 −|pick − opp|      (0 while level)
 *
 * The lean (`lean.js`) reads these; nothing here reads the lean.
 *
 * `null` wherever a distance has no meaning: the binary markets (anytime TD,
 * anytime goal, both teams to score — a player has scored or has not), a
 * game not yet started (0–0 against a −3.5 is not "3.5 short"), no game,
 * dead, unsupported.
 *
 * No fetching, no DOM, no clock. Everything is decided from the arguments, so
 * every market can be unit-tested against fixture games.
 */

/*
 * There is no payout helper here any more (B4). The Bookie logs the price and
 * publishes `ticket.to_win_u` with it; the page renders that number and does
 * no odds arithmetic of its own, so the board and the Bet-Log cannot disagree
 * about what a ticket returns.
 */

/** H-40: a suspended game is not graded, and this is all its tickets say. */
const SUSPENDED = 'suspended';

const r = (state, label, why, margin = null) => ({ state, label, why, margin });

/**
 * Soccer anytime-goal grading.
 *
 * Soccer carries NO scoringPlays. Goals live in keyEvents[] where
 * scoringPlay === true. Off from 2026-09-17 to 2026-11-13 (A142) because two
 * things drifted, both checked on finished usa.1 / eng.1 / esp.1 summaries:
 *
 *   1. Penalties read "Penalty - Scored", with no "goal" in type.text, so a
 *      text filter dropped them and a penalty scorer's ticket graded LOSS.
 *      goalEvents() now keys off scoringPlay alone, minus own goals.
 *   2. One goal spells its scorer two ways ("Cheikh" in `text`, "Cheick" in
 *      `shortText` and `participants`; "Charalampos" / "Charalambos" in the
 *      eng.1 fixture). The scorer is now read off participants[0] (the
 *      scorer; [1] is the assister, never credited) and shortText, and either
 *      one matching is a hit. `text` is never read: it names the assister.
 *
 * Only regulation counts (periods 1–2): an anytime-scorer market settles on
 * 90 minutes plus stoppage, so extra time and a shootout credit nobody.
 */
export const ANYTIME_GOAL_ENABLED = true;

// ------------------------------------------------------------------- names

const NAME_SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;

/** "D. Vasquez" -> "vasquez"; "Demetrius Knight Jr." -> "knight". */
export function surname(fullName) {
  const parts = String(fullName || '')
    .replace(/[.,]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((p) => !NAME_SUFFIX.test(p));
  if (!parts.length) return '';
  return parts[parts.length - 1].toLowerCase();
}

/**
 * The player who actually SCORED, from a scoring play's text.
 *
 * This is the difference between a right and a wrong grade. ESPN writes a
 * passing touchdown as:
 *
 *   "Mike Gesicki 2 Yd pass from Joe Burrow (Evan McPherson Kick)"
 *
 * Gesicki scored. Burrow threw it and McPherson kicked the extra point, and
 * both of their surnames are in that string. Matching the whole text — the
 * obvious implementation — grades a "Joe Burrow anytime TD" ticket as a WIN
 * for a touchdown he did not score, and would do the same for the kicker.
 *
 * The scorer is always the name before the yardage, so the credited region is
 * the text up to "<n> Yd". If that pattern is missing, fall back to the text
 * before the first parenthesis, which still excludes the kicker.
 */
export function scorerText(playText) {
  const text = String(playText || '');
  const m = text.match(/^(.+?)\s+\d+\s*Yd\b/i);
  if (m) return m[1];
  const paren = text.indexOf('(');
  return paren > 0 ? text.slice(0, paren) : text;
}

/**
 * Lowercase, fold accents, drop punctuation that varies, collapse spaces.
 * Hyphens stay. Accents fold because the slip and the feed disagree about
 * them ("Ibanez" on the slip, "Ibáñez" in the play text) — and an accented
 * letter would otherwise read as a word boundary to hasWord() below.
 */
export function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,'’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Word-boundary containment, so "Brown" does not hit "Browne". */
function hasWord(hay, word) {
  if (!word) return false;
  return new RegExp(`(^|[^a-z])${escapeRe(word)}([^a-z]|$)`, 'i').test(hay);
}

/**
 * Does this scoring play credit THIS player?
 *
 * A surname alone is not enough, and that is not hypothetical. Checking two
 * real NFL rosters turned up three players sharing the surname Brown in a
 * single fixture — a receiver, a cornerback and an offensive tackle across the
 * two teams. Surname-only matching would credit a player-scores-a-touchdown
 * ticket to whichever Brown happened to reach the end zone, including on a
 * defensive return. First initials do not rescue it either: two of those three
 * given names begin with the same letter.
 *
 * So the surname has to match AND the given name has to be consistent:
 *   - the whole name appearing in the credited text is an outright match
 *   - otherwise the surname must match and the first name must either be equal
 *     or be an initial of it ("D. Vasquez" matching "Devin Vasquez")
 *   - a ticket carrying only a surname falls back to the surname, which is the
 *     most that can be known from it
 */
function nameHits(playText, player) {
  // H-15: the surname is folded the way the play text is — "O'Brien" and
  // "Ibáñez" read "obrien" and "ibanez" on both sides, or they never meet.
  const want = norm(surname(player));
  if (!want) return false;

  const hay = norm(scorerText(playText));
  const full = norm(player);

  // The whole name is present — unambiguous.
  if (full && full.includes(' ') && hay.includes(full)) return true;

  if (!hasWord(hay, want)) return false;

  const tokens = norm(player).split(' ').filter(Boolean);
  // Only a surname was given; the surname match is all there is to go on.
  if (tokens.length < 2) return true;

  const first = tokens[0];
  const hayFirst = hay.split(' ').filter(Boolean)[0] || '';
  if (!hayFirst) return false;

  // "D." / "D" is an initial: match on the letter.
  if (first.length === 1) return hayFirst.startsWith(first);

  return hayFirst === first;
}

/**
 * H2-27: a scorer with the ticket's surname under another first name — "Ken"
 * on the slip, "Kenneth" in the feed, or a different man. The page cannot tell
 * which, so at the final it is never called a loss. A ticket that gives one
 * initial, or no first name, is not in doubt. Called only when `nameHits()`
 * found nobody.
 */
function surnameOnly(playText, player) {
  const first = norm(player).split(' ').filter(Boolean);
  if (first.length < 2 || first[0].length === 1) return false;
  const want = norm(surname(player));
  const names = norm(scorerText(playText)).split(' ').filter(Boolean);
  // A leading name is a first name ("Thomas Okafor" is no "James Thomas"), unless it is all there is.
  return (names.length > 1 ? names.slice(1) : names).includes(want);
}

// ------------------------------------------------------------ scoring plays

/**
 * Which scoring plays are touchdowns.
 *
 * `type.abbreviation === 'TD'` is NOT sufficient. Verified on real data: a
 * defensive score arrives as abbreviation "SFOP" ("Sack Opp Fumble Recovery",
 * text "Demetrius Knight Jr. 27 Yd Fumble Return"), which is a touchdown that
 * a strict abbreviation filter would miss — turning a winning ticket into a
 * LOSS. So a play counts as a touchdown if the abbreviation says TD, or the
 * type text says Touchdown, or the scoring team's score jumped by 6 or more,
 * which is structurally what a touchdown is.
 */
export function touchdownPlays(scoringPlays) {
  const plays = Array.isArray(scoringPlays) ? scoringPlays : [];
  const out = [];
  let prevHome = 0;
  let prevAway = 0;
  for (const p of plays) {
    const home = Number(p?.homeScore) || 0;
    const away = Number(p?.awayScore) || 0;
    const delta = Math.max(home - prevHome, away - prevAway);
    prevHome = home;
    prevAway = away;

    const abbr = String(p?.type?.abbreviation || '');
    const typeText = String(p?.type?.text || '');
    if (abbr === 'TD' || /touchdown/i.test(typeText) || delta >= 6) out.push(p);
  }
  return out;
}

/**
 * Soccer goals from keyEvents: every scoring play in regulation, penalties
 * included. Own goals are excluded — they credit nobody.
 */
export function goalEvents(keyEvents) {
  const evts = Array.isArray(keyEvents) ? keyEvents : [];
  return evts.filter((e) => {
    if (e?.scoringPlay !== true) return false;
    if (/own goal/i.test(String(e?.type?.text || ''))) return false;
    const period = Number(e?.period?.number);
    return !(period > 2);
  });
}

/** The names a goal credits: participants[0] (the scorer, never [1]), then shortText. */
export function goalScorerNames(e) {
  const out = [];
  const first = e?.participants?.[0]?.athlete?.displayName;
  if (first) out.push(String(first));
  if (e?.shortText) out.push(String(e.shortText));
  return out;
}

// ----------------------------------------------------------------- helpers

function sides(ticket, game) {
  const pick = ticket.side === 'home' ? game.home : game.away;
  const opp = ticket.side === 'home' ? game.away : game.home;
  return { pick, opp };
}

/**
 * Is the game at half time?
 *
 * The 1H spread is decided the moment the half ends, and the third period
 * starting is the signal that survives every sport — but between the two there
 * is a gap ESPN spends on the interval, still `period: 2`, and a bet whose
 * maths is finished must not read as a lean for fifteen minutes. ESPN says so
 * twice (`STATUS_HALFTIME`, and "Halftime" in the detail line) and neither is
 * guaranteed, so both are checked.
 */
function atHalftime(game) {
  return /halftime|half time/i.test(`${game.statusName || ''} ${game.detail || ''}`);
}

/**
 * How many periods make the first half (H-14). Men's college basketball is
 * played in two halves, so its first half is period 1 alone; every other
 * league here plays quarters (or is not graded by half) and keeps two.
 */
const HALF_PERIODS = { 'basketball/mens-college-basketball': 1 };
export function halfPeriods(league) {
  return HALF_PERIODS[String(league || '').toLowerCase()] || 2;
}

/** First-half total for one side: its first `periods` linescores. Soccer has no linescores, so this is 0. */
function firstHalf(side, periods = 2) {
  const ls = Array.isArray(side.linescores) ? side.linescores : [];
  let sum = 0;
  for (let i = 0; i < periods; i++) sum += Number(ls[i]) || 0;
  return sum;
}

const fmtLine = (n) => (Number(n) > 0 ? `+${n}` : String(n));

// ----------------------------------------------------------------- markets

function gradeMl(ticket, game) {
  if (ticket.side !== 'home' && ticket.side !== 'away') {
    return r('unsupported', 'N/A', 'moneyline needs side home or away');
  }
  const { pick, opp } = sides(ticket, game);
  const margin = pick.score - opp.score;
  const score = `${pick.abbr} ${pick.score}–${opp.score} ${opp.abbr}`;

  if (game.state === 'post') {
    if (margin > 0) return r('win', 'WIN', `${score} final`, margin);
    if (margin < 0) return r('lose', 'LOSS', `${score} final`, margin);
    // B32(b): a soccer moneyline is three-way over regulation — a draw is its
    // own outcome and the side bet loses. Every other sport plays it off.
    if (sportOf(ticket.league || game.league) === 'soccer') {
      return r('lose', 'LOSS', `${score} final — drawn`, margin);
    }
    return r('push', 'PUSH', `${score} final — drawn`, margin);
  }
  if (margin > 0) return r('lead', 'LEADING', `${score}, ${game.detail || 'live'}`, margin);
  if (margin < 0) return r('trail', 'TRAILING', `${score}, ${game.detail || 'live'}`, margin);
  return r('even', 'TIED', `${score}, ${game.detail || 'live'}`, margin);
}

function gradeSpread(ticket, game, { half = false } = {}) {
  if (ticket.side !== 'home' && ticket.side !== 'away') {
    return r('unsupported', 'N/A', 'spread needs side home or away');
  }
  const line = Number(ticket.line);
  if (!Number.isFinite(line)) return r('unsupported', 'N/A', 'spread needs a line');

  const { pick, opp } = sides(ticket, game);

  let pickScore = pick.score;
  let oppScore = opp.score;
  let decided = game.state === 'post';
  let scope = 'final';

  if (half) {
    // Soccer and anything else with no linescores cannot be graded by half.
    if (!pick.linescores.length && game.state !== 'pre') {
      return r('unsupported', 'N/A', 'no period scores in this feed');
    }
    const periods = halfPeriods(ticket.league || game.league);
    pickScore = firstHalf(pick, periods);
    oppScore = firstHalf(opp, periods);
    // B3: the first half is over at halftime — not when the next period's
    // clock starts, and certainly not at the final whistle. H-14: "the next
    // period" is the league's: period 2 in college basketball, 3 elsewhere,
    // and every period after it stays decided, so a result never un-locks.
    decided = game.period > periods || atHalftime(game) || game.state === 'post';
    scope = 'first half';
  }

  const margin = pickScore - oppScore + line;
  const score = `${pick.abbr} ${pickScore}–${oppScore} ${opp.abbr}`;
  const at = `${pick.abbr} ${fmtLine(line)}`;

  if (decided) {
    if (margin > 0) return r('win', 'WIN', `${score} ${scope}, ${at} covers by ${Math.abs(margin)}`, margin);
    if (margin < 0) return r('lose', 'LOSS', `${score} ${scope}, ${at} misses by ${Math.abs(margin)}`, margin);
    return r('push', 'PUSH', `${score} ${scope}, lands exactly on ${fmtLine(line)}`, margin);
  }
  if (margin > 0) return r('lead', 'COVERING', `${score}, ${at} by ${Math.abs(margin)}`, margin);
  if (margin < 0) return r('trail', 'TRAILING', `${score}, ${at} short by ${Math.abs(margin)}`, margin);
  return r('even', 'ON THE NUMBER', `${score}, exactly on ${fmtLine(line)}`, margin);
}

function gradeTotal(ticket, game, over) {
  const line = Number(ticket.line);
  if (!Number.isFinite(line)) return r('unsupported', 'N/A', 'total needs a line');

  const total = game.home.score + game.away.score;
  const word = over ? 'over' : 'under';
  const margin = over ? total - line : line - total;

  if (game.state === 'post') {
    if (total === line) return r('push', 'PUSH', `${total} total, lands on ${line}`, margin);
    const won = over ? total > line : total < line;
    return won
      ? r('win', 'WIN', `${total} total, ${word} ${line}`, margin)
      : r('lose', 'LOSS', `${total} total, ${word} ${line} missed`, margin);
  }

  // B3, the lock: a score cannot go down, so the moment the total clears the
  // number the over has cashed and the under has busted. Waiting for the
  // whistle to say so would be the tile pretending not to know.
  if (total > line) {
    return over
      ? r('win', 'WIN', `${total} total, already past ${line}`, margin)
      : r('lose', 'LOSS', `${total} total, already past ${line}`, margin);
  }
  // Level with the number: alive for the over (one more point does it) and
  // heading for a push on the under. "needs 0 more" reads as a bug, so it is
  // said in words instead.
  if (total === line) {
    return over
      ? r('trail', 'TRAILING', `${total} total, level with ${line}`, margin)
      : r('lead', 'LEADING', `${total} total, level with ${line}`, margin);
  }
  const need = (line - total).toFixed(1).replace(/\.0$/, '');
  return over
    ? r('trail', 'TRAILING', `${total} total, needs ${need} more`, margin)
    : r('lead', 'LEADING', `${total} total, ${need} of room left`, margin);
}

/**
 * One team's total (B32a): `side` names the team, `line` its number, and only
 * that side's score counts. The same early locks as a game total — a score
 * cannot go down, so past the line the over has cashed and the under busted.
 */
function gradeTeamTotal(ticket, game, over) {
  if (ticket.side !== 'home' && ticket.side !== 'away') {
    return r('unsupported', 'N/A', 'team total needs side home or away');
  }
  const line = Number(ticket.line);
  if (ticket.line === null || ticket.line === undefined || !Number.isFinite(line)) {
    return r('unsupported', 'N/A', 'team total needs a line');
  }
  const { pick } = sides(ticket, game);
  const pts = pick.score;
  const word = over ? 'over' : 'under';
  const margin = over ? pts - line : line - pts;
  const head = `${pick.abbr} ${pts}`;

  if (game.state === 'post') {
    if (pts === line) return r('push', 'PUSH', `${head} final, lands on ${line}`, margin);
    const won = over ? pts > line : pts < line;
    return won
      ? r('win', 'WIN', `${head} final, ${word} ${line}`, margin)
      : r('lose', 'LOSS', `${head} final, ${word} ${line} missed`, margin);
  }
  if (pts > line) {
    return over
      ? r('win', 'WIN', `${head}, already past ${line}`, margin)
      : r('lose', 'LOSS', `${head}, already past ${line}`, margin);
  }
  if (pts === line) {
    return over
      ? r('trail', 'TRAILING', `${head}, level with ${line}`, margin)
      : r('lead', 'LEADING', `${head}, level with ${line}`, margin);
  }
  const need = (line - pts).toFixed(1).replace(/\.0$/, '');
  return over
    ? r('trail', 'TRAILING', `${head}, needs ${need} more`, margin)
    : r('lead', 'LEADING', `${head}, ${need} of room left`, margin);
}

/**
 * The draw (B32c): LEADING while level, TRAILING otherwise, decided at the
 * whistle. `margin` is how far from level, never positive: −|pick − opp|.
 */
function gradeDraw(ticket, game) {
  const h = game.home.score;
  const a = game.away.score;
  const gap = Math.abs(h - a);
  const margin = gap === 0 ? 0 : -gap;
  const score = `${game.away.abbr} ${a}–${h} ${game.home.abbr}`;
  if (game.state === 'post') {
    return gap === 0 ? r('win', 'WIN', `${score} final, drawn`, margin) : r('lose', 'LOSS', `${score} final`, margin);
  }
  return gap === 0
    ? r('lead', 'LEADING', `${score}, level, ${game.detail || 'live'}`, margin)
    : r('trail', 'TRAILING', `${score}, ${game.detail || 'live'}`, margin);
}

/**
 * Double chance, side or draw (B32c): `side` is the team that must not lose.
 * LEADING while it is ahead or level, decided at the whistle.
 */
function gradeDc(ticket, game) {
  if (ticket.side !== 'home' && ticket.side !== 'away') {
    return r('unsupported', 'N/A', 'double chance needs side home or away');
  }
  const { pick, opp } = sides(ticket, game);
  const margin = pick.score - opp.score;
  const score = `${pick.abbr} ${pick.score}–${opp.score} ${opp.abbr}`;
  if (game.state === 'post') {
    return margin >= 0 ? r('win', 'WIN', `${score} final`, margin) : r('lose', 'LOSS', `${score} final`, margin);
  }
  return margin >= 0
    ? r('lead', 'LEADING', `${score}, ${game.detail || 'live'}`, margin)
    : r('trail', 'TRAILING', `${score}, ${game.detail || 'live'}`, margin);
}

function gradeAnytimeTd(ticket, game, extras) {
  if (!ticket.player) return r('unsupported', 'N/A', 'anytime TD needs a player');
  if (game.state === 'pre') return r('pre', 'PRE', 'not started');

  const plays = extras?.scoringPlays;
  if (!Array.isArray(plays)) return r('pre', 'PRE', 'waiting on scoring plays');

  const tds = touchdownPlays(plays);
  const hit = tds.find((p) => nameHits(p.text, ticket.player));

  // B3: he scored. Nothing that happens later takes it back, so the pill
  // stops moving here rather than at the whistle.
  if (hit) {
    const q = hit.period?.number ? `Q${hit.period.number}` : 'in play';
    return r('win', 'WIN', `scored ${q}`);
  }
  if (game.state === 'post') {
    if (tds.some((p) => surnameOnly(p.text, ticket.player))) return r('unsupported', 'N/A', 'grading unsupported');
    return r('lose', 'LOSS', `no touchdown in ${tds.length} scoring plays`);
  }
  return r('trail', 'TRAILING', `no TD yet, ${game.detail || 'live'}`);
}

function gradeAnytimeGoal(ticket, game, extras) {
  // Feature-flagged: see ANYTIME_GOAL_ENABLED above for exactly why.
  if (!ANYTIME_GOAL_ENABLED) return r('unsupported', 'N/A', 'grading unsupported');
  if (!ticket.player) return r('unsupported', 'N/A', 'anytime goal needs a player');
  if (game.state === 'pre') return r('pre', 'PRE', 'not started');

  const goals = goalEvents(extras?.keyEvents);
  const hit = goals.find((g) => goalScorerNames(g).some((n) => nameHits(n, ticket.player)));
  // B3, as for the touchdown: a goal is not taken back.
  if (hit) {
    const when = hit.clock?.displayValue ? `${hit.clock.displayValue}` : 'in play';
    return r('win', 'WIN', `scored ${when}`);
  }
  if (game.state === 'post') {
    if (goals.some((g) => goalScorerNames(g).some((n) => surnameOnly(n, ticket.player)))) return r('unsupported', 'N/A', 'grading unsupported');
    return r('lose', 'LOSS', 'no goal');
  }
  return r('trail', 'TRAILING', `no goal yet, ${game.detail || 'live'}`);
}

function gradeBtts(ticket, game) {
  const h = game.home.score;
  const a = game.away.score;
  const both = h > 0 && a > 0;
  const score = `${game.away.abbr} ${a}–${h} ${game.home.abbr}`;
  // BTTS "No" (side: 'no', v1.49.2): the mirror. It LOSES the moment both
  // have scored (locked, B3) and wins only at the whistle. Before this, side
  // was ignored and a 7–0 No graded as a LOSS (NED–GRE, 2026-11-13).
  if (ticket.side === 'no') {
    if (both) return r('lose', 'LOSS', game.state === 'post' ? `${score} final` : `${score}, both on the board`);
    if (game.state === 'post') return r('win', 'WIN', `${score} final`);
    const yet = h > 0 ? game.away.abbr : a > 0 ? game.home.abbr : 'neither side';
    return r('lead', 'LEADING', `${score}, ${yet} yet to score`);
  }

  if (game.state === 'post') {
    return both ? r('win', 'WIN', `${score} final`) : r('lose', 'LOSS', `${score} final`);
  }
  // B3: both sides have scored and neither can un-score. Locked.
  if (both) return r('win', 'WIN', `${score}, both on the board`);
  const yet = h > 0 ? game.away.abbr : a > 0 ? game.home.abbr : 'neither side';
  return r('trail', 'TRAILING', `${score}, ${yet} yet to score`);
}

// ------------------------------------------------------------------ router

const MARKETS = {
  ml: gradeMl,
  spread: (t, g) => gradeSpread(t, g, { half: false }),
  spread_1h: (t, g) => gradeSpread(t, g, { half: true }),
  total_over: (t, g) => gradeTotal(t, g, true),
  total_under: (t, g) => gradeTotal(t, g, false),
  team_total_over: (t, g) => gradeTeamTotal(t, g, true),
  team_total_under: (t, g) => gradeTeamTotal(t, g, false),
  draw: gradeDraw,
  dc: gradeDc,
  anytime_td: gradeAnytimeTd,
  anytime_goal: gradeAnytimeGoal,
  btts: gradeBtts,
};

/**
 * The soccer markets that settle on 90 minutes (H2-20). ESPN's score past
 * period 2 has extra time in it, so from there none of these is graded. The
 * goalscorer market is not here: goalEvents() leaves extra time out itself.
 */
const NINETY_MINUTES = new Set([
  'ml', 'spread', 'total_over', 'total_under', 'team_total_over', 'team_total_under', 'draw', 'dc', 'btts',
]);

/** Which markets need a summary fetch (and only once the game is live). */
export const NEEDS_SUMMARY = new Set(['anytime_td', 'anytime_goal']);

/**
 * Grade one ticket. Never throws: an unknown market or a malformed game
 * degrades to an honest "unsupported" rather than taking the tile down.
 */
export function gradeTicket(ticket, game, extras) {
  if (!ticket || typeof ticket !== 'object') return r('unsupported', 'N/A', 'bad ticket');
  if (!game) return r('pre', 'PRE', 'no ESPN event matched this ticket');
  if (game.dead) return r('dead', 'DEAD', game.detail || 'game postponed or cancelled');
  if (game.state === 'suspended') return r('unsupported', 'N/A', SUSPENDED);

  const fn = MARKETS[ticket.market];
  if (!fn) return r('unsupported', 'N/A', `no grader for "${ticket.market}"`);

  if (game.state === 'pre' && ticket.market !== 'anytime_td' && ticket.market !== 'anytime_goal') {
    // ESPN's shortDetail is Eastern ("8:15 PM EDT"); the game header already shows the Central kick. Never leak a foreign zone.
    return r('pre', 'PRE', 'not started');
  }

  if (NINETY_MINUTES.has(ticket.market) && game.period > 2 && sportOf(ticket.league || game.league) === 'soccer') {
    return r('unsupported', 'N/A', 'settles on 90 minutes');
  }

  try {
    return fn(ticket, game, extras);
  } catch (e) {
    return r('unsupported', 'N/A', `grading failed: ${e.message}`);
  }
}

// ---------------------------------------------------------- game progress

/**
 * Regulation shape per timed league: [periods, seconds per period] (B13).
 *
 * Football is one shape at every level, and hockey is too, so those key on
 * the slug's SPORT segment. Basketball is not — the pro game is four twelves
 * and the college game two twenties — so it keys on the whole slug, and a
 * basketball league not listed here answers null rather than a guess.
 */
const TIMED_SPORT = {
  football: [4, 15 * 60],
  hockey: [3, 20 * 60],
};
const TIMED_LEAGUE = {
  'basketball/nba': [4, 12 * 60],
  'basketball/wnba': [4, 10 * 60],
  'basketball/mens-college-basketball': [2, 20 * 60],
};

/** The sports whose summary carries plays this page reads (B56, B63). */
export const hasPlays = (sport) => sport === 'football' || sport === 'basketball' || sport === 'soccer';

/** `football/nfl` -> `football`. */
export function sportOf(league) {
  return String(league || '').split('/')[0].toLowerCase();
}

/**
 * ESPN's displayClock as seconds left in the period: "8:12" -> 492, and the
 * sub-minute spelling basketball uses ("34.5") -> 34.5. Anything else is null.
 */
function clockSecs(clock) {
  const s = String(clock || '').trim();
  let m = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = s.match(/^(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]);
  return null;
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/**
 * How much of the game has been played, 0..1, or null when it cannot be
 * known (B13). Pure: no clock, no DOM, no fetch — everything comes off the
 * normalised game, and the league off the game or the caller.
 *
 *   pre -> 0 · post -> 1
 *   timed   (period − 1 + (1 − clockSecs / periodLen)) / periods;
 *           overtime (any period past regulation) -> 1
 *   baseball  inning / 9, capped (half-innings ignored)
 *   soccer    clock minutes / 90, capped — ESPN's soccer clock counts UP
 *             ("67'", "90'+3'")
 *
 * This is decoration's input, never a grade's: nothing in the graders above
 * reads it, and a null leaves the bar's track full rather than inventing time.
 */
export function gameProgress(game, league = game && game.league) {
  if (!game || typeof game !== 'object') return null;
  if (game.state === 'pre') return 0;
  if (game.state === 'post') return 1;
  if (game.state !== 'in') return null;

  const slug = String(league || '').toLowerCase();
  const sport = sportOf(slug);
  const period = Number(game.period) || 0;

  if (sport === 'baseball') return period > 0 ? clamp01(period / 9) : null;

  if (sport === 'soccer') {
    const m = String(game.clock || '').match(/^\s*(\d+)/);
    return m ? clamp01(Number(m[1]) / 90) : null;
  }

  const shape = TIMED_LEAGUE[slug] || TIMED_SPORT[sport];
  if (!shape || period < 1) return null;
  const [periods, len] = shape;
  if (period > periods) return 1;
  const left = clockSecs(game.clock);
  if (left === null) return null;
  return clamp01((period - 1 + (1 - Math.min(left, len) / len)) / periods);
}

// ------------------------------------------------------------------ parlays

/*
 * PARLAYS (B16–B19, v1.28.0). A parlay is one ticket with N legs across 1..N
 * games. The engine publishes `market: "parlay"`, `legs[]` and `games[]`; the
 * page grades each leg on its own and then ANDs them — strictly. It does no
 * odds math here either: `to_win_u` / `payout_x` are the engine's, and
 * nothing below so much as reads them.
 *
 * Every leg names a player, never a game, so the player is FOUND: across the
 * parlay's started games' box scores, full name first, then a surname token
 * that is unique across those games. A stat column is located by its KEY in
 * that block's `keys` array — verified 10/4 that the arrays are stable and
 * the positions are not — and never by index.
 */

/** Stat legs: market -> [box-score block, key, unit word for the readout]. */
export const LEG_STAT = {
  player_rush_yds: ['rushing', 'rushingYards', 'yds'],
  player_pass_yds: ['passing', 'passingYards', 'yds'],
  player_rec_yds: ['receiving', 'receivingYards', 'yds'],
  player_rec: ['receiving', 'receptions', 'rec'],
};

const PLAYER_BLOCKS = ['passing', 'rushing', 'receiving'];

/**
 * A name as comparable tokens: lowercase, accents and punctuation gone,
 * generational suffixes dropped. "Amon-Ra St. Brown" -> ['amonra', 'st',
 * 'brown']; "José Ramírez Jr." -> ['jose', 'ramirez'].
 */
export function nameTokens(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .filter((p) => !NAME_SUFFIX.test(p));
}

/**
 * Every athlete in a summary's box score: `[{name, team, blocks: {block:
 * {keys, stats}}}]`. One entry per athlete — a back who also catches passes
 * appears once, with both blocks.
 */
function boxAthletes(summary) {
  const out = new Map();
  for (const team of Array.isArray(summary?.players) ? summary.players : []) {
    const abbr = String(team?.team?.abbreviation || '');
    for (const block of Array.isArray(team?.statistics) ? team.statistics : []) {
      const bname = String(block?.name || '');
      if (!PLAYER_BLOCKS.includes(bname)) continue;
      const keys = Array.isArray(block.keys) ? block.keys : [];
      for (const a of Array.isArray(block.athletes) ? block.athletes : []) {
        const name = String(a?.athlete?.displayName || '');
        if (!name) continue;
        const id = String(a?.athlete?.id || `${abbr}:${name}`);
        if (!out.has(id)) out.set(id, { id, name, team: abbr, blocks: {} });
        out.get(id).blocks[bname] = { keys, stats: Array.isArray(a.stats) ? a.stats : [] };
      }
    }
  }
  return [...out.values()];
}

/**
 * Find a leg's player across the parlay's games. `slots` are the games that
 * have a box score to look in. Full name first; then a surname token that
 * matches exactly ONE athlete across every slot — two Browns is no answer.
 */
function findPlayer(player, slots) {
  const want = nameTokens(player);
  if (!want.length) return null;
  const pool = [];
  for (const slot of slots) for (const a of boxAthletes(slot.summary)) pool.push({ slot, a, toks: nameTokens(a.name) });

  const full = want.join(' ');
  const exact = pool.filter((p) => p.toks.join(' ') === full);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;

  const sur = want[want.length - 1];
  const bySurname = pool.filter((p) => p.toks.length && p.toks[p.toks.length - 1] === sur);
  return bySurname.length === 1 ? bySurname[0] : null;
}

/** One stat off an athlete, by KEY. Missing block or key -> 0 (none recorded). */
function statOf(athlete, block, key) {
  const b = athlete && athlete.blocks[block];
  if (!b) return 0;
  const i = b.keys.indexOf(key);
  if (i < 0) return 0;
  const n = Number(String(b.stats[i] ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const legOut = (state, label, why, extra = {}) => ({
  state,
  label,
  why,
  margin: null,
  stat: null,
  gameId: null,
  gameAbbr: '',
  ...extra,
});

/**
 * Grade one leg. `games` is the parlay's games, each `{game, summary}` —
 * `game` the normalised scoreboard event (null when ESPN did not match it),
 * `summary` the `{scoringPlays, players}` the band fetched once it started.
 *
 * Returns `{state, label, why, margin, stat, gameId, gameAbbr}`. `stat` is the
 * number the readout prints; `gameId` names the leg's OWN game, so its cover
 * bar drains with that game's clock (B20) and nobody else's.
 */
export function gradeLeg(leg, games) {
  if (!leg || typeof leg !== 'object') return legOut('unsupported', 'N/A', 'grading unsupported');
  const market = leg.market;
  const spec = LEG_STAT[market];
  if (!spec && market !== 'anytime_td') return legOut('unsupported', 'N/A', 'grading unsupported');
  if (!leg.player) return legOut('unsupported', 'N/A', 'leg names no player');

  const list = (Array.isArray(games) ? games : []).filter((g) => g && g.game && !g.game.dead);
  const started = list.filter((g) => g.game.state !== 'pre');
  if (!started.length) return legOut('pre', 'PRE', 'not started');

  const withBox = started.filter((g) => g.summary);
  const hit = findPlayer(leg.player, withBox);

  // Where is he? Found — that game. Not found — the only started game when
  // there is just one; otherwise, if a game is still to come he is most
  // likely in it, and the leg has not started.
  let slot = hit ? hit.slot : null;
  if (!slot) {
    const unstarted = list.length > started.length || list.length < (Array.isArray(games) ? games.length : 0);
    if (unstarted) return legOut('pre', 'PRE', 'not in a started box score yet');
    // H-40: he may be in the suspended one, so his absence elsewhere is no zero.
    if (started.some((g) => g.game.state === 'suspended')) {
      return legOut('unsupported', 'N/A', SUSPENDED, { gameId: list.length === 1 ? String(list[0].game.id || '') : null });
    }
    if (withBox.length < started.length) return legOut('pre', 'PRE', 'waiting on box score');
    slot = started.length === 1 ? started[0] : started.find((g) => g.game.state === 'in') || started[0];
  }
  const game = slot.game;
  const gameId = String(game.id || '');
  const gameAbbr = hit ? hit.a.team : '';
  if (game.state === 'suspended') return legOut('unsupported', 'N/A', SUSPENDED, { gameId, gameAbbr });

  if (market === 'anytime_td') {
    // The TD grader, as for a single, against the game that carries him.
    // Graded on the box score's own spelling of him when he was found there:
    // the feed spells him the same way in its scoring plays.
    const g = gradeAnytimeTd({ player: hit ? hit.a.name : leg.player }, game, slot.summary);
    return legOut(g.state, g.label, g.why, { gameId, gameAbbr, stat: g.state === 'win' ? 1 : 0 });
  }

  const [block, key, unit] = spec;
  const line = Number(leg.line);
  if (!Number.isFinite(line)) return legOut('unsupported', 'N/A', 'leg needs a line', { gameId, gameAbbr });
  const side = leg.side === 'under' ? 'under' : leg.side === 'over' ? 'over' : null;
  if (!side) return legOut('unsupported', 'N/A', 'leg needs over or under', { gameId, gameAbbr });

  // A player absent from a started box score has recorded none of it (B18).
  const stat = hit ? statOf(hit.a, block, key) : 0;
  const margin = side === 'over' ? stat - line : line - stat;
  const base = { gameId, gameAbbr, stat, margin };
  const read = `${stat} ${unit}`;

  // B35: exactly on a whole-number line at the whistle is a PUSH — the leg
  // drops out of the ticket (`parlayState`). Only at post: while the game is
  // on, a stat sitting on the line grades as it always has. A .5 line never
  // gets here, and the binary legs above never do either.
  const pushed = game.state === 'post' && stat === line;
  if (side === 'over') {
    // B3 per leg: a stat cannot go down, so past the line is cashed.
    if (stat > line) return legOut('win', 'WIN', `${read}, past ${line}`, base);
    if (pushed) return legOut('push', 'PUSH', `${read} final, lands on ${line}`, base);
    if (game.state === 'post') return legOut('lose', 'LOSS', `${read} final, short of ${line}`, base);
    return legOut('trail', 'TRAILING', `${read}, needs ${+(line - stat).toFixed(1)} more`, base);
  }
  // Under: busted the moment it clears; won only at the whistle.
  if (stat > line) return legOut('lose', 'LOSS', `${read}, past ${line}`, base);
  if (pushed) return legOut('push', 'PUSH', `${read} final, lands on ${line}`, base);
  if (game.state === 'post') return legOut('win', 'WIN', `${read} final, under ${line}`, base);
  return legOut('lead', 'LEADING', `${read}, ${+(line - stat).toFixed(1)} of room`, base);
}

/**
 * The parlay's ticket state — the AND of its legs, strictly (B19), over the
 * legs that did not push (B35). A pushed leg drops out first: it never makes
 * the ticket DEAD and never counts toward WIN. Every leg pushed is a push.
 *
 *   any leg LOSS                      dead
 *   every leg WIN                     win
 *   every leg LEADING or WIN          lead
 *   any leg TRAILING (none lost)      trail
 *   an ungradable leg                 pre   (never green on a leg we cannot read)
 *   a game started, none lost         alive
 *   nothing started                   pre
 *
 * `gradeParlay` reads a `pre` with a leg in a suspended game as N/A (H-40).
 *
 * One leg leading out of three is not a lean on the payout: it is a ticket
 * that has not been tested yet, and the board says ALIVE rather than green.
 */
export function parlayState(legGrades, games) {
  const all = (Array.isArray(legGrades) ? legGrades : []).map((g) => (g && g.state) || 'pre');
  const anyStarted = (Array.isArray(games) ? games : []).some(
    (g) => g && g.game && !g.game.dead && (g.game.state === 'in' || g.game.state === 'post')
  );
  if (!all.length) return anyStarted ? 'alive' : 'pre';
  const states = all.filter((s) => s !== 'push');
  if (!states.length) return 'push';
  if (states.includes('lose')) return 'dead';
  if (states.every((s) => s === 'win')) return 'win';
  if (states.every((s) => s === 'win' || s === 'lead')) return 'lead';
  if (states.includes('trail')) return 'trail';
  if (states.includes('unsupported')) return 'pre';
  return anyStarted ? 'alive' : 'pre';
}

const PARLAY_LABEL = { pre: 'PRE', alive: 'ALIVE', lead: 'LEADING', trail: 'TRAILING', win: 'WIN', dead: 'DEAD', push: 'PUSH' };

/**
 * Grade a parlay ticket: `{state, label, why, margin: null, legs, won, n,
 * pushed}`. `won` counts wins only and `n` is the legs still on the ticket —
 * a pushed leg (B35) is in neither, and `pushed` says how many dropped out.
 * `games` is aligned with `ticket.games`. An older snapshot's parlay with no
 * `legs` grades as unsupported rather than throwing (rule 9).
 */
export function gradeParlay(ticket, games) {
  const legs = Array.isArray(ticket && ticket.legs) ? ticket.legs : null;
  if (!legs || !legs.length) {
    return { state: 'unsupported', label: 'N/A', why: 'grading unsupported', margin: null, legs: [], won: 0, n: 0, pushed: 0 };
  }
  let legGrades;
  try {
    legGrades = legs.map((leg) => gradeLeg(leg, games));
  } catch (e) {
    legGrades = legs.map(() => legOut('unsupported', 'N/A', `grading failed: ${e.message}`));
  }
  const state = parlayState(legGrades, games);
  const won = legGrades.filter((g) => g.state === 'win').length;
  const pushed = legGrades.filter((g) => g.state === 'push').length;
  const n = legs.length - pushed;
  const suspended = state === 'pre' && legGrades.some((g) => g.why === SUSPENDED);
  return {
    state: suspended ? 'unsupported' : state,
    label: suspended ? 'N/A' : PARLAY_LABEL[state],
    why: suspended ? SUSPENDED : `${won}/${n} legs`,
    margin: null,
    legs: legGrades,
    won,
    n,
    pushed,
  };
}
