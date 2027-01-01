/**
 * The Helm — service worker.
 *
 *   shell      stale-while-revalidate (instant open, updates in the background)
 *   /api/data  network-first, cache fallback (the offline snapshot)
 *   /api/ask   NEVER cached — answers are one-shot and can contain anything
 *   /api/draft NEVER cached (Yeoman Y13) — a pasted message and its draft
 *              live in the sheet's memory and nowhere else
 *   /api/top   NEVER cached — the Worker's KV is the ranked list's cache (N14)
 *   /api/spoken/  NEVER cached — a spoken message is fetched on the tap and only then
 *              (Spoken-Messages-Spec Part 3); the Worker answers it no-store
 *   ESPN       NEVER cached — a stale score is worse than no score
 *   *.weather.gov  NEVER cached (Weather spec, W3) — a cached forecast is a
 *              stale forecast, and the RIDGE radar loop is a 1 MB GIF that
 *              would evict the shell from the cache inside a week
 *
 * Bump CACHE_VERSION to evict the old shell on deploy.
 */

const CACHE_VERSION = 'helm-v139';
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const DATA_CACHE = `${CACHE_VERSION}-data`;

const SHELL = [
  './',
  './index.html',
  './app.js',
  './config.js',
  './style.css',
  './manifest.webmanifest',
  './lib/bets.js',
  './lib/brain.js',
  './lib/dom.js',
  './lib/fmt.js',
  './lib/header.js',
  './lib/spark.js',
  './lib/spoken.js',
  './lib/wx-icons.js',
  './live/band.js',
  './live/board-filter.js',
  './live/espn.js',
  './live/graders.js',
  './live/lean.js',
  './live/nws.js',
  './live/plays.js',
  './tiles/_registry.js',
  './tiles/ask.js',
  './tiles/bets_ledger.js',
  './tiles/bets_live.js',
  './tiles/calendar.js',
  './tiles/captains_log.js',
  './tiles/cards.js',
  './tiles/doc.js',
  './tiles/entertainment.js',
  './tiles/hunter.js',
  './tiles/newsstand.js',
  './tiles/nutrition.js',
  './tiles/purser_due.js',
  './tiles/ship_status.js',
  './tiles/today_games.js',
  './tiles/weather.js',
  './tiles/wss_ap.js',
  './tiles/wss_gm.js',
  './tiles/wss_invoices.js',
  './tiles/wss_tape.js',
  './tiles/wss_traffic.js',
  './tiles/yeoman.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

/** What the board cannot open without: the page (`./` is index.html), every script, the stylesheet. */
const NEEDED = /(\/|\.html|\.js|\.css)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL_CACHE)
      // A missing icon must not fail the install; the page, a script or a
      // stylesheet must (H2-49): a failed install never activates, so the
      // cache that works is kept and the browser tries again later.
      // cache: 'reload' — precache from the NETWORK, never the HTTP cache.
      // GitHub Pages serves max-age=600; without this, a new SW version
      // re-bottles the previous deploy's files under a new cache name and a
      // deploy never lands on the phone (found 2026-09-17, three deploys deep).
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch((err) => { if (NEEDED.test(u)) throw err; }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !k.startsWith(CACHE_VERSION)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

/**
 * H-28 (review 2026-11-30): a snapshot served from this cache because the
 * network failed says so. Served as a plain 200 it read as live, so an offline
 * board showed no "stale since" banner. The Worker is cross-origin, so the
 * page can read the mark only if the response exposes it.
 */
function markCached(hit) {
  const headers = new Headers(hit.headers);
  headers.set('X-Helm-Cached', '1');
  headers.set('Access-Control-Expose-Headers', 'X-Helm-Cached');
  return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache: live scores, live weather, the brain, and anything from /ask
  // or /draft. (The brain's /ask is a POST and bails above anyway; the
  // hostname check keeps any future GET to it out of the cache too.)
  // The weather.gov bail covers BOTH amended origins — api.weather.gov, whose
  // whole point is being current, and radar.weather.gov, whose loop is ~1 MB
  // a pull and must never be allowed near a cache the shell also lives in.
  if (
    url.hostname.endsWith('espn.com') ||
    url.hostname.endsWith('weather.gov') ||
    url.hostname === 'brain.lannyai.com' ||
    url.pathname.endsWith('/api/ask') ||
    url.pathname.endsWith('/api/draft') ||
    url.pathname.endsWith('/api/top') ||
    url.pathname.includes('/api/spoken/')
  )
    return;

  // Network-first for the snapshot, so a live Worker always wins.
  if (url.pathname.endsWith('/api/data')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(DATA_CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => (hit ? markCached(hit) : Response.error())))
    );
    return;
  }

  // Everything else is shell: stale-while-revalidate.
  if (url.origin === location.origin) {
    // A page load is the one saved page whatever its query string (H2-48).
    const key = req.mode === 'navigate' ? url.origin + url.pathname : req;
    e.respondWith(
      caches.match(key).then((hit) => {
        // Revalidate against the server, not the 10-minute HTTP cache.
        const net = fetch(new Request(req, { cache: 'no-cache' }))
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((c) => c.put(key, copy));
            }
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
  }
});
