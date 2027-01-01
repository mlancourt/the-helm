/**
 * ESPN fetch + normalize.
 *
 * The page calls site.api.espn.com DIRECTLY from the browser — it is CORS-open
 * and needs no key. Together with the Worker this is the only external origin
 * the page ever touches (rule 4).
 *
 * Everything here was verified against real payloads on 2026-09-17. The five
 * things that bite:
 *
 *   1. `score` is a STRING ("5", not 5). Concatenating two of them silently
 *      produces "53" for a total, and "10" < "9" is true. Always Number().
 *   2. `linescores` entries are objects {value, displayValue, period} — not
 *      bare numbers — and the key is absent entirely pre-game and for soccer.
 *   3. `scoringPlays` does not exist on a pre-game summary. Default to [].
 *   4. How-to-watch is told twice and neither telling is complete:
 *      `broadcasts[].names` has the names and a lower-case market, and
 *      `geoBroadcasts[]` has the same names with a title-case market and a
 *      type. Both keys are absent for a lot of games. See broadcastsOf().
 *   5. `dates=` is a HINT, not a filter. A thin date returns the adjacent day
 *      as well, and an empty one can return a week. See onCtDate().
 *
 * Nothing in this file interprets a bet. It returns facts; graders.js judges.
 */

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports';

const FETCH_TIMEOUT_MS = 12000;

/**
 * A 'YYYY-MM-DD' Central business date -> 'YYYYMMDD' for ESPN's `dates=`.
 *
 * RULE 7, the disqualifying bug. `date_ct` arrives from the snapshot as a
 * Central calendar date, and `new Date('2026-09-17')` parses as UTC midnight —
 * which is the 16th in Central. So the conversion is two dashes removed from a
 * string and nothing else: no Date, no zone, no arithmetic. Anything that is
 * not a date-only string returns '' so the caller can fall back to today
 * rather than querying ESPN for garbage.
 */
export function compactCtDate(dateCt) {
  const s = String(dateCt ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.replace(/-/g, '') : '';
}

/**
 * The one place this file measures a Central calendar day.
 *
 * en-CA gives YYYY-MM-DD; the zone is explicit, so the answer is right
 * regardless of where the phone thinks it is.
 */
const CT_YMD = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's Central date as ESPN wants it: YYYYMMDD, no dashes. */
export function ctDateCompact(now = new Date()) {
  return CT_YMD.format(now).replace(/-/g, '');
}

/**
 * A real UTC instant -> the Central calendar day it falls on, 'YYYYMMDD'.
 * '' when the value is not a parseable instant.
 *
 * This is the legal direction for rule 7: `event.date` carries a Z, so there
 * is nothing for the browser to guess. It is the INVERSE of compactCtDate(),
 * which converts a calendar string and must never parse one.
 */
export function ctDayOf(instant) {
  const t = Date.parse(instant);
  return Number.isFinite(t) ? CT_YMD.format(new Date(t)).replace(/-/g, '') : '';
}

/**
 * Keep only the events that actually fall on `date`, in Central.
 *
 * ESPN's `dates=` is a HINT, not a filter. A thin or empty date comes back
 * with an adjacent day's games attached, and an empty one can come back with
 * a whole week. Today has been getting away with it because a populated date
 * groups plausibly; a date nobody has played yet does not.
 *
 * `date` may be 'YYYY-MM-DD' or 'YYYYMMDD' — the two forms the page already
 * carries. A date it cannot read filters nothing, because dropping every game
 * over an unreadable parameter is worse than showing a day too many.
 *
 * An event with no readable `startDate` is KEPT: we cannot prove it is on the
 * wrong day, and a silently vanished game is the failure this guards against.
 */
export function onCtDate(events, date) {
  const list = Array.isArray(events) ? events : [];
  const raw = String(date ?? '');
  const want = compactCtDate(raw) || (/^\d{8}$/.test(raw) ? raw : '');
  if (!want) return [...list];
  return list.filter((e) => {
    const day = ctDayOf(e?.startDate);
    return !day || day === want;
  });
}

async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(`espn http ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** linescores -> a plain array of numbers, [] when the key is missing. */
function linescoreValues(competitor) {
  const raw = competitor?.linescores;
  if (!Array.isArray(raw)) return []; // null pre-game, undefined for soccer
  return raw.map((l) => Number(l?.value) || 0);
}

function sideOf(competitors, homeAway) {
  const c = (competitors || []).find((x) => x?.homeAway === homeAway) || null;
  if (!c) return { abbr: '', short: '', name: '', score: 0, linescores: [], winner: false, rank: null, conf: '' };
  return {
    abbr: c.team?.abbreviation || '',
    // `shortDisplayName` is the matchup name today_games prints — "Brewers",
    // not "Milwaukee Brewers" and not "MIL". It falls back UP to the full name
    // and then DOWN to the abbreviation, because a blank side of a matchup is
    // the one thing that must not happen.
    short: c.team?.shortDisplayName || c.team?.displayName || c.team?.abbreviation || '',
    name: c.team?.displayName || c.team?.shortDisplayName || '',
    // Number(), because ESPN sends scores as strings.
    score: Number(c.score) || 0,
    linescores: linescoreValues(c),
    winner: c.winner === true,
    // C3: two facts for the college board filter, carried on every league.
    // ESPN sends 99 for "unranked", so only 1–25 is a rank; anything else null.
    rank: rankOf(c.curatedRank?.current),
    // Conference ids are strings on the wire and stay strings here.
    conf: String(c.team?.conferenceId ?? ''),
  };
}

function rankOf(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 25 ? n : null;
}

const arr = (v) => (Array.isArray(v) ? v : []);

/**
 * 'national' / 'National' / 'Away' -> 'National' | 'Home' | 'Away' | ''.
 *
 * ESPN spells the same fact two ways in two places: `broadcasts[].market` is
 * lower case ("national", "away") and `geoBroadcasts[].market.type` is title
 * case ("National", "Away"). One canonical form, title case, because that is
 * what the spec's rule is written in.
 */
function broadcastMarket(raw) {
  const m = String(raw ?? '').trim().toLowerCase();
  if (m === 'national') return 'National';
  if (m === 'home') return 'Home';
  if (m === 'away') return 'Away';
  return '';
}

/**
 * How to watch, as far as ESPN knows: `[{name, type, market}]`, deduped by
 * name, national entries first.
 *
 * Two sources, merged because neither is complete. `broadcasts[]` carries the
 * names and which market they serve but no type; `geoBroadcasts[]` carries the
 * type ("TV", "STREAMING" — the casing is not consistent, so nothing decides
 * anything on it) and the same names again. A name that appears in both keeps
 * one entry and gains whichever fields the second mention filled in.
 *
 * `market` is the field that decides "regional — not yours" upstream, so it is
 * never guessed: an entry ESPN gave no market for gets '' and is treated as a
 * plain unmapped name.
 */
function broadcastsOf(comp) {
  const out = [];
  const seen = new Map(); // lower-cased name -> the entry already in `out`

  const push = (rawName, type, market) => {
    const name = String(rawName ?? '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    const prev = seen.get(key);
    if (prev) {
      if (!prev.type && type) prev.type = type;
      if (!prev.market && market) prev.market = market;
      return;
    }
    const entry = { name, type: type || '', market: market || '' };
    seen.set(key, entry);
    out.push(entry);
  };

  for (const b of arr(comp?.broadcasts)) {
    const market = broadcastMarket(b?.market);
    for (const n of arr(b?.names)) push(n, '', market);
  }
  for (const g of arr(comp?.geoBroadcasts)) {
    push(g?.media?.shortName, String(g?.type?.shortName || ''), broadcastMarket(g?.market?.type));
  }

  // National first, then the market-specific feeds, then anything unlabelled.
  // Array#sort is stable, so ESPN's own order survives inside each group.
  const rank = (m) => (m === 'National' ? 0 : m ? 1 : 2);
  return out.sort((a, b) => rank(a.market) - rank(b.market));
}

/**
 * One ESPN event -> the flat shape the rest of the page speaks.
 * Returns null for anything unrecognisable rather than throwing.
 *
 * `startDate` is the spec's `start`: the UTC ISO instant from `event.date`. It
 * predates the spec under this name and is not duplicated — one field, one
 * name. It carries a Z, so it is the one kind of date in this codebase that is
 * safe to parse (see lib/fmt.js).
 */
export function normalizeEvent(event, league = '') {
  if (!event || !event.id) return null;
  const comp = Array.isArray(event.competitions) ? event.competitions[0] : null;
  if (!comp) return null;

  const status = comp.status || event.status || {};
  const type = status.type || {};
  const name = String(type.name || '');
  // A suspended game resumes another day (H-40): not in play, not final, not
  // dead. It has a state of its own until ESPN reports one of the others.
  const state = /SUSPENDED/i.test(name) ? 'suspended' : type.state === 'in' || type.state === 'post' ? type.state : 'pre';

  // A postponed, cancelled or abandoned game is not "pre" — nothing is coming. Graders
  // turn this into DEAD rather than leaving a ticket pending forever.
  const dead = /POSTPONED|CANCELED|CANCELLED|FORFEIT|ABANDONED/i.test(name);

  return {
    id: String(event.id),
    league,
    name: event.name || '',
    shortName: event.shortName || '',
    startDate: event.date || comp.date || null,
    state,
    dead,
    completed: type.completed === true,
    statusName: name,
    detail: type.detail || type.shortDetail || '',
    shortDetail: type.shortDetail || '',
    period: Number(status.period) || 0,
    clock: status.displayClock || '',
    venue: comp.venue?.fullName || '',
    broadcasts: broadcastsOf(comp),
    home: sideOf(comp.competitors, 'home'),
    away: sideOf(comp.competitors, 'away'),
    situation: situationOf(comp),
    odds: oddsOf(comp),
  };
}

/**
 * The pre-game board, as ESPN carries it (Today's Games spec O1/O2) — `null`
 * when the key is absent, which is a game whose book has not opened and every
 * game ESPN has already archived. ONE provider is sent (DraftKings, verified
 * on the 10/6 NFL · MLB · MLS · EPL · La Liga · Serie A · UCL · UEL
 * scoreboards) and this reads only `odds[0]`.
 *
 * Verified shape, identical across sports:
 *
 *   moneyline.{home,away,draw}.{open,close}.odds        "-121"
 *   pointSpread.{home,away}.{open,close}.{line,odds}    "-1.5", "+169"
 *   total.{over,under}.{open,close}.{line,odds}         "o7.5", "-118"
 *
 * plus ESPN's own one-liners `details` ("DAL -9.5") and `overUnder` (47.5),
 * which are kept as the fallback for an older payload that carries only
 * those. `draw` exists for soccer and nowhere else. Every value is a STRING
 * and stays one — these are prices, read as text, never summed; the tile
 * parses a line only to say which side covered, and does that itself.
 *
 * `close` is the current number (ESPN's name for "latest", not "final") and
 * `open` is where the book opened; the tile shows the first and uses the
 * second only to say the line moved. Facts only — nothing here says what a
 * number means.
 */
function oddsOf(comp) {
  const o = arr(comp?.odds)[0];
  if (!o || typeof o !== 'object') return null;

  const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
  // "o7.5" / "u7.5" -> "7.5": the letter is the side, which the key already says.
  const lineOf = (v) => str(v).replace(/^[ou](?=[\d.+-])/i, '');
  const leg = (node, when) => {
    const n = node && typeof node === 'object' ? node[when] : null;
    if (!n || typeof n !== 'object') return null;
    return { line: lineOf(n.line), price: str(n.odds) };
  };
  const side = (node, when) => ({ home: leg(node?.home, when), away: leg(node?.away, when) });
  const ml = (node, when) => ({
    home: leg(node?.home, when)?.price || '',
    away: leg(node?.away, when)?.price || '',
    draw: leg(node?.draw, when)?.price || '',
  });
  const total = (node, when) => {
    const over = leg(node?.over, when);
    const under = leg(node?.under, when);
    return { line: over?.line || under?.line || '', over: over?.price || '', under: under?.price || '' };
  };

  const cur = {
    spread: side(o.pointSpread, 'close'),
    moneyline: ml(o.moneyline, 'close'),
    total: total(o.total, 'close'),
  };
  // Older payloads: flat numbers, no open/close. Fill only what is missing.
  if (!cur.moneyline.home && o.homeTeamOdds?.moneyLine != null) cur.moneyline.home = str(o.homeTeamOdds.moneyLine);
  if (!cur.moneyline.away && o.awayTeamOdds?.moneyLine != null) cur.moneyline.away = str(o.awayTeamOdds.moneyLine);
  if (!cur.total.line && o.overUnder != null) cur.total.line = str(o.overUnder);

  return {
    provider: str(o.provider?.name),
    details: str(o.details),
    ...cur,
    open: {
      spread: side(o.pointSpread, 'open'),
      moneyline: ml(o.moneyline, 'open'),
      total: total(o.total, 'open'),
    },
  };
}

/**
 * The live situation, as ESPN tells it (B21) — `null` when the key is absent,
 * which is every game that is not in progress and most that are not football
 * or baseball. Only the fields the situation line reads are carried, each
 * one null when ESPN left it out, so the line can hide a segment rather than
 * print "undefined". Verified on the 10/4 NFL and MLB scoreboards:
 * `possession` is a TEAM ID, resolved here to its abbreviation through
 * `competitors[].id`.
 *
 * Facts only — nothing here decides what is worth showing.
 */
function situationOf(comp) {
  const s = comp?.situation;
  if (!s || typeof s !== 'object') return null;
  const bool = (v) => (typeof v === 'boolean' ? v : null);
  const numOrNull = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  let possession = null;
  if (s.possession !== undefined && s.possession !== null && s.possession !== '') {
    const c = arr(comp.competitors).find((x) => String(x?.id ?? x?.team?.id) === String(s.possession));
    possession = c?.team?.abbreviation || null;
  }
  return {
    possession,
    downDistanceText: typeof s.downDistanceText === 'string' ? s.downDistanceText.trim() : '',
    isRedZone: s.isRedZone === true,
    outs: numOrNull(s.outs),
    onFirst: bool(s.onFirst),
    onSecond: bool(s.onSecond),
    onThird: bool(s.onThird),
  };
}

/**
 * In-flight scoreboard requests, keyed by league+date.
 *
 * `bets_live` and `today_games` both want MLB's slate, and the band asks for
 * both in the same Promise.all. Without this they would be two identical HTTP
 * calls on every 20-second tick; with it, the second caller awaits the first
 * one's promise and the tick makes one call per league (G5).
 *
 * It holds PROMISES, not results, and every entry is dropped the moment its
 * request settles. That is deliberate: a result cache with a TTL would hand
 * Matt a score that is up to a TTL old after he taps refresh, and a stale
 * score is the one thing this band exists to prevent.
 */
const inFlight = new Map();

/**
 * Scoreboard for one league on one Central date.
 *
 * ALWAYS passes `dates=` — the default view is not "today" and will happily
 * return a different slate.
 */
export function fetchScoreboard(league, dateCompact = ctDateCompact()) {
  const key = `${league}|${dateCompact}`;
  const hit = inFlight.get(key);
  if (hit) return hit;

  // 2026-11-06: college basketball defaults to the featured/Top-25 slate (9 of 72 D-I games on 11/6); groups=50 = all of D-I.
  // 2026-11-06 (C7): college football defaults to the featured slate too; groups=80 = all of FBS.
  const grp = league.includes('college-basketball') ? '&groups=50'
    : league.includes('college-football') ? '&groups=80' : '';
  const url = `${ESPN_BASE}/${league}/scoreboard?dates=${dateCompact}&limit=400${grp}`;
  const p = getJson(url)
    .then((json) => {
      const events = Array.isArray(json?.events) ? json.events : [];
      return events.map((e) => normalizeEvent(e, league)).filter(Boolean);
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, p);
  return p;
}

const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());
const numOf = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** One ESPN play or key event -> the game sheet's row shape. `over` fills what its sport adds. */
function playOf(p, over) {
  return {
    id: txt(p?.id),
    period: numOf(p?.period?.number),
    clock: txt(p?.clock?.displayValue),
    text: txt(p?.text),
    type: txt(p?.type?.text),
    teamId: txt(p?.team?.id) || null,
    home: numOf(p?.homeScore),
    away: numOf(p?.awayScore),
    scoring: p?.scoringPlay === true,
    turnover: null,
    penalty: null,
    yards: null,
    down: null,
    value: null, // basketball's scoreValue: a three is told from a two by it (B45)
    ...over,
  };
}

/**
 * Every play a summary carries, oldest first, or [] for a sport whose summary
 * has not been read in season (baseball, hockey).
 *
 * Football repeats the drive in progress: it is the last of `previous` AND
 * `current` (seen live 2026-12-26), so a play id already seen is dropped.
 * Soccer's key events carry no running score; home and away stay null.
 */
function playsOf(json, sport) {
  if (sport === 'football') {
    const seen = new Set();
    const out = [];
    for (const d of [...arr(json?.drives?.previous), json?.drives?.current]) {
      for (const p of arr(d?.plays)) {
        const id = txt(p?.id);
        if (id && seen.has(id)) continue;
        seen.add(id);
        out.push(playOf(p, {
          teamId: txt(p?.start?.team?.id) || null,
          turnover: p?.isTurnover === true,
          penalty: p?.isPenalty === true,
          yards: numOf(p?.statYardage),
          down: txt(p?.end?.downDistanceText) || null,
        }));
      }
    }
    return out;
  }
  if (sport === 'basketball') {
    return arr(json?.plays).map((p) => playOf(p, { turnover: /turnover/i.test(txt(p?.type?.text)), value: numOf(p?.scoreValue) }));
  }
  if (sport === 'soccer') return arr(json?.keyEvents).map((p) => playOf(p));
  return [];
}

/**
 * The drive in progress (B38, B59). `toGo`, `distance` and `from` are yards
 * as the drive's own offense sees them. ESPN lists the kickoff as a drive's
 * first play, measured for the kicking team, and gives the yards after a punt
 * or a turnover to the other team (seen live 2026-12-26), so a spot that
 * belongs to the other side is not read.
 */
function driveOf(cur) {
  const plays = arr(cur.plays);
  const own = (spot) => !!spot && txt(spot.team?.id) === txt(cur.team?.id);
  const end = plays[plays.length - 1]?.end;
  return {
    abbr: txt(cur.team?.abbreviation),
    description: txt(cur.description),
    toGo: own(end) ? numOf(end.yardsToEndzone) : null,
    distance: own(end) ? numOf(end.distance) : null,
    from: numOf(plays.find((p) => own(p?.start))?.start.yardsToEndzone),
  };
}

/**
 * A summary document -> what the page reads. Pure, never throws; every key
 * defaults when ESPN leaves it out.
 *
 * `scoringPlays`, `keyEvents` and `players` are ESPN's own arrays, defaulted
 * to [] because the keys are simply absent pre-game (verified) and soccer has
 * no scoringPlays at all. `players` is `boxscore.players`, which the parlay
 * leg graders read by KEY (B18). The rest is the game sheet's (B37):
 * `plays`, `drive` (football, live only), `teams`, `status`, and
 * `commentary`, soccer's touch-by-touch text for the sheet's All view.
 */
export function normalizeSummary(json, league = '') {
  const sport = String(league).split('/')[0];
  const comp = arr(json?.header?.competitions)[0];
  const st = comp?.status;
  const state = st?.type?.state;
  const team = (homeAway) => {
    const c = arr(comp?.competitors).find((x) => x?.homeAway === homeAway);
    return { id: txt(c?.id), abbr: txt(c?.team?.abbreviation) };
  };
  const cur = sport === 'football' && state === 'in' ? json?.drives?.current : null;
  return {
    scoringPlays: arr(json?.scoringPlays),
    keyEvents: arr(json?.keyEvents),
    players: arr(json?.boxscore?.players),
    plays: playsOf(json, sport),
    drive: cur ? driveOf(cur) : null,
    teams: comp ? { home: team('home'), away: team('away') } : null,
    status: st
      ? { state: state === 'in' || state === 'post' ? state : 'pre', period: numOf(st.period), clock: txt(st.displayClock) }
      : null,
    commentary: sport === 'soccer' ? arr(json?.commentary).map((c) => ({ clock: txt(c?.time?.displayValue), text: txt(c?.text) })) : [],
  };
}

/**
 * Summary for one event — the only place plays live.
 *
 * Call this ONLY when the game is in|post and something on screen needs it:
 * it is a much heavier document than the scoreboard.
 */
export async function fetchSummary(league, eventId) {
  return normalizeSummary(await getJson(`${ESPN_BASE}/${league}/summary?event=${encodeURIComponent(eventId)}`), league);
}

/** A compact scoreline for headers: "MIL 3 – 2 PIT". */
export function scoreLine(game) {
  if (!game) return '';
  return `${game.away.abbr} ${game.away.score} – ${game.home.score} ${game.home.abbr}`;
}
