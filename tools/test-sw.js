#!/usr/bin/env node
/**
 * The Helm — service worker policy tests. Node, zero deps.
 *
 *   node tools/test-sw.js
 *
 * sw.js cannot be exercised in a normal test runner, so it is evaluated in a
 * vm with stubbed globals and its listeners are driven directly.
 *
 * What matters here is the routing policy, because getting it wrong fails
 * silently and badly: a cached ESPN response shows a stale score as if it were
 * live, and a cached /ask response replays one answer forever. "Never cached"
 * is asserted by checking that respondWith is not called at all, which leaves
 * the request to the browser's default path.
 */

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const REGISTRY_SRC = fs.readFileSync(path.join(__dirname, '..', 'docs', 'tiles', '_registry.js'), 'utf8');
/** Every tile module the registry knows about — the precache list must cover them. */
const TILE_MODULES = [...REGISTRY_SRC.matchAll(/module:\s*'\.\/(tiles\/[a-z0-9_]+\.js)'/gi)].map((m) => m[1]);
const ORIGIN = 'https://mlancourt.github.io';

// Read the version out of the source rather than hardcoding it, so bumping
// CACHE_VERSION on a deploy does not fail these tests for the wrong reason.
const VERSION = (SRC.match(/CACHE_VERSION\s*=\s*'([^']+)'/) || [])[1];
if (!VERSION) {
  console.error('could not find CACHE_VERSION in sw.js');
  process.exit(1);
}
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = `${VERSION}-data`;
const STALE_CACHE = 'helm-v0-shell';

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

/** Build a fresh sandbox with instrumented caches + fetch. */
function makeWorld({ netOk = true, cacheHas = true } = {}) {
  const log = { puts: [], added: [], deleted: [], opened: [], skipWaiting: 0, claimed: 0 };

  const cacheObj = (name) => ({
    put: async (req, res) => log.puts.push({ cache: name, url: req.url ?? String(req), res }),
    add: async (u) => {
      if (String(u).includes('MISSING')) throw new Error('404');
      log.added.push(String(u));
    },
    keys: async () => [],
  });

  const caches = {
    _names: [SHELL_CACHE, DATA_CACHE, STALE_CACHE, 'stray-cache'],
    open: async (name) => {
      log.opened.push(name);
      return cacheObj(name);
    },
    keys: async () => caches._names,
    delete: async (name) => {
      log.deleted.push(name);
      return true;
    },
    match: async (key) =>
      (typeof cacheHas === 'function' ? cacheHas(String(key.url ?? key)) : cacheHas)
        ? { marker: 'CACHE', ok: true, body: 'CACHED_BODY', status: 200, statusText: 'OK', headers: new Headers({ 'Content-Type': 'application/json' }) }
        : undefined,
  };

  const listeners = {};
  const self = {
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    skipWaiting: () => {
      log.skipWaiting++;
      return Promise.resolve();
    },
    clients: {
      claim: () => {
        log.claimed++;
        return Promise.resolve();
      },
    },
  };

  const sandbox = {
    self,
    caches,
    location: { origin: ORIGIN },
    URL,
    Promise,
    console,
    // sw.js re-wraps requests to bypass the HTTP cache (`cache: 'reload'` on
    // precache, `'no-cache'` on revalidate). Node has no Request, so this shim
    // carries the url and the cache mode through — `c.add()` below asserts on
    // the string, and the assertions that follow only ever read `.url`.
    Request: class {
      constructor(input, init = {}) {
        this.url = typeof input === 'string' ? input : input.url;
        this.method = (typeof input === 'object' && input && input.method) || 'GET';
        this.cache = init.cache || 'default';
      }
      toString() {
        return this.url;
      }
    },
    Headers,
    // `new Response(body, init)` (the H-28 re-wrap) builds a plain record the
    // assertions can read; `Response.error()` stays the marker it always was.
    Response: Object.assign(
      function Response(body, init = {}) {
        return { marker: 'CACHE_MARKED', body, status: init.status, statusText: init.statusText, headers: init.headers };
      },
      { error: () => ({ marker: 'RESPONSE_ERROR' }) }
    ),
    fetch: async () =>
      netOk
        ? { ok: true, marker: 'NET', clone: () => ({ marker: 'NET_CLONE' }) }
        : Promise.reject(new Error('offline')),
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return { listeners, log, sandbox };
}

/** Drive a fetch event and report what the worker decided. */
async function route(world, url, method = 'GET', mode) {
  let responded = null;
  const evt = {
    request: { method, url, mode },
    respondWith: (p) => {
      responded = p;
    },
    waitUntil: () => {},
  };
  world.listeners.fetch(evt);
  if (responded === null) return { handled: false };
  return { handled: true, value: await responded };
}

(async () => {
  console.log('The Helm — service worker policy\n');

  console.log('never cached');
  {
    const w = makeWorld();
    const espn = await route(w, 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20260917');
    check('ESPN scoreboard is left entirely alone', espn.handled === false);
    const espn2 = await route(w, 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401770114');
    check('ESPN summary is left entirely alone', espn2.handled === false);
    const ask = await route(w, 'https://the-helm.example.workers.dev/api/ask');
    check('/api/ask is left entirely alone', ask.handled === false);
    const draft = await route(w, 'https://the-helm.example.workers.dev/api/draft');
    check('/api/draft is left entirely alone (Yeoman Y13)', draft.handled === false);
    check('nothing was written to any cache', w.log.puts.length === 0);
  }

  console.log('\nsnapshot: network-first');
  {
    const w = makeWorld({ netOk: true });
    const r = await route(w, 'https://the-helm.example.workers.dev/api/data');
    check('/api/data is handled', r.handled === true);
    check('a live Worker wins over the cache', r.value?.marker === 'NET');
    check('a live answer is never marked as cached', !r.value?.headers);
    check('the fresh response is cached for offline', w.log.puts.some((p) => p.cache.includes('data')));
  }
  {
    const w = makeWorld({ netOk: false, cacheHas: true });
    const r = await route(w, 'https://the-helm.example.workers.dev/api/data');
    check('a dead Worker falls back to the cached snapshot', r.value?.marker === 'CACHE_MARKED' && r.value.body === 'CACHED_BODY' && r.value.status === 200);
    // H-28: the page must be able to tell the saved copy from a live answer.
    check('the cached snapshot is marked X-Helm-Cached: 1', r.value?.headers?.get('X-Helm-Cached') === '1');
    check('and the mark is exposed to the cross-origin page', r.value?.headers?.get('Access-Control-Expose-Headers') === 'X-Helm-Cached');
    check('the rest of the cached headers ride along', r.value?.headers?.get('Content-Type') === 'application/json');
  }
  {
    const w = makeWorld({ netOk: false, cacheHas: false });
    const r = await route(w, 'https://the-helm.example.workers.dev/api/data');
    check('dead Worker + empty cache resolves rather than hanging', r.value?.marker === 'RESPONSE_ERROR');
  }

  console.log('\nshell: stale-while-revalidate');
  {
    const w = makeWorld({ netOk: true, cacheHas: true });
    const r = await route(w, `${ORIGIN}/the-helm/app.js`);
    check('a cached shell asset returns instantly from cache', r.value?.marker === 'CACHE');
  }
  {
    const w = makeWorld({ netOk: true, cacheHas: false });
    const r = await route(w, `${ORIGIN}/the-helm/style.css`);
    check('an uncached shell asset falls through to the network', r.value?.marker === 'NET');
  }
  {
    const w = makeWorld({ netOk: false, cacheHas: true });
    const r = await route(w, `${ORIGIN}/the-helm/index.html`);
    check('offline shell still serves from cache', r.value?.marker === 'CACHE');
  }

  {
    // H2-48: one page is saved, and every page load is it. Query strings are this page's own (?tile=, ?t=).
    const saved = `${ORIGIN}/the-helm/`;
    const w = makeWorld({ netOk: false, cacheHas: (k) => k === saved });
    const r = await route(w, `${saved}?tile=yeoman`, 'GET', 'navigate');
    check('H2-48: /?tile=yeoman opens offline from the saved shell', r.value?.marker === 'CACHE', r.value?.marker);
    const on = makeWorld({ netOk: true, cacheHas: false });
    await route(on, `${saved}?t=invented-token`, 'GET', 'navigate');
    await new Promise((done) => setTimeout(done, 0));
    check('  and is saved under the bare address', on.log.puts.map((p) => p.url).join() === saved, on.log.puts.map((p) => p.url).join());
    const asset = makeWorld({ netOk: false, cacheHas: (k) => k === `${ORIGIN}/the-helm/app.js` });
    check('  an asset still matches on its whole address', (await route(asset, `${ORIGIN}/the-helm/app.js?v=2`)).value?.marker !== 'CACHE');
  }

  console.log('\nscope');
  {
    const w = makeWorld();
    const other = await route(w, 'https://example.com/anything.js');
    check('an unrelated cross-origin request is not intercepted', other.handled === false);
    const post = await route(w, `${ORIGIN}/the-helm/app.js`, 'POST');
    check('non-GET requests are not intercepted', post.handled === false);
    const evtPost = await route(w, 'https://the-helm.example.workers.dev/api/event', 'POST');
    check('POST /api/event is never cached', evtPost.handled === false);
  }

  console.log('\ninstall and activate');
  {
    const w = makeWorld();
    let installed;
    w.listeners.install({ waitUntil: (p) => (installed = p) });
    await installed;
    check('install precaches the shell', w.log.added.length >= 15, `added ${w.log.added.length}`);
    check('install precaches index.html', w.log.added.includes('./index.html'));
    // Every module the registry names, plus the registry itself.
    const missing = [...TILE_MODULES, 'tiles/_registry.js'].filter((m) => !w.log.added.includes(`./${m}`));
    check('install precaches every tile module', missing.length === 0, `missing: ${missing.join(', ')}`);
    // espn, graders, lean, nws, band, board-filter and plays (B42).
    check('install precaches every LIVE band module', w.log.added.filter((u) => u.includes('/live/')).length === 7);
    check('install precaches the lean and the shared sparkline', w.log.added.includes('./live/lean.js') && w.log.added.includes('./lib/spark.js'));
    check('install precaches the icons', w.log.added.filter((u) => u.includes('/icons/')).length === 3);
    check('install calls skipWaiting', w.log.skipWaiting === 1);
  }
  {
    // H2-49: a shell missing the page, a script or the stylesheet must not
    // replace one that works; a missing icon may.
    const installWithout = async (file) => {
      const w = makeWorld();
      const sandbox = { ...w.sandbox };
      let installed;
      const listeners = {};
      sandbox.self = { ...w.sandbox.self, addEventListener: (t, f) => (listeners[t] = f) };
      vm.createContext(sandbox);
      vm.runInContext(SRC.replace(`'${file}'`, `'${file.replace(/([^/]*)$/, 'MISSING$1')}'`), sandbox);
      listeners.install({ waitUntil: (p) => (installed = p) });
      return { failed: await installed.then(() => false, () => true), took: w.log.skipWaiting };
    };
    for (const f of ['./index.html', './app.js', './style.css', './live/band.js']) {
      const r = await installWithout(f);
      check(`H2-49: ${f} missing fails the install, and it never takes over`, r.failed && r.took === 0, JSON.stringify(r));
    }
    const icon = await installWithout('./icons/apple-touch-icon.png');
    check('a missing icon does not fail the install', !icon.failed && icon.took === 1, JSON.stringify(icon));
  }
  {
    const w = makeWorld();
    let activated;
    w.listeners.activate({ waitUntil: (p) => (activated = p) });
    await activated;
    check('activate evicts caches from older versions', w.log.deleted.includes(STALE_CACHE));
    check('activate evicts unrelated caches', w.log.deleted.includes('stray-cache'));
    check(`activate keeps the current shell cache (${SHELL_CACHE})`, !w.log.deleted.includes(SHELL_CACHE));
    check(`activate keeps the current data cache (${DATA_CACHE})`, !w.log.deleted.includes(DATA_CACHE));
    check('activate claims open clients', w.log.claimed === 1);
  }

  // -- precache parity ----------------------------------------------------
  // A new tile module that never reaches the SHELL list still works online and
  // quietly disappears offline, which is the worst kind of bug to find on a
  // phone with one bar. Cheap to assert, so assert it.
  console.log('\nprecache parity');
  check('the registry lists modules at all', TILE_MODULES.length >= 8, `found ${TILE_MODULES.length}`);
  for (const m of TILE_MODULES) {
    check(`sw precaches ${m}`, SRC.includes(`'./${m}'`));
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})();
