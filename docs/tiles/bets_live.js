/**
 * bets_live — Central Wagering, the marquee tile.
 *
 * ONE CARD, THREE PAYLOADS (vault spec `Central-Wagering-Spec.md`, CW1–CW14,
 * v1.75.0). Its own, then the board (`today_games`) and the settled record
 * (`bets_ledger`), read off `ctx.snapshot.tiles`. Top to bottom: the book, the
 * open tickets, the board's league chips and the day strip. The slate sheets
 * are `today_games.js`'s, the Ledger sheet `bets_ledger.js`'s. A lane that is
 * gone says so in its own place and never blanks the others (CW12). The lamp
 * is on the brackets, the titles, `LEDGER ›`, the strip's selected day and the
 * open day's label, and never on a figure (CW3, WD10).
 *
 * A DAY AT A TIME (vault spec `Wagering-Days-Spec.md`, WD1–WD13, v1.83.0). The
 * engine names each ticket's `day` and adds each day up; the tickets are a row
 * per day, each opened and folded by its own tap, and only an open day's cards
 * are drawn. Everything that
 * is not drawing still reads every ticket (WD7).
 *
 * Published DAILY, graded LIVE in the browser: the snapshot supplies the
 * tickets and the numbers, `ctx.live` supplies the games and the grades, and
 * every pill on the board moves on the band's 20-second tick (B14).
 *
 * WORDING RULE (non-negotiable): this tile says *lean*, never *settled*. A
 * different system settles bets. This page is the scoreboard's opinion, and
 * the footer says so under every board.
 *
 * v1.6.0 — the facelift (vault spec `Bets-Live-Tile-Spec.md`, rulings B1–B9).
 *
 * WHO DOES THE ARITHMETIC (B4, and it is the whole design). The Bookie logs
 * the price and publishes `ticket.to_win_u` — units returned on a winner, from
 * the logged American price. The page does NO odds math: there is no payout
 * helper in this codebase any more. That is not fastidiousness. The Bet-Log is
 * what Matt reads this board against, and two implementations of the same sum
 * eventually disagree by a cent and then the board is the thing he stops
 * trusting.
 *
 * ONE NUMBER PER ROW, SUMMED IN THE HEADER (B5). `ticketUnits()` decides what
 * a ticket is worth right now, the row prints it, and "lean now" is the sum of
 * exactly those values. Header and rows reconcile by construction rather than
 * by two functions that agree today — a test asserts it on a mixed board.
 *
 * A ticket with no `to_win_u` (the Bookie could not parse a price) shows its
 * plain stake in every state and contributes ZERO in either direction. Half a
 * figure is worse than none: a −0.50u in the header that no row accounts for
 * would make the sum look broken, which is the one thing the design above is
 * for.
 *
 * FORM IS THE ENGINE'S, ENTIRELY (B1/B6). `data.form` is built from the
 * Bookie's § Settled rows — W/L only, voids and pushes excluded. The page's
 * own live leans never feed it, because the tile leans and the Bookie settles.
 * Nothing in here recomputes a record, a streak or a percentage; `form` is
 * rendered and nothing else, and when it is null the line simply does not
 * exist.
 *
 * LAST CARD (B10). `form.last_card` is the most recent settled card, off the
 * Bookie's `State/Settled.csv` — the morning report in one line, and every
 * ticket on it one tap away. Every figure on it is the engine's: the record,
 * the net and each row's units are printed as given, the page adds nothing up
 * and checks nothing against anything. It carries no staleness logic either:
 * it is always *the last card*, and its own date says which one.
 *
 * RULE 7: `kick_ct` is a Central wall-clock string in two spellings ('15:25'
 * from the mock, '6:05 PM' from the engine) and is printed by `ctKick()` as
 * text. Ordering needs it as a number, which `kickKey()` gets from the parts —
 * nothing here is handed `new Date(string)`.
 *
 * THE COVER BAR (B11–B13, v1.24.0). Under every row, a thin bar centred on
 * the line: a fill from the centre notch whose side and colour are the PILL's
 * (never a second opinion off the number) and whose length is the grader's
 * own `margin` against a per-sport scale, over a track that drains as the
 * game runs. It is a picture of the row's `why` — aria-hidden, no text, and
 * no new number: lean-now still sums the row figures and nothing else (B15).
 *
 * THE LEAN (B25–B31, v1.47.0). A single ticket whose engine sent `p0` gets a
 * live chance off `live/lean.js` — the score, the clock and its own price,
 * nothing else. The row prints it (`62%`, live and unlocked only), the bar
 * draws it from the 50% notch, a sweat line traces it over the session, and
 * the units figure is its expected value: `p × to_win_u − (1 − p − push) ×
 * stake_u`. Locks are 1 and 0, so a final reads exactly as before; PRE, a
 * parlay and any ticket the lean cannot price keep the B4 ladder untouched.
 * The pill still says the score — a ticket can be LEADING at 40%.
 *
 * THE PULSE (B14). One muted `graded 12s ago` in the header, repainted every
 * 5 s by exactly one interval. The render returns its teardown to the shell,
 * and the module also clears its own last timer at the top of every render,
 * so two renders can never leave two clocks.
 *
 * PARLAYS (B16–B20, v1.28.0). A `market: "parlay"` ticket is its own card,
 * never merged into a game card: `🎟️ {game}` with the stake @ the slip's
 * price and a `{won}/{n} legs ✓` chip, a chip per game with its state dot,
 * one row per leg in slip order (label · the abbr of the game the player was
 * found in · the live stat · pill · its own cover bar), and a footer row that
 * carries the TICKET's pill and units figure — the one row lean-now sums.
 * Legs print no units. The ticket state is the strict AND of the legs
 * (`graders.js` → `parlayState`), so TRAILING and the new ALIVE are both
 * `0.00u`: one leg up out of three is not a lean on the payout. `payout_x`
 * and `to_win_u` are printed as the engine sent them — nothing here prices
 * a parlay.
 *
 * A PUSHED LEG (B35, v1.53.3). A stat leg exactly on a whole-number line at
 * the final is a PUSH: it drops out, the ticket follows the legs that are
 * left, and its won figure is WITHHELD — a parlay that wins around a push
 * pays less than the engine's `to_win_u`, and this page does no odds math.
 * WIN/LEADING with a push prints `—` (counted 0) and one muted line under
 * the legs; DEAD is still `−stake_u`; every leg pushed is `0.00u`. The legs
 * chip counts wins over the legs still on the ticket.
 *
 * THE SITUATION LINE (B21). A live 🏈 card adds `{abbr} ball · {down &
 * distance}` (+ `🔴 RZ`); a live ⚾ card adds `T5 · 1 out · 1st, 3rd`. Off the
 * scoreboard's own `situation`, and each missing field hides its own segment.
 *
 * THE LIVE CARD (B55–B61, v1.66.0). While a game is on, the band hands over
 * its summary, and the card shows the newest play in the tone it has for the
 * card's first ticket, 🔥 / 🧊 on a ticket that has run, and the biggest swing
 * (with one B8 glow) among the plays that came in since the last look (B64). All of it comes from the
 * functions and the summary the game sheet uses.
 *
 * THE GAME SHEET (B36–B46, v1.65.0, vault spec `Bets-Live-Game-Sheet-Spec.md`).
 * A game card, or a game chip on a parlay, opens the shell's panel for that
 * game: its tickets (these same rows, one selected), what the selected one
 * needs, its chance across the whole game, and the plays coloured by what each
 * did to it. `live/plays.js` decides all of that; this file draws it. A live
 * game's summary is the band's, repainted when this tile renders; the sheet
 * fetches only a game the band holds none for (B55), and at the final asks
 * again until ESPN's summary says so too (B65).
 *
 * RULE 10: labels, team names, the sport emoji and every grader `why` land via
 * textContent. ESPN text is untrusted exactly like snapshot text is.
 */

import { el, svgEl, pill, empty, clear, genericCard } from '../lib/dom.js';
// Pure functions only — no fetch, no clock.
import { gameProgress, sportOf, LEG_STAT } from '../live/graders.js';
// The lean (B25–B34): the one module that prices a ticket's chances.
import { leanProb, expectedUnits } from '../live/lean.js';
import { sparkGeometry } from '../lib/spark.js';
// The game sheet (B36–B46): its one fetch and its decisions.
import { fetchSummary as realFetchSummary, scoreLine } from '../live/espn.js';
import { LIVE_MS } from '../live/band.js';
import {
  needLine,
  paceLine,
  gameStory,
  replay,
  endOnResult,
  swingAt,
  swingText,
  heat,
  flash,
  inFeed,
  boldTone,
  turnoverTone,
  namesPlayer,
  faintTone,
  playEmoji,
  periodLabel,
} from '../live/plays.js';
import { storyRows, readBoard, slateOf, openLeague, openSlate, dayStrip } from './today_games.js';
import { ledgerSheet } from './bets_ledger.js';
// The streak chip is shared with the Ledger sheet — see lib/bets.js.
import { streakChip } from '../lib/bets.js';
import {
  units,
  exactUnits,
  signedUnits,
  netUnits,
  odds,
  line,
  ctKick,
  ctTime,
  kickDate,
  kickKey,
  dayLabel,
  ctToday,
  shortDay,
} from '../lib/fmt.js';

/** grader state -> [pill label, tone]. The graders carry their own label too. */
const STATE_PILL = {
  pre: ['PRE', 'neutral'],
  lead: ['LEADING', 'good'],
  trail: ['TRAILING', 'warn'],
  even: ['TIED', 'neutral'],
  win: ['WIN', 'win'],
  lose: ['LOSS', 'bad'],
  push: ['PUSH', 'neutral'],
  dead: ['DEAD', 'dead'],
  unsupported: ['N/A', 'na'],
  // B19: a parlay with nothing lost and a game still to play.
  alive: ['ALIVE', 'alive'],
};

/**
 * How good a state is, for deciding which way a pill just moved (B8).
 *
 * Only the sign of the difference is used, so the exact numbers do not matter
 * — what matters is that `lead -> win` reads as upward and `lead -> even` does
 * not read as anything at all.
 */
const DIRECTION = {
  win: 2,
  lead: 1,
  pre: 0,
  push: 0,
  even: 0,
  unsupported: 0,
  alive: 0,
  trail: -1,
  lose: -2,
  dead: -2,
};

/**
 * ticket id -> the state it was rendered with last pass.
 *
 * Module memory, deliberately (B8): a pulse is a thing that happens between
 * two passes of one session. Persisting it would mean a phone unlocked hours
 * later flashing green at a bet that turned in the meantime — a notification,
 * which this tile is not. Nothing here is written to storage.
 */
const lastStates = new Map();

/** ticket id -> the newest play when its row last glowed (B58). Module memory, as above. */
const lastFlash = new Map();

/** event id -> `{play, fresh}`: the newest priced play seen, and how many came in with it (B64). */
const lastLook = new Map();

/** A day's `date` -> open or folded, for each day a tap has set (WD4, WD5). Module memory, as above. */
const dayOpen = new Map();

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v === null || v === undefined ? '' : String(v));

/** A finite number, or null. Never 0 for a missing field — these are units. */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ------------------------------------------------------- the per-ticket sum

/**
 * What one ticket is worth right now: `{value, text, tone}` (B4).
 *
 * `value` is what the header adds up and `text` is what the row prints, from
 * one decision — see the header note. `tone` picks the colour: green for a
 * lean toward the money, red away from it, grey for a ticket that is not
 * saying anything yet.
 */
export function ticketUnits(ticket, grade, game = null) {
  const stake = num(ticket && ticket.stake_u);
  const toWin = num(ticket && ticket.to_win_u);
  const state = (grade && grade.state) || 'pre';
  const idle = { value: 0, text: stake === null ? '—' : exactUnits(stake), tone: 'idle' };

  // No price parsed upstream, so there is no honest return to show. The stake
  // stands in, in every state, and the ticket leans nowhere (B4).
  if (toWin === null) return idle;

  // B19: a parlay that is trailing or alive has lost nothing yet and is not
  // leaning on the payout either — the AND is strict, so it reads 0.00u.
  if (ticket.market === 'parlay' && (state === 'trail' || state === 'alive')) {
    return { value: 0, text: '0.00u', tone: 'flat' };
  }

  // B35: a parlay heading for the money around a pushed leg pays less than
  // `to_win_u`, and the page never reprices it — the figure is withheld and
  // counts nothing in the header, so the header still sums the rows.
  if (ticket.market === 'parlay' && (state === 'win' || state === 'lead') && pushedLegs(grade) > 0) {
    return { value: 0, text: '—', tone: 'flat' };
  }

  // B28: expected units, off lean.js's one weighted sum (the tile itself
  // multiplies no stake). Rounded to the cent there, so the value the header
  // adds is exactly the figure the row prints and the two reconcile by
  // construction. A lock is p = 1 / p = 0, which is +to_win_u / −stake_u to
  // the cent — the finals read as they always have.
  const lean = stake === null ? null : leanProb(ticket, grade, game);
  if (lean) {
    const value = expectedUnits(lean, toWin, stake);
    if (value === 0) return { value: 0, text: '0.00u', tone: 'flat' };
    return { value, text: signedUnits(value), tone: value > 0 ? 'good' : 'bad' };
  }

  if (state === 'lead' || state === 'win') {
    return { value: toWin, text: signedUnits(toWin), tone: 'good' };
  }
  if (state === 'trail' || state === 'lose' || state === 'dead') {
    if (stake === null) return idle;
    return { value: -stake, text: signedUnits(-stake), tone: 'bad' };
  }
  // A push and a tie are both worth exactly nothing, and say so as a figure
  // rather than as a blank — 0.00u is a number, an empty cell is a bug.
  if (state === 'push' || state === 'even') {
    return { value: 0, text: '0.00u', tone: 'flat' };
  }
  // pre, unsupported: nothing decided, nothing risked yet on the screen.
  return idle;
}

/** How many of a parlay grade's legs pushed (B35). Older grades carry none. */
function pushedLegs(grade) {
  return arr(grade && grade.legs).filter((g) => g && g.state === 'push').length;
}

/**
 * B35's one muted line under the legs when the figure is withheld. The leg
 * count is the only number in it.
 */
export function pushedLine(count) {
  return `${count} ${count === 1 ? 'leg' : 'legs'} pushed — payout reprices`;
}

/**
 * Net units if every current lean held — the signed sum of the rows (B5).
 *
 * `null` only when there is no grader running at all: an ungraded board leans
 * nowhere and must say "—" rather than a confident 0.00u. Once the band is up,
 * a board of PRE tickets genuinely does lean nowhere, and 0.00u is the truth.
 */
function leanUnits(tickets, grades, games) {
  if (!grades) return null;
  let net = 0;
  for (const t of tickets) net += ticketUnits(t, grades.get(t.id), gameOf(t, games)).value;
  return toCents(net);
}

/**
 * A sum of unit figures, rounded to the cent BEFORE anything reads its sign
 * (H-35): +0.5 + 0.3 − 0.8 is 2.8e-17 in floats, which printed a green
 * `+0.00u` where the contract says a flat `0.00u`. `+ 0` turns −0 into 0.
 */
function toCents(n) {
  return Number(n.toFixed(2)) + 0;
}

/** A single ticket's live game, or null (a parlay has many and needs none here). */
function gameOf(t, games) {
  if (!games || !t || t.market === 'parlay') return null;
  return games.get(String(t.espn_event_id)) || null;
}

/**
 * The same sum, over games ESPN reports as final.
 *
 * Still a lean — the book settles, not this page — but the game is over, so
 * it is worth telling apart from the part of the board that can still move.
 */
function closedUnits(tickets, grades, games) {
  if (!games || !grades) return null;
  let net = 0;
  let any = false;
  for (const t of tickets) {
    if (!ticketFinal(t, games)) continue;
    any = true;
    net += ticketUnits(t, grades.get(t.id), gameOf(t, games)).value;
  }
  return any ? toCents(net) : 0;
}

/** Is every game this ticket rides on final? A parlay needs all of its own. */
function ticketFinal(t, games) {
  if (t.market === 'parlay') {
    const gs = parlayGames(t);
    return gs.length > 0 && gs.every((g) => {
      const game = games.get(String(g.espn_event_id));
      return !!game && game.state === 'post';
    });
  }
  const game = games.get(String(t.espn_event_id));
  return !!game && game.state === 'post';
}

/** A parlay's games, tolerating an older snapshot that sent none (rule 9). */
function parlayGames(t) {
  return arr(t && t.games).filter((g) => g && typeof g === 'object');
}

// -------------------------------------------------------------------- header

/** One cell: a readout label over a big figure. The cards sheets draw their totals with it (CT8). */
export function stat(label, value, tone = '') {
  return el('div', { cls: `stat ${tone}`.trim() }, [
    el('span', { cls: 'stat-label readout', text: label }),
    el('span', { cls: 'stat-value', text: value }),
  ]);
}

/** A signed units stat: green above zero, red below, plain at zero or unknown. */
function signedStat(label, value) {
  if (value === null) return stat(label, '—');
  return stat(label, signedUnits(value), value > 0 ? 'good' : value < 0 ? 'bad' : '');
}

/**
 * WD11: the engine's days as sent, or null for anything unreadable — then the
 * card draws every ticket on the face, with no rows and no `today` cell.
 */
function readDays(data, tickets) {
  const days = data.days;
  if (!Array.isArray(days) || (!days.length && tickets.length)) return null;
  return days.every((d) => d && typeof d === 'object' && typeof d.date === 'string') ? days : null;
}

function headerStats(data, tickets, grades, games, days, today) {
  return el('div', { cls: 'bets-stats' }, [
    // B9: the score is a plain number. No colour, no drawdown, no comment —
    // the Bookie's charter says scoreboard, not a leash, and so does this tile.
    // Since 2026-10-05 it is net units from even (no 100u stack), so the sign
    // printed on it IS the news; the colour stays off (B9 · B22).
    stat('net', netUnits(data.net_u)),
    stat('open', units(data.open_u)),
    // WD9: the engine's own sum for today, or nothing wagered on it.
    days ? stat('today', units((days.find((d) => d.date === today) || { stake_u: 0 }).stake_u)) : null,
    signedStat('lean now', leanUnits(tickets, grades, games)),
    signedStat('closed', closedUnits(tickets, grades, games)),
    stat('record', str(data.record) || '—'),
  ]);
}

/**
 * One settled ticket as a dot. The whole row's story lives in the tooltip
 * (B6) — a form guide is read as a shape first and interrogated second.
 */
function formDot(row) {
  const won = str(row.r).toUpperCase() === 'W';
  const u = num(row.u);
  const title = [str(row.d), str(row.s), str(row.label), u === null ? '' : signedUnits(u)]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ');
  return el('span', {
    cls: `form-dot form-dot-${won ? 'w' : 'l'}`,
    attrs: {
      title: title || (won ? 'won' : 'lost'),
      // The dot is a colour; a screen reader needs the word.
      'aria-label': `${won ? 'won' : 'lost'}${title ? ` — ${title}` : ''}`,
    },
  });
}

/** The 10-dot strip, newest left — the engine's order, untouched. */
function formStrip(last) {
  const rows = arr(last).filter((x) => x && typeof x === 'object');
  if (!rows.length) return null;
  return el(
    'div',
    { cls: 'form-strip', attrs: { 'aria-label': 'last settled tickets, newest first' } },
    rows.slice(0, 10).map(formDot)
  );
}

/**
 * `7d 14-9 · +4.71u · 61%` plus the streak chip and the strip (B1/B6).
 *
 * Every figure is `form`'s own. When `form` is null — the engine could not
 * parse § Settled — the whole line is absent rather than showing zeros, which
 * would read as a losing week rather than as a missing one.
 */
function formLine(form) {
  if (!form || typeof form !== 'object' || Array.isArray(form)) return null;

  const bits = [];
  const days = num(form.window_days);
  const record = str(form.record).trim();
  if (record) bits.push(days === null ? record : `${days}d ${record}`);
  const net = num(form.net_u);
  if (net !== null) bits.push(signedUnits(net));
  const winPct = num(form.win_pct);
  if (winPct !== null) bits.push(`${Math.round(winPct)}%`);

  const chip = streakChip(form.streak);
  const strip = formStrip(form.last);
  if (!bits.length && !chip && !strip) return null;

  return el('div', { cls: 'bets-form' }, [
    bits.length ? el('span', { cls: 'form-summary', text: bits.join('  ·  ') }) : null,
    chip,
    strip,
  ]);
}

/** A settled result -> its row tone. W and L are the only two with a sign. */
function resultTone(r) {
  const s = str(r).trim().toUpperCase();
  if (s === 'W') return 'good';
  if (s === 'L') return 'bad';
  // PUSH, VOID, NO ACTION — and anything the Bookie adds later. None of them
  // moved money, so none of them gets a colour that says it did.
  return 'flat';
}

/**
 * One ticket on the last card: sport · label · final · signed units (B10).
 *
 * `u` is printed exactly as the engine sent it. A push or a void with no `u`
 * at all still reads `0.00u` — B10 asks for the figure, and a blank cell
 * beside a settled ticket reads as a missing result rather than a null one.
 */
function lastCardRow(t) {
  const tone = resultTone(t.r);
  const u = num(t.u);
  const text = u !== null ? signedUnits(u) : tone === 'flat' ? '0.00u' : '—';
  const sport = str(t.s).trim();
  const final = str(t.final).trim();
  const result = str(t.r).trim();
  return el(
    'div',
    {
      cls: `lastcard-row lastcard-${tone}`,
      attrs: { title: [str(t.game).trim(), result].filter(Boolean).join(' · ') || null },
    },
    [
      sport ? el('span', { cls: 'lastcard-sport', attrs: { 'aria-hidden': 'true' }, text: sport }) : null,
      el('span', { cls: 'lastcard-label', text: str(t.label) || str(t.game) || 'ticket' }),
      final ? el('span', { cls: 'lastcard-final', text: final }) : null,
      el('span', { cls: `lastcard-units lastcard-units-${tone}`, text }),
    ]
  );
}

/**
 * `Last card · Thu 9/24 · 4-1 · +3.58u`, folded over the card's tickets (B10).
 *
 * A button rather than a tappable div so it is a real control to a screen
 * reader and a keyboard; the click stops at the button, so it never reaches
 * the card and a tap here is never mistaken for the start of a long-press.
 * Collapsed by default, and whether it is open lives on the node alone — the
 * next render is a fresh line, folded again, which is what a board that
 * refreshes under the reader should do.
 */
function lastCardLine(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return null;

  const bits = ['Last card'];
  const date = str(card.date).trim();
  if (date) bits.push(shortDay(date));
  const record = str(card.record).trim();
  if (record) bits.push(record);
  const net = num(card.net_u);

  const rows = el(
    'div',
    { cls: 'lastcard-tickets hidden' },
    arr(card.tickets).filter((t) => t && typeof t === 'object').map(lastCardRow)
  );
  const toggle = el(
    'button',
    {
      cls: 'lastcard-toggle',
      attrs: { type: 'button', 'aria-expanded': 'false' },
      on: {
        click: (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          const open = rows.classList.toggle('hidden') === false;
          toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        },
      },
    },
    [
      el('span', { cls: 'lastcard-summary', text: bits.join('  ·  ') }),
      net === null
        ? null
        : el('span', { cls: `lastcard-net lastcard-net-${net >= 0 ? 'good' : 'bad'}`, text: `  ·  ${signedUnits(net)}` }),
    ]
  );
  return el('div', { cls: 'bets-lastcard' }, [toggle, rows]);
}

// ---------------------------------------------------------------- cover bar

/**
 * Parlay stat legs (B20) scale by the STAT, not the sport: forty rushing
 * yards over the line is as comfortable as a hundred passing.
 */
const MARKET_SCALE = {
  player_rush_yds: 40,
  player_pass_yds: 100,
  player_rec_yds: 50,
  player_rec: 3,
};

/** Markets that are hit-or-not (B12): no distance, so no partial fill. */
const BINARY = new Set(['anytime_td', 'anytime_goal', 'btts']);

/** The pill's side of the story. Only these five states draw a fill. */
const BAR_TONE = { lead: 'good', win: 'good', trail: 'bad', lose: 'bad' };

/** Results the graders have locked: the lean is 1 or 0 and says nothing new. */
const LOCKED = new Set(['win', 'lose', 'dead', 'push']);

/**
 * The lean on a single ticket while its game is live and nothing is locked,
 * or null. This is what the row's percentage, the bar and the sweat line
 * draw; a lock keeps the pictures it always had.
 */
function liveLean(ticket, grade, game) {
  if (!game || game.state !== 'in' || !grade || LOCKED.has(grade.state)) return null;
  return leanProb(ticket, grade, game);
}

const pct = (x) => `${(x * 100).toFixed(1)}%`;

/**
 * The bar's geometry as data — `{track, tone, side, fill}` — so the tests can
 * read the decision without a layout engine.
 *
 *   track  0..1 of the row still to play, anchored left (B13)
 *   tone   'good' | 'bad' | 'muted' — from the grade's STATE, never the margin
 *   side   'right' | 'left' | 'full' | null
 *   fill   0..1 of the WHOLE row (a half-row from the notch is 0.5)
 */
export function coverBar(ticket, grade, game) {
  const progress = game ? gameProgress(game, (ticket && ticket.league) || game.league) : null;
  // pre, unmatched, or unknowable: the whole game is still ahead.
  const track = progress === null ? 1 : 1 - progress;

  const state = grade && grade.state;

  // B29: a priced single draws its chance — the notch is 50%, the fill runs
  // toward the side it leans and is |p − 0.5| of the row. Its tone is the
  // lean's, so a LEADING ticket at 40% leans red: the pill says the score,
  // the bar says the odds.
  const lean = liveLean(ticket, grade, game);
  if (lean) {
    if (lean.p > 0.5) return { track, tone: 'good', side: 'right', fill: lean.p - 0.5 };
    if (lean.p < 0.5) return { track, tone: 'bad', side: 'left', fill: 0.5 - lean.p };
    return { track, tone: 'muted', side: null, fill: 0 };
  }

  const tone = BAR_TONE[state] || null;
  if (!tone) return { track, tone: 'muted', side: null, fill: 0 };

  if (BINARY.has(ticket && ticket.market)) {
    // B12: red the whole way until it hits, green the whole way after.
    return { track, tone, side: 'full', fill: 1 };
  }

  const side = tone === 'good' ? 'right' : 'left';
  // B11: a locked result is final — it wears the whole half, whatever the
  // number it locked on.
  if (state === 'win' || state === 'lose') return { track, tone, side, fill: 0.5 };

  // A parlay stat leg (B20) still fills by its margin over the stat's scale.
  // A single the lean cannot price keeps its pill's tone over the notch alone:
  // the per-sport margin scale it once used is retired (B29), and the pill
  // and the figure beside it still say everything the grader knows.
  const scale = MARKET_SCALE[ticket && ticket.market];
  const margin = num(grade.margin);
  if (!scale || margin === null || margin === 0) return { track, tone, side: null, fill: 0 };
  return { track, tone, side, fill: Math.min(Math.abs(margin) / scale, 1) * 0.5 };
}

/** The bar itself. Decorative-with-meaning: the `why` above says the number. */
function coverBarEl(ticket, grade, game, b = coverBar(ticket, grade, game)) {
  return el('div', { cls: `cover-bar cover-${b.tone}`, attrs: { 'aria-hidden': 'true' } }, [
    b.track > 0 ? el('div', { cls: 'cover-track', attrs: { style: `width:${pct(b.track)}` } }) : null,
    b.side ? el('div', { cls: `cover-fill cover-fill-${b.side}`, attrs: { style: `width:${pct(b.fill)}` } }) : null,
    el('div', { cls: 'cover-notch' }),
  ]);
}

// --------------------------------------------------------------- sweat line

const SECOND_MS = 1000;

/**
 * ticket id -> `{stamp, vals}`: the lean over this session (B30). Module
 * memory, like the flip pulse — nothing is stored, a reload starts clean.
 * One sample per grade pass (keyed off the band's `fetched_at`, so a board
 * re-render between passes adds nothing); a pass that comes after the page
 * slept lifts the pen first, so the gap shows.
 */
const sweat = new Map();
const SWEAT_MAX = 400;
const SWEAT_GAP_MS = 60 * SECOND_MS;
const SWEAT = { w: 64, h: 16, px: 2, py: 2 };
const SWEAT_SPAN = { lo: 0, hi: 1 };

function recordSweat(tickets, games, grades, fetchedAt) {
  const seen = new Set();
  for (const t of tickets) {
    const id = String(t.id);
    seen.add(id);
    if (t.market === 'parlay' || !grades || !fetchedAt) continue;
    const game = gameOf(t, games);
    const grade = grades.get(t.id);
    if (!game || game.state !== 'in') continue;
    const lean = leanProb(t, grade, game);
    if (!lean) continue;
    const prev = sweat.get(id) || { stamp: null, vals: [] };
    if (prev.stamp === fetchedAt) continue;
    const gap = prev.stamp ? Date.parse(fetchedAt) - Date.parse(prev.stamp) : 0;
    if (prev.vals.length && gap > SWEAT_GAP_MS) prev.vals.push(null);
    prev.vals.push(lean.p);
    while (prev.vals.length > SWEAT_MAX) prev.vals.shift();
    while (prev.vals.length && prev.vals[0] === null) prev.vals.shift();
    sweat.set(id, { stamp: fetchedAt, vals: prev.vals });
  }
  for (const id of [...sweat.keys()]) if (!seen.has(id)) sweat.delete(id);
}

/** The sparkline: 0–1, a dotted 50% line, the last point in the bar's tone. */
function sweatEl(id, tone) {
  const s = sweat.get(String(id));
  const vals = s ? s.vals : [];
  if (vals.filter((v) => v !== null).length < 2) return null;
  const g = sparkGeometry(vals, SWEAT, 0.5, false, SWEAT_SPAN);
  if (!g) return null;
  const mid = g.yAt(0.5);
  return svgEl('svg', { cls: 'bets-sweat', attrs: { viewBox: `0 0 ${SWEAT.w} ${SWEAT.h}`, 'aria-hidden': 'true' } }, [
    svgEl('line', { cls: 'bets-sweat-mid', attrs: { x1: SWEAT.px, x2: SWEAT.w - SWEAT.px, y1: mid, y2: mid } }),
    svgEl('path', { cls: 'bets-sweat-line', attrs: { d: g.d } }),
    svgEl('circle', { cls: `bets-sweat-now bets-sweat-now-${tone}`, attrs: { cx: g.x.toFixed(1), cy: g.y.toFixed(1), r: 1.8 } }),
  ]);
}

// -------------------------------------------------------------------- pulse

/** The one repaint interval this module may own. Cleared on every render. */
let stampTimer = null;

function stopStamp() {
  if (stampTimer !== null) clearInterval(stampTimer);
  stampTimer = null;
}

/** `graded 12s ago`, or `graded 3m ago` once seconds stop being useful. */
function gradedAgo(fetchedAt, now = Date.now()) {
  const t = Date.parse(String(fetchedAt || ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.floor(Math.max(0, now - t) / SECOND_MS);
  return s < 60 ? `graded ${s}s ago` : `graded ${Math.floor(s / 60)}m ago`;
}

/**
 * The header stamp (B14). The band's own error string wins — the lag becomes
 * a number, and a dead feed says so in the band's words, not this module's.
 * No fetched_at and no error: nothing at all.
 */
function pulseStamp(live) {
  if (!live) return null;
  if (live.error) return el('div', { cls: 'bets-graded bets-graded-error', text: String(live.error) });
  if (!live.fetched_at) return null;
  const text = gradedAgo(live.fetched_at);
  if (!text) return null;
  const node = el('div', { cls: 'bets-graded', text });
  stampTimer = setInterval(() => {
    node.textContent = gradedAgo(live.fetched_at);
  }, 5000);
  return node;
}

// --------------------------------------------------------------------- rows

/**
 * The receipt check (vault spec `Bets-Receipt-Check-Spec.md`, RC10, v1.62.0).
 * The engine sets `receipt: {ok: false, text}` on a single ticket whose
 * ⚙️src stamp outruns the reads a script found in Hunter's tally,
 * and this prints its `text` verbatim in the module's warning tone. The page
 * counts nothing; any other shape draws nothing.
 */
function receiptLine(ticket) {
  const r = ticket.receipt;
  if (!r || typeof r !== 'object' || r.ok !== false || typeof r.text !== 'string' || !r.text) return null;
  return el('div', { cls: 'ticket-receipt warn-text', text: `⚠ receipt: ${r.text}` });
}

/**
 * One ticket row: class stripe, label, why, pill, its units figure, stake@price.
 *
 * `flip` is B8's one-shot glow — a class, not a state: the CSS animation runs
 * once and the class is never removed, because the node itself is replaced on
 * the next render. `vals` is the ticket's replay (B42), for 🔥 / 🧊 and the
 * fresh plays' biggest swing (B57, B64); they sit beside the percentage or nowhere.
 */
function ticketRow(ticket, grade, flip, game, vals = null) {
  const [label, tone] = STATE_PILL[grade && grade.state] || STATE_PILL.pre;
  const cls = str(ticket.class) || 'core';
  const u = ticketUnits(ticket, grade, game);
  // B29: the chance, live and unlocked only — never pre, never on a result.
  const lean = liveLean(ticket, grade, game);
  const run = heat(vals);
  const swing = flash(vals, freshPlays(ticket));

  const bits = [];
  if (ticket.market) bits.push(str(ticket.market).replace(/_/g, ' '));
  if (ticket.line !== null && ticket.line !== undefined) bits.push(line(ticket.line));
  if (ticket.player) bits.push(str(ticket.player));

  return el('div', { cls: `ticket stripe-${cls}${flip}` }, [
    el('div', { cls: 'ticket-main' }, [
      el('div', { cls: 'ticket-label', text: str(ticket.label) || bits.join(' ') || 'ticket' }),
      el('div', {
        cls: 'ticket-why',
        // With no band running there is no grade, and inventing one would be a
        // lie about money. "not graded yet" is the honest pre-grader state.
        text: (grade && grade.why) || (grade ? '' : 'not graded yet'),
      }),
      receiptLine(ticket),
    ]),
    el('div', { cls: 'ticket-side' }, [
      lean
        ? el('div', { cls: 'ticket-odds' }, [
            el('span', { cls: 'ticket-pct', text: `${Math.round(lean.p * 100)}%` }),
            run ? el('span', { cls: 'ticket-heat', text: run }) : null,
            swing === null ? null : el('span', { cls: `ticket-swing ticket-swing-${boldTone(swing)}`, text: `${swingText(swing)}%` }),
            pill((grade && grade.label) || label, tone),
          ])
        : pill((grade && grade.label) || label, tone),
      el('div', { cls: `ticket-units ticket-units-${u.tone}`, text: u.text }),
      el('div', {
        cls: 'ticket-stake',
        text: `${units(ticket.stake_u)} @ ${odds(ticket.price) || '—'}`,
      }),
      // B30: the sweat line, once this session has two points of it.
      lean ? sweatEl(ticket.id, coverBar(ticket, grade, game).tone) : null,
    ]),
    // B11: last in the row, full width under everything above.
    coverBarEl(ticket, grade, game),
  ]);
}

/**
 * The one-shot pulse class for a ticket whose pill just moved (B8).
 *
 * A ticket seen for the first time never pulses: the first grade is not a
 * change, and a board that flashes on open is a board nobody reads.
 */
function flipClass(id, state) {
  if (!lastStates.has(id)) return '';
  const prev = lastStates.get(id);
  if (prev === state) return '';
  // N/A is no result, so moving into it or out of it points nowhere (H-40).
  if (prev === 'unsupported' || state === 'unsupported') return '';
  const delta = (DIRECTION[state] ?? 0) - (DIRECTION[prev] ?? 0);
  if (delta > 0) return ' flip-up';
  if (delta < 0) return ' flip-down';
  return '';
}

/** A priced play's name: ESPN's id, or a soccer minute's clock. */
const playKey = (play) => play.id || play.clock;

/**
 * B64: what came in since the last look at each live game. A render that
 * brings nothing new leaves the count alone, so a flash stays up until a new
 * play lands; a first look, or a last play ESPN has since taken back, counts one.
 */
function lookAt(games, summaries) {
  for (const [id, summary] of summaries || []) {
    const game = games && games.get(id);
    const story = game && game.state === 'in' ? gameStory(summary, sportOf(game.league)) : null;
    if (!story || !story.points.length) continue;
    const keys = story.points.map(playKey);
    const play = keys[keys.length - 1];
    const prev = lastLook.get(id);
    if (prev && prev.play === play) continue;
    const at = prev ? keys.lastIndexOf(prev.play) : -1;
    lastLook.set(id, { play, fresh: at < 0 ? 1 : keys.length - 1 - at });
  }
}

const freshPlays = (ticket) => lastLook.get(String(ticket.espn_event_id))?.fresh ?? 1;

/** B58: the same glow, once per flashed play. A play is fresh in one look only, so the look's newest play names it. */
function flashClass(ticket, vals) {
  const id = String(ticket.id);
  const swing = flash(vals, freshPlays(ticket));
  const key = lastLook.get(String(ticket.espn_event_id))?.play;
  if (swing === null || lastFlash.get(id) === key) return '';
  lastFlash.set(id, key);
  return swing > 0 ? ' flip-up' : ' flip-down';
}

/** Remember this pass's states, and forget tickets that have left the board. */
function rememberStates(tickets, grades) {
  const seen = new Set();
  for (const t of tickets) {
    const id = String(t.id);
    seen.add(id);
    const g = grades ? grades.get(t.id) : null;
    // No grade means the band is not running for this ticket. Forgetting it is
    // what stops the first real grade from arriving as a flash.
    if (g && g.state) lastStates.set(id, g.state);
    else lastStates.delete(id);
  }
  for (const memory of [lastStates, lastFlash]) {
    for (const id of [...memory.keys()]) if (!seen.has(id)) memory.delete(id);
  }
  const events = new Set(tickets.map((t) => String(t.espn_event_id)));
  for (const id of [...lastLook.keys()]) if (!events.has(id)) lastLook.delete(id);
}

// -------------------------------------------------------------------- cards

/**
 * Kick time, with the day attached whenever it is not today.
 *
 * A bare "7:30 PM" on a ticket for tomorrow night reads as tonight, which is
 * exactly the kind of quiet wrongness that makes someone distrust the board.
 */
function kickText(sample, today) {
  const time = ctKick(sample.kick_ct);
  const date = kickDate(sample.kick_ct);
  if (!date || date === today) return time;
  return `${dayLabel(date, today)} ${time}`;
}

/** Game header: the sport, the matchup, the score or the kick time, and the newest play. */
function gameHeader(sample, game, today, play) {
  const sport = str(sample.sport).trim();
  const title = el('div', { cls: 'game-title' }, [
    // B2: the sport's own emoji, from the Bet-Log's Sport column, before the
    // away team. It is payload text like any other — never mapped from the
    // league here, so a sport the Bookie adds tomorrow arrives wearing its own.
    sport ? el('span', { cls: 'game-sport', attrs: { 'aria-hidden': 'true' }, text: sport }) : null,
    el('span', { text: str(sample.game) || 'game' }),
  ]);

  let statusText;
  let statusTone = 'pre';
  if (!game || game.state === 'pre') {
    statusText = kickText(sample, today);
  } else if (game.state === 'in') {
    statusTone = 'in';
    const score = `${game.away?.abbr ?? ''} ${game.away?.score ?? ''} – ${game.home?.score ?? ''} ${game.home?.abbr ?? ''}`;
    statusText = `${score.trim()}  ·  ${game.detail || game.clock || 'live'}`;
  } else if (game.state === 'suspended') {
    statusText = `${scoreLine(game)}  ·  suspended`;
  } else {
    statusTone = 'post';
    const score = `${game.away?.abbr ?? ''} ${game.away?.score ?? ''} – ${game.home?.score ?? ''} ${game.home?.abbr ?? ''}`;
    statusText = `${score.trim()}  ·  final`;
  }

  const situation = game && game.state === 'in' ? situationLines(game, sample.league) : [];
  return el('div', { cls: 'game-head' }, [
    title,
    el('div', { cls: `game-status game-${statusTone}`, text: statusText }),
    ...situation.map((text) => el('div', { cls: 'game-situation', text })),
    play,
  ]);
}

/**
 * B56: the newest play the feed's All view keeps, as the sheet would draw it
 * for the card's first ticket. Two lines at most, by the stylesheet.
 */
function cardPlay(story, ticket, vals, teams, league) {
  const sport = sportOf(league);
  const play = story.plays.filter((p) => inFeed(p, sport, false)).pop();
  if (!play) return null;
  const look = playLook(play, swingAt(vals, story.indexOf(play)), { ticket, leg: false }, teams, sport);
  return el('div', { cls: `game-play${look.cls}` }, [
    el('span', { cls: 'play-emoji', attrs: { 'aria-hidden': 'true' }, text: look.emoji }),
    el('span', { cls: 'game-play-text', text: play.text }),
  ]);
}

/**
 * The situation line (B21): `[situation]` as a plain string, or [] when there
 * is nothing to say. Only while the game is `in`; every segment hides on its
 * own when ESPN left its field out, and no `situation` at all is no line at
 * all.
 *
 *   🏈  `DET ball · 2nd & 7 at CAR 31 · 🔴 RZ`
 *   ⚾  `T5 · 1 out · 1st, 3rd`
 */
export function situationLines(game, league) {
  const s = game && game.situation;
  if (!game || game.state !== 'in' || !s || typeof s !== 'object') return [];
  const sport = sportOf(game.league || league);
  const out = [];
  if (sport === 'football') {
    const segs = [];
    if (s.possession) segs.push(`${str(s.possession)} ball`);
    if (str(s.downDistanceText).trim()) segs.push(str(s.downDistanceText).trim());
    if (s.isRedZone === true) segs.push('🔴 RZ');
    if (segs.length) out.push(segs.join(' · '));
  }
  if (sport === 'baseball') {
    const segs = [];
    const half = /^\s*top/i.test(str(game.detail)) ? 'T' : /^\s*bot/i.test(str(game.detail)) ? 'B' : '';
    const inning = num(game.period);
    if (half && inning) segs.push(`${half}${inning}`);
    const outs = num(s.outs);
    if (outs !== null) segs.push(`${outs} out`);
    const bases = [
      [s.onFirst, '1st'],
      [s.onSecond, '2nd'],
      [s.onThird, '3rd'],
    ];
    const on = bases.filter(([v]) => v === true).map(([, b]) => b);
    if (on.length) segs.push(on.join(', '));
    if (segs.length) out.push(segs.join(' · '));
  }
  return out;
}

// ------------------------------------------------------------------ parlays

/** The live readout for one leg: `47 yds`, `2 rec`, `TD ✓`, or `—`. */
function legReadout(leg, lg) {
  if (!lg || lg.state === 'pre' || lg.state === 'unsupported') return '—';
  if (leg.market === 'anytime_td') return lg.state === 'win' ? 'TD ✓' : 'no TD';
  const spec = LEG_STAT[leg.market];
  const stat = num(lg.stat);
  return spec && stat !== null ? `${stat} ${spec[2]}` : '—';
}

/** One game on a parlay: `DET@CAR` with its state dot, and the kick when pre. */
function parlayGameChip(meta, game, today, sheet) {
  const suspended = !!game && game.state === 'suspended';
  const state = !game || game.dead || suspended ? 'pre' : game.state;
  const name = `${str(meta.away).trim()}@${str(meta.home).trim()}`;
  const label = name === '@' ? str(meta.game) || 'game' : name;
  const chip = el('span', { cls: 'parlay-game', attrs: { title: str(meta.game) || null } }, [
    el('span', { cls: `parlay-dot parlay-dot-${state}`, attrs: { 'aria-label': state === 'in' ? 'live' : state === 'post' ? 'final' : suspended ? 'suspended' : 'not started' } }),
    el('span', { text: label }),
    state === 'pre' && !suspended && meta.kick_ct ? el('span', { cls: 'parlay-kick', text: kickText(meta, today) }) : null,
  ]);
  const title = game ? sheetTitle(game) : `${str(meta.away).trim()} @ ${str(meta.home).trim()}`;
  if (sheet) tappable(chip, () => sheet(title, meta.espn_event_id, meta.league));
  return chip;
}

/** One leg: label · found-game abbr · stat · pill, and its own cover bar (B17/B20). */
function legRow(leg, lg, gameFor) {
  const [label, tone] = STATE_PILL[lg && lg.state] || STATE_PILL.pre;
  const game = lg ? gameFor(lg.gameId) : null;
  const abbr = lg ? str(lg.gameAbbr).trim() : '';
  return el('div', { cls: 'ticket parlay-leg' }, [
    el('div', { cls: 'ticket-main' }, [
      el('div', { cls: 'ticket-label' }, [
        el('span', { text: str(leg.label) || str(leg.player) || 'leg' }),
        abbr ? el('span', { cls: 'parlay-abbr', text: abbr }) : null,
      ]),
      el('div', { cls: 'ticket-why', text: lg ? str(lg.why) : 'not graded yet' }),
    ]),
    el('div', { cls: 'ticket-side' }, [
      pill((lg && lg.label) || label, tone),
      el('div', { cls: 'parlay-stat', text: legReadout(leg, lg) }),
    ]),
    coverBarEl({ market: leg.market, league: game ? game.league : '' }, lg, game, legBar(leg, lg, game)),
  ]);
}

/**
 * A leg's bar. A pushed leg (B35) is out of the ticket: the whole bar, in the
 * muted tone — no red, no green. Every other leg draws as `coverBar` says.
 */
function legBar(leg, lg, game) {
  const b = coverBar({ market: leg.market, league: game ? game.league : '' }, lg, game);
  return lg && lg.state === 'push' ? { ...b, tone: 'muted', side: 'full', fill: 1 } : b;
}

/**
 * The parlay's own card (B17). Its legs are the picture; the footer row is
 * the ticket — pill and units figure, the figure lean-now adds up.
 */
function parlayCard(ticket, grade, flip, games, today, sheet) {
  const metas = parlayGames(ticket);
  const legs = arr(ticket.legs).filter((l) => l && typeof l === 'object');
  const legGrades = grade && Array.isArray(grade.legs) ? grade.legs : [];
  const liveOf = (meta) => (games ? games.get(String(meta.espn_event_id)) || null : null);
  const gameFor = (id) => {
    if (games && id) return games.get(String(id)) || null;
    // A one-game parlay has only one clock to drain with.
    return metas.length === 1 ? liveOf(metas[0]) : null;
  };

  const [plabel, ptone] = STATE_PILL[grade && grade.state] || STATE_PILL.pre;
  const u = ticketUnits(ticket, grade);
  // B35: wins only, over the legs still on the ticket — a pushed leg is in
  // neither number.
  const won = legGrades.filter((g) => g && g.state === 'win').length;
  const pushed = pushedLegs(grade);
  const stake = num(ticket.stake_u);
  const price = odds(ticket.price) || str(ticket.price).trim() || '—';
  const payout = num(ticket.payout_x);

  const head = el('div', { cls: 'game-head' }, [
    el('div', { cls: 'parlay-head' }, [
      el('div', { cls: 'game-title' }, [
        el('span', { cls: 'game-sport', attrs: { 'aria-hidden': 'true' }, text: '🎟️' }),
        el('span', { text: str(ticket.game) || str(ticket.label) || 'parlay' }),
      ]),
      el('div', { cls: 'parlay-right' }, [
        el('span', { cls: 'parlay-stake', text: `${stake === null ? '—' : `${stake}u`} @ ${price}` }),
        legs.length ? el('span', { cls: 'parlay-legs-chip', text: `${won}/${legs.length - pushed} legs ✓` }) : null,
      ]),
    ]),
    metas.length ? el('div', { cls: 'parlay-games' }, metas.map((m) => parlayGameChip(m, liveOf(m), today, sheet))) : null,
  ]);

  const rows = legs.length
    ? legs.map((leg, i) => legRow(leg, grade ? legGrades[i] || null : null, gameFor))
    : // Rule 9: an older snapshot's parlay with no legs is a label and an
      // honest "grading unsupported", never a throw.
      [
        el('div', { cls: 'ticket parlay-leg' }, [
          el('div', { cls: 'ticket-main' }, [
            el('div', { cls: 'ticket-label', text: str(ticket.label) || 'parlay' }),
            el('div', { cls: 'ticket-why', text: 'grading unsupported' }),
          ]),
          el('div', { cls: 'ticket-side' }, [pill(STATE_PILL.unsupported[0], STATE_PILL.unsupported[1])]),
        ]),
      ];

  const cls = str(ticket.class) || 'core';
  const foot = el('div', { cls: `ticket parlay-foot stripe-${cls}${flip}` }, [
    el('div', { cls: 'ticket-main' }, [
      el('div', { cls: 'ticket-label', text: legs.length ? str(ticket.label) || 'parlay' : 'parlay' }),
      el('div', { cls: 'ticket-why', text: payout === null ? '' : `pays ${payout}x` }),
    ]),
    el('div', { cls: 'ticket-side' }, [
      pill((grade && grade.label) || plabel, ptone),
      el('div', { cls: `ticket-units ticket-units-${u.tone}`, text: u.text }),
    ]),
  ]);

  // B35: the figure is withheld, and one muted line says why — under the legs.
  const repriced = pushed > 0 && u.text === '—' ? el('div', { cls: 'parlay-pushed', text: pushedLine(pushed) }) : null;

  return el('div', { cls: 'game game-parlay' }, [head, el('div', { cls: 'tickets' }, [...rows, repriced, foot])]);
}

/** Where a parlay sits on the board: any game in -> in play; all final -> decided. */
function parlayRank(ticket, games) {
  const states = parlayGames(ticket).map((m) => {
    const g = games ? games.get(String(m.espn_event_id)) : null;
    return !g ? 'pre' : g.dead ? 'post' : g.state;
  });
  if (states.includes('in')) return 0;
  if (states.length && states.every((s) => s === 'post')) return 2;
  return 1;
}

/** A parlay's kick for ordering: its next unstarted game, else its own kick_ct. */
function parlayKick(ticket, games) {
  const next = parlayGames(ticket)
    .filter((m) => {
      const g = games ? games.get(String(m.espn_event_id)) : null;
      return !g || g.state === 'pre';
    })
    .map((m) => kickKey(m.kick_ct))
    .filter((k) => Number.isFinite(k));
  return next.length ? Math.min(...next) : kickKey(ticket.kick_ct);
}

/**
 * Board order (B7): in-play first, then upcoming by kick, then decided.
 *
 * A postponed game sorts with the decided ones — nothing is going to happen to
 * it today, and it must not sit above a game that is actually on.
 *
 * Ties keep the snapshot's order, which is the Bet-Log's order: the sort is
 * done on `{card, i}` pairs rather than with a comparator that returns 0,
 * because Array#sort is only stable by specification, not by folklore, and the
 * log's order is the one thing here that came from a human.
 */
function cardRank(game) {
  if (!game) return 1; // no ESPN match yet — it is still an upcoming ticket
  if (game.dead) return 2;
  if (game.state === 'in') return 0;
  if (game.state === 'post') return 2;
  return 1;
}

function sortCards(cards) {
  return cards
    .map((card, i) => ({ card, i }))
    .sort((a, b) => {
      const ra = a.card.rank;
      const rb = b.card.rank;
      if (ra !== rb) return ra - rb;
      if (ra === 1) {
        const ka = a.card.kick;
        const kb = b.card.kick;
        if (ka !== kb) return ka - kb;
      }
      return a.i - b.i;
    })
    .map((x) => x.card);
}

// --------------------------------------------------------------- game sheet

/**
 * The board as last rendered, and the open sheet's repaint. The band
 * re-renders this tile on every tick, so an open sheet follows from the same
 * grades and the same summary the card shows (B55).
 */
let latest = { tickets: [], grades: null, games: null, summaries: null };
let repaintSheet = null;

const FEED_ROWS = 40;
const CHART = { w: 340, h: 110, px: 6, py: 10 };
const FIELD = { w: 340, h: 20, px: 6, yards: 100 };

const sheetTitle = (game) => `${game.away.abbr} @ ${game.home.abbr}`;

/**
 * Make a node a button to a finger, a keyboard and a screen reader. A role
 * rather than a <button>: this covers most of the card. The WSS card uses it too.
 */
export function tappable(node, open) {
  node.classList.add('bets-tap');
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  const go = (e) => {
    if (e && e.stopPropagation) e.stopPropagation();
    open();
  };
  node.addEventListener('click', go);
  node.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.preventDefault) e.preventDefault();
    go(e);
  });
}

/**
 * B39: what is riding on this game — `[{key, ticket, grade, leg, row}]`. A
 * parlay gives the legs the grader placed in this game; a one-game parlay's
 * legs can be in no other, kicked off or not. `row` takes the replay.
 */
function sheetItems(id, game) {
  const { tickets, grades } = latest;
  const out = [];
  for (const t of tickets) {
    const grade = grades ? grades.get(t.id) || null : null;
    if (t.market !== 'parlay') {
      if (String(t.espn_event_id) !== id) continue;
      out.push({ key: String(t.id), ticket: t, grade, leg: false, row: (vals) => ticketRow(t, grade, '', game, vals) });
      continue;
    }
    const metas = parlayGames(t);
    const only = metas.length === 1 && String(metas[0].espn_event_id) === id;
    arr(t.legs).forEach((leg, i) => {
      if (!leg || typeof leg !== 'object') return;
      const lg = (grade && arr(grade.legs)[i]) || null;
      if (!only && !(lg && lg.gameId === id)) return;
      out.push({ key: `${t.id}:${i}`, ticket: leg, grade: lg, leg: true, row: () => legRow(leg, lg, () => game) });
    });
  }
  return out;
}

/**
 * B59: the drive on a 100-yard strip, the offense always moving left to right:
 * the last 20 yards shaded, a tick where it began, the first-down marker, the
 * ball. Any of the three numbers missing, no strip.
 */
function fieldBar({ toGo, distance, from }) {
  if (![toGo, distance, from].every(Number.isFinite)) return null;
  const x = (left) => FIELD.px + ((FIELD.w - FIELD.px * 2) * (FIELD.yards - left)) / FIELD.yards;
  const mark = (cls, left, y1) => svgEl('line', { cls, attrs: { x1: x(left), x2: x(left), y1, y2: FIELD.h } });
  return svgEl('svg', { cls: 'gs-field', attrs: { viewBox: `0 0 ${FIELD.w} ${FIELD.h}`, 'aria-hidden': 'true' } }, [
    svgEl('rect', { cls: 'gs-field-red', attrs: { x: x(20), y: 0, width: x(0) - x(20), height: FIELD.h } }),
    mark('gs-field-from', from, FIELD.h / 2),
    mark('gs-field-first', Math.max(0, toGo - distance), 0),
    svgEl('circle', { cls: 'gs-field-ball', attrs: { cx: x(toGo), cy: FIELD.h / 2, r: 4 } }),
  ]);
}

/** B38: the score, the period and clock, and live football's drive. */
function sheetHead(game, league, summary) {
  const status = summary && summary.status;
  const suspended = game.state === 'suspended';
  const state = suspended ? 'pre' : (status && status.state) || game.state;
  let when = game.detail || game.clock || 'live';
  if (suspended) when = 'suspended';
  else if (state === 'post') when = 'Final';
  else if (status && /^(football|basketball|soccer)$/.test(sportOf(league))) {
    when = [periodLabel(league, status.period), status.clock].filter(Boolean).join(' ') || when;
  }
  const drive = summary && summary.drive;
  const newest = drive ? summary.plays[summary.plays.length - 1] : null;
  const ball = drive ? [drive.abbr ? `${drive.abbr} ball` : '', (newest && newest.down) || ''].filter(Boolean).join(' · ') : '';
  return el('div', { cls: 'gs-head' }, [
    el('div', { cls: 'gs-score', text: scoreLine(game) }),
    el('div', { cls: `game-status game-${state}`, text: when }),
    ball ? el('div', { cls: 'game-situation', text: ball }) : null,
    drive ? fieldBar(drive) : null,
    drive && drive.description ? el('div', { cls: 'game-lastplay', text: drive.description }) : null,
  ]);
}

/**
 * B42: every priced ticket's chance across the game on one 0–1 scale — the
 * selected one in its bar's tone with a dot per scoring play and its largest
 * swing tagged, the rest faint behind it.
 */
function chanceChart(items, chosen, series, points, game) {
  const lines = items.filter((it) => series.has(it.key));
  if (!lines.length || !points.length) return null;
  const at = (vals) => sparkGeometry(vals, CHART, null, false, SWEAT_SPAN);
  const kids = lines
    .filter((it) => it !== chosen)
    .map((it) => svgEl('path', { cls: 'gs-line gs-line-faint', attrs: { d: at(series.get(it.key)).d } }));

  const vals = series.get(chosen.key);
  if (vals) {
    const g = at(vals);
    const tone = coverBar(chosen.ticket, chosen.grade, game).tone;
    let big = null;
    points.forEach((_, j) => {
      const i = j + 1; // a play's entry; the result at the end (B51) is not one
      const s = swingAt(vals, i);
      if (s && (!big || Math.abs(s) > Math.abs(big.s))) big = { i, s };
    });
    // The two labels take opposite ends so neither sits on the other.
    const bigX = big ? g.xAt(big.i) : CHART.w;
    const right = bigX > CHART.w / 2;
    const even = g.yAt(vals[0]);
    // …and the break-even one takes the side of its line the chance is not on.
    const near = vals.slice(...(right ? [0, Math.ceil(vals.length / 3)] : [-Math.ceil(vals.length / 3)])).filter((v) => v !== null);
    const under = even < 16 || near.filter((v) => v > vals[0]).length > near.length / 2;
    kids.push(
      svgEl('line', { cls: 'gs-even', attrs: { x1: CHART.px, x2: CHART.w - CHART.px, y1: even, y2: even } }),
      svgEl('path', { cls: `gs-line gs-line-${tone}`, attrs: { d: g.d } }),
      ...points.map((p, i) =>
        p.scoring && vals[i + 1] !== null
          ? svgEl('circle', { cls: `gs-dot gs-dot-${tone}`, attrs: { cx: g.xAt(i + 1).toFixed(1), cy: g.yAt(vals[i + 1]).toFixed(1), r: 1.8 } })
          : null
      ),
      svgEl('text', {
        cls: 'gs-label',
        text: `break-even ${Math.round(vals[0] * 100)}%`,
        attrs: { x: right ? CHART.px : CHART.w - CHART.px, y: under ? even + 12 : even - 4, 'text-anchor': right ? 'start' : 'end' },
      })
    );
    if (big) {
      kids.push(
        svgEl('text', {
          cls: `gs-label gs-tag-${big.s > 0 ? 'good' : 'bad'}`,
          text: swingText(big.s),
          attrs: { x: bigX + (right ? -5 : 5), y: Math.max(12, g.yAt(vals[big.i]) - 6), 'text-anchor': right ? 'end' : 'start' },
        })
      );
    }
  }
  return svgEl('svg', { cls: 'gs-chart', attrs: { viewBox: `0 0 ${CHART.w} ${CHART.h}`, role: 'img', 'aria-label': 'win chance across the game' } }, kids);
}

/** B44, B45: what a play did to a ticket — `{emoji, cls, number}`. The card and the feed both draw this (B61). */
function playLook(play, swing, item, teams, sport) {
  const star = !!item && namesPlayer(play, item.ticket, item.leg);
  const big = play.scoring || play.turnover === true;
  const bold = play.scoring ? boldTone(swing) : big && item ? turnoverTone(play, item.ticket, teams) : null;
  const faint = bold ? null : star && (play.scoring || !big) ? 'good' : big || !item || item.leg ? null : faintTone(play, item.ticket, teams, sport);
  const cls = bold ? ` play-bold play-${bold}` : faint ? ` play-faint play-${faint}` : big ? ' play-bold' : '';
  return { emoji: `${star ? '⭐' : ''}${playEmoji(play, sport)}`, cls, number: !!bold && play.scoring };
}

/** B43: one play on the feed, its swing printed on a score that moved the ticket. */
function playRow(play, score, swing, item, teams, league) {
  const look = playLook(play, swing, item, teams, sportOf(league));
  return el('div', { cls: `play${look.cls}` }, [
    el('span', { cls: 'play-emoji', attrs: { 'aria-hidden': 'true' }, text: look.emoji }),
    el('span', { cls: 'play-clock', text: [periodLabel(league, play.period), play.clock].filter(Boolean).join(' ') }),
    el('span', { cls: 'play-text', text: play.text }),
    score ? el('span', { cls: 'play-score', text: score }) : null,
    look.number ? el('span', { cls: 'play-swing', text: swingText(swing) }) : null,
  ]);
}

/** A button of the feed's own: the two-way switch and Show more. */
function feedButton(text, onTap, pressed = null) {
  return el('button', {
    cls: 'gs-btn',
    text,
    attrs: { type: 'button', 'aria-pressed': pressed === null ? null : String(pressed) },
    on: { click: onTap },
  });
}

/** The sheet for one game: a panel builder that returns its teardown (B37). */
function gameSheet(id, league, fetchSummary) {
  const sport = sportOf(league);
  return (body) => {
    let summary = null;
    let failed = false;
    let closed = false;
    let seen = null; // the game's state at the last look
    let asked = 0; // when this sheet last fetched
    let selected = null; // a ticket's key; the first row until one is tapped
    let scores = false;
    let shown = FEED_ROWS;
    const gameNow = () => (latest.games && latest.games.get(id)) || null;
    const banded = () => (latest.summaries && latest.summaries.get(id)) || null;

    const change = (fn) => () => {
      fn();
      paint();
    };

    function feed(item, plays, swingOf) {
      const teams = summary.teams;
      let rows;
      if (sport === 'soccer' && !scores) {
        rows = summary.commentary.map((c) => () => playRow({ clock: c.clock, text: c.text, type: '' }, '', null, null, teams, league));
      } else {
        let was = '0–0';
        rows = [];
        for (const p of plays) {
          const now = p.home === null || p.away === null ? was : `${p.away}–${p.home}`;
          const score = now === was ? '' : now;
          was = now;
          if (inFeed(p, sport, scores)) rows.push(() => playRow(p, score, swingOf(p), item, teams, league));
        }
      }
      body.appendChild(
        el('div', { cls: 'gs-switch', attrs: { role: 'group', 'aria-label': 'which plays' } }, [
          feedButton('All', change(() => { scores = false; }), !scores),
          feedButton('Scores', change(() => { scores = true; }), scores),
        ])
      );
      if (!rows.length) body.appendChild(empty(scores ? 'No scores yet.' : 'No plays yet.'));
      body.appendChild(el('div', { cls: 'gs-feed' }, rows.reverse().slice(0, shown).map((row) => row())));
      if (rows.length > shown) body.appendChild(feedButton('Show more', change(() => { shown += FEED_ROWS; })));
    }

    function paint() {
      summary = banded() || summary;
      const top = body.scrollTop;
      clear(body);
      const game = gameNow();
      const items = sheetItems(id, game);
      const item = items.find((it) => it.key === selected) || items[0] || null;
      const started = !!game && game.state !== 'pre';
      const story = started ? gameStory(summary, sport) : null;
      const series = new Map();
      for (const it of items) {
        const vals = !story || it.leg || game.state === 'suspended' ? null : endOnResult(replay(it.ticket, game, story.points), summary.status, it.grade);
        if (vals) series.set(it.key, vals);
      }

      if (started) body.appendChild(sheetHead(game, league, summary));
      else body.appendChild(el('p', { cls: 'gs-note', text: game ? 'Not started' : 'feed unavailable' }));
      if (failed && !banded()) body.appendChild(el('p', { cls: 'gs-note', text: 'feed unavailable' }));

      body.appendChild(
        el('div', { cls: 'tickets gs-tickets' }, items.map((it) => {
          const row = it.row(series.get(it.key));
          tappable(row, change(() => { selected = it.key; }));
          row.setAttribute('aria-pressed', String(it === item));
          return row;
        }))
      );
      if (item) {
        const need = needLine(item.ticket, game, item.grade);
        const tempo = paceLine(item.ticket, game, gameProgress(game, league));
        if (need) body.appendChild(el('p', { cls: 'gs-need', text: need }));
        if (tempo) body.appendChild(el('p', { cls: 'gs-tempo', text: tempo }));
      }

      if (started && summary) {
        if (story) {
          const chart = chanceChart(items, item, series, story.points, game);
          if (chart) body.appendChild(chart);
          const vals = item ? series.get(item.key) : null;
          feed(item, story.plays, (p) => swingAt(vals, story.indexOf(p)));
        } else {
          // B46: baseball and hockey, until their summaries are read in season.
          for (const r of storyRows(summary)) {
            body.appendChild(
              el('div', { cls: 'tg-play' }, [
                el('span', { cls: 'tg-play-when', text: r.when }),
                r.team ? el('span', { cls: 'tg-play-team', text: r.team }) : null,
                el('span', { cls: 'tg-play-text', text: r.text }),
                r.score ? el('span', { cls: 'tg-play-score', text: r.score }) : null,
              ])
            );
          }
        }
      } else if (started && !failed) {
        body.appendChild(el('p', { cls: 'gs-note', text: 'Fetching the plays…' }));
      }
      body.scrollTop = top;
    }

    async function load() {
      asked = Date.now();
      try {
        const next = await fetchSummary(league, id);
        if (closed) return;
        summary = next;
        failed = false;
      } catch {
        if (closed) return;
        failed = true;
      }
      paint();
    }

    /**
     * On open and on every render: the band's summary, or one fetch where it
     * holds none (B55). At the final ESPN's summary can lag the scoreboard, so
     * it is asked again until it says `post`, at most every LIVE_MS (B65).
     */
    function follow() {
      const state = gameNow()?.state || seen;
      const due =
        state === 'post'
          ? seen !== 'post' || (summary?.status?.state !== 'post' && Date.now() - asked >= LIVE_MS)
          : seen === null && (state === 'in' || state === 'suspended');
      if (due && !banded()) load();
      seen = state;
      paint();
    }

    follow();
    repaintSheet = follow;
    return () => {
      closed = true;
      if (repaintSheet === follow) repaintSheet = null;
    };
  };
}

// --------------------------------------------------- the head and the board

/** Another tile's payload, off the snapshot. */
function laneOf(ctx, id) {
  const tile = ctx && ctx.snapshot && ctx.snapshot.tiles ? ctx.snapshot.tiles[id] : null;
  return tile && typeof tile === 'object' ? tile : null;
}

/** ⚠︎ with the reason in its tooltip. */
function warnMark(reason) {
  return el('span', { cls: 'wager-warn', text: '⚠︎', attrs: { title: reason || null, 'aria-label': reason || 'unavailable' } });
}

const liveDot = () => el('span', { cls: 'tg-dot', attrs: { 'aria-label': 'live now' }, text: '●' });
const inPlay = (g) => !!g && g.state === 'in' && !g.dead;

/** CW8, CW9: a section's label over its hairline. */
const secHead = (text) => el('h3', { cls: 'wager-sec readout', text });

/** CW5: `● 3 LIVE · 2:14 PM`, a game on the board and under a ticket counted once. */
function headReadout(slot, live, tickets, board) {
  if (!slot || !live) return;
  // The band's two error strings: every call failed, or only some did. One sick league is its chip's mark (CW9), not the head's.
  if (live.error === 'feed unavailable') {
    slot.appendChild(el('span', { cls: 'readout wager-down', text: 'FEED UNAVAILABLE' }));
    return;
  }
  const on = new Set();
  for (const league of board ? board.leagues : []) {
    for (const g of slateOf(board, league)?.games || []) if (inPlay(g)) on.add(String(g.id));
  }
  for (const t of tickets) {
    for (const x of t.market === 'parlay' ? parlayGames(t) : [t]) {
      if (live.games && inPlay(live.games.get(String(x.espn_event_id)))) on.add(String(x.espn_event_id));
    }
  }
  const text = [on.size ? `${on.size} LIVE` : '', live.fetched_at ? ctTime(live.fetched_at) : ''].filter(Boolean).join(' · ');
  if (text) slot.appendChild(el('span', { cls: 'readout wager-readout' }, [on.size ? liveDot() : null, el('span', { text }), live.error ? warnMark(live.error) : null]));
}

/** CW7: the way into the Ledger, or null with nothing there to open. */
function ledgerLink(tile, openPanel) {
  const data = tile && tile.data;
  if (!openPanel || !data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) return null;
  if (tile.status === 'error' || tile.status === 'empty') return null;
  return el('button', {
    cls: 'wager-ledger readout',
    text: 'LEDGER ›',
    attrs: { type: 'button' },
    on: {
      click: (e) => {
        e.stopPropagation();
        openPanel('The Ledger', ledgerSheet(data));
      },
    },
  });
}

/**
 * CW9: one league with games today. A league that answered with none is null;
 * one whose call failed keeps its chip and its last slate, flagged — a dead
 * feed never looks like an off day.
 */
function leagueChip(board, league) {
  const slate = slateOf(board, league);
  if (!slate || (slate.ok && !slate.games.length)) return null;
  const n = slate.games.length;
  return el(
    'button',
    {
      cls: 'wager-chip',
      attrs: { type: 'button' },
      on: {
        click: (e) => {
          e.stopPropagation();
          openLeague(board, league);
        },
      },
    },
    [
      slate.games.some(inPlay) ? liveDot() : null,
      league.emoji ? el('span', { attrs: { 'aria-hidden': 'true' }, text: league.emoji }) : null,
      el('span', { text: league.label }),
      n ? el('span', { cls: 'wager-count', text: `· ${n}` }) : null,
      slate.ok ? null : warnMark(`${league.label} feed unavailable`),
    ]
  );
}

/** CW9, CW10, CW12: the label, the chips or the one line in their place, the strip. */
function drawBoard(root, board, tile) {
  root.appendChild(secHead('THE BOARD'));
  if (!board) {
    root.appendChild(el('p', { cls: 'empty' }, ['Board unavailable ', warnMark(tile && tile.error ? String(tile.error) : '')]));
    return;
  }
  const chips = board.leagues.map((league) => leagueChip(board, league)).filter(Boolean);
  if (chips.length) root.appendChild(el('div', { cls: 'wager-chips' }, chips));
  else if (!board.leagues.length) root.appendChild(empty('No leagues on the board.'));
  else root.appendChild(empty(board.leagues.some((league) => !slateOf(board, league)) ? 'awaiting feed' : 'No games today.'));
  const strip = dayStrip(board, null, (day) => openSlate(board, day));
  if (strip) root.appendChild(strip);
}

// ----------------------------------------------------------------- the days

/**
 * WD3–WD8: a row per day the engine sent, an open one over its own cards.
 * `cards` come sorted, so each day keeps B7's order. A ticket whose day has no
 * row goes with the first: a ticket is never dropped (WD6).
 */
function dayRows(days, cards, today, drawCard) {
  const homeOf = (card) => days.find((d) => d.date === (card.parlay || card.sample).day) || days[0];
  const rows = days.map((day) => {
    const tap = (e) => {
      e.stopPropagation();
      dayOpen.set(day.date, !isOpen(day));
      paint(false);
    };
    return {
      day,
      cards: cards.filter((card) => homeOf(card) === day),
      button: el('button', { cls: 'bets-day', attrs: { type: 'button' }, on: { click: tap } }),
      games: el('div', { cls: 'games' }),
    };
  });
  // WD4: a day is as its last tap left it; untouched, the first is open and the rest folded.
  const isOpen = (day) => (dayOpen.has(day.date) ? dayOpen.get(day.date) : day === days[0]);

  function paint(pulse) {
    for (const { day, cards: own, button, games } of rows) {
      const open = isOpen(day);
      const label = str(day.label);
      button.setAttribute('aria-expanded', String(open));
      clear(button);
      button.appendChild(el('span', { cls: 'bets-day-chevron', attrs: { 'aria-hidden': 'true' }, text: '›' }));
      // Rank 0 is in play, for a game and for a parlay (B7).
      if (!open && own.some((card) => card.rank === 0)) button.appendChild(liveDot());
      button.appendChild(el('span', { cls: 'bets-day-label readout', text: day.date === today ? `TODAY · ${label}` : label }));
      button.appendChild(el('span', { cls: 'bets-day-sum', text: `${str(day.n)} ${day.n === 1 ? 'bet' : 'bets'} · ${units(day.stake_u)}` }));
      clear(games);
      if (open) for (const card of own) games.appendChild(drawCard(card, pulse));
    }
  }
  paint(true);
  return el('div', { cls: 'bets-days' }, rows.flatMap((row) => [row.button, row.games]));
}

// --------------------------------------------------------------------- tile

export function render(el_, tile, ctx) {
  // Whatever the last render started, it ends here — one clock, ever.
  stopStamp();

  const data = (tile && tile.data) || {};
  const tickets = arr(data.tickets).filter((t) => t && typeof t === 'object');
  const grades = (ctx && ctx.live && ctx.live.grades) || null;
  const games = (ctx && ctx.live && ctx.live.games) || null;
  const summaries = (ctx && ctx.live && ctx.live.summaries) || null;
  latest = { tickets, grades, games, summaries };

  // B36: with no panel to open, nothing on the board is a button.
  const actions = (ctx && ctx.actions) || {};
  const fetchSummary = typeof actions.fetchSummary === 'function' ? actions.fetchSummary : realFetchSummary;
  const sheet =
    typeof actions.openPanel === 'function'
      ? (title, id, league) => actions.openPanel(title, gameSheet(String(id), str(league), fetchSummary))
      : null;

  const boardTile = laneOf(ctx, 'today_games');
  const slates = readBoard(boardTile, ctx);
  // CW12: with no tickets tile and no board there is nothing to lay out.
  if (tile && tile.status === 'error' && !slates) {
    genericCard(el_, tile);
    return stopStamp;
  }
  headReadout(ctx && ctx.readout, ctx && ctx.live, tickets, slates);

  const today = ctToday();
  // H2-33: tickets that failed are not an empty book, so no cell sums them to zero.
  const failed = !!tile && tile.status === 'error' && !tickets.length;
  const days = failed ? null : readDays(data, tickets);
  el_.appendChild(headerStats(data, tickets, failed ? null : grades, games, days, today));
  const pulse = pulseStamp(ctx && ctx.live);
  if (pulse) el_.appendChild(pulse);
  const link = ledgerLink(laneOf(ctx, 'bets_ledger'), actions.openPanel);
  const form = formLine(data.form) || (link && el('div', { cls: 'bets-form' }));
  if (link) form.appendChild(link);
  if (form) el_.appendChild(form);
  // B10: under the form strip. Absent on an older engine's snapshot, and
  // absent when there is no settled row to report.
  const lastCard = data.form && typeof data.form === 'object' ? lastCardLine(data.form.last_card) : null;
  if (lastCard) el_.appendChild(lastCard);

  // B30: one sample per grade pass, before anything is drawn from it.
  recordSweat(tickets, games, grades, ctx && ctx.live ? ctx.live.fetched_at : null);
  lookAt(games, summaries);
  if (repaintSheet) repaintSheet();

  el_.appendChild(secHead('OPEN TICKETS'));
  if (!tickets.length) {
    el_.appendChild(empty(failed ? 'Tickets unavailable' : 'No open tickets.'));
    rememberStates(tickets, grades);
    drawBoard(el_, slates, boardTile);
    return stopStamp;
  }

  // One card per game, tickets grouped under it. Grouped by espn_event_id and
  // never by team name — ESPN abbreviations drift (OLM, BES, LEVS).
  // A parlay is its own card, never merged into a game card (B17) — its
  // espn_event_id is games[0]'s and means nothing on its own.
  const byGame = new Map();
  const parlays = [];
  for (const t of tickets) {
    if (t.market === 'parlay') {
      parlays.push({ parlay: t, rank: parlayRank(t, games), kick: parlayKick(t, games) });
      continue;
    }
    const key = String(t.espn_event_id ?? `no-event:${t.id}`);
    if (!byGame.has(key)) byGame.set(key, { key, sample: t, game: null, tickets: [] });
    byGame.get(key).tickets.push(t);
  }
  for (const card of byGame.values()) {
    card.game = games ? games.get(card.key) || null : null;
    card.rank = cardRank(card.game);
    card.kick = kickKey(card.sample.kick_ct);
  }

  // `pulse` is false when a tap opened the day: a glow is news from the band,
  // never the sight of a card (WD7). The play still counts as glowed.
  const drawCard = (card, pulse) => {
    if (card.parlay) {
      const t = card.parlay;
      const grade = grades ? grades.get(t.id) : null;
      return parlayCard(t, grade, grade ? flipClass(String(t.id), grade.state) : '', games, today, sheet);
    }
    const live = !!card.game && card.game.state === 'in';
    const summary = (live && summaries && summaries.get(card.key)) || null;
    const story = gameStory(summary, sportOf(card.sample.league));
    const series = card.tickets.map((t) => (story ? replay(t, card.game, story.points) : null));
    const node = el('div', { cls: 'game' }, [
      gameHeader(card.sample, card.game, today, story ? cardPlay(story, card.sample, series[0], summary.teams, card.sample.league) : null),
      el(
        'div',
        { cls: 'tickets' },
        // Snapshot order within a card — the Bet-Log's order (B7).
        card.tickets.map((t, i) => {
          const grade = grades ? grades.get(t.id) : null;
          const flip = grade ? flipClass(String(t.id), grade.state) : '';
          const glow = liveLean(t, grade, card.game) ? flashClass(t, series[i]) : '';
          return ticketRow(t, grade, pulse ? flip || glow : '', card.game, series[i]);
        })
      ),
    ]);
    const title = card.game ? sheetTitle(card.game) : str(card.sample.game) || 'game';
    if (sheet) tappable(node, () => sheet(title, card.key, card.sample.league));
    return node;
  };
  const cards = sortCards([...byGame.values(), ...parlays]);
  el_.appendChild(days ? dayRows(days, cards, today, drawCard) : el('div', { cls: 'games' }, cards.map((card) => drawCard(card, true))));

  rememberStates(tickets, grades);

  // The feed's time is in the head (CW5).
  el_.appendChild(el('p', { cls: 'tile-foot', text: 'This is a lean, not a settlement.' }));

  if (ctx && ctx.live && ctx.live.error) {
    el_.appendChild(el('p', { cls: 'tile-foot warn-text', text: 'feed unavailable — showing last known' }));
  }

  drawBoard(el_, slates, boardTile);

  // The shell calls this before the next render (and the top of render does
  // the same), so the stamp's interval never outlives its node.
  return stopStamp;
}
