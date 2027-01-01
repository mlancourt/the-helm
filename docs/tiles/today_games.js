/**
 * today_games — the board's renderer. No card of its own since 2026-12-27
 * (Central-Wagering-Spec CW1): `bets_live` draws this payload, and this module
 * gives it the slate sheets, the day strip and the row they are made of.
 *
 * Matt's ruling, in his words: the local-team scoreboard told him things he
 * already knew. What he wanted instead was the day's slate per league, with
 * kick times, live scores, and — the part no scoreboard app gets right for one
 * particular person — whether HE can actually watch it.
 *
 * THE DIVISION OF LABOUR. The engine publishes only the league list, the watch
 * map, and the Central dates (G5, CW11); it never fetches a schedule. Today's
 * games, and every score on them, come from ESPN on the LIVE band's clock,
 * shared with the tickets. So this module reads the payload for WHICH leagues
 * and `ctx.live.today` for WHAT is on.
 *
 * HOW TO WATCH (G4) is the only judgement in here, and it is three-way:
 *   ✓ <service>            the broadcast name is in `watch_map` — he has it
 *   <raw name>             not in the map, printed verbatim and unmarked,
 *                          because a hand-kept map missing an entry is not
 *                          the same as him not having the channel
 *   regional — not yours   a Home/Away market feed for a team that is not in
 *                          `local_teams[slug]` — another city's RSN, which
 *                          will black out
 * Mapped wins over regional on purpose: the map is how the vault says "this
 * particular RSN IS mine" (Brewers.TV), and that statement must outrank the
 * geography.
 *
 * ANY DAY (CW10, 2026-12-27; it was one line to tomorrow). The strip is TODAY
 * and the six days the engine sends in `days_ahead`. A tap opens ONE combined
 * sheet for that day with the strip pinned at its top. TODAY is the band's own
 * slate and fetches nothing. A future day is fetched on the tap, once per
 * league per opening of the sheet, and that is all: no count on a day, because
 * a count means fetching every league on every board load; no timer; nothing
 * registered with `live/band.js`. The call goes through `live/espn.js`, which
 * keys by league AND date, and `ctx.actions.fetchScoreboard` overrides it so
 * `?mock=1` reaches no origin at all.
 *
 * RULE 7: every date in the payload is a Central calendar string. `date_ct` is
 * rendered from its parts by `prettyDate`, a day's `day` and `label` are
 * printed as sent, and `date` becomes ESPN's `dates=` by string ops in
 * espn.js. None is ever handed to `new Date()` and no day is computed here:
 * the engine already worked them out in Central, which is the only place that
 * knows when Central's day rolls over. Kick times are a different kind of
 * time: `startDate` is a real UTC instant off `event.date`, so it goes through
 * `ctTime`, which parses it and formats it in Central.
 *
 * THE BOARD (v1.2, 2026-10-06, spec O1–O9). Under each game, one row of three
 * chips — spread · total · moneyline — off the odds object ESPN already sends
 * in the SAME scoreboard call (DraftKings; one book across all eight leagues,
 * so the numbers compare). No new origin, no key, no extra request: the
 * normalizer in live/espn.js carries it as `game.odds` and this module prints
 * it. A final adds what the game did to the number (`covered` / `Over` /
 * `push`); a moved spread or total says where it opened (`was -8.5`). No odds
 * → no row, exactly as with the watch chips. Prices are strings and stay
 * strings; the only number parsed here is a LINE, and only to say which side
 * of it the final landed on. The Bookie grades tickets; this is the slate.
 *
 * THE TICKET MARK (v1.3, 2026-10-06, spec T1–T3). A 🎟️ before the matchup on
 * any game the Bookie holds a ticket on — read off the SNAPSHOT's `bets_live`
 * tickets (singles by `espn_event_id`, parlays by each `games[].espn_event_id`),
 * never off the band's grades: the mark says "you have action here", not how
 * it is going, and it costs no fetch. One glyph however many tickets; the
 * labels ride the tooltip.
 *
 * THE FOLD (v1.3, spec S1–S6). Tap a row and it opens IN PLACE under itself —
 * not a second panel, because the shared panel replaces its body and losing
 * the league sheet to read one game is worse than a taller row. Inside, each
 * block only when there is something to put in it: ⚾ the line score (off the
 * game's own `linescores` — no fetch; MLB summaries carry no scoring plays at
 * all, verified 10/6), 🏈 the scoring plays, ⚽ goals and cards (ESPN's
 * `keyEvents`, filtered — substitutions and kick-offs are not a story), then
 * the board as it opened and as it stands. The one fetch is the summary, and
 * only for a game that is in|post and not baseball: a pre-game summary has
 * nothing in it. Goes through `ctx.actions.fetchSummary` so `?mock=1` reaches
 * no origin. The sheet is built once when opened (the shell's panel is static
 * behind the ticking board), so a fold's plays are as of the tap.
 *
 * RULE 10: every team name, status string, broadcast name, price and play is
 * ESPN's text and lands via textContent. There are no links: broadcast names
 * are channel names, not URLs, and inventing one would be guessing.
 */

import { el, empty, clear } from '../lib/dom.js';
import { ctTime, prettyDate } from '../lib/fmt.js';
import { compactCtDate, onCtDate, fetchScoreboard as realFetchScoreboard, fetchSummary as realFetchSummary } from '../live/espn.js';
import { boardFilter, ticketedGames } from '../live/board-filter.js';

/** A plain object, or {} — the payload is untrusted in shape as well as text. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

const str = (v) => (v === null || v === undefined ? '' : String(v));

/**
 * The leagues, in payload order. A league with no slug is dropped — there is
 * nothing to fetch for it and nothing to title it with.
 */
function leaguesOf(data) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(data.leagues) ? data.leagues : []) {
    const l = obj(raw);
    const slug = str(l.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({
      slug,
      // Label falls back to the tail of the slug rather than to blank, so a
      // league the vault adds tomorrow gets a readable button with no deploy.
      label: str(l.label) || slug.split('/').pop().toUpperCase(),
      emoji: str(l.emoji),
      // v1.4 (C2): carried, never read here — boardFilter() owns its meaning.
      filter: l.filter,
    });
  }
  return out;
}

/** `${emoji} ${label}`, or just the label when the payload sent no emoji. */
function leagueTitle(league) {
  return league.emoji ? `${league.emoji} ${league.label}` : league.label;
}

// ------------------------------------------------------------------ watching

/**
 * One game's watch chips: `[{text, kind}]`, deduped, national first (the order
 * espn.js already put the broadcasts in).
 *
 * `kind` is only a class name — `mapped`, `regional`, or `raw`.
 */
export function watchChips(game, watchMap, localTeams, slug) {
  const map = obj(watchMap);
  const locals = new Set(
    (Array.isArray(obj(localTeams)[slug]) ? obj(localTeams)[slug] : []).map((t) => str(t).toUpperCase())
  );

  const out = [];
  const seen = new Set();
  const push = (text, kind) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    out.push({ text, kind });
  };

  for (const raw of Array.isArray(game?.broadcasts) ? game.broadcasts : []) {
    const name = str(obj(raw).name).trim();
    if (!name) continue;

    // The vault's map wins first — including for an RSN it has claimed.
    const mapped = str(map[name]).trim();
    if (mapped) {
      push(`✓ ${mapped}`, 'mapped');
      continue;
    }

    // A market-specific feed for somebody else's team will black out here.
    const market = str(obj(raw).market);
    if (market === 'Home' || market === 'Away') {
      const side = market === 'Home' ? obj(game.home) : obj(game.away);
      if (!locals.has(str(side.abbr).toUpperCase())) {
        push('regional — not yours', 'regional');
        continue;
      }
    }

    push(name, 'raw');
  }

  return out;
}

// --------------------------------------------------------------------- odds

/**
 * The one number this module parses: a line like "-9.5", "+1.5", "47.5" or
 * "2.5" -> a finite number, or null for anything else ("EVEN", "", "PK").
 * Prices are never parsed — they are printed as ESPN wrote them.
 */
function lineNum(v) {
  const s = str(v).trim().replace(/^[ou](?=[\d.+-])/i, '').replace('−', '-');
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** "DAL -9.5 -110" — abbr, line, price; each part only when present. */
function join(...parts) {
  return parts.filter((p) => p !== null && p !== undefined && String(p) !== '').join(' ');
}

/**
 * One game's odds chips: `[{text, kind}]` — spread, total, moneyline, in that
 * order (Today's Games spec O3). `kind` is a class name only.
 *
 * PRE: the current line. IN: the same line — ESPN carries DraftKings's
 * pre-game board, not a live one, and the tile does not pretend otherwise.
 * POST (O4): the line plus what happened to it — `· HRN covered`, `· Over`,
 * `· push` — from the final score against the closing line. That is the one
 * piece of arithmetic in this module, and it is arithmetic on two facts the
 * row already shows, not a grade: the Bookie settles tickets, this says
 * which side of a number the game landed on.
 *
 * MOVEMENT (O5): when the book opened at a different spread or total, the
 * chip says `· was -8.5`. The moneyline gets no movement note — a price moves
 * every hour and the noise would drown the signal.
 *
 * A game with no odds returns [] and the row draws nothing (O6). A dead game
 * (postponed, cancelled) returns [] too — there is no number to land on.
 */
export function oddsChips(game) {
  const odds = obj(game?.odds);
  if (!game || game.dead || !Object.keys(odds).length) return [];

  const home = obj(game.home);
  const away = obj(game.away);
  const ha = str(home.abbr) || str(home.short) || 'H';
  const aa = str(away.abbr) || str(away.short) || 'A';
  const final = game.state === 'post' && game.completed !== false;
  const hs = Number(home.score) || 0;
  const as = Number(away.score) || 0;

  const out = [];

  // -- spread: the favourite's side (negative line); home when neither is. --
  const sp = obj(odds.spread);
  const spHome = obj(sp.home);
  const spAway = obj(sp.away);
  const hLine = lineNum(spHome.line);
  const aLine = lineNum(spAway.line);
  let spreadText = '';
  if (hLine !== null || aLine !== null) {
    const favHome = aLine === null || (hLine !== null && hLine <= aLine);
    const fav = favHome ? spHome : spAway;
    spreadText = join(favHome ? ha : aa, str(fav.line), str(fav.price));
    const openLeg = obj(obj(obj(odds.open).spread)[favHome ? 'home' : 'away']);
    const openLine = lineNum(openLeg.line);
    const curLine = favHome ? hLine : aLine;
    if (final && hLine !== null) {
      // Home covers when its margin beats its own line: margin + line > 0.
      const edge = hs - as + hLine;
      spreadText += edge === 0 ? ' · push' : ` · ${edge > 0 ? ha : aa} covered`;
    } else if (final && aLine !== null) {
      const edge = as - hs + aLine;
      spreadText += edge === 0 ? ' · push' : ` · ${edge > 0 ? aa : ha} covered`;
    } else if (openLine !== null && curLine !== null && openLine !== curLine) {
      spreadText += ` · was ${str(openLeg.line)}`;
    }
  } else if (str(odds.details)) {
    // An older payload: ESPN's own one-liner ("DAL -9.5"), verbatim.
    spreadText = str(odds.details);
  }
  if (spreadText) out.push({ text: spreadText, kind: 'spread' });

  // -- total ---------------------------------------------------------------
  const tot = obj(odds.total);
  const tLine = str(tot.line);
  if (tLine) {
    const prices = str(tot.over) && str(tot.under) ? `${str(tot.over)}/${str(tot.under)}` : str(tot.over) || str(tot.under);
    let totalText = join(`O/U ${tLine}`, prices);
    const n = lineNum(tLine);
    const openN = lineNum(obj(obj(odds.open).total).line);
    if (final && n !== null) {
      const sum = hs + as;
      totalText += sum === n ? ' · push' : ` · ${sum > n ? 'Over' : 'Under'}`;
    } else if (openN !== null && n !== null && openN !== n) {
      totalText += ` · was ${str(obj(obj(odds.open).total).line)}`;
    }
    out.push({ text: totalText, kind: 'total' });
  }

  // -- moneyline: away first, the way the matchup reads; Draw in the middle
  //    when the book offers one (soccer). --------------------------------------
  const ml = obj(odds.moneyline);
  const legs = [];
  if (str(ml.away)) legs.push(`${aa} ${str(ml.away)}`);
  if (str(ml.draw)) legs.push(`Draw ${str(ml.draw)}`);
  if (str(ml.home)) legs.push(`${ha} ${str(ml.home)}`);
  if (legs.length) out.push({ text: legs.join(' · '), kind: 'ml' });

  return out;
}

// ------------------------------------------------------------------ tickets

// `ticketedGames` moved to live/board-filter.js in v1.4 (C5) so the band and
// this tile share one definition; re-exported here for the harness.
export { ticketedGames };

// -------------------------------------------------------------------- story

/** `[{clock, team, text, score}]` off a football-style `scoringPlays[]`. */
function scoringRows(plays) {
  const out = [];
  for (const raw of Array.isArray(plays) ? plays : []) {
    const p = obj(raw);
    const text = str(p.text).trim();
    if (!text) continue;
    const period = Number(obj(p.period).number) || 0;
    const clock = str(obj(p.clock).displayValue);
    const when = [period ? `Q${period}` : '', clock].filter(Boolean).join(' ');
    const a = Number(p.awayScore);
    const h = Number(p.homeScore);
    out.push({
      when,
      team: str(obj(p.team).abbreviation),
      text,
      score: Number.isFinite(a) && Number.isFinite(h) ? `${a}–${h}` : '',
    });
  }
  return out;
}

/**
 * Goals and cards off a soccer `keyEvents[]` — the events that change the
 * match, nothing else. Verified 10/6 on a finished EPL summary: `type.text`
 * is "Goal" / "Own Goal" / "Penalty - Scored" / "Yellow Card" / "Red Card" /
 * "Substitution" / "Kickoff" / "Halftime" …; `clock.displayValue` is "45'+3'";
 * the scorer is `participants[0].athlete.displayName`; `team.displayName`.
 */
function keyEventRows(events) {
  const out = [];
  for (const raw of Array.isArray(events) ? events : []) {
    const e = obj(raw);
    const type = str(obj(e.type).text);
    if (!/goal|card|penalty/i.test(type)) continue;
    const glyph = /red|second yellow/i.test(type) ? '🟥' : /yellow/i.test(type) ? '🟨' : /miss|saved/i.test(type) ? '❌' : '⚽';
    const who = str(obj(obj(Array.isArray(e.participants) ? e.participants[0] : null).athlete).displayName);
    const team = str(obj(e.team).displayName);
    out.push({
      when: str(obj(e.clock).displayValue),
      team: '',
      text: [glyph, type, who ? `· ${who}` : '', team ? `(${team})` : ''].filter(Boolean).join(' '),
      score: '',
    });
  }
  return out;
}

/**
 * The story of a game as rows, from whatever ESPN told: scoring plays first
 * (football), else goals and cards (soccer), else nothing. Exported for the
 * harness. Pure.
 */
export function storyRows(summary) {
  const s = obj(summary);
  const plays = scoringRows(s.scoringPlays);
  if (plays.length) return plays;
  return keyEventRows(s.keyEvents);
}

/**
 * The line score, when the game carries one: `{innings:[…], away:{abbr,
 * runs:[…], total}, home:{…}}`, or null for a game with no per-period
 * numbers (every pre-game and all of soccer — espn.js leaves those []).
 * Baseball's whole story is in here, so ⚾ never fetches a summary; since
 * v1.4 so is basketball's (🏀, C9), with OT columns and a `T` total.
 */
export function lineScore(game) {
  const a = obj(obj(game).away);
  const h = obj(obj(game).home);
  const ar = Array.isArray(a.linescores) ? a.linescores.map((v) => Number(v) || 0) : [];
  const hr = Array.isArray(h.linescores) ? h.linescores.map((v) => Number(v) || 0) : [];
  const n = Math.max(ar.length, hr.length);
  if (!n) return null;
  const pad = (arr) => arr.concat(Array(n - arr.length).fill(null));
  // 🏀 (v1.4, C9): periods past regulation are overtimes — college plays two
  // halves, the NBA four quarters — and the total column is T, not R.
  const league = str(obj(game).league);
  const hoops = /basketball/i.test(league);
  const reg = /college/i.test(league) ? 2 : 4;
  const label = (i) => {
    if (!hoops || i < reg) return String(i + 1);
    const ot = i - reg + 1;
    return ot === 1 ? 'OT' : `${ot}OT`;
  };
  return {
    innings: Array.from({ length: n }, (_, i) => label(i)),
    totalHead: hoops ? 'T' : 'R',
    away: { abbr: str(a.abbr) || 'A', runs: pad(ar), total: Number(a.score) || 0 },
    home: { abbr: str(h.abbr) || 'H', runs: pad(hr), total: Number(h.score) || 0 },
  };
}

/**
 * The board as it opened and as it stands — `[{market, open, now}]`, rows only
 * for markets ESPN sent. Exported for the harness. Pure.
 */
export function boardRows(game) {
  const odds = obj(obj(game).odds);
  if (!Object.keys(odds).length) return [];
  const home = obj(obj(game).home);
  const away = obj(obj(game).away);
  const ha = str(home.abbr) || 'H';
  const aa = str(away.abbr) || 'A';
  const open = obj(odds.open);
  const leg = (l) => join(str(obj(l).line), str(obj(l).price));
  const out = [];
  const sp = obj(odds.spread);
  const spo = obj(open.spread);
  if (str(obj(sp.home).line) || str(obj(sp.away).line)) {
    out.push({ market: `Spread ${ha}`, open: leg(spo.home), now: leg(sp.home) });
    out.push({ market: `Spread ${aa}`, open: leg(spo.away), now: leg(sp.away) });
  }
  const tot = obj(odds.total);
  const toto = obj(open.total);
  if (str(tot.line)) {
    const t = (x) => (str(x.line) ? join(str(x.line), str(x.over) && str(x.under) ? `${str(x.over)}/${str(x.under)}` : '') : '');
    out.push({ market: 'Total', open: t(toto), now: t(tot) });
  }
  const ml = obj(odds.moneyline);
  const mlo = obj(open.moneyline);
  const mlLine = (m) => [str(m.away) ? `${aa} ${str(m.away)}` : '', str(m.draw) ? `Draw ${str(m.draw)}` : '', str(m.home) ? `${ha} ${str(m.home)}` : ''].filter(Boolean).join(' · ');
  if (mlLine(ml)) out.push({ market: 'Moneyline', open: mlLine(mlo), now: mlLine(ml) });
  return out;
}

// -------------------------------------------------------------------- slate

/**
 * Kick order. Compared, never rendered, so parsing is fine: `startDate` is a
 * UTC instant off `event.date` and carries a Z. A game with no usable stamp
 * sinks to the bottom rather than jumping to 1970.
 */
function kickRank(game) {
  const t = Date.parse(game?.startDate);
  return Number.isFinite(t) ? t : Infinity;
}

function sortByKick(games) {
  return [...(Array.isArray(games) ? games : [])].sort((a, b) => kickRank(a) - kickRank(b));
}

/**
 * "Brewers @ Pirates" — shortDisplayNames, per the spec. A ranked side wears
 * ESPN's number (v1.4, C6): `#9 Virginia @ #3 Duke`. espn.js only carries a
 * rank of 1–25, so an unranked side — and every NFL/MLB row — reads as before.
 */
function matchupText(game) {
  const side = (s) => {
    const name = str(obj(s).short) || str(obj(s).abbr) || '—';
    const r = obj(s).rank;
    return Number.isInteger(r) && r >= 1 && r <= 25 ? `#${r} ${name}` : name;
  };
  return `${side(game.away)} @ ${side(game.home)}`;
}

/** "MIL 3 – 2 PIT", away-first, the way the matchup reads. */
function scoreText(game) {
  const a = obj(game.away);
  const h = obj(game.home);
  const aa = str(a.abbr) || str(a.short) || 'A';
  const ha = str(h.abbr) || str(h.short) || 'H';
  return `${aa} ${Number(a.score) || 0} – ${Number(h.score) || 0} ${ha}`;
}

/**
 * The right-hand side of a row: {text, tone}.
 *
 * A postponed or cancelled game is not "pre" — nothing is coming — so it says
 * what ESPN said rather than printing a kick time for a game that will not
 * happen.
 */
function statusOf(game) {
  if (game.dead) return { text: str(game.shortDetail) || str(game.detail) || 'postponed', tone: 'dead' };
  if (game.state === 'in') {
    const clock = str(game.shortDetail) || str(game.detail) || str(game.clock) || 'live';
    return { text: `${scoreText(game)}  ·  ${clock}`, tone: 'in' };
  }
  if (game.state === 'suspended') return { text: `${scoreText(game)}  ·  suspended`, tone: 'pre' };
  if (game.state === 'post') return { text: `Final  ·  ${scoreText(game)}`, tone: 'post' };
  // pre: the kick, in Central. '' rather than a guess when the stamp is junk.
  return { text: ctTime(game.startDate) || 'time TBD', tone: 'pre' };
}

/**
 * One game. The ONLY row shape the board has — every sheet, on every day, is
 * the same rows, and a second builder would be a second set of rules to keep
 * in step.
 *
 * A game with NO broadcasts renders no chips and no chip row at all. It used
 * to say "no listing", which was wrong even for today and is actively noisy
 * for a day ahead: ESPN populates broadcasts close to kick, so most of that
 * slate has none yet, and forty rows each announcing that ESPN has not decided
 * is forty rows of nothing. Absence is not news — the same standing ruling
 * that keeps `purser_due` silent on an empty stack.
 */
function gameRow(game, data, slug, aux = {}) {
  const status = statusOf(game);
  const chips = watchChips(game, data.watch_map, data.local_teams, slug);
  const odds = oddsChips(game);
  const labels = aux.tickets instanceof Map ? aux.tickets.get(str(obj(game).id)) : null;

  const row = el('div', { cls: `tg-game tg-game-${status.tone}` }, [
    el('div', { cls: 'tg-game-main' }, [
      el('div', { cls: 'tg-matchup' }, [
        // T2: one glyph however many tickets; the labels ride the tooltip.
        labels && labels.length
          ? el('span', { cls: 'tg-ticket', attrs: { title: labels.join(' · '), 'aria-label': 'ticket on this game' }, text: '🎟️' })
          : null,
        el('span', { text: matchupText(game) }),
      ]),
      chips.length
        ? el(
            'div',
            { cls: 'tg-watch' },
            chips.map((c) => el('span', { cls: `tg-chip tg-chip-${c.kind}`, text: c.text }))
          )
        : null,
      // The board (O3). Same rule as the watch row: no odds, no row.
      odds.length
        ? el(
            'div',
            { cls: 'tg-odds' },
            odds.map((c) => el('span', { cls: `tg-odd tg-odd-${c.kind}`, text: c.text }))
          )
        : null,
    ]),
    el('div', { cls: 'tg-side' }, [el('span', { cls: `tg-status tg-status-${status.tone}`, text: status.text })]),
  ]);

  // S1: the row is the control; the fold lives in a wrapper under it so the
  // row's flex layout is untouched and the fold spans the full width.
  const wrap = el('div', { cls: 'tg-item' }, [row]);
  row.setAttribute('role', 'button');
  row.setAttribute('tabindex', '0');
  row.setAttribute('aria-expanded', 'false');
  let fold = null;
  let cancel = null;
  const toggle = (e) => {
    e.stopPropagation();
    if (fold) {
      if (cancel) cancel();
      cancel = null;
      wrap.removeChild(fold);
      fold = null;
      row.setAttribute('aria-expanded', 'false');
      return;
    }
    fold = el('div', { cls: 'tg-fold' });
    wrap.appendChild(fold);
    row.setAttribute('aria-expanded', 'true');
    cancel = paintFold(fold, game, aux.fetchSummary);
  };
  row.addEventListener('click', toggle);
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') toggle(e);
  });
  return wrap;
}

/**
 * Fill a fold (S2). Returns a cancel function for a summary still in flight.
 *
 * Order: the line score (⚾, no fetch) · the story (🏈 plays / ⚽ goals and
 * cards, one summary fetch for a game that has started) · the board, open →
 * now · the venue. A block with nothing in it is not drawn; a fold with
 * nothing at all says so once.
 */
function paintFold(fold, game, fetchSummary) {
  const g = obj(game);
  let cancelled = false;
  let drew = false;

  const ls = lineScore(g);
  if (ls) {
    drew = true;
    const cell = (text, cls) => el('span', { cls: `tg-ls-cell${cls ? ` ${cls}` : ''}`, text });
    const line = (side, head) =>
      el('div', { cls: 'tg-ls-row' }, [
        cell(head, 'tg-ls-head'),
        ...side.runs.map((r) => cell(r === null ? '' : String(r))),
        cell(String(side.total), 'tg-ls-total'),
      ]);
    fold.appendChild(
      el('div', { cls: 'tg-ls', attrs: { role: 'table', 'aria-label': 'line score' } }, [
        el('div', { cls: 'tg-ls-row tg-ls-innings' }, [cell('', 'tg-ls-head'), ...ls.innings.map((i) => cell(i)), cell(ls.totalHead, 'tg-ls-total')]),
        line(ls.away, ls.away.abbr),
        line(ls.home, ls.home.abbr),
      ])
    );
  }

  // The story. Baseball's and basketball's are the line score above — neither
  // summary carries scoring plays (S3, C9) — so only football and soccer fetch.
  const league = str(g.league);
  const wantsStory = !g.dead && (g.state === 'in' || g.state === 'post') && /^(football|soccer)\//i.test(league) && typeof fetchSummary === 'function';
  let storyEl = null;
  if (wantsStory) {
    drew = true;
    storyEl = el('div', { cls: 'tg-story' }, [el('p', { cls: 'tg-loading', text: 'Fetching the story…' })]);
    fold.appendChild(storyEl);
    // Called NOW, not on a later microtask: the fetch is the point of the tap.
    // A fetcher that throws synchronously lands on the same catch as one that
    // rejects.
    let pending;
    try {
      pending = Promise.resolve(fetchSummary(league, str(g.id)));
    } catch (e) {
      pending = Promise.reject(e);
    }
    pending
      .then((summary) => {
        if (cancelled) return;
        clear(storyEl);
        const rows = storyRows(summary);
        if (!rows.length) {
          storyEl.appendChild(el('p', { cls: 'tg-fold-muted', text: g.state === 'in' ? 'Nothing on the sheet yet.' : 'No plays on the sheet.' }));
          return;
        }
        for (const r of rows) {
          storyEl.appendChild(
            el('div', { cls: 'tg-play' }, [
              el('span', { cls: 'tg-play-when', text: r.when }),
              r.team ? el('span', { cls: 'tg-play-team', text: r.team }) : null,
              el('span', { cls: 'tg-play-text', text: r.text }),
              r.score ? el('span', { cls: 'tg-play-score', text: r.score }) : null,
            ])
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        clear(storyEl);
        storyEl.appendChild(el('p', { cls: 'tg-warn', text: 'story unavailable — the summary did not load.' }));
      });
  }

  const board = boardRows(g);
  if (board.length) {
    drew = true;
    const anyOpen = board.some((r) => r.open && r.open !== r.now);
    fold.appendChild(
      el('div', { cls: 'tg-board', attrs: { role: 'table', 'aria-label': 'the board' } }, [
        el('div', { cls: 'tg-board-row tg-board-head' }, [
          el('span', { cls: 'tg-board-market', text: '' }),
          anyOpen ? el('span', { cls: 'tg-board-open', text: 'open' }) : null,
          el('span', { cls: 'tg-board-now', text: anyOpen ? 'now' : 'line' }),
        ]),
        ...board.map((r) =>
          el('div', { cls: 'tg-board-row' }, [
            el('span', { cls: 'tg-board-market', text: r.market }),
            anyOpen ? el('span', { cls: 'tg-board-open', text: r.open || '—' }) : null,
            el('span', { cls: 'tg-board-now', text: r.now || '—' }),
          ])
        ),
      ])
    );
  }

  const venue = str(g.venue);
  if (venue) {
    drew = true;
    fold.appendChild(el('p', { cls: 'tg-fold-muted', text: venue }));
  }

  if (!drew) fold.appendChild(el('p', { cls: 'tg-fold-muted', text: 'Nothing more on this one.' }));

  return () => {
    cancelled = true;
  };
}

// -------------------------------------------------------------------- board

/**
 * The payload as the card and the sheets read it, or null when the lane is
 * gone: absent, in error, or carrying nothing (CW12).
 */
export function readBoard(tile, ctx) {
  const data = obj(obj(tile).data);
  if (obj(tile).status === 'error' || !Object.keys(data).length) return null;
  const { live, actions = {}, snapshot } = ctx || {};

  // What every row needs beyond its game: the Bookie's tickets by event id
  // (T1, off the snapshot) and the one fetch a fold may make (S3). The same
  // ids as a Set are the day filter's (C5).
  const tickets = ticketedGames(snapshot);
  return {
    data,
    leagues: leaguesOf(data),
    // The date the board is FOR comes from the snapshot, not from the band.
    dateCt: str(data.date_ct),
    // A day this page cannot name or ask ESPN for is no day (rule 9).
    days: (Array.isArray(data.days_ahead) ? data.days_ahead : [])
      .map((d) => ({ date: compactCtDate(obj(d).date), day: str(obj(d).day), label: str(obj(d).label) || str(obj(d).day) }))
      .filter((d) => d.date && d.day),
    slates: live?.today?.leagues || null,
    down: live?.error === 'feed unavailable', // every call failed on the last tick
    openPanel: typeof actions.openPanel === 'function' ? actions.openPanel : null,
    fetchBoard: typeof actions.fetchScoreboard === 'function' ? actions.fetchScoreboard : realFetchScoreboard,
    aux: {
      tickets,
      ticketIds: new Set(tickets.keys()),
      fetchSummary: typeof actions.fetchSummary === 'function' ? actions.fetchSummary : realFetchSummary,
    },
  };
}

/** A league's slate today off the band, `{games, ok}` — null until its first answer. */
export function slateOf(board, league) {
  const entry = board.slates ? board.slates.get(league.slug) : null;
  return entry ? { games: Array.isArray(entry.games) ? entry.games : [], ok: !!entry.ok && !board.down } : null;
}

const list = (games, league, board) =>
  el('div', { cls: 'tg-list' }, sortByKick(games).map((g) => gameRow(g, board.data, league.slug, board.aux)));

/** One league's slate today: what a chip on the card opens. */
export function openLeague(board, league) {
  if (!board.openPanel) return;
  const { games, ok } = slateOf(board, league);
  board.openPanel(`${leagueTitle(league)}${board.dateCt ? ` · ${prettyDate(board.dateCt)}` : ''}`, (body) => {
    body.appendChild(
      el('div', { cls: 'wager-sheet' }, [
        ok ? null : el('p', { cls: 'tg-warn', text: `${league.label} feed unavailable — showing the last slate it sent.` }),
        games.length ? list(games, league, board) : empty(`No ${league.label} games today.`),
      ])
    );
  });
}

/**
 * CW10: TODAY and the days ahead, as sent. `selected` and what `pick` is
 * handed are one of `board.days`, or null for today. No days, no strip.
 */
export function dayStrip(board, selected, pick) {
  if (!board.days.length) return null;
  const cell = (day, text) =>
    el('button', {
      cls: 'wager-day readout',
      text,
      attrs: { type: 'button', 'aria-pressed': String(day === selected), 'aria-label': day ? day.label : null },
      on: {
        click: (e) => {
          e.stopPropagation();
          pick(day);
        },
      },
    });
  return el('div', { cls: 'wager-days', attrs: { role: 'group', 'aria-label': 'Games by day' } }, [
    cell(null, 'TODAY'),
    ...board.days.map((d) => cell(d, d.day)),
  ]);
}

/**
 * The combined sheet for one day: every followed league's slate, grouped by
 * league in PAYLOAD order, the strip pinned at the top. `day` is null for
 * today, which is the band's slate and fetches nothing. `loaded` holds the
 * days this opening has already asked for, so hopping back costs no call; the
 * shell's panel swaps the body (and the title) in place.
 */
export function openSlate(board, day = null, loaded = new Map()) {
  if (!board.openPanel) return;
  const title = day ? day.label : `Today${board.dateCt ? ` · ${prettyDate(board.dateCt)}` : ''}`;
  board.openPanel(title, (body) => {
    const slate = el('div');
    body.appendChild(el('div', { cls: 'wager-sheet' }, [dayStrip(board, day, (next) => openSlate(board, next, loaded)), slate]));

    if (!day) {
      const rows = board.leagues.map((league) => ({ league, ...slateOf(board, league) })).filter((r) => r.games);
      if (rows.length) paintSlate(slate, rows, 'today', board);
      else slate.appendChild(empty('awaiting feed'));
      return null;
    }

    slate.appendChild(el('p', { cls: 'tg-loading', text: `Fetching ${day.label}…` }));
    if (!loaded.has(day.date)) loaded.set(day.date, fetchDay(board, day.date));
    let closed = false;
    loaded.get(day.date).then((rows) => {
      // A slate that lands after the sheet closed or moved on paints nothing.
      if (closed) return;
      clear(slate);
      paintSlate(slate, rows, day.label, board);
    });
    return () => {
      closed = true;
    };
  });
}

/**
 * One call per league. ESPN's `dates=` is a hint — a thin day comes back with
 * its neighbours attached — so the Central-day filter runs here too, and then
 * the league's own (C4/C8).
 */
function fetchDay(board, date) {
  return Promise.all(
    board.leagues.map(async (league) => {
      try {
        const events = await board.fetchBoard(league.slug, date);
        return { league, games: boardFilter(onCtDate(events, date), league.filter, board.aux.ticketIds), ok: true };
      } catch {
        return { league, games: [], ok: false };
      }
    })
  );
}

/**
 * A league with nothing on renders NOTHING — no heading, no "no games" line;
 * the whole-sheet answer is one line, said once. A league whose call FAILED is
 * not a league with nothing on, so it says so (rule 8), and the warnings are
 * never contradicted by a cheerful "no games".
 */
function paintSlate(node, rows, label, board) {
  const failed = rows.filter((r) => !r.ok);
  const playing = rows.filter((r) => r.games.length);
  for (const r of failed) {
    node.appendChild(el('p', { cls: 'tg-warn', text: `${r.league.label} feed unavailable${r.games.length ? ' — showing the last slate it sent' : ''}.` }));
  }
  for (const r of playing) {
    node.appendChild(el('h3', { cls: 'tg-league-head readout', text: leagueTitle(r.league) }));
    node.appendChild(list(r.games, r.league, board));
  }
  if (!playing.length && !failed.length) node.appendChild(empty(`No games ${label}.`));
}
