/**
 * LIVE band controllers: fetch, grade, schedule, repeat.
 *
 * TWO controllers, two clocks, one idea. `createLiveBand` owns the ESPN
 * cadence and assembles the `ctx.live` object `bets_live` and `today_games`
 * read; `createWeatherBand`, at the bottom of this file, owns the NWS cadence
 * and assembles `ctx.weather` for the `weather` tile. In both cases the fetch
 * module returns facts (espn.js, nws.js), a pure module judges them
 * (graders.js, nws.js's normalizers), and THIS file decides when and how
 * often. A tile module never fetches.
 *
 * They are separate controllers rather than one because their clocks have
 * nothing to do with each other: a score moves on a 20-second tick and stops
 * at the whistle, a forecast moves on a half-hour and an alert on five minutes
 * — or one, under a Warning.
 *
 * Cadence (per the brief):
 *   20s   while any relevant game is in progress
 *   5min  while everything is still pre
 *   stop  once every relevant game is post
 *
 * TWO TILES, ONE TICK (Today's Games spec, G5). `bets_live` wants the games
 * its tickets name; `today_games` wants every game in each league it follows.
 * Those overlap — a Brewers ticket and the MLB slate are the same scoreboard
 * call — so this file does not ask per tile. It builds ONE plan of (league,
 * date) pairs, deduped, fetches each exactly once, and hands the same events
 * to both. espn.js coalesces anything that still arrives twice.
 *
 * More than one date, because the tiles date their slates differently: each
 * ticket is queried on its own game day (the leading YYYY-MM-DD of kick_ct,
 * v1.27.1 — today only when that is unreadable), and the board is dated by
 * the snapshot's own `date_ct`. On an ordinary day those are the same string
 * and it costs one call per league; a ticket for tomorrow, or a stale
 * snapshot, adds a (league, date) call — the correct answer rather than one
 * wrong one.
 *
 * On a fetch error the LAST GOOD grades and games are kept and an error flag
 * is raised, so the tiles show "feed unavailable" over the previous numbers
 * rather than blanking or, worse, showing zeros as if they were scores.
 */

import {
  fetchScoreboard as realFetchScoreboard,
  fetchSummary as realFetchSummary,
  ctDateCompact,
  compactCtDate,
  onCtDate,
} from './espn.js';
import { gradeTicket, gradeParlay, hasPlays, sportOf, NEEDS_SUMMARY } from './graders.js';
import { boardFilter, ticketIds } from './board-filter.js';
import {
  fetchAlerts as realFetchAlerts,
  fetchForecast as realFetchForecast,
  fetchHourly as realFetchHourly,
  fetchObservation as realFetchObservation,
  hourlyNow,
  hourStrip,
  nowLine,
  alertOver,
} from './nws.js';

export const LIVE_MS = 20 * 1000;
export const PRE_MS = 5 * 60 * 1000;

/**
 * The cadence rule, pulled out so it can be tested directly:
 *   20s while any relevant game is in progress
 *   5min while everything is still pre
 *   0 (stop) once every relevant game is final
 */
export function nextDelay({ anyLive, anyPre }) {
  if (anyLive) return LIVE_MS;
  if (anyPre) return PRE_MS;
  return 0;
}

/**
 * The `dates=` a ticket (or one parlay game) is fetched on: the leading
 * YYYY-MM-DD of its kick_ct, by string ops only (RULE 7), else today. One
 * function, so the plan and the failed-call check (H-13) cannot disagree.
 */
function ticketDay(kick, today) {
  return compactCtDate(String(kick || '').slice(0, 10)) || today;
}

/**
 * What the current snapshot needs from ESPN: the tickets to grade, the leagues
 * to board, and the deduped list of scoreboard calls that covers both.
 *
 * Exported because it is the whole sharing decision in one pure function, and
 * "one call per (league, date) per tick" is a claim worth testing directly.
 */
export function requirements(snapshot, now = new Date()) {
  const tiles = snapshot?.tiles || {};
  const tickets = Array.isArray(tiles.bets_live?.data?.tickets) ? tiles.bets_live.data.tickets : [];

  const board = tiles.today_games?.data || {};
  const rawLeagues = Array.isArray(board.leagues) ? board.leagues : [];

  // RULE 7: the board's date comes off the snapshot as a Central calendar
  // string and is turned into ESPN's `dates=` by removing two dashes. It is
  // never parsed. A payload with no usable date_ct falls back to today rather
  // than querying a nonsense date.
  const ticketDate = ctDateCompact(now);
  const boardDate = compactCtDate(board.date_ct) || ticketDate;

  const plan = new Map(); // "league|date" -> {league, date}
  const add = (league, date) => {
    if (!league) return;
    plan.set(`${league}|${date}`, { league, date });
  };

  // Each ticket is fetched on ITS OWN game day — the leading YYYY-MM-DD of
  // kick_ct, by string ops only (RULE 7) — with today as the fallback.
  // Fixed 2026-10-02: every ticket was queried on today's slate, so a
  // Saturday ticket on a Friday board was never found and read "no ESPN
  // event matched". Two days in one league is two calls, correctly.
  for (const t of tickets) {
    if (isParlay(t)) {
      // B16/B18: a parlay names its games itself — every one goes in the
      // plan, each on ITS OWN kick date, coalesced with everything else.
      // The ticket's own league/espn_event_id are games[0]'s and add nothing.
      for (const g of parlayGames(t)) {
        add(String(g.league || ''), ticketDay(g.kick_ct, ticketDate));
      }
      continue;
    }
    add(String(t?.league || ''), ticketDay(t?.kick_ct, ticketDate));
  }

  const leagues = [];
  for (const l of rawLeagues) {
    const slug = String(l?.slug || '');
    if (!slug || leagues.some((x) => x.slug === slug)) continue;
    // `filter` (v1.4, C2) is passed through untouched — boardFilter() decides
    // what an unreadable one means (keep everything), not this function.
    leagues.push({ slug, id: String(l?.id || slug), label: String(l?.label || ''), emoji: String(l?.emoji || ''), filter: l?.filter });
    add(slug, boardDate);
  }

  return {
    tickets,
    leagues,
    ticketDate,
    boardDate,
    dateCt: typeof board.date_ct === 'string' ? board.date_ct : '',
    plan: [...plan.values()],
  };
}

/** A parlay ticket (B16). Its games are in `games[]`, never in the ticket. */
function isParlay(t) {
  return !!t && t.market === 'parlay';
}

/** A parlay's games, tolerating an older snapshot that sent none (rule 9). */
function parlayGames(t) {
  return (Array.isArray(t?.games) ? t.games : []).filter((g) => g && typeof g === 'object');
}

export function createLiveBand(onUpdate, deps = {}) {
  // Injected only so `?mock=1` can drive the band off a committed fake slate
  // and so the tests can run offline. The real path takes the defaults; there
  // is no mock branch inside this file.
  const fetchScoreboard = deps.fetchScoreboard || realFetchScoreboard;
  const fetchSummary = deps.fetchSummary || realFetchSummary;

  let timer = null;
  let running = false;
  let passes = 0; // cycles in flight
  let generation = 0; // guards against a slow fetch landing after a newer one
  let lastAnyLive = false; // what the last SUCCESSFUL cycle saw

  /** Last good state. Kept across errors on purpose. */
  let live = {
    games: new Map(), // espn_event_id -> normalized game
    grades: new Map(), // ticket.id -> {state,label,why}
    summaries: new Map(), // espn_event_id -> the summary the card and the game sheet read (B55)
    today: { date_ct: '', leagues: new Map() }, // slug -> {games, ok}
    fetched_at: null,
    error: null,
  };

  const getState = () => live;

  async function cycle(snapshot) {
    const gen = ++generation;
    const req = requirements(snapshot);

    if (!req.plan.length) {
      live = { ...live, fetched_at: new Date().toISOString(), error: null };
      onUpdate(live);
      return { anyLive: false, anyPre: false };
    }

    const results = new Map(); // "league|date" -> events
    const games = new Map();
    const failedCalls = new Set(); // "league|date" whose scoreboard failed this tick (H-13)
    let failures = 0;

    // One call per (league, date). A league that fails does not sink the rest.
    await Promise.all(
      req.plan.map(async ({ league, date }) => {
        try {
          const events = await fetchScoreboard(league, date);
          results.set(`${league}|${date}`, events);
          for (const e of events) games.set(e.id, e);
        } catch {
          failures++;
          failedCalls.add(`${league}|${date}`);
        }
      })
    );

    if (gen !== generation) return { anyLive: false, anyPre: false }; // superseded

    // Every call failed: keep the last good grades and raise the flag.
    if (failures === req.plan.length) {
      live = { ...live, error: 'feed unavailable' };
      onUpdate(live);
      // Hold the previous cadence rather than backing off. A blip in the middle
      // of a live game is exactly when dropping to 5-minute polling is worst —
      // the score would sit there going stale while the game moved on.
      return { anyLive: lastAnyLive, anyPre: true };
    }

    // Tickets match ONLY by event id. Never by team name. A parlay matches
    // each of its games the same way, by that game's own id.
    const ticketGame = new Map();
    const parlaySlots = new Map(); // ticket.id -> [game|null], aligned with ticket.games
    for (const t of req.tickets) {
      if (isParlay(t)) {
        parlaySlots.set(t.id, parlayGames(t).map((g) => games.get(String(g.espn_event_id)) || null));
        continue;
      }
      ticketGame.set(t.id, games.get(String(t.espn_event_id)) || null);
    }

    // Summaries are heavy, so fetch one only for a started game whose market
    // is graded from it, or a live one in a sport whose plays the card and the
    // game sheet read (B55, B63). Pre-game summaries carry no scoringPlays key
    // at all, so there would be nothing to learn.
    const summaryFor = new Map();
    const failedSummaries = new Set(); // event ids whose summary failed this tick (H-13)
    const wanted = new Map();
    for (const t of req.tickets) {
      const g = ticketGame.get(t.id);
      if (!g || g.state === 'pre' || g.state === 'suspended') continue;
      if (NEEDS_SUMMARY.has(t.market) || (g.state === 'in' && hasPlays(sportOf(g.league)))) wanted.set(g.id, g.league);
    }
    // Every started game a parlay names: its legs are found in the box score.
    for (const slots of parlaySlots.values()) {
      for (const g of slots) if (g && !g.dead && g.state !== 'pre') wanted.set(g.id, g.league);
    }
    await Promise.all(
      [...wanted].map(async ([eventId, league]) => {
        try {
          summaryFor.set(eventId, await fetchSummary(league, eventId));
        } catch {
          // Leave it unset: with no earlier grade the grader reports "waiting
          // on scoring plays" rather than claiming the player did not score;
          // with one, the ticket holds it (H-13, below).
          failedSummaries.add(eventId);
        }
      })
    );

    if (gen !== generation) return { anyLive: false, anyPre: false };

    // H-13: a ticket whose data did not arrive THIS tick — its scoreboard
    // call failed and its game is missing, or a summary it needs failed —
    // keeps its last good grade and game, and is regraded only on a tick
    // that has the data. Regrading it against nothing read a locked WIN as
    // PRE "no ESPN event matched" for twenty seconds and fired the flip pulse
    // twice. A ticket with no earlier grade degrades exactly as before.
    const callFailed = (league, kick) => failedCalls.has(`${league}|${ticketDay(kick, req.ticketDate)}`);
    const lastGame = (id) => live.games.get(String(id)) || null;
    const grades = new Map();
    let heldAny = false;
    for (const t of req.tickets) {
      const prior = live.grades.get(t.id);
      if (isParlay(t)) {
        const slots = parlaySlots.get(t.id);
        const gs = parlayGames(t);
        const missing = slots.some((g, i) => !g && callFailed(String(gs[i].league || ''), gs[i].kick_ct));
        if (prior && (missing || slots.some((g) => g && failedSummaries.has(g.id)))) {
          const held = slots.map((g, i) => g || lastGame(gs[i].espn_event_id));
          for (const g of held) if (g && !games.has(g.id)) games.set(g.id, g);
          parlaySlots.set(t.id, held);
          grades.set(t.id, prior);
          heldAny = true;
          continue;
        }
        grades.set(t.id, gradeParlay(t, slots.map((g) => ({ game: g, summary: g ? summaryFor.get(g.id) : undefined }))));
        continue;
      }
      const g = ticketGame.get(t.id);
      const missing = !g && callFailed(String(t.league || ''), t.kick_ct);
      const reads = !!g && NEEDS_SUMMARY.has(t.market); // the rest grade off the scoreboard alone
      if (prior && (missing || (reads && failedSummaries.has(g.id)))) {
        const held = g || lastGame(t.espn_event_id);
        if (held && !games.has(held.id)) games.set(held.id, held);
        ticketGame.set(t.id, held);
        grades.set(t.id, prior);
        heldAny = true;
        continue;
      }
      grades.set(t.id, gradeTicket(t, g, reads ? summaryFor.get(g.id) : undefined));
    }

    // B55: this tick's summaries, or the last good one while a game is on. A
    // final nothing asked for has none: the sheet fetches that one itself.
    const summaries = new Map();
    for (const g of games.values()) {
      const s = summaryFor.get(g.id) || (g.state === 'in' || wanted.has(g.id) ? live.summaries.get(g.id) : null);
      if (s) summaries.set(g.id, s);
    }

    // The board, one entry per league it follows. A league whose call failed
    // keeps the games it had and says the feed is down (rule 8) — the tile
    // must not report "no games today" because the network hiccuped.
    //
    // `onCtDate` is the guard against ESPN's `dates=` being a hint rather
    // than a filter: a thin slate comes back with the adjacent day attached,
    // and the board must show the day it is dated for and no other. The
    // TICKET path deliberately does not filter — `games` above is every event
    // the tick saw, matched by id, because a ticket names a specific game and
    // which calendar day it belongs to is none of the board's business.
    //
    // Then the league's own filter (v1.4, C4): college is 50–70 games a day
    // and the config names the few Matt follows. A ticketed game always
    // survives it (C5). Filtering HERE means the count, the sheet and the
    // cadence below all read the same board.
    const held = ticketIds(snapshot);
    const byLeague = new Map();
    for (const { slug, filter } of req.leagues) {
      const events = results.get(`${slug}|${req.boardDate}`);
      if (events) {
        byLeague.set(slug, { games: boardFilter(onCtDate(events, req.boardDate), filter, held), ok: true });
      } else {
        const prev = live.today?.leagues?.get(slug);
        byLeague.set(slug, { games: prev?.games || [], ok: false });
      }
    }

    live = {
      games,
      grades,
      summaries,
      today: { date_ct: req.dateCt, leagues: byLeague },
      fetched_at: new Date().toISOString(),
      error: failures ? 'some feeds unavailable' : null,
    };
    onUpdate(live);

    // Cadence is decided by the games that are actually relevant — the ones a
    // ticket names, plus every game on a followed league's slate, because the
    // board is a live scoreboard and G5 says it updates on this clock. The
    // FILTERED board (C4): a live mid-major nobody follows holds no clock.
    const relevant = new Set();
    for (const t of req.tickets) {
      const g = ticketGame.get(t.id);
      if (g) relevant.add(g);
    }
    for (const slots of parlaySlots.values()) for (const g of slots) if (g) relevant.add(g);
    for (const [, entry] of byLeague) for (const g of entry.games) relevant.add(g);

    let anyLive = false;
    let anyPre = false;
    for (const g of relevant) {
      if (g.dead) continue;
      if (g.state === 'in') anyLive = true;
      else if (g.state === 'pre' || g.state === 'suspended') anyPre = true; // a suspended game resumes (H-40)
    }
    // A held ticket is owed a retry: never let the loop stop on it, the way a
    // tick where every call failed holds its cadence above.
    if (heldAny && !anyLive) anyPre = true;
    lastAnyLive = anyLive;
    return { anyLive, anyPre };
  }

  async function tick(getSnapshot) {
    if (!running) return;
    timer = null;
    passes++;
    let next = PRE_MS;
    try {
      next = nextDelay(await cycle(getSnapshot()));
    } catch {
      live = { ...live, error: 'feed unavailable' };
      onUpdate(live);
      next = PRE_MS;
    }
    passes--;
    if (!running || !next) return;
    timer = setTimeout(() => tick(getSnapshot), next);
  }

  return {
    getState,
    /** One pass, no scheduling. The seam the tests drive. */
    runOnce: (snapshot) => cycle(snapshot),
    /** Start (or restart) the loop against a snapshot getter. */
    start(getSnapshot) {
      this.stop();
      running = true;
      tick(getSnapshot);
    },
    /** Start the loop unless it is already turning: a pass in flight or a next one set (H2-19, H2-44). */
    wake(getSnapshot) {
      if (running && (passes || timer !== null)) return;
      this.start(getSnapshot);
    },
    stop() {
      running = false;
      clearTimeout(timer);
      timer = null;
    },
    /** One immediate pass — used when the tab comes back to the foreground. */
    refreshNow(getSnapshot) {
      if (!running) return;
      clearTimeout(timer);
      tick(getSnapshot);
    },
  };
}

// ---------------------------------------------------------------- weather

/**
 * The weather band — the same idea as above, a different clock (Weather spec,
 * W2/W5). The engine publishes configuration and one offline copy; the page
 * fetches api.weather.gov itself, because a forecast published at 8 AM is a
 * lie by dinner and the engine is still on a manual schedule.
 *
 * ONE CLOCK, THREE JOBS. Alerts and the observation ride the alert clock —
 * 5 minutes normally, 60 seconds while a Warning is up — because those are the
 * two things that change what Matt does in the next hour. The forecast and the
 * hourly ride a much slower one: a seven-day strip does not move in five
 * minutes and it is the heaviest of the four documents.
 *
 * The hourly periods are kept between forecast refreshes on purpose. They are
 * the now-line's fallback source (W7), so they must be in hand on every alert
 * tick, not only on the half-hour the forecast was last fetched.
 *
 * A failure NEVER empties a value. Each job keeps its last good result; only
 * when every attempted job in a cycle fails does the band raise the flag, and
 * even then the tile falls to the engine's `fallback` rather than to blank
 * (W11). A tile that goes white because a federal endpoint hiccupped is a
 * broken tile.
 */

export const WX_NORMAL_MS = 5 * 60 * 1000;
const WX_WARNED_MS = 60 * 1000;
const WX_FORECAST_MS = 30 * 60 * 1000;

/** The weather tile's payload, or null when the snapshot does not carry one. */
export function weatherConfig(snapshot) {
  const data = snapshot?.tiles?.weather?.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

function seconds(value, fallbackMs) {
  const n = Number(value);
  // A floor of 30s so a typo in weather.json cannot turn the tile into a
  // hammer on a government endpoint.
  return Number.isFinite(n) && n >= 30 ? n * 1000 : fallbackMs;
}

/**
 * The cadence rule, pulled out so it can be tested directly (W5): 60 seconds
 * while any alert in hand is a Warning, 5 minutes otherwise. It reads the
 * alerts the band is HOLDING, so the clock restores by itself the moment the
 * warning drops out of the feed — there is no expiry timer to get wrong.
 */
export function weatherDelay(alerts, clock = {}) {
  const warned = (Array.isArray(alerts) ? alerts : []).some((a) => a && a.tier === 'warn');
  return warned ? seconds(clock.warned_s, WX_WARNED_MS) : seconds(clock.normal_s, WX_NORMAL_MS);
}

export function createWeatherBand(onUpdate, deps = {}) {
  // Injected for the tests and for `?mock=1`, which must reach no origin at
  // all. There is no mock branch inside this file.
  const fetchAlerts = deps.fetchAlerts || realFetchAlerts;
  const fetchForecast = deps.fetchForecast || realFetchForecast;
  const fetchHourly = deps.fetchHourly || realFetchHourly;
  const fetchObservation = deps.fetchObservation || realFetchObservation;
  const now = deps.now || (() => Date.now());

  let timer = null;
  let running = false;
  let passes = 0; // cycles in flight
  let generation = 0;
  let hourly = []; // kept between forecast refreshes — the now-line needs it
  let forecastAt = 0;

  /** Last good state. `ok` is "there is at least one live value in hand". */
  let live = {
    alerts: null,
    now: null,
    days: null,
    hours: [],
    ok: false,
    partial: false,
    error: null,
    fetched_at: null,
  };

  const getState = () => live;

  async function cycle(snapshot) {
    const cfg = weatherConfig(snapshot);
    if (!cfg) {
      // No weather tile in this snapshot. Nothing to fetch and nothing to say.
      return WX_NORMAL_MS;
    }

    const gen = ++generation;
    const clock = cfg.clock || {};
    const t = now();
    const wantForecast = !forecastAt || t - forecastAt >= seconds(clock.forecast_s, WX_FORECAST_MS);

    let attempts = 0;
    let failures = 0;
    const run = async (url, fn) => {
      if (!url) return undefined;
      attempts++;
      try {
        return await fn();
      } catch {
        failures++;
        return undefined;
      }
    };

    const alertsUrl = cfg.alerts_url;
    const obsUrl = cfg.station?.obs;
    const forecastUrl = wantForecast ? cfg.grid?.forecast : '';
    const hourlyUrl = wantForecast ? cfg.grid?.hourly : '';

    const [alerts, obs, days, hours] = await Promise.all([
      run(alertsUrl, () => fetchAlerts(alertsUrl, { warnEvents: cfg.warn_events, mute: cfg.mute })),
      run(obsUrl, () => fetchObservation(obsUrl)),
      run(forecastUrl, () => fetchForecast(forecastUrl)),
      run(hourlyUrl, () => fetchHourly(hourlyUrl)),
    ]);

    // Superseded (a refresh tap or a tab-return started a newer cycle while this one was in flight): 0 = schedule
    // nothing. The newer cycle owns the clock; this one rescheduling too left two polling loops running (H-32).
    if (gen !== generation) return 0;

    if (Array.isArray(hours)) hourly = hours;
    // Both, or the curve stays gone until the next half hour (H2-47).
    if (Array.isArray(days) && days.length && Array.isArray(hours) && hours.length) forecastAt = t;

    // The now-line is rebuilt every cycle even when the observation failed:
    // the hourly period covering the clock is still a truthful answer, and it
    // says `forecast` on the face so nobody mistakes it for a reading.
    const line = nowLine(obs ?? null, hourlyNow(hourly, t), t);

    const allFailed = attempts > 0 && failures === attempts;
    const held = Array.isArray(alerts) ? alerts : live.alerts;
    const next = {
      alerts: held && held.filter((a) => !alertOver(a, t)),
      now: line || live.now,
      days: Array.isArray(days) && days.length ? days : live.days,
      hours: hourStrip(hourly, t),
      // The last good fetch, so old weather never wears a fresh stamp (H2-18).
      fetched_at: allFailed ? live.fetched_at : new Date(t).toISOString(),
    };
    next.ok = !!(next.alerts || next.now || next.days);
    next.partial = failures > 0;
    next.error = allFailed ? 'feed unavailable' : null;

    live = next;
    onUpdate(live);
    return weatherDelay(live.alerts, clock);
  }

  async function tick(getSnapshot) {
    if (!running) return;
    timer = null;
    passes++;
    let next = WX_NORMAL_MS;
    try {
      next = await cycle(getSnapshot());
    } catch {
      live = { ...live, error: 'feed unavailable' };
      onUpdate(live);
    }
    passes--;
    if (!running || !next) return; // 0 = a superseded cycle, whose newer twin already owns the clock (H-32)
    timer = setTimeout(() => tick(getSnapshot), next);
  }

  return {
    getState,
    /** One pass, no scheduling. The seam the tests drive. */
    runOnce: (snapshot) => cycle(snapshot),
    start(getSnapshot) {
      this.stop();
      running = true;
      tick(getSnapshot);
    },
    /** Start the loop unless it is already turning: a pass in flight or a next one set (H2-19, H2-44). */
    wake(getSnapshot) {
      if (running && (passes || timer !== null)) return;
      this.start(getSnapshot);
    },
    stop() {
      running = false;
      clearTimeout(timer);
      timer = null;
    },
    /** One immediate pass — the tab coming back to the foreground (W5). */
    refreshNow(getSnapshot) {
      if (!running) return;
      clearTimeout(timer);
      tick(getSnapshot);
    },
  };
}
