#!/usr/bin/env node
/**
 * The Helm — Downlink, the news feed (vault Downlink-Feed-Spec, DL1–DL17).
 * Node, zero deps, no network. Every headline, source, show and episode here
 * is invented.
 *
 *   node tools/test-downlink.js
 *
 * The four Screen + Audio bodies' own tests are in tools/test-tiles.js; the
 * shell's half of DL1 (no `entertainment` card) is in tools/test-shell.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const { El } = require('./dom-shim.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name}${detail !== undefined ? ` — ${detail}` : ''}`); }
}
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const txt = (n) => (n ? n.textContent : '');
const texts = (n, sel) => n.querySelectorAll(sel).map(txt);
const count = (n, sel) => n.querySelectorAll(sel).length;
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A click that rides up, as the page's does: the handlers stop it or they do not. */
function click(root, node) {
  const chain = [];
  const find = (n, trail) => {
    if (n === node) { chain.push(...trail, n); return true; }
    return (n.childNodes || []).some((c) => find(c, [...trail, n]));
  };
  find(root, []);
  const e = { stopped: false, stopPropagation() { this.stopped = true; } };
  for (const n of chain.reverse()) {
    if (n.disabled) return;
    for (const f of (n.listeners && n.listeners.click) || []) f(e);
    if (e.stopped) return;
  }
}

const KEY = 'helm.newsstand.seen';
function storage(seed, mode) {
  const s = {
    map: seed === undefined ? {} : { [KEY]: typeof seed === 'string' ? seed : JSON.stringify(seed) },
    reads: [],
    getItem(k) { s.reads.push(k); if (mode === 'blocked') throw new Error('blocked'); return k in s.map ? s.map[k] : null; },
    setItem(k, v) { if (mode) throw new Error('blocked'); s.map[k] = String(v); },
    get seen() { return KEY in s.map ? JSON.parse(s.map[KEY]) : null; },
  };
  return s;
}

const ago = (mins) => new Date(Date.now() - mins * 60000).toISOString();
const url = (id) => `https://example.com/${id}`;
const story = (id, mins, x = {}) => ({ title: `Story ${id}`, synopsis: `Synopsis ${id}`, source: `Source ${id}`, url: url(id), category: 'Local News', emoji: '🏙️', lens: null, published_at: ago(mins), ...x });
const news = (cards, x = {}) => ({ cards, as_of: '2026-12-27T19:35:00Z', sources: { ok: 38, failed: [], total: 40 }, ...x });
const T = (data, status = 'ok', error = null) => ({ band: 'HOURLY', status, error, data });
const ENT = () => ({
  watching: { updated_at: ago(1), items: [
    { title: 'The Quiet Ledger', link: url('ledger'), next: null, last: { season: 3, episode: 3, name: 'Carbon Copy', air_date: '2026-03-01' } },
    { title: 'Bell Foundry', link: url('bell'), next: null, last: null },
  ] },
  podcasts: { updated_at: ago(1), items: [{ show: 'Mock Fork', title: 'An invented episode', published: '2026-12-27', published_at: ago(25), duration_min: 40, url: url('pod') }] },
  top5: { updated_at: ago(45), week_of: '2026-12-21', items: [{ title: 'The Kerosene Clerk' }] },
  listening: { updated_at: ago(65), items: [{ title: 'Last Ride', release_date: '2027-03-02', days: 60 }] },
  attribution: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
});
const TOP = (ids, x = {}) => ({ ranked_at: ago(180), model: 'claude-sonnet-5-5', fresh: false, capped: false, error: null, cards: ids.map((id, i) => ({ rank: i + 1, score: 90 - i, ...story(id, 5) })), ...x });
const SIX = () => [story('a', 10), story('b', 20), story('c', 30), story('d', 40), story('e', 50), story('f', 60)];

(async () => {
  const mod = await import('../docs/tiles/newsstand.js');
  const { REGISTRY } = await import('../docs/tiles/_registry.js');

  /** One board card, its GET landed. `answer(body)` is actions.top. */
  async function draw({ n = T(news(SIX())), e = T(ENT()), top = null, answer, store = storage([]), submit, keep = false } = {}) {
    if (!keep) mod._resetMemory();
    global.localStorage = store;
    const root = new El('div'), readout = new El('span');
    const asks = [], events = [];
    const v = { root, readout, asks, events, store, sheet: null, titles: [] };
    const tiles = { newsstand: n };
    if (e) tiles.entertainment = e;
    const actions = {
      top: async (body) => { asks.push(body); return answer ? answer(body) : body === undefined ? top : { ...top, fresh: false }; },
      submitEvent: async (ev, opts) => { events.push([ev, opts]); if (submit) return submit(ev); return { id: 'x' }; },
      openPanel(title, build) {
        v.titles.push(title);
        v.sheet = new El('div');
        v.sheet.scrollTop = 0;
        v.close = build(v.sheet);
        v.sheet.scrollTop = 0;
      },
    };
    v.before = JSON.stringify(tiles);
    v.tiles = tiles;
    v.ctx = { id: 'newsstand', readout, snapshot: { tiles }, actions };
    mod.render(root, n, v.ctx);
    await flush();
    v.tab = (where, label) => click(where, where.querySelectorAll('.dl-tab').find((b) => txt(b) === label));
    v.open = async () => { click(root, root.querySelector('.dl-open-feed')); await flush(); return v.sheet; };
    v.post = (where, title) => where.querySelectorAll('.dl-post').find((p) => txt(p.querySelector('.dl-title')) === title);
    v.tapPost = (where, title) => click(where, v.post(where, title).querySelector('.dl-title'));
    return v;
  }
  const titles = (n) => texts(n, '.dl-title');
  const dots = (n) => n.querySelectorAll('.dl-post').filter((p) => !p.querySelector('.dl-dot').classList.contains('hidden')).map((p) => txt(p.querySelector('.dl-title')));
  const pressed = (n) => n.querySelectorAll('.dl-tab').filter((b) => b.getAttribute('aria-pressed') === 'true').map(txt).join();

  // ------------------------------------------------------------------ DL1, DL2
  console.log('\none tile');
  check('DL2: the registry titles it Downlink, no emoji', REGISTRY.newsstand.title === 'Downlink');
  check('DL1: it keeps the newsstand’s place', REGISTRY.newsstand.position === 50 && REGISTRY.newsstand.module === './tiles/newsstand.js');
  check('DL1: entertainment is data another tile draws', REGISTRY.entertainment.dataOnly === true && !REGISTRY.entertainment.module);
  check('its bodies are still precached, though the registry no longer names the file', /'\.\/tiles\/entertainment\.js'/.test(read('docs', 'sw.js')));

  // ------------------------------------------------------------------ the post
  console.log('\na post (DL5)');
  {
    const odd = '<b>Ünïcode</b> & "quotes"  two spaces';
    const v = await draw({ n: T(news([story('a', 10, { title: odd, source: 'The <i>Wire</i>', category: 'Odd & Ends' }), story('b', 0, { synopsis: null, published_at: null, category: null, source: null })])), e: null });
    const [p, q] = v.root.querySelectorAll('.dl-post');
    check('title, source and category print as sent', txt(p.querySelector('.dl-title')) === odd && txt(p.querySelector('.dl-source')) === 'The <i>Wire</i>' && txt(p.querySelector('.dl-tag')) === 'Odd & Ends');
    check('the age is ageChip’s', txt(p.querySelector('.dl-age')) === '10m', txt(p.querySelector('.dl-age')));
    check('the tag is a readout and the emoji is not drawn', p.querySelector('.dl-tag').classList.contains('readout') && !/🏙/u.test(txt(p)));
    check('nothing more on the face', !/Synopsis/.test(txt(v.root)));
    check('nulls are absences', txt(q) === 'Story b' && !/null/.test(txt(q)), txt(q));
    check('DL20: the badge is the source\u2019s initials, decorative', txt(p.querySelector('.dl-badge')) === 'TI' && p.querySelector('.dl-badge').getAttribute('aria-hidden') === 'true' && txt(q.querySelector('.dl-badge')) === '', txt(p.querySelector('.dl-badge')));
    check('DL20: two words, one word, none, and never a throw', [mod.monogram('Journal Sentinel'), mod.monogram('wired'), mod.monogram('The A.V. Club'), mod.monogram('Élan'), mod.monogram(''), mod.monogram(null), mod.monogram({})].join() === 'JS,WI,TA,ÉL,,,');
    {
      const css = read('docs', 'style.css');
      check('DL20: a full-strength divider, and the badge never wears the lamp', /\.dl-post \{[^}]*border-bottom: 1px solid var\(--line\);/.test(css) && !/\.dl-badge[^{]*\{[^}]*--lamp/.test(css));
      check('DL20: unread is heavy, read is regular and dim', /\.dl-seen \.dl-title, \.dl-seen \.dl-source \{ color: var\(--text-dim\); font-weight: 400; \}/.test(css));
    }
    const sheet = await v.open();
    v.tapPost(sheet, 'Story b');
    check('a post with no synopsis still opens to its controls', count(sheet, '.dl-synopsis') === 0 && count(sheet, '.dl-ctls') === 1);
  }

  // ------------------------------------------------------------------ tabs + face
  console.log('\nthe tabs and the face (DL6, DL7)');
  {
    const v = await draw({ top: TOP(['c', 'a']) });
    check('three tabs with a ranked list', texts(v.root, '.dl-tab').join('|') === 'PRIORITY|LATEST|SCREEN + AUDIO', texts(v.root, '.dl-tab').join('|'));
    check('the face opens on Priority, in the ranked order', pressed(v.root) === 'PRIORITY' && titles(v.root).join() === 'Story c,Story a');
    v.tab(v.root, 'LATEST');
    check('a tab switches the face, and opens nothing', pressed(v.root) === 'LATEST' && v.sheet === null);
    check('the face is the first four', titles(v.root).join() === 'Story a,Story b,An invented episode,Story c', titles(v.root).join());
    v.tab(v.root, 'SCREEN + AUDIO');
    check('Screen + Audio’s face is its own first four posts', titles(v.root).join('|') === 'An invented episode|Top 5 this week|Coming up in your series|S3E3 · Carbon Copy', titles(v.root).join('|'));
    check('no tab is ever stored', Object.keys(v.store.map).join() === KEY);

    click(v.root, v.root.querySelector('.dl-face'));
    check('a tap on the face opens the sheet on the active tab', v.titles.join() === 'Downlink' && pressed(v.sheet) === 'SCREEN + AUDIO');

    const none = await draw({ top: null });
    check('two tabs without a list, Latest first', texts(none.root, '.dl-tab').join('|') === 'LATEST|SCREEN + AUDIO' && pressed(none.root) === 'LATEST');
    const threw = await draw({ answer: () => { throw new Error('down'); } });
    check('an unreachable ranker is no list, never an error', texts(threw.root, '.dl-tab').length === 2 && titles(threw.root).length === 4);

    const w = await draw({ top: TOP(['c', 'a']) });
    w.tab(w.root, 'LATEST');
    w.tapPost(w.root, 'Story b');
    check('a post’s tap opens the sheet once, on that tab, with that post open', w.titles.length === 1 && pressed(w.sheet) === 'LATEST' && count(w.sheet, '.dl-open') === 1 && txt(w.sheet.querySelector('.dl-open').querySelector('.dl-title')) === 'Story b');
    const bareCtx = new El('div');
    mod._resetMemory();
    mod.render(bareCtx, T(news(SIX())), { id: 'newsstand', actions: {} });
    let threw2 = null;
    try { click(bareCtx, bareCtx.querySelector('.dl-face')); } catch (err) { threw2 = err; }
    check('with no sheet to open a tap is inert', !threw2, threw2 && threw2.message);
  }

  // ------------------------------------------------------------------ the sheet
  console.log('\nthe sheet (DL8)');
  {
    const v = await draw({ n: T(news([...SIX(), story('g', 70, { category: 'Tech' }), story('h', 80, { category: 'Tech' }), story('j', 90, { url: 'javascript:alert(1)' })])) });
    const s = await v.open();
    check('every post of the tab, not four', count(s, '.dl-post') === 13, count(s, '.dl-post'));
    v.tapPost(s, 'Story a');
    const open = s.querySelector('.dl-open');
    check('a tap expands in place: the whole synopsis', txt(open.querySelector('.dl-synopsis')) === 'Synopsis a');
    const a = open.querySelector('a');
    check('one link, OPEN ↗, in a new tab with no handle back', count(open, 'a') === 1 && txt(a) === 'OPEN ↗' && a.getAttribute('href') === url('a') && a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel')));
    v.tapPost(s, 'Story c');
    check('one post open at a time', count(s, '.dl-open') === 1 && count(s, '.dl-synopsis') === 1 && txt(s.querySelector('.dl-synopsis')) === 'Synopsis c');
    v.tapPost(s, 'Story c');
    check('tapping again folds it', count(s, '.dl-open') === 0 && count(s, '.dl-synopsis') === 0);
    v.tapPost(s, 'Story j');
    check('a javascript: url is no link and no control', count(s, 'a') === 0 && count(s, '.dl-ctls') === 0);

    click(s, v.post(s, 'Story g').querySelector('.dl-tag'));
    check('a tag filters Latest to its category', titles(s).join() === 'Story g,Story h' && count(s, '.dl-open') === 0);
    check('and one chip clears it', count(s, '.dl-clear') === 1 && txt(s.querySelector('.dl-clear')) === 'Tech ✕');
    click(s, s.querySelector('.dl-clear'));
    check('cleared', count(s, '.dl-post') === 13 && count(s, '.dl-clear') === 0);
    click(s, v.post(s, 'Story g').querySelector('.dl-tag'));
    v.tab(s, 'SCREEN + AUDIO');
    v.tab(s, 'LATEST');
    check('a tab switch drops the filter', count(s, '.dl-post') === 13);
    check('the face’s tags are not controls', v.root.querySelectorAll('.dl-tag').every((t) => t.tagName === 'SPAN'));
  }

  // ------------------------------------------------------------------ Priority
  console.log('\nPriority and the ranker (DL6, DL8, N12–N15)');
  {
    let reply = null;
    const v = await draw({ answer: (b) => (b === undefined ? TOP(['a', 'b']) : reply(b)) });
    check('the board GETs, and only that', v.asks.length === 1 && v.asks[0] === undefined);
    reply = () => TOP(['a', 'b']);
    let s = await v.open();
    check('opening Priority POSTs {}', v.asks.length === 2 && JSON.stringify(v.asks[1]) === '{}');
    check('the footer: ranked {ago} and the model', txt(s.querySelector('.dl-ranked')) === 'ranked 3h ago · Sonnet 5.5', txt(s.querySelector('.dl-ranked')));
    check('its tags do not filter', s.querySelectorAll('.dl-tag').every((t) => t.tagName === 'SPAN'));
    v.tapPost(s, 'Story a');
    reply = () => TOP(['e', 'a'], { fresh: true, ranked_at: ago(0) });
    const reopen = () => { v.tab(s, 'LATEST'); v.tab(s, 'PRIORITY'); };
    reopen();
    v.tapPost(s, 'Story a');
    s.scrollTop = 77;
    check('DL19: no ↻; the footer reads RANKING… while the Worker works', count(s, '.dl-again') === 0 && txt(s.querySelector('.dl-ranked')) === 'RANKING…', txt(s.querySelector('.dl-ranked')));
    await flush();
    check('DL19: coming back to Priority POSTs {} again, never force', JSON.stringify(v.asks[2]) === '{}' && v.asks.length === 3);
    check('and the footer is the ranking again', txt(s.querySelector('.dl-ranked')) === 'ranked 0m ago · Sonnet 5.5' || /^ranked /.test(txt(s.querySelector('.dl-ranked'))), txt(s.querySelector('.dl-ranked')));
    check('a fresh list swaps in, scroll and open post kept', titles(s).join() === 'Story e,Story a' && s.scrollTop === 77 && txt(s.querySelector('.dl-open').querySelector('.dl-title')) === 'Story a');
    check('and the face has it too', titles(v.root).join() === 'Story e,Story a');
    for (const [name, r, words] of [
      ['capped', () => TOP(['b'], { capped: true }), "over today's cap — showing the last list"],
      ['error', () => TOP(['b'], { error: 'ranker: odd shape' }), 'ranker failed — showing the last list'],
      ['a throw', () => { throw new Error('offline'); }, 'ranker failed — showing the last list'],
    ]) {
      reply = r;
      reopen();
      await flush();
      check(`${name} is one quiet line and the list stays`, texts(s, '.dl-trouble').join('|') === words && titles(s).join() === 'Story e,Story a' && count(s, '.card-error') === 0, texts(s, '.dl-trouble').join('|'));
    }
    let land;
    reply = () => new Promise((r) => { land = r; });
    reopen();
    v.close();
    land(TOP(['d'], { fresh: true }));
    await flush();
    check('a POST landing after close paints nothing', titles(s).join() === 'Story e,Story a' && titles(v.root).join() === 'Story e,Story a');
    const q = await draw({ top: null });
    s = await q.open();
    q.tab(s, 'SCREEN + AUDIO');
    await flush();
    check('Latest and Screen + Audio never ask the ranker', q.asks.length === 1);
  }

  // ------------------------------------------------------------------ the stream
  console.log('\nentertainment in the stream (DL9)');
  {
    const v = await draw();
    const s = await v.open();
    check('each arrival lands by its stamp, the news keeps its order', titles(s).join('|') === 'Story a|Story b|An invented episode|Story c|Story d|Top 5 this week|Story e|Story f|Coming up in your series|S3E3 · Carbon Copy', titles(s).join('|'));
    const meta = (t) => [txt(v.post(s, t).querySelector('.dl-source')), txt(v.post(s, t).querySelector('.dl-tag'))].join('|');
    check('a podcast: its show, PODCAST', meta('An invented episode') === 'Mock Fork|PODCAST');
    check('an aired episode: its show, SCREEN, its date from its parts', meta('S3E3 · Carbon Copy') === 'The Quiet Ledger|SCREEN' && txt(v.post(s, 'S3E3 · Carbon Copy').querySelector('.dl-age')) === 'Sun Mar 1');
    check('an aired episode takes the engine instant when it sends one (DL9 v1.2)', read('docs', 'tiles', 'newsstand.js').includes('str(last.aired_at) || last.air_date'));
    check('an offsetless stamp sorts last and is never unseen', !dots(s).includes('S3E3 · Carbon Copy') && dots(s).length === 9, dots(s).join('|'));
    check('a show with nothing aired is not a post', !/Bell Foundry/.test(txt(s)));
    check('release_date is never an arrival', !/Last Ride/.test(txt(s)));
    v.tapPost(s, 'S3E3 · Carbon Copy');
    check('the episode opens its show’s link', s.querySelector('.dl-open').querySelector('a').getAttribute('href') === url('ledger'));
    v.tapPost(s, 'Top 5 this week');
    check('the Top 5 post opens Screen + Audio', pressed(s) === 'SCREEN + AUDIO' && /The Kerosene Clerk/.test(txt(s)));
    check('and is seen by it', v.store.seen.some((k) => k.startsWith('top5|')));

    const unsorted = await draw({ n: T(news([story('x', 60), story('y', 5), story('z', 30, { published_at: '2026-12-27T08:00' })])), e: null });
    check('DL15: news stories are never re-sorted', titles(unsorted.root).join() === 'Story x,Story y,Story z');
    check('an offsetless story keeps its place, shows no age and no dot', dots(unsorted.root).join() === 'Story x,Story y' && count(unsorted.post(unsorted.root, 'Story z'), '.dl-age') === 0);

    // H2-14: the link is the show's, so the next episode must not inherit its mark.
    const ep = (episode, name, mins) => { const e = ENT(); e.watching.items[0].last = { season: 3, episode, name, air_date: '2026-12-26', aired_at: ago(mins) }; return T(e); };
    const was = await draw({ e: ep(3, 'Carbon Copy', 900) });
    was.tapPost(await was.open(), 'S3E3 · Carbon Copy');
    const again = await draw({ e: ep(3, 'Carbon Copy', 900), store: was.store });
    check('H2-14: a seen episode stays seen', !dots(await again.open()).includes('S3E3 · Carbon Copy'));
    const before = txt(again.readout);
    const next = await draw({ e: ep(4, 'Wet Signature', 2), store: was.store });
    check('H2-14: the show\'s next episode is new', dots(await next.open()).includes('S3E4 · Wet Signature'), dots(next.sheet).join('|'));
    check('  and the head counts it', Number(txt(next.readout).match(/\d+/)) === Number(before.match(/\d+/)) + 1, `${before} → ${txt(next.readout)}`);

    const f = await draw();
    f.tab(f.root, 'SCREEN + AUDIO');
    f.tapPost(f.root, 'Coming up in your series');
    await flush();
    check('from the face too, on its section', pressed(f.sheet) === 'SCREEN + AUDIO' && /Last Ride/.test(txt(f.sheet)));
  }

  // ------------------------------------------------------------------ Screen + Audio
  console.log('\nScreen + Audio (DL10)');
  {
    const v = await draw();
    const s = await v.open();
    v.tab(s, 'SCREEN + AUDIO');
    check('the four bodies in order under readout labels', texts(s, '.dl-section-head').join('|') === 'Watching|Podcasts|Top 5|Listening' && s.querySelectorAll('.dl-section-head').every((h) => h.classList.contains('readout')));
    check('everything those sheets showed', /The Quiet Ledger/.test(txt(s)) && /An invented episode/.test(txt(s)) && /Last Ride/.test(txt(s)) && /Week of Mon Dec 21 · Data from TMDB/.test(txt(s)) && /not endorsed or certified by TMDB/.test(txt(s)) && /Audible catalog/.test(txt(s)));
    const sick = ENT();
    sick.podcasts = { updated_at: ago(1), items: [], errors: ['mock: no answer'] };
    sick.top5 = null;
    const w = await draw({ e: T(sick) });
    const t = await w.open();
    w.tab(t, 'SCREEN + AUDIO');
    check('one face in error prints its own line and the rest draw', /mock: no answer/.test(txt(t)) && /The Quiet Ledger/.test(txt(t)) && /Last Ride/.test(txt(t)));
    check('a face not sent is one quiet line', /Nothing here yet\./.test(txt(t)));

    // H2-30: a failed list against an empty one.
    const part = (root, label) => txt(root.querySelectorAll('.dl-section').find((n) => txt(n.querySelector('.dl-section-head')) === label)).slice(label.length);
    check('H2-30: an empty list with its own errors is Unavailable, and says why', part(t, 'Podcasts') === 'Unavailablemock: no answer', part(t, 'Podcasts'));
    const down = ENT();
    down.watching = null;
    down.top5 = null;
    down.podcasts = { updated_at: ago(1), items: [] };
    const x = await draw({ e: T(down, 'stale', 'mock: TMDB timed out') });
    const u = await x.open();
    x.tab(u, 'SCREEN + AUDIO');
    check('H2-30: a null list on a stale tile is Unavailable, with the tile’s error', ['Watching', 'Top 5'].every((l) => part(u, l) === 'Unavailablemock: TMDB timed out'), part(u, 'Watching'));
    check('  an empty list with no error is not called failed', !/Unavailable/.test(part(u, 'Podcasts')), part(u, 'Podcasts'));
  }
  {
    // H2-54: the audiobook list is rebuilt hourly while a series fails; its week is what makes it new.
    const at = (mins, week) => { const e = ENT(); e.listening = { ...e.listening, updated_at: ago(mins), ...(week ? { week_of: week } : {}) }; return T(e); };
    const NAME = 'Coming up in your series';
    const isNew = async (e, store) => { const v = await draw({ e, store }); return dots(await v.open()).length ? dots(v.sheet).includes(NAME) : false; };
    const store = storage([]);
    const first = await draw({ e: at(65, '2026-12-28'), store });
    const sheet = await first.open();
    first.tab(sheet, 'LATEST');
    check('H2-54: the list is new at first', dots(sheet).includes(NAME));
    click(sheet, sheet.querySelectorAll('button').find((n) => /MARK ALL SEEN/.test(txt(n))));
    check('H2-54: rebuilt in the same week, it is not new again', !(await isNew(at(5, '2026-12-28'), store)));
    check('  a new week is', await isNew(at(5, '2027-01-04'), store));
  }

  // ------------------------------------------------------------------ unread first
  console.log('\nLatest reads unread first (DL18)');
  {
    const v = await draw({ e: null, store: storage([url('a'), url('b'), url('d')]) });
    check('the face leads with what is unseen, each half in feed order', titles(v.root).join() === 'Story c,Story e,Story f,Story a', titles(v.root).join());
    const s = await v.open();
    check('and so does the sheet', titles(s).join() === 'Story c,Story e,Story f,Story a,Story b,Story d', titles(s).join());
    v.tapPost(s, 'Story e');
    check('reading one does not move the open list', titles(s).join() === 'Story c,Story e,Story f,Story a,Story b,Story d');
    check('the face behind it moves on', titles(v.root).join() === 'Story c,Story f,Story a,Story b', titles(v.root).join());
  }

  // ------------------------------------------------------------------ seen marks
  console.log('\nseen marks (DL11, DL12)');
  {
    const e = T(ENT());
    const first = await draw({ e, store: storage(), top: TOP(['zz', 'a']) });
    check('first sight baselines everything, the ranked list too', first.store.seen.includes(url('a')) && first.store.seen.includes(url('pod')) && first.store.seen.includes(url('zz')) && dots(first.root).length === 0);
    check('and counts nothing', txt(first.readout) === 'ALL RECEIVED');
    const next = await draw({ e, store: first.store, n: T(news([story('new', 1), ...SIX()])), top: null });
    check('a new key counts, and wears the dot', txt(next.readout) === 'INCOMING · 1 NEW' && dots(next.root).join() === 'Story new', txt(next.readout));
    check('a seen post is dim, an unseen one is not', next.post(next.root, 'Story a').classList.contains('dl-seen') && !next.post(next.root, 'Story new').classList.contains('dl-seen'));

    const v = await draw();
    check('n is Latest’s unseen, entertainment included', txt(v.readout) === 'INCOMING · 9 NEW', txt(v.readout));
    const held = JSON.stringify(v.store.seen);
    v.tab(v.root, 'SCREEN + AUDIO');
    v.tab(v.root, 'LATEST');
    mod.render(new El('div'), v.tiles.newsstand, v.ctx);
    check('the face marks nothing seen', JSON.stringify(v.store.seen) === held);
    let s = await v.open();
    check('opening the sheet marks nothing by itself', JSON.stringify(v.store.seen) === held);
    v.tapPost(s, 'Story b');
    check('expanding marks that one', v.store.seen.join() === url('b') && !dots(s).includes('Story b') && txt(s.querySelector('.dl-count')) === 'INCOMING · 8 NEW' && txt(v.readout) === 'INCOMING · 8 NEW');

    // Scroll-past: rows 100 tall under a pinned head whose bottom edge is at 80.
    const layout = () => {
      s.querySelector('.dl-pin').getBoundingClientRect = () => ({ top: 0, bottom: 80 });
      s.querySelectorAll('.dl-post').forEach((p, i) => { p.getBoundingClientRect = () => ({ top: 80 + i * 100 - s.scrollTop, bottom: 180 + i * 100 - s.scrollTop }); });
    };
    layout();
    const scroll = (y) => { s.scrollTop = y; s.listeners.scroll.forEach((f) => f()); };
    scroll(99);
    check('a post still showing is not passed', !v.store.seen.includes(url('a')));
    scroll(301);
    check('scrolled out past the top marks them, and only them', v.store.seen.slice().sort().join() === [url('a'), url('b'), url('pod')].sort().join(), v.store.seen.join());
    check('the dots go in place, without a redraw', !dots(s).includes('Story a') && dots(s).includes('Story c') && count(s, '.dl-open') === 1);
    click(s, s.querySelector('.dl-all'));
    check('MARK ALL SEEN', dots(s).length === 0 && txt(s.querySelector('.dl-count')) === 'ALL RECEIVED' && txt(v.readout) === 'ALL RECEIVED');
    v.close();
    check('closing takes the scroll listener down', s.listeners.scroll.length === 0);

    const old = Array.from({ length: 700 }, (_, i) => url(`old${i}`));
    const trim = await draw({ store: storage([url('a'), ...old]) });
    s = await trim.open();
    trim.tapPost(s, 'Story b');
    const kept = trim.store.seen;
    check('the trim: what is in the snapshot plus the newest 600', kept.length === 602 && kept.includes(url('a')) && kept.includes(url('b')) && !kept.includes(url('old99')) && kept.includes(url('old100')), kept.length);

    const nokey = await draw({ n: T(news([story('k', 5, { url: null })])), e: null });
    s = await nokey.open();
    nokey.tapPost(s, 'Story k');
    check('a post with no url is keyed by tab and title', nokey.store.seen.join() === 'latest|Story k');

    for (const [name, mode] of [['blocked storage', 'blocked'], ['storage that cannot be written', 'full']]) {
      let err = null, b;
      try { b = await draw({ store: storage(undefined, mode) }); s = await b.open(); b.tapPost(s, 'Story a'); } catch (x) { err = x; }
      check(`${name}: no throw, no dots, no count, nothing dimmed`, !err && dots(b.root).length === 0 && txt(b.readout) === '' && count(b.root, '.dl-seen') === 0 && count(s, '.dl-count') === 0 && count(s, '.dl-all') === 0, err && err.message);
    }
    delete global.localStorage;
    const r2 = new El('div');
    mod._resetMemory();
    mod.render(r2, T(news(SIX())), { id: 'newsstand', actions: {} });
    check('localStorage missing altogether: the same', dots(r2).length === 0 && titles(r2).length === 4);
    const junk = await draw({ store: storage('{not json') });
    check('an unreadable set is baselined, not shouted', txt(junk.readout) === 'ALL RECEIVED' && dots(junk.root).length === 0);
    check('the old keys are never read', v.store.reads.every((k) => k === KEY) && !/lastOpened/.test(read('docs', 'tiles', 'newsstand.js') + read('docs', 'tiles', 'entertainment.js')));
  }

  // ------------------------------------------------------------------ readouts + lanes
  console.log('\nthe footer and the lanes (DL13, DL14)');
  {
    const v = await draw();
    check('LAST DOWNLINK {time} · {ok} OF {total} SOURCES', /^LAST DOWNLINK 1:35 PM · 38 OF 40 SOURCESOPEN FEED ›$/.test(txt(v.root.querySelector('.dl-foot'))), txt(v.root.querySelector('.dl-foot')));
    check('no ⚠︎ on a good day', count(v.root, '.dl-warn') === 0);
    const stale = await draw({ n: T(news(SIX()), 'stale', 'mock: one feed timed out') });
    check('stale: the ⚠︎ carries the reason, which is printed nowhere', count(stale.root, '.dl-warn') === 1 && stale.root.querySelector('.dl-warn').getAttribute('title') === 'mock: one feed timed out' && !/timed out/.test(txt(stale.root)));
    const vague = await draw({ n: T({ cards: SIX() }) });
    check('no as_of and no sources: just the way in', txt(vague.root.querySelector('.dl-foot')) === 'OPEN FEED ›');

    for (const [name, e] of [['in error', T(ENT(), 'error', 'mock: no listings')], ['absent', null]]) {
      const w = await draw({ e });
      check(`entertainment ${name}: Latest is the news alone`, titles(w.root).join() === 'Story a,Story b,Story c,Story d');
      const s = await w.open();
      w.tab(s, 'SCREEN + AUDIO');
      check('  and its tab is one quiet line', texts(s, '.dl-quiet').join('|') === 'Screen and audio unavailable ⚠︎' && count(s, '.dl-section') === 0 && texts(w.root, '.dl-quiet').join() === 'Screen and audio unavailable ⚠︎');
    }
    const gone = await draw({ n: T(null, 'error', 'mock: no feed answered') });
    check('the news in error: entertainment still draws', texts(gone.root, '.dl-quiet').join() === 'News feed unavailable ⚠︎' && titles(gone.root)[0] === 'An invented episode' && count(gone.root, '.dl-warn') === 1);
    const s = await gone.open();
    check('  in the sheet too', texts(s, '.dl-quiet').join() === 'News feed unavailable ⚠︎' && count(s, '.dl-post') === 4);
    const both = await draw({ n: T(null, 'error', 'x'), e: T(null, 'error', 'y') });
    check('both gone: the rule-9 card', count(both.root, '.dl-face') === 0 && count(both.root, '.empty') === 1);
  }

  // ------------------------------------------------------------------ Send to Hunter
  console.log('\nSend to Hunter (DL17)');
  {
    let settle;
    const v = await draw({ submit: () => new Promise((ok, no) => { settle = { ok, no }; }) });
    check('no control on the face', !/HUNTER/.test(txt(v.root)));
    const s = await v.open();
    v.tapPost(s, 'Story a');
    const btn = () => s.querySelector('.dl-ctls').querySelector('button');
    check('beside OPEN ↗ on an open post', texts(s.querySelector('.dl-ctls'), '.dl-ctl').join('|') === 'OPEN ↗|SEND TO HUNTER');
    click(s, btn()); click(s, btn());
    check('two fast taps, one event', v.events.length === 1);
    settle.no(new Error('offline'));
    await flush();
    const note = () => s.querySelector('.dl-ctls').querySelector('.dl-note');
    check('failure: Not sent, and the control stays live', txt(note()) === 'Not sent' && !note().classList.contains('hidden') && txt(btn()) === 'SEND TO HUNTER' && !btn().disabled);
    click(s, btn());
    settle.ok({ id: '1' });
    await flush();
    check('success: SENT TO HUNTER, inert', txt(btn()) === 'SENT TO HUNTER' && btn().disabled === true && note().classList.contains('hidden') && count(s, '.dl-open') === 1);
    click(s, btn());
    v.tapPost(s, 'Story a'); v.tapPost(s, 'Story a');
    check('and stays so when the post is folded and opened', txt(btn()) === 'SENT TO HUNTER' && v.events.length === 2);
    const [ev, opts] = v.events[0];
    check('it is a field_note, exactly', JSON.stringify(ev) === JSON.stringify({ type: 'field_note', payload: { text: `From Downlink: "Story a" (Source a) ${url('a')}` } }), JSON.stringify(ev));
    check('filed quietly, so the open sheet stands', opts.quiet === true);

    const LIMIT = Number(read('worker', 'worker.js').match(/MAX_TEXT_LEN = (\d+)/)[1]);
    const long = mod.noteText({ title: 'x'.repeat(5000), source: 'Mock Wire', url: url('long') });
    check('at the Worker’s limit the title gives and the url is whole', long.length === LIMIT && long.endsWith(`x…" (Mock Wire) ${url('long')}`), long.length);
    const edgeTitle = 'y'.repeat(LIMIT - mod.noteText({ title: '', source: 'S', url: url('q') }).length);
    check('a title that just fits is not touched', mod.noteText({ title: edgeTitle, source: 'S', url: url('q') }).length === LIMIT && !/…/.test(mod.noteText({ title: edgeTitle, source: 'S', url: url('q') })));
    check('no source, no empty brackets', mod.noteText({ title: 'T', source: '', url: url('q') }) === `From Downlink: "T" ${url('q')}`);

    const nu = await draw({ n: T(news([story('n', 5, { url: null })])), e: null });
    const t = await nu.open();
    nu.tapPost(t, 'Story n');
    check('no control on a post with no url', !/HUNTER/.test(txt(t)) && /Synopsis n/.test(txt(t)));
    const APP = read('docs', 'app.js');
    check('mock mode sends nothing: the shell refuses the event', /async submitEvent\([^)]*\) \{\s*if \(MOCK\) \{[^}]*throw/.test(APP));
  }

  // ------------------------------------------------------------------ hostile shapes
  console.log('\nhostile shapes');
  {
    const junk = [null, 7, 'x', [], {}, { cards: 'x' }, { cards: [null, 3, [], {}, { title: {}, url: 9, source: [], category: {}, published_at: {} }], sources: 'x', as_of: 4 }];
    const ents = [null, 7, [], {}, { watching: 3, podcasts: { items: 'x' } }, { watching: { items: [null, { last: 'x' }, { last: { air_date: {} } }] }, podcasts: { items: [{}, 4, { published_at: 9 }] }, top5: { items: [{}] }, listening: { items: [{}], updated_at: [] }, attribution: {} }];
    let err = null, drew = 0;
    for (const n of junk) for (const e of ents) for (const st of ['ok', 'error']) {
      try {
        const v = await draw({ n: T(n, st, { odd: 1 }), e: T(e), top: { cards: [null, { title: 5 }], model: {} } });
        if (txt(v.root).length) drew++;
        if (v.root.querySelector('.dl-open-feed')) {
          const s = await v.open();
          for (const l of texts(s, '.dl-tab')) { v.tab(s, l); if (s.querySelector('.dl-title')) click(s, s.querySelector('.dl-title')); }
        }
      } catch (x) { err = err || new Error(`${JSON.stringify(n)} / ${JSON.stringify(e)}: ${x.stack}`); }
    }
    check('nothing throws', !err, err && err.message);
    check('and every one puts something on the card', drew === junk.length * ents.length * 2, drew);
    const v = await draw();
    await v.open();
    check('DL1: neither payload is changed by a render', JSON.stringify(v.tiles) === v.before);
  }

  // ------------------------------------------------------------------ the mock faces
  console.log('\nthe mock faces');
  {
    const { execFileSync } = require('node:child_process');
    const gen = (flag) => JSON.parse(execFileSync('node', [path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])], { maxBuffer: 1 << 26 })).tiles;
    const full = gen();
    const v = await draw({ n: full.newsstand, e: full.entertainment, store: storage([]) });
    const s = await v.open();
    const tags = new Set(texts(s, '.dl-tag'));
    check('the full feed carries a podcast, an episode, the Top 5 and the Listening post', tags.has('PODCAST') && tags.has('SCREEN') && tags.has('AUDIO') && titles(s).includes('Top 5 this week'));
    check('and a story with no synopsis', full.newsstand.data.cards.some((c) => !c.synopsis));
    for (const [flag, words] of [['--downlink-ent-gone', ''], ['--downlink-news-gone', 'News feed unavailable'], ['--downlink-both-gone', 'No data.']]) {
      const t = gen(flag);
      const w = await draw({ n: t.newsstand, e: t.entertainment });
      check(`${flag} draws`, txt(w.root).includes(words) && txt(w.root).length > 0);
    }
  }

  // ------------------------------------------------------------------ the skin
  console.log('\nthe skin (DL2–DL4, DL16)');
  {
    const CSS = read('docs', 'style.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2].trim() }));
    check('DL3: --downlink is #2e8bff', /--downlink: #2e8bff;/.test(CSS));
    const uses = rules.filter((r) => /var\(--downlink\)/.test(r.body));
    check('DL3: its one use is this card’s and this sheet’s lamp', uses.length === 1 && uses[0].sel === '.card[data-tile="newsstand"], .panel[data-tile="newsstand"]' && uses[0].body === '--lamp: var(--downlink);', uses.map((r) => r.sel).join(' | '));
    const lamp = rules.filter((r) => /var\(--lamp\)/.test(r.body) && /newsstand|\.dl-/.test(r.sel)).map((r) => (/\.dl-/.test(r.sel) ? r.sel : r.sel.split(', ').filter((x) => /newsstand/.test(x)).join('+')));
    check('DL3: the lamp is the brackets, the titles, the dot and the open tab’s edge', lamp.join('|') === '.card[data-tile="newsstand"]::before|.panel[data-tile="newsstand"] .panel-title+.card[data-tile="newsstand"] .card-title|.dl-tab[aria-pressed="true"]|.dl-dot', lamp.join('|'));
    const dl = rules.filter((r) => /\.dl-/.test(r.sel));
    check('  on the tab it is the edge alone', dl.find((r) => r.sel === '.dl-tab[aria-pressed="true"]').body === 'border-color: var(--lamp); color: var(--text);');
    check('DL3: --bad is the ⚠︎ and nothing else', dl.filter((r) => /--bad/.test(r.body)).map((r) => r.sel).join() === '.dl-warn');
    check('DL4: the shared frame, a plain line at --r-sm', rules.some((r) => /\.card\[data-tile="newsstand"\](,|$)/.test(r.sel) && r.body.includes('border: 1px solid var(--line); border-radius: var(--r-sm);')));
    check('DL16: no animation, glow or gradient', dl.length > 20 && !dl.some((r) => /animation|transition|shadow|gradient|filter|url\(/.test(r.body)));
    check('tokens only', !dl.some((r) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(r.body)));
    check('the headline is the system face', !/Helm|mono/.test(dl.filter((r) => /dl-title|dl-synopsis/.test(r.sel)).map((r) => r.body).join()));
    check('the tag never wraps and never gives; the source does', /flex: 0 0 auto;[\s\S]*white-space: nowrap;/.test(dl.find((r) => r.sel === '.dl-tag').body) && /text-overflow: ellipsis/.test(dl.find((r) => r.sel === '.dl-source').body));
    check('the menu and the hero left nothing behind', !/\.news-|\.news\b|\.top-|top-spin|\.ent-(menu|btn|soon|count|emoji|new-mark)/.test(CSS));
  }

  // ------------------------------------------------------------------ the source
  console.log('\nthe source');
  {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const SRC = strip(read('docs', 'tiles', 'newsstand.js'));
    const ENTSRC = strip(read('docs', 'tiles', 'entertainment.js'));
    check('H2-61: entertainment.js holds no raw NUL byte', !read('docs', 'tiles', 'entertainment.js').includes('\0'));
    check('DL15: the ranker is reached through actions.top only', !/fetch\(|XMLHttp|\/api\/|https?:/.test(SRC + ENTSRC) && (SRC.match(/actions\.top\b/g) || []).length === 2);
    check('rule 7: no clock and no parse in the module', !/new Date|Date\.(parse|now)|Intl\./.test(SRC));
    check('rule 7: entertainment.js neither', !/new Date|Date\.(parse|now)|Intl\./.test(ENTSRC));
    check('rule 10: textContent only', !/innerHTML|insertAdjacent|outerHTML/.test(SRC + ENTSRC));
    check('DL17: one event type, filed in one place', (SRC.match(/submitEvent\(/g) || []).length === 1 && (SRC.match(/type: 'field_note'/g) || []).length === 1);
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) { console.log(failures.map((f) => `  - ${f}`).join('\n')); process.exit(1); }
})().catch((e) => { console.error('test run crashed:', e); process.exit(1); });
