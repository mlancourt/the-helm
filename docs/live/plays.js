/**
 * The game sheet's thinking (B38–B46, vault spec
 * `Bets-Live-Game-Sheet-Spec.md`): what a ticket needs, how its chance moved
 * across the game, and what each play did to it. `tiles/bets_live.js` draws
 * what this file decides.
 *
 * NO SECOND MODEL (B42 / B34). A point on the chart is the game as it stood
 * after one play, graded by `gradeTicket()` and priced by `leanProb()` — the
 * same two calls the card makes. ESPN's own win probability is never read.
 *
 * Pure: no DOM, no fetch, no clock.
 */

import { gradeTicket, nameHits, sportOf } from './graders.js';
import { leanProb } from './lean.js';

/** A finite number, or null. */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const LOCKED = new Set(['win', 'lose', 'push', 'dead']);

/** The pick's side of a game and the other, or null for a ticket with no side. */
function sidesOf(ticket, game) {
  if (ticket.side === 'home') return { pick: game.home, opp: game.away };
  if (ticket.side === 'away') return { pick: game.away, opp: game.home };
  return null;
}

/** The score a total counts: both sides, or the pick's alone. Null when it has none. */
function counted(ticket, game) {
  if (/^total_/.test(ticket.market)) return game.home.score + game.away.score;
  if (/^team_total_/.test(ticket.market)) return sidesOf(ticket, game)?.pick.score ?? null;
  return null;
}

// --------------------------------------------------------------- need line

/** What a spread needs, off the number: the smallest whole margin that covers. */
function spreadNeed(abbr, line) {
  const least = Math.floor(-line) + 1;
  const push = Number.isInteger(line) ? ` (${line === 0 ? 'level' : Math.abs(line)} pushes)` : '';
  if (least > 0) return `${abbr} by ${least}+${push}`;
  if (least === 0) return `${abbr} to win, or level${push}`;
  return `${abbr} to win, or lose by ${-least} or fewer${push}`;
}

/**
 * B40: what has to be true at the end, then where it stands. A market outside
 * the table, a ticket missing its side or line, and a locked ticket all read
 * the grader's own `why`. Before the kick there is nowhere to stand yet.
 */
export function needLine(ticket, game, grade) {
  const why = String((grade && grade.why) || '');
  if (!ticket || !game || (grade && LOCKED.has(grade.state))) return why;
  const line = num(ticket.line);
  const sides = sidesOf(ticket, game);
  let needs;
  let stands;

  if (ticket.market === 'ml' || ticket.market === 'spread') {
    if (!sides || (ticket.market === 'spread' && line === null)) return why;
    needs = ticket.market === 'ml' ? `${sides.pick.abbr} to win` : spreadNeed(sides.pick.abbr, line);
    const margin = sides.pick.score - sides.opp.score;
    stands = margin > 0 ? `up ${margin}` : margin < 0 ? `down ${-margin}` : 'level';
  } else {
    const score = counted(ticket, game);
    if (score === null || line === null) return why;
    const over = /_over$/.test(ticket.market);
    const push = Number.isInteger(line) ? ` (${line} pushes)` : '';
    const who = /^team_/.test(ticket.market) ? `${sides.pick.abbr} ` : '';
    if (over) {
      const least = Math.floor(line) + 1;
      const unit = sportOf(ticket.league || game.league) === 'soccer' ? 'goals' : 'points';
      needs = `${who}${least}+ ${unit}${push}`;
      stands = `${score} so far, ${least - score} to go`;
    } else {
      const most = Math.ceil(line) - 1;
      needs = `${who}${most} or fewer${push}`;
      stands = `${score} so far, ${Math.max(0, most - score)} to spare`;
    }
  }
  return game.state === 'in' ? `${needs} · ${stands}` : needs;
}

/** B41: a total's pace, football and basketball, from 10% played. Null otherwise. */
export function paceLine(ticket, game, progress) {
  if (!ticket || !game || game.state !== 'in') return null;
  if (!/^(football|basketball)$/.test(sportOf(ticket.league || game.league))) return null;
  const score = counted(ticket, game);
  const line = num(ticket.line);
  if (score === null || line === null || !(progress >= 0.1)) return null;
  return `${score} scored · need ${line} · pace ${Math.round(score / progress)}`;
}

// ------------------------------------------------------------------ replay

const REPLAYED = new Set(['ml', 'spread', 'total_over', 'total_under', 'team_total_over', 'team_total_under', 'draw', 'dc']);

/** The plays the replay prices: both scores and a clock. */
export function pricedPlays(plays) {
  return (Array.isArray(plays) ? plays : []).filter((p) => p && p.home !== null && p.away !== null && p.clock);
}

/**
 * B42: `[p0, p after each priced play…]`, or null for a ticket the replay
 * cannot price. Entry i + 1 belongs to `pricedPlays(plays)[i]`.
 */
export function replay(ticket, game, plays) {
  const p0 = num(ticket && ticket.p0);
  if (!game || p0 === null || !(p0 > 0 && p0 < 1) || !REPLAYED.has(ticket.market)) return null;
  const out = [p0];
  for (const p of pricedPlays(plays)) {
    const replayed = {
      ...game,
      state: 'in',
      period: p.period,
      clock: p.clock,
      home: { ...game.home, score: p.home },
      away: { ...game.away, score: p.away },
    };
    const lean = leanProb(ticket, gradeTicket(ticket, replayed), replayed);
    out.push(lean ? lean.p : null);
  }
  return out.some((v, i) => i > 0 && v !== null) ? out : null;
}

/** What entry i of a replay moved the ticket by, in whole points, or null. */
export function swingAt(vals, i) {
  if (!vals || !(i > 0) || vals[i] === null || vals[i] === undefined || vals[i - 1] === null) return null;
  return Math.round((vals[i] - vals[i - 1]) * 100);
}

/** `+9` / `−14`. */
export function swingText(n) {
  return n < 0 ? `−${-n}` : `+${n}`;
}

const REGULATION = 90;
const minuteOf = (clock) => num((String(clock || '').match(/^\d+/) || [])[0]);

/** Soccer's key events with the running score on each goal; ESPN sends none. */
export function withSoccerScores(plays, teams) {
  let home = 0;
  let away = 0;
  return plays.map((p) => {
    if (!p.scoring) return p;
    if (p.teamId === teams?.home.id) home++;
    else if (p.teamId === teams?.away.id) away++;
    return { ...p, home, away };
  });
}

/**
 * Soccer as one play per minute played, the score at each off the goals
 * (`withSoccerScores()` output), so the same replay prices it. Regulation
 * only: the markets settle there. Verified 2026-12-26 — in 24 finished
 * matches across five leagues, own goals included, goals counted by `team.id`
 * equal the final score.
 */
export function soccerMinutes(scored, status) {
  const last = status?.state === 'post' ? REGULATION : Math.min(minuteOf(status?.clock) ?? 0, REGULATION);
  const goals = scored.filter((p) => p.scoring && !(p.period > 2));
  const out = [];
  let home = 0;
  let away = 0;
  for (let m = 1; m <= last; m++) {
    const here = goals.filter((g) => minuteOf(g.clock) === m);
    if (here.length) ({ home, away } = here[here.length - 1]);
    out.push({ period: m > 45 ? 2 : 1, clock: `${m}'`, home, away, scoring: here.length > 0 });
  }
  return out;
}

/** Which replay entry a soccer goal landed on: its minute. */
export function soccerIndex(play) {
  return minuteOf(play.clock);
}

// -------------------------------------------------------------------- feed

const BOOKKEEPING = new Set(['Timeout', 'Official Timeout', 'Two-minute warning', 'End Period', 'End of Half', 'End of Game']);

/** B43: is this play on the feed? `scores` is the switch's second position. */
export function inFeed(play, sport, scores) {
  if (scores) return play.scoring || (sport === 'soccer' && /card/i.test(play.type));
  if (sport === 'football') return !BOOKKEEPING.has(play.type);
  if (sport === 'basketball') return play.type !== 'Substitution' && !/timeout/i.test(play.type);
  return true;
}

/** B44, bold: a scoring play or turnover, by its swing. 2 points is the line. */
export function boldTone(swing) {
  if (swing === null || Math.abs(swing) < 2) return null;
  return swing > 0 ? 'good' : 'bad';
}

/** Does this play name the ticket's player? A scorer bet or a parlay leg only. */
export function namesPlayer(play, ticket, isLeg = false) {
  return (isLeg || ticket.market === 'anytime_td') && nameHits(play.text, ticket.player);
}

const flip = (tone) => (tone === 'good' ? 'bad' : 'good');

/** B44, faint: the direction table, on every play that is not bold. */
export function faintTone(play, ticket, teams, sport) {
  if (sport !== 'football' || !play.yards || play.penalty || play.type === 'Penalty' || !play.teamId) return null;
  const gain = play.yards > 0 ? 'good' : 'bad';
  const pick = ticket.side === 'home' || ticket.side === 'away' ? teams?.[ticket.side].id : null;
  const onOffense = !!pick && play.teamId === pick;
  switch (ticket.market) {
    case 'ml':
    case 'spread':
    case 'spread_1h':
    case 'dc':
      return !pick ? null : onOffense ? gain : flip(gain);
    case 'total_over':
      return gain;
    case 'total_under':
      return flip(gain);
    case 'team_total_over':
      return onOffense ? gain : null;
    case 'team_total_under':
      return onOffense ? flip(gain) : null;
    default:
      return null;
  }
}

/** B45: one per row, the first match in the sport's rows. */
export function playEmoji(play, sport) {
  const t = play.type;
  if (sport === 'football') {
    if (/touchdown/i.test(t)) return '🏈';
    if (t === 'Field Goal Good') return '🦵';
    if (play.turnover || /interception/i.test(t)) return '🔄';
    if (/sack/i.test(t)) return '💥';
    if (t === 'Rush') return '🏃';
    if (t === 'Pass Reception') return '🎯';
    if (play.penalty || t === 'Penalty') return '🚩';
  } else if (sport === 'basketball') {
    if (play.scoring) return play.value === 3 ? '3️⃣' : '🏀';
    if (/turnover/i.test(t)) return '🔄';
    if (/foul/i.test(t)) return '🚩';
  } else if (sport === 'soccer') {
    if (play.scoring) return '⚽';
    if (/yellow card/i.test(t)) return '🟨';
    if (/red card/i.test(t)) return '🟥';
  }
  return '·';
}

/** `Q3` · `H2` · `OT` · `2OT`; '' where the clock says it all (soccer). */
export function periodLabel(league, period) {
  if (!period || !/^(football|basketball)$/.test(sportOf(league))) return '';
  const halves = /college-basketball/.test(String(league));
  const over = period - (halves ? 2 : 4);
  if (over > 0) return over === 1 ? 'OT' : `${over}OT`;
  return `${halves ? 'H' : 'Q'}${period}`;
}
