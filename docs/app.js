/**
 * The Helm — app shell.
 *
 * Boots, authenticates with one opaque token, fetches a snapshot, and renders
 * it as tiles. No framework, no build step, ES modules only.
 *
 * The three rules this file exists to enforce:
 *   8  graceful degradation — a dead Worker renders the last cached snapshot
 *      behind a "stale since" banner; a broken tile greys instead of taking
 *      the page down with it
 *   9  unknown tiles are fine — in both directions, and neither throws
 *  10  untrusted content is data — see lib/dom.js; there is no innerHTML here
 */

import { apiBase, BRAIN_BASE, STALE_AFTER_MS, DATA_REFRESH_MS, APP_VERSION_LABEL } from './config.js';
import { REGISTRY } from './tiles/_registry.js';
import { createLiveBand, createWeatherBand } from './live/band.js';
import { normalizeEvent, normalizeSummary, fetchScoreboard as realFetchScoreboard, fetchSummary as realFetchSummary, compactCtDate } from './live/espn.js';
import { el, clear, empty, genericCard, pill } from './lib/dom.js';
import { ago, ctTime } from './lib/fmt.js';
import { subheadText } from './lib/header.js';
import { askBrainFirst } from './lib/brain.js';
import { spokenUrl } from './lib/spoken.js';

const LS_TOKEN = 'helm.token';
const LS_SNAPSHOT = 'helm.snapshot';

const params = new URLSearchParams(location.search);
const MOCK_PARAM = params.get('mock');
const MOCK = !!MOCK_PARAM;
/**
 * `?mock=1` loads the standard fake snapshot; `?mock=<name>` loads
 * mock/<name>.json, one of the faces `npm run mock` writes for a local server.
 * They are not in git, so the served site has none and says so in one line.
 * The name is restricted to a plain slug so it can only ever name a file
 * under docs/mock/.
 */
const MOCK_FILE =
  MOCK_PARAM &&
  MOCK_PARAM !== '1' &&
  // Dots are allowed so gitignored fixtures like `live.local` work, but a
  // leading dot or any ".." is refused so the name can never walk the tree.
  /^[a-z0-9_][a-z0-9_.-]{0,39}$/i.test(MOCK_PARAM) &&
  !MOCK_PARAM.includes('..')
    ? `./mock/${MOCK_PARAM}.json`
    : './mock/helm-data.json';
const API = apiBase();

const state = {
  // Read from /api/data because it is part of the Worker contract, and
  // deliberately rendered nowhere: see lib/header.js.
  me: null,
  snapshot: null,
  pending: [],
  cachedAt: null, // when the snapshot we are showing was fetched
  offline: false, // true when the last fetch failed and we fell back to cache
  error: null,
  live: null, // the LIVE band fills this: {games, grades, today, fetched_at, error}
  weather: null, // the weather band fills this: {alerts, now, days, ok, error}
  tileTeardowns: [], // what the drawn tiles started; each is run before its card is redrawn
};

let askController = null;
const modules = new Map(); // tile id -> render fn (or null if it failed to load)
// The same modules, whole. A tile can export more than a renderer — `weather`
// exports the active Warning so the shell can paint the board banner (W6) —
// and the shell must be able to reach that WITHOUT a static import, or a typo
// in one tile file would stop the board booting at all.
const moduleNs = new Map();

/**
 * `?mock=1` gets a FAKE ESPN slate too.
 *
 * Without this, mock mode would draw its invented leagues against the real
 * slate — which means the pre/in/post rows and the three watch-chip cases
 * (mapped, unmapped, another team's regional) could only be seen on a day when
 * the real world happened to supply them. docs/mock/espn-today.json is
 * invented by tools/make-mock-data.js and is fake by construction.
 *
 * Only for `?mock=1` and Central Wagering's `wager-*` faces. Any other NAMED
 * fixture — `?mock=live.local` above all — exists precisely to grade against
 * real event ids on the real slate, so it keeps the real feed.
 */
const MOCK_ESPN = MOCK && /^(1$|wager-)/.test(MOCK_PARAM);

async function mockSlate() {
  // Re-read every call rather than caching in a module variable, so editing
  // the file during dev lands without a reload. It is a few KB off our own
  // origin; the service worker's stale-while-revalidate means an edit shows up
  // a tick later than the save, which is fine for a mock.
  try {
    const res = await fetch('./mock/espn-today.json', { cache: 'no-store' });
    if (!res.ok) return {};
    const j = await res.json();
    return j && typeof j === 'object' ? j : {};
  } catch {
    return {};
  }
}

const mockEspn = {
  /**
   * The fake slate is keyed by DATE as well as league, because the board can
   * ask for any of the days ahead (CW10): a date it holds nothing for is an
   * empty day, never today's games again. A face may carry `mock_feed`
   * ({empty, fail}: league slugs) for the answers a slate cannot show.
   */
  async fetchScoreboard(league, dateCompact) {
    const slate = await mockSlate();
    const today = String(dateCompact) === compactCtDate(slate.date_ct);
    const feed = state.snapshot?.mock_feed || {};
    if (feed.fail?.includes(league)) throw new Error('mock: this league did not answer');
    if (today && feed.empty?.includes(league)) return [];
    const bucket = today ? slate.leagues : slate.days?.[dateCompact];
    const raw = Array.isArray(bucket?.[league]) ? bucket[league] : [];
    return raw.map((e) => normalizeEvent(e, league)).filter(Boolean);
  },
  async fetchSummary(league, eventId) {
    const slate = await mockSlate();
    return normalizeSummary(slate.summaries?.[eventId], league);
  },
};

/**
 * The LIVE band runs on its own clock — 20s while a game is in progress —
 * independently of the 5-minute snapshot refresh. It re-renders on its own
 * whenever grades move.
 */
const liveBand = createLiveBand(
  (next) => {
    state.live = next;
    renderFeed('live');
  },
  MOCK_ESPN ? mockEspn : {}
);

/**
 * `?mock=1` reaches api.weather.gov NOT AT ALL.
 *
 * The mock's gridpoint and station ids are invented, so every one of those
 * URLs would 404 — and a mock that fires four requests at a federal endpoint
 * to render fake data is not a mock. So the band is handed a client that
 * refuses, which lands the tile on exactly the path the ruling cares most
 * about: `data.fallback`, greyed, with its own `as_of` (W11). The live
 * normalizers are covered by tools/test-weather.js instead, against real NWS
 * shapes, which is where that coverage belongs anyway.
 */
const noWeatherFeed = () => Promise.reject(new Error('mock mode — no NWS'));
const mockNws = {
  fetchAlerts: noWeatherFeed,
  fetchForecast: noWeatherFeed,
  fetchHourly: noWeatherFeed,
  fetchObservation: noWeatherFeed,
};

/**
 * The weather band — its own clock again (5 min, 60 s under a Warning), for
 * the same reason the LIVE band has one: the snapshot's 5-minute refresh is
 * about what the ENGINE published, and the weather on the face is not the
 * engine's.
 */
const weatherBand = createWeatherBand(
  (next) => {
    state.weather = next;
    renderFeed('weather');
  },
  MOCK ? mockNws : {}
);

// --------------------------------------------------------------------- token

/**
 * Identity is one opaque token. It arrives once — via ?t= in a browser tab, or
 * pasted into the gate inside an installed app (iOS launches installed web
 * apps at the manifest start_url with their own storage partition, so ?t=
 * cannot reach them) — is stored in localStorage, and is stripped from the bar.
 */
function bootToken() {
  const fromUrl = params.get('t');
  if (fromUrl) {
    try {
      localStorage.setItem(LS_TOKEN, fromUrl);
    } catch {
      /* private mode — fall back to the in-memory value below */
    }
    params.delete('t');
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
    return fromUrl;
  }
  try {
    return localStorage.getItem(LS_TOKEN) || '';
  } catch {
    return '';
  }
}

let token = bootToken();

// ----------------------------------------------------------------- transport

/**
 * All API calls send the token as a Bearer header, never as ?t=. That keeps it
 * out of the service worker's cache keys, out of any proxy log, and out of the
 * URLs the SW stores for offline replay.
 */
const GET_TIMEOUT_MS = 15_000; // H-27: a stalled GET gives up, and the board falls back to the saved copy

/** An abort signal that fires after `ms` — AbortSignal.timeout where the browser has it. */
function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  if (typeof AbortController === 'undefined') return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${token}` };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  // Reads time out; writes and asks do not (an ask is a paid call with its own clock).
  const signal = method === 'GET' ? timeoutSignal(GET_TIMEOUT_MS) : undefined;
  let res;
  let text;
  try {
    res = await fetch(API + path, { method, headers, body: payload, signal });
    text = await res.text();
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new Error(`timed out — the Worker did not answer in ${GET_TIMEOUT_MS / 1000} s`);
    }
    throw new Error('offline — could not reach the Worker');
  }

  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON error page */
  }

  // H-28: the service worker answered from its cache because the network
  // failed. That is an offline answer, not a live one; the saved copy rides
  // the error so loadData() can still show it under the banner.
  if (res.headers.get('X-Helm-Cached') === '1') {
    const e = new Error('offline — showing the copy this device saved');
    e.saved = data;
    throw e;
  }

  if (!res.ok) {
    const reason = data?.reason || `http ${res.status}`;
    const detail = data?.detail ? ` (${data.detail})` : '';
    const e = new Error(`${reason}${detail}`);
    e.status = res.status;
    e.reason = reason;
    throw e;
  }
  return data;
}

// ------------------------------------------------------------- local cache

function cacheSnapshot(snapshot) {
  try {
    localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ snapshot, cached_at: new Date().toISOString() }));
  } catch {
    /* quota or private mode — the page works without a cache, just not offline */
  }
}

function readCachedSnapshot() {
  try {
    const raw = localStorage.getItem(LS_SNAPSHOT);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.snapshot) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ actions

const actions = {
  /**
   * `{quiet: true}` repaints the header's pending chip and leaves the board
   * alone — renderAll() closes every sheet, and Wren's Questions and Talk
   * faces file their events from inside one (WT10).
   */
  async submitEvent(event, { quiet = false } = {}) {
    if (MOCK) {
      // Mock mode has no Worker. Say so rather than pretending it landed.
      throw new Error('mock mode — events are not sent');
    }
    const stored = await api('/api/event', { method: 'POST', body: event });
    state.pending = [...state.pending, stored];
    if (quiet) renderHeader();
    else renderAll();
    return stored;
  },

  async withdrawEvent(id, { quiet = false } = {}) {
    if (!MOCK) await api(`/api/event/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.pending = state.pending.filter((e) => e.id !== id);
    if (quiet) renderHeader();
    else renderAll();
  },

  /**
   * Brain first (Phase 2, A10): the vault-smart /ask on the mini, through
   * Access; the Worker's snapshot-only /api/ask when the brain is off, down
   * or slow. A `signin` or `cap` failure is thrown for the Ask panel to say.
   */
  async ask(payload) {
    if (MOCK) throw new Error('mock mode — ask is not wired up');
    return askBrainFirst(payload, {
      brainBase: BRAIN_BASE,
      workerAsk: (body) => api('/api/ask', { method: 'POST', body }),
    });
  },

  /**
   * The Yeoman (Y2). One POST, never cached by the SW, never stored. The
   * draft drafts; Matt sends — nothing here or in the tile sends anything.
   */
  async draft(payload) {
    if (MOCK) return mockDraft(payload);
    return api('/api/draft', { method: 'POST', body: payload });
  },

  /**
   * Downlink's Priority tab (N14). No body: GET /api/top, the Worker's
   * cache — null on 204. A body: POST /api/top, which re-ranks only when the
   * Worker says it is due. Never cached by the SW.
   */
  async top(body) {
    if (MOCK) return mockTop(body);
    if (body === undefined) return api('/api/top');
    return api('/api/top', { method: 'POST', body });
  },

  /**
   * A tile asking for the detail sheet. It hands over a title and a builder
   * and never touches the sheet itself — Ask's body stays Ask's.
   */
  openPanel(title, build, tileId) {
    openPanel(title, build, tileId);
  },

  /**
   * One scoreboard call, on demand — the board's day sheet and
   * nothing else. The LIVE band owns every CLOCKED fetch; this is a single
   * user-initiated call with no clock behind it, so it has no place in the
   * band's plan. Routed through here rather than imported by the tile so that
   * `?mock=1` still reaches no origin at all.
   */
  fetchScoreboard: MOCK_ESPN ? mockEspn.fetchScoreboard : realFetchScoreboard,

  /**
   * One summary call, on demand — a board row's fold opening on a game
   * that has started (S3). Same reasoning as the line above: a tap, not a
   * clock, so it is not the band's; routed through here so `?mock=1` reaches
   * no origin.
   */
  fetchSummary: MOCK_ESPN ? mockEspn.fetchSummary : realFetchSummary,

  /** A spoken message's address, for the tile that places its play control (Hunter's). */
  spokenSrc,

  openAsk(tileId, data) {
    openSheet();
    if (askController && tileId) askController.pin(tileId, pinData(tileId, data), REGISTRY[tileId]?.title || tileId, data);
    else if (askController) askController.focus();
  },
};

/**
 * What `?` hands Ask (H2-40): the tile's data, or, for a card that draws other
 * tiles, its data and theirs keyed by tile id. Both rails take any JSON here.
 */
function pinData(id, data) {
  const draws = REGISTRY[id]?.draws;
  if (!draws) return data;
  const tiles = state.snapshot?.tiles || {};
  return Object.fromEntries([[id, data ?? null], ...draws.map((d) => [d, tiles[d]?.data ?? null])]);
}

/**
 * `?mock=1`'s /api/draft: a canned answer in the Worker's contract shape, with
 * ONE bracketed blank, so the sheet — read line, fill-in line, nudges, copy,
 * hand-off — can be exercised with no Worker and no model. Invented text.
 */
function mockDraft(req) {
  const name = req?.to?.name || 'there';
  const nudged = req?.nudge ? `\n\n(mock draft · nudged ${req.nudge})` : '';
  const answer = {
    read: req?.mode === 'compose' ? 'Starting a new conversation.' : 'They want to know where things stand.',
    assumed: req?.intent ? null : 'Assumed you want to confirm and give a price.',
    subject: req?.channel === 'email' ? 'Following up' : null,
    draft: `Hi ${name},\n\nThanks for checking in. We can do that for [PRICE] and I'll let you know as soon as it's on the way.${nudged}`,
    blanks: ['PRICE'],
    usd: 0,
    mode: 'draft',
  };
  return new Promise((resolve) => setTimeout(() => resolve(answer), 450));
}

/**
 * `?mock=1`'s /api/top: docs/mock/top.json (invented by make-mock-data.js
 * --top). A POST answers `fresh:false`, like a warm cache.
 */
async function mockTop(body) {
  let top = null;
  try {
    const res = await fetch('./mock/top.json', { cache: 'no-store' });
    if (res.ok) top = await res.json();
  } catch {
    /* no mock list: no Priority tab */
  }
  return !top || body === undefined ? top : { ...top, fresh: false };
}

// -------------------------------------------------------------------- load

async function loadData() {
  if (MOCK) {
    // Dev path. The mock file is fake by construction; see tools/make-mock-data.js.
    const [snapRes, pendRes] = await Promise.all([
      fetch(MOCK_FILE, { cache: 'no-store' }),
      fetch('./mock/pending.json', { cache: 'no-store' }).catch(() => null),
    ]);
    if (!snapRes.ok) throw new Error(`There is no mock named ${MOCK_PARAM} on this server.`);
    state.snapshot = await snapRes.json();
    state.pending = pendRes && pendRes.ok ? await pendRes.json() : [];
    state.me = { name: 'Matt (mock)' };
    state.cachedAt = new Date().toISOString();
    state.offline = false;
    state.error = null;
    return;
  }

  try {
    const data = await api('/api/data');
    state.me = data.me || null;
    state.snapshot = data.snapshot || null;
    state.pending = Array.isArray(data.pending) ? data.pending : [];
    state.cachedAt = new Date().toISOString();
    state.offline = false;
    state.error = data.snapshot_error || null;
    if (state.snapshot) cacheSnapshot(state.snapshot);
  } catch (e) {
    // H-26: a rejected token is never papered over with the cache — it goes to
    // the token gate, or a phone whose token was rotated shows an old board
    // under "Worker unreachable" forever (the installed app cannot get ?t=).
    if (e.status === 401) throw e;
    // Rule 8: fall back to the last good snapshot rather than a blank page.
    // The service worker's saved copy (H-28) stands in when this device's own
    // is gone (private mode, cleared storage); its age is then unknown.
    const cached = readCachedSnapshot() || (e.saved?.snapshot ? { snapshot: e.saved.snapshot, cached_at: null } : null);
    if (cached) {
      state.snapshot = cached.snapshot;
      state.cachedAt = cached.cached_at;
      state.offline = true;
      state.error = e.message;
    } else {
      state.snapshot = null;
      state.offline = true;
      state.error = e.message;
      throw e;
    }
  }
}

// ------------------------------------------------------------------ render

/** Right-click -> Explain, on every card. */
function attachExplain(card, tileId, data) {
  const open = () => actions.openAsk(tileId, data);

  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    open();
  });
}

/**
 * Does this tile's module take responsibility for reporting its own trouble?
 *
 * Opt-IN, and strictly so: `=== true` rather than truthiness, and anything
 * that is not a loaded module namespace answers no. A tile that never heard
 * of the flag — which is every tile but `newsstand` — keeps the shell's red
 * line exactly as before.
 */
function ownsErrorLine(id) {
  const ns = moduleNs.get(id);
  return !!ns && ns.ownsErrorLine === true;
}

/**
 * A spoken message's address (Hunter-Messages-Spec Part 3), built at tap time:
 * the Worker, the slot, this page's token and the hash. A tile that places a
 * play control (`lib/spoken.js`) gets this through `actions.spokenSrc`, so the
 * token never leaves the shell.
 */
function spokenSrc(slot, hash) {
  return spokenUrl(API, token, slot, hash);
}

/** The shared actions, with openPanel tagged by the tile that asked (WT14). */
function tileActions(id) {
  return { ...actions, openPanel: (title, build) => openPanel(title, build, id) };
}

function tileCard(id, entry, tile) {
  // An ASK-band tile with no snapshot entry renders from nothing rather than
  // as rule 9's "missing". The Yeoman now has a producer (Wren, WT3), so this
  // only covers a snapshot the engine wrote before it — or a run it skipped.
  if (!tile && entry?.band === 'ASK') tile = { band: 'ASK', status: 'ok', error: null, data: null };
  // The WSS card draws four more payloads, so its own being absent must not
  // take them with it (WH10): the module is still called, and says so.
  if (!tile && id === 'wss_gm') tile = { status: 'missing', error: null, data: null };
  const title = entry?.title || id;
  const status = tile?.status || (tile ? 'ok' : 'missing');
  const degraded = status === 'error' || status === 'stale' || status === 'missing';

  // `data-tile` is the one per-tile hook the stylesheet gets (WT14).
  const card = el('section', { cls: `card ${degraded ? 'card-degraded' : ''}`.trim(), attrs: { 'data-tile': id } });

  // The head's one slot a tile may write in (`ctx.readout`, HS4/HS14: Hunter
  // and Comms); left empty, it takes no room.
  const readout = el('span', { cls: 'card-readout' });
  const head = el('div', { cls: 'card-head' }, [
    el('h2', { cls: 'card-title', text: title }),
    el('div', { cls: 'card-head-right' }, [
      readout,
      degraded ? pill(status, status === 'error' ? 'bad' : 'warn') : null,
      el('button', {
        cls: 'explain-btn',
        text: '?',
        attrs: { type: 'button', title: 'Explain this tile', 'aria-label': `Explain ${title}` },
        on: {
          click: (e) => {
            e.stopPropagation();
            actions.openAsk(id, tile?.data);
          },
        },
      }),
    ]),
  ]);
  card.appendChild(head);

  const body = el('div', { cls: 'card-body' });
  card.appendChild(body);

  if (!tile) {
    // Registered here but absent from the snapshot (rule 9).
    body.appendChild(empty('Not in this snapshot.'));
  } else {
    // The shell paints the error line for every tile, EXCEPT one that has
    // said it would rather say it itself. `newsstand` is the case that forced
    // this: dozens of feeds means one is rate-limited most runs, and a raw
    // "HTTP Error 429" across the top turns a working aggregator into a red
    // card, where "36 OF 40 SOURCES" and a ⚠︎ is the same fact in a form Matt
    // can act on. Declared by the MODULE and honoured here, so the shell stays
    // the only thing that touches the shell's own markup.
    if (tile.error && !ownsErrorLine(id)) {
      body.appendChild(el('p', { cls: 'card-error', text: String(tile.error) }));
    }

    const mod = modules.get(id);
    try {
      // A module may ask for the grey without a status of its own — Wren gone
      // silent (WT18) is healthy data about an unhealthy pass. Exactly true;
      // the status pill stays the status's.
      if (moduleNs.get(id)?.greys?.(tile) === true) card.classList.add('card-degraded');
      if (mod) {
        const teardown = mod(body, tile, { id, title, readout, snapshot: state.snapshot, get pending() { return state.pending; }, actions: tileActions(id), live: state.live, weather: state.weather });
        // A tile that started a clock hands back its teardown (bets_live's
        // graded-ago stamp); it is run before that card is drawn again —
        // by renderAll for the whole board, by renderFeed for one card.
        if (typeof teardown === 'function') {
          teardown.tile = id; // renderFeed retires one card's without touching the rest
          (state.tileTeardowns ||= []).push(teardown);
        }
      } else {
        genericCard(body, tile);
      }
    } catch (e) {
      // One bad tile must never take the page down.
      clear(body);
      card.classList.add('card-degraded');
      body.appendChild(el('p', { cls: 'card-error', text: `This tile failed to render: ${e.message}` }));
    }

    if (tile.updated_at) {
      card.appendChild(
        el('div', { cls: 'card-foot', text: `updated ${ago(tile.updated_at)} · ${ctTime(tile.updated_at)} CT` })
      );
    }
  }

  attachExplain(card, id, tile?.data);
  return card;
}

function renderBanner() {
  const bar = document.getElementById('banner');
  clear(bar);
  bar.className = 'banner';

  if (MOCK) {
    bar.classList.add('banner-info', 'show');
    bar.appendChild(el('span', { text: 'mock data — no Worker, no real anything' }));
    return;
  }

  if (state.offline) {
    const since = state.cachedAt ? ago(state.cachedAt) : 'unknown';
    bar.classList.add('banner-warn', 'show');
    bar.appendChild(el('span', { text: `Worker unreachable — showing cached snapshot from ${since}` }));
    if (state.error) bar.appendChild(el('span', { cls: 'banner-detail', text: state.error }));
    return;
  }

  const age = state.cachedAt ? Date.now() - Date.parse(state.cachedAt) : 0;
  if (age > STALE_AFTER_MS) {
    bar.classList.add('banner-warn', 'show');
    bar.appendChild(el('span', { text: `stale since ${ago(state.cachedAt)}` }));
  }
}

/**
 * The weather tile's Warning banner (Weather spec, W6).
 *
 * A Warning is the one thing on this board loud enough to leave its own tile,
 * so it paints a strip above the grid: `⚠️ {event} · until {h:mm}`. Watches and
 * advisories stay inside the tile where they belong.
 *
 * Three things it deliberately does NOT do:
 *   - it never opens anything. The Helm is opened for a reason and does not get
 *     to hijack it, so there is no auto-open and the strip is not a link.
 *   - it is not a push. H10 is unruled; this is as loud as the tile gets.
 *   - it never remembers a dismissal in localStorage. Dismissed lives in this
 *     module variable and dies with the page, because a tornado warning that
 *     stays dismissed across a reload is a bug with a body count.
 *
 * The warning comes from the weather module's own export rather than from a
 * static import, so a tile file that fails to load costs the banner and
 * nothing else.
 */
let bannerDismissed = null; // the alert id the session has waved away

function renderBoardBanner() {
  const bar = document.getElementById('board-banner');
  if (!bar) return;
  clear(bar);
  bar.classList.remove('show');

  let warn = null;
  try {
    const ns = moduleNs.get('weather');
    const fn = ns && typeof ns.activeWarning === 'function' ? ns.activeWarning : null;
    if (fn) warn = fn(state.snapshot?.tiles?.weather || null, state.weather);
  } catch {
    /* rule 8: a broken banner must never take the board with it */
  }

  if (!warn) return;
  // A NEW warning shows even if an older one was dismissed — the id is the
  // alert's, not a global "hush".
  if (bannerDismissed && bannerDismissed === warn.id) return;

  bar.classList.add('show');
  bar.appendChild(el('span', { cls: 'board-banner-text', text: warn.text }));
  if (warn.more) bar.appendChild(el('span', { cls: 'board-banner-more', text: `+${warn.more}` }));
  bar.appendChild(
    el('button', {
      cls: 'board-banner-x',
      text: '\u00d7',
      attrs: { type: 'button', 'aria-label': `Dismiss the ${warn.event} banner` },
      on: {
        click: () => {
          bannerDismissed = warn.id;
          renderBoardBanner();
        },
      },
    })
  );
}

/**
 * The build chip beside the wordmark. Written once at boot — it cannot change
 * without a reload, and it must be on screen even when boot() bails at the
 * token gate, because "which build is this phone running" is the first
 * question worth answering when the board looks wrong.
 */
function renderVersion() {
  const chip = document.getElementById('version-chip');
  if (chip) chip.textContent = APP_VERSION_LABEL;
}

function renderHeader() {
  const sub = document.getElementById('subhead');
  clear(sub);
  // The whole line comes from lib/header.js, which has no way to reach
  // state.me — that is the point of it being a separate, tested function.
  sub.appendChild(el('span', { text: subheadText(state.snapshot) }));

  const count = state.pending.length;
  const chip = document.getElementById('pending-chip');
  clear(chip);
  if (count) {
    chip.appendChild(pill(`${count} pending`, 'pending'));
    chip.classList.add('show');
  } else {
    chip.classList.remove('show');
  }
}

/**
 * A feed ticked — redraw the cards that read it, and only those.
 *
 * The LIVE band reports every 20 seconds on a game night. Rebuilding the whole
 * board for it meant eighteen cards torn down and re-laid to change two: every
 * image re-requested, every tile's open/closed state at the mercy of its own
 * bookkeeping, and a scroll that could jump under a thumb. The registry says
 * which tiles read which feed (`feed:`), so the swap is one card for one card
 * and the rest of the board never notices.
 *
 * Falls back to the full render whenever there is no board to patch.
 */
function renderFeed(feed) {
  // A token gate on screen stays until a token gets past it: a feed tick
  // must not fall through to renderAll() and paint the saved board over it (H-26).
  if (document.querySelector('#board > .gate')) return;
  const grid = document.querySelector('#board > .grid');
  const tiles = state.snapshot?.tiles;
  if (!grid || !tiles || typeof tiles !== 'object') {
    renderAll();
    return;
  }
  renderBanner();
  renderBoardBanner();
  renderHeader();
  for (const [id, entry] of Object.entries(REGISTRY)) {
    if (entry.feed !== feed) continue;
    const old = grid.querySelector(`.card[data-tile="${id}"]`);
    if (!old) continue;
    const mine = (state.tileTeardowns || []).filter((fn) => fn.tile === id);
    state.tileTeardowns = (state.tileTeardowns || []).filter((fn) => fn.tile !== id);
    for (const fn of mine) {
      try { fn(); } catch { /* rule 8 */ }
    }
    old.replaceWith(tileCard(id, entry, tiles[id] || null));
  }
}

function renderAll() {
  renderBanner();
  renderBoardBanner();
  renderHeader();

  // The board is about to be replaced: stop whatever the last one started.
  // One that throws is swallowed — a clock is never worth a blank page.
  for (const fn of state.tileTeardowns || []) {
    try { fn(); } catch { /* rule 8 */ }
  }
  state.tileTeardowns = [];

  const main = document.getElementById('board');
  clear(main);

  const tiles = state.snapshot?.tiles;
  if (!tiles || typeof tiles !== 'object') {
    main.appendChild(
      el('div', { cls: 'card card-degraded' }, [
        el('div', { cls: 'card-head' }, [el('h2', { cls: 'card-title', text: 'No snapshot' })]),
        el('div', { cls: 'card-body' }, [
          empty(state.error || 'Nothing published yet. The engine publishes to /api/admin/publish.'),
        ]),
      ])
    );
    return;
  }

  // Union of what the snapshot carries and what the registry knows about, so
  // both directions of drift render something (rule 9).
  const ids = new Set([...Object.keys(REGISTRY), ...Object.keys(tiles)]);

  // One flat grid in the registry's order (ruling, 2026-09-20). `band` groups
  // nothing. The ask tile is kept off the board BY ID, because that panel
  // lives in the sheet; any other ASK-band tile (the Yeoman) has a face.
  const items = [];
  for (const id of ids) {
    const entry = REGISTRY[id];
    if (id === 'ask') continue;
    if (entry?.dataOnly) continue; // drawn by another tile (CA1)
    items.push({ id, entry, tile: tiles[id] || null });
  }

  // An unregistered snapshot tile has no position, so it sorts to the end at
  // 500 and renders its generic card there rather than anywhere surprising.
  items.sort(
    (a, b) => (a.entry?.position ?? 500) - (b.entry?.position ?? 500) || a.id.localeCompare(b.id)
  );

  const grid = el('div', { cls: 'grid' });
  for (const { id, entry, tile } of items) grid.appendChild(tileCard(id, entry, tile));
  main.appendChild(grid);
}

// ------------------------------------------------------------- module load

/**
 * Import every registered render module up front. A module that fails to load
 * is recorded as null and its tile falls back to the generic card — a typo in
 * one tile file must not blank the board.
 */
async function loadModules() {
  await Promise.all(
    Object.entries(REGISTRY).map(async ([id, entry]) => {
      // `ask` is imported once by mountAsk(), not here.
      if (!entry.module || id === 'ask') return;
      try {
        const m = await import(entry.module);
        moduleNs.set(id, m);
        modules.set(id, typeof m.render === 'function' ? m.render : null);
      } catch (e) {
        console.warn(`tile module failed to load: ${id}`, e.message);
        modules.set(id, null);
      }
    })
  );
}

// -------------------------------------------------------------- ask sheet

/**
 * Keyboard-aware sheets.
 *
 * Both sheets are `position: fixed`, which anchors them to the LAYOUT viewport
 * — the one the on-screen keyboard does not shrink. Left alone, iOS draws the
 * keyboard over the composer and then scrolls the page to chase the focused
 * input, which is exactly the floating-input-in-a-void Matt photographed.
 *
 * So the CSS reads two numbers from visualViewport instead:
 *
 *   --kb    how much of the bottom edge the keyboard is covering right now
 *   --vvh   how much height is actually visible
 *
 * and the sheets sit on --kb and cap their scrollers against --vvh. Nothing
 * scrolls and nothing jumps: the sheet simply stops where the keyboard starts.
 *
 * `bottom`, not `transform`, carries --kb — transform is already spoken for by
 * the open/close slide, and a 200ms transition on it would make the sheet lag
 * the keyboard by a fifth of a second on every keystroke that resizes it.
 */
let viewportTracked = false;
function trackViewport() {
  // boot() runs again when a token is pasted at the gate; the listeners below
  // are for the life of the page, not the life of a boot.
  if (viewportTracked) return;
  viewportTracked = true;

  const root = document.documentElement;
  const vv = window.visualViewport;

  if (!vv) {
    // Desktop Firefox and anything older. No keyboard to dodge; --kb stays 0
    // and the caps fall back to the layout viewport.
    root.style.setProperty('--vvh', `${window.innerHeight}px`);
    window.addEventListener('resize', () =>
      root.style.setProperty('--vvh', `${window.innerHeight}px`)
    );
    return;
  }

  const sync = () => {
    // offsetTop is how far the visual viewport has been scrolled down inside
    // the layout viewport. Without it, a page iOS has already scrolled reports
    // a keyboard taller than it is and the sheet lifts clean off the screen.
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    root.style.setProperty('--kb', `${Math.round(kb)}px`);
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
  };

  sync();
  vv.addEventListener('resize', sync);
  vv.addEventListener('scroll', sync);
  // Rotation settles after the resize event fires, so measure again once it has.
  window.addEventListener('orientationchange', () => setTimeout(sync, 250));
}

/**
 * Two sheets share one scrim: Ask, which is mounted once and keeps its
 * transcript alive in a closure, and the generic detail panel, which any tile
 * can fill and which is cleared on every open. Nothing is ever rendered into
 * Ask's body but Ask, and only one sheet is ever up at a time.
 *
 * The scrim is DERIVED from the two rather than toggled by each handler — the
 * version that was not left a dead scrim over the board whenever a sheet
 * closed underneath it.
 */
function syncScrim() {
  const open =
    document.getElementById('sheet').classList.contains('open') ||
    document.getElementById('panel').classList.contains('open');
  document.getElementById('scrim').classList.toggle('open', open);
}

/**
 * A panel body that started something — the cards sheet's auction clock — hands
 * back a teardown, and the shell owns calling it. Without this the interval
 * would go on beating against nodes nobody can see, and a second open would
 * leave two of them running.
 *
 * A teardown that throws is swallowed: a sheet failing to close cleanly must
 * never take the board down with it (rule 8).
 */
let panelTeardown = null;

function tearDownPanel() {
  const fn = panelTeardown;
  panelTeardown = null;
  if (typeof fn !== 'function') return;
  try { fn(); } catch { /* a closing sheet is not worth a blank page */ }
}

function openSheet() {
  tearDownPanel();
  document.getElementById('panel').classList.remove('open');
  document.getElementById('sheet').classList.add('open');
  syncScrim();
}

function closeSheet() {
  document.getElementById('sheet').classList.remove('open');
  syncScrim();
}

function closePanel() {
  tearDownPanel();
  document.getElementById('panel').classList.remove('open');
  syncScrim();
}

function closeAll() {
  tearDownPanel();
  document.getElementById('sheet').classList.remove('open');
  document.getElementById('panel').classList.remove('open');
  syncScrim();
}

/**
 * The detail panel. `build` fills the body; a builder that throws greys the
 * panel rather than the board (rule 8). A builder may return a teardown —
 * see `tearDownPanel` — and the one already in flight is always run first, so
 * opening a second sheet can never leave the first one's clock behind.
 */
function openPanel(title, build, tileId) {
  tearDownPanel();
  // The panel wears the opening tile's id, as its card does (WT14) — Wren's
  // sheet is the one stylesheet scope that reads it. No id, no attribute.
  const panel = document.getElementById('panel');
  if (tileId) panel.setAttribute('data-tile', String(tileId));
  else panel.removeAttribute('data-tile');
  const body = document.getElementById('panel-body');
  clear(body);
  document.getElementById('panel-title').textContent = String(title || '');
  try {
    panelTeardown = build(body) || null;
  } catch (e) {
    clear(body);
    body.appendChild(el('p', { cls: 'card-error', text: `This panel failed to render: ${e.message}` }));
  }
  document.getElementById('sheet').classList.remove('open');
  document.getElementById('panel').classList.add('open');
  syncScrim();
  body.scrollTop = 0;
}

async function mountAsk() {
  const body = document.getElementById('sheet-body');
  try {
    const m = await import(REGISTRY.ask.module);
    // Rendered exactly once — the transcript lives inside that closure.
    askController = m.render(body, state.snapshot?.tiles?.ask || { data: {} }, {
      id: 'ask',
      actions,
    });
  } catch (e) {
    clear(body);
    body.appendChild(el('p', { cls: 'card-error', text: `Ask panel failed to load: ${e.message}` }));
  }

  document.getElementById('ask-fab').addEventListener('click', () => {
    openSheet();
    askController?.focus();
  });
  document.getElementById('scrim').addEventListener('click', closeAll);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.getElementById('panel-close').addEventListener('click', closePanel);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAll();
  });
}

// ------------------------------------------------------------------- gates

function showGate(title, lines, { tokenForm = false } = {}) {
  const main = document.getElementById('board');
  clear(main);
  document.getElementById('banner').classList.remove('show');
  const bb = document.getElementById('board-banner');
  if (bb) { clear(bb); bb.classList.remove('show'); }
  const body = el('div', { cls: 'card-body' }, lines.map((l) => el('p', { cls: 'gate-line', text: l })));
  if (tokenForm) {
    // An installed iOS web app launches at the manifest's start_url, not the
    // bookmarked URL, and has its own storage partition — so ?t= can never
    // reach it. The token is pasted once here instead and stored in that
    // partition. Same box also rescues a plain tab whose storage was cleared.
    const input = el('input', { cls: 'gate-input', attrs: { id: 'gate-token', type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'paste token' } });
    const btn = el('button', { cls: 'gate-btn', attrs: { id: 'gate-save', type: 'button' }, text: 'Save token' });
    const submit = () => {
      if (btn.disabled) return; // one tap, one start (H2-51)
      const v = (input.value || '').trim();
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(v)) { input.classList.add('bad'); return; }
      try { localStorage.setItem(LS_TOKEN, v); } catch { /* private mode */ }
      token = v;
      btn.disabled = true;
      // boot() exited early at the gate, so modules + the ask sheet are not
      // loaded yet; a rejected-token gate arrives after boot, so only refresh.
      if (modules.size) refresh(); else boot();
    };
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    body.appendChild(el('div', { cls: 'gate-form' }, [input, btn]));
  }
  main.appendChild(
    el('div', { cls: 'card gate' }, [
      el('div', { cls: 'card-head' }, [el('h2', { cls: 'card-title', text: title })]),
      body,
    ])
  );
}

// -------------------------------------------------------------------- boot

/**
 * H-27: the first load paints the board this device saved before the network
 * answers, so one stalled bar of LTE never shows a blank page. The fetch that
 * follows repaints it live, or marks it offline, or hands a 401 to the gate.
 */
function paintCached() {
  const cached = readCachedSnapshot();
  if (!cached) return;
  state.snapshot = cached.snapshot;
  state.cachedAt = cached.cached_at;
  state.offline = false;
  state.error = null;
  renderAll();
}

async function refresh() {
  if (!MOCK && !token) return; // nothing to ask with, and the gate's box may be half typed (S4-e)
  if (!MOCK && !state.snapshot) paintCached();
  const sent = token;
  try {
    await loadData();
    renderAll();
    // A hidden tab's bands are stopped on purpose; its return starts them.
    if (!state.offline && document.visibilityState !== 'hidden') startLiveBand();
  } catch (e) {
    if (e.status === 401) {
      if (sent !== token) return; // a late answer about a token since replaced (H2-50)
      try {
        localStorage.removeItem(LS_TOKEN);
      } catch {
        /* ignore */
      }
      token = '';
      showGate('Token rejected', [
        'The Worker did not recognise this token. Paste the current one below.',
      ], { tokenForm: true });
      return;
    }
    if (MOCK) {
      showGate('Mock not found', [e.message]);
      return;
    }
    showGate('Cannot reach the Worker', [
      e.message || 'unknown error',
      'No cached snapshot is available on this device yet.',
    ]);
  }
}

/**
 * Manual refresh: snapshot + live band + a shell-update check, in one tap.
 * Cannot run the engine — it re-reads what is already published (rule 2).
 */
async function refreshAll() {
  const btn = document.getElementById('refresh-btn');
  if (!btn || btn.classList.contains('busy')) return;
  btn.classList.add('busy');
  try {
    await refresh();
    liveBand.refreshNow(() => state.snapshot);
    weatherBand.refreshNow(() => state.snapshot);
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      if (reg) reg.update().catch(() => {});
    }
  } finally {
    setTimeout(() => btn.classList.remove('busy'), 400);
  }
}

/**
 * Start the LIVE bands once there is a snapshot telling them what to watch.
 * Two bands, two clocks: scores move on ESPN's, weather on the NWS's. Called
 * after every good refresh too: a band that stopped at the last final, or one
 * never started, starts; one that is running is left alone (H2-19, H2-44).
 */
function startLiveBand() {
  if (!state.snapshot) return;
  liveBand.wake(() => state.snapshot);
  weatherBand.wake(() => state.snapshot);
}

/**
 * `?tile=<id>` (Wren-Tile-Spec WT5 — the brief's push lands here): open that
 * card's sheet once on load, then strip the param so a reload does not reopen
 * it. Plain https query, no scheme; only a module that exports `openSheet`
 * has a sheet to open, and anything else is ignored.
 */
function openFromQuery() {
  const id = params.get('tile');
  if (id === null) return;
  params.delete('tile');
  const qs = params.toString();
  history.replaceState(null, '', location.pathname + (qs ? `?${qs}` : '') + location.hash);
  if (!/^[a-z0-9_]{1,40}$/.test(id) || id === 'ask') return;
  const ns = moduleNs.get(id);
  if (!ns || typeof ns.openSheet !== 'function') return;
  const entry = REGISTRY[id];
  let tile = state.snapshot?.tiles?.[id] || null;
  if (!tile && entry?.band === 'ASK') tile = { band: 'ASK', status: 'ok', error: null, data: null };
  try {
    ns.openSheet(tile, { id, title: entry?.title || id, snapshot: state.snapshot, get pending() { return state.pending; }, actions: tileActions(id), live: state.live, weather: state.weather });
  } catch {
    /* rule 8: a sheet that will not open leaves the board as it was */
  }
}

async function boot() {
  renderVersion();
  trackViewport();

  if (!MOCK && !token) {
    showGate('No token', [
      'The Helm needs its token once. Paste it below and it is remembered on this device.',
    ], { tokenForm: true });
    return;
  }

  await loadModules();
  await mountAsk();
  document.getElementById('refresh-btn')?.addEventListener('click', refreshAll);
  await refresh();
  startLiveBand();
  openFromQuery();

  // Foreground refresh only — a backgrounded phone should not poll.
  setInterval(() => {
    if (document.visibilityState === 'visible') refresh();
  }, DATA_REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      // A phone in a pocket has no business hitting ESPN every 20 seconds,
      // and none at all polling the NWS (W5).
      liveBand.stop();
      weatherBand.stop();
      return;
    }
    refresh();
    // Scores may have moved a long way while the tab was hidden — and so may
    // the sky. Both bands fetch immediately on the way back in.
    liveBand.start(() => state.snapshot);
    weatherBand.start(() => state.snapshot);
  });
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* offline support is a bonus, never a requirement */
    });
  });
  // When a new service worker takes over (skipWaiting + clients.claim), the
  // page that triggered the update is still running the OLD shell from cache.
  // Reload once so a deploy lands on the first open, not the second. The guard
  // stops a reload loop if the controller flips twice during install.
  // The first install is not a takeover: this page came off the network, and
  // clients.claim() takes control of it with no reload (S4-e).
  let controlled = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded || !navigator.serviceWorker.controller) return;
    if (!controlled) {
      controlled = true;
      return;
    }
    reloaded = true;
    location.reload();
  });
}

boot();
