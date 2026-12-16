#!/usr/bin/env node
/**
 * The Helm — spoken messages (vault Spoken-Messages-Spec Part 2 + Part 3). Node, zero deps, no wrangler, no network.
 *
 *   node tools/test-spoken.js
 *
 * The Worker's two routes driven directly against a fake KV that keeps bytes and metadata; the page helper
 * (docs/lib/spoken.js) rendered into tools/dom-shim.js with a fake Audio; source scans of the shell, the helper and the
 * service worker. Every slot, hash, token and byte here is invented.
 */

const fs = require('fs');
const path = require('path');
const { El } = require('./dom-shim.js'); // installs global.document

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
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const TOKEN = 'test-token-owner-000000';
const ADMIN = 'test-admin';

/** A KV that keeps strings or bytes, with metadata, the way Workers KV does. */
function makeKV() {
  const map = new Map();
  return {
    map,
    async get(k) {
      if (!map.has(k)) return null;
      const v = map.get(k).value;
      return typeof v === 'string' ? v : null;
    },
    async getWithMetadata(k, opts = {}) {
      if (!map.has(k)) return { value: null, metadata: null };
      const { value, metadata } = map.get(k);
      if (opts.type === 'arrayBuffer') return { value: value instanceof ArrayBuffer ? value.slice(0) : new TextEncoder().encode(value).buffer, metadata };
      return { value, metadata };
    },
    async put(k, v, opts = {}) {
      map.set(k, { value: v instanceof ArrayBuffer ? v.slice(0) : String(v), metadata: opts.metadata ?? null });
    },
    async delete(k) {
      map.delete(k);
    },
    async list({ prefix = '' } = {}) {
      return {
        keys: [...map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name, ...(map.get(name).metadata ? { metadata: map.get(name).metadata } : {}) })),
        list_complete: true,
      };
    },
  };
}

function env() {
  const kv = makeKV();
  kv.map.set('tokens', { value: JSON.stringify({ [TOKEN]: { name: 'Matt', role: 'owner' } }), metadata: null });
  return { HELM_KV: kv, ADMIN_SECRET: ADMIN };
}

const bytes = (n, seed = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

async function put(worker, e, slot, body, { type = 'audio/mpeg', hash = '0123456789abcdef', admin = ADMIN } = {}) {
  const headers = { 'Content-Type': type, 'X-Spoken-Hash': hash };
  if (admin) headers['X-Admin-Secret'] = admin;
  const res = await worker.fetch(new Request(`https://worker.test/api/admin/spoken/${slot}`, { method: 'PUT', headers, body }), e);
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function get(worker, e, slot, { range, token = TOKEN, query = '' } = {}) {
  const headers = {};
  if (range !== undefined) headers.Range = range;
  const q = token ? `?t=${token}${query}` : query ? `?${query.slice(1)}` : '';
  const res = await worker.fetch(new Request(`https://worker.test/api/spoken/${slot}${q}`, { headers }), e);
  const buf = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, buf, h: (k) => res.headers.get(k) };
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

(async () => {
  // -------------------------------------------------------------- Worker
  const worker = (await import('../worker/worker.js')).default;

  console.log('worker — store then fetch');
  {
    const e = env();
    const mp3 = bytes(1000);
    const p = await put(worker, e, 'captains_log', mp3);
    check('PUT stores and answers {stored, bytes}', p.status === 200 && p.json?.stored === true && p.json?.bytes === 1000, JSON.stringify(p));
    const meta = e.HELM_KV.map.get('spoken:captains_log')?.metadata;
    check('KV key spoken:<slot> with metadata {hash, bytes, stored_at}', meta && meta.hash === '0123456789abcdef' && meta.bytes === 1000 && /^\d{4}-\d\d-\d\dT/.test(meta.stored_at), JSON.stringify(meta));
    const g = await get(worker, e, 'captains_log', { query: '&h=0123456789abcdef' });
    check('GET returns the whole file, 200', g.status === 200 && same(g.buf, mp3), `${g.status} ${g.buf.length}`);
    check('as audio/mpeg, private no-store, Accept-Ranges bytes', g.h('Content-Type') === 'audio/mpeg' && g.h('Cache-Control') === 'private, no-store' && g.h('Accept-Ranges') === 'bytes');
    check('with its length', g.h('Content-Length') === '1000');

    console.log('worker — ranges');
    const r = await get(worker, e, 'captains_log', { range: 'bytes=0-1' });
    check('bytes=0-1 is a 206 with the first two bytes', r.status === 206 && same(r.buf, mp3.slice(0, 2)), `${r.status} ${r.buf.length}`);
    check('  Content-Range bytes 0-1/1000, Content-Length 2, still audio/mpeg + no-store', r.h('Content-Range') === 'bytes 0-1/1000' && r.h('Content-Length') === '2'
      && r.h('Content-Type') === 'audio/mpeg' && r.h('Cache-Control') === 'private, no-store' && r.h('Accept-Ranges') === 'bytes');
    const mid = await get(worker, e, 'captains_log', { range: 'bytes=100-199' });
    check('bytes=100-199 is the right slice', mid.status === 206 && same(mid.buf, mp3.slice(100, 200)) && mid.h('Content-Range') === 'bytes 100-199/1000');
    const open = await get(worker, e, 'captains_log', { range: 'bytes=900-' });
    check('bytes=900- runs to the end', open.status === 206 && same(open.buf, mp3.slice(900)) && open.h('Content-Range') === 'bytes 900-999/1000');
    const suf = await get(worker, e, 'captains_log', { range: 'bytes=-10' });
    check('bytes=-10 is the last ten', suf.status === 206 && same(suf.buf, mp3.slice(990)) && suf.h('Content-Range') === 'bytes 990-999/1000');
    const over = await get(worker, e, 'captains_log', { range: 'bytes=990-5000' });
    check('an end past the file is clamped', over.status === 206 && over.h('Content-Range') === 'bytes 990-999/1000' && over.buf.length === 10);
    for (const bad of ['bytes=1000-', 'bytes=5-2', 'bytes=abc', 'bytes=0-1,4-5', 'items=0-1', 'bytes=-0', 'bytes=-']) {
      const x = await get(worker, e, 'captains_log', { range: bad });
      check(`Range ${bad} is a 416 with Content-Range bytes */1000`, x.status === 416 && x.h('Content-Range') === 'bytes */1000', `${x.status} ${x.h('Content-Range')}`);
    }
  }

  console.log('worker — refusals');
  {
    const e = env();
    for (const slot of ['Captains', 'has-dash', 'a'.repeat(41), 'sp%20ace']) {
      const p = await put(worker, e, slot, bytes(10));
      check(`PUT slot ${JSON.stringify(slot.slice(0, 12))} fails the pattern: 400`, p.status === 400 && p.json?.reason === 'bad_slot', JSON.stringify(p));
      const g = await get(worker, e, slot);
      check(`GET slot ${JSON.stringify(slot.slice(0, 12))}: 400`, g.status === 400);
    }
    const wrongType = await put(worker, e, 'captains_log', bytes(10), { type: 'application/octet-stream' });
    check('a wrong content type is a 400', wrongType.status === 400 && wrongType.json?.reason === 'bad_type', JSON.stringify(wrongType));
    const big = await put(worker, e, 'captains_log', bytes(2 * 1024 * 1024 + 1));
    check('a body over 2 MB is a 400', big.status === 400 && big.json?.reason === 'too_large', JSON.stringify(big));
    const atCap = await put(worker, e, 'cap_edge', bytes(2 * 1024 * 1024));
    check('exactly 2 MB is stored', atCap.status === 200 && atCap.json?.bytes === 2 * 1024 * 1024);
    const noHash = await put(worker, e, 'captains_log', bytes(10), { hash: '' });
    check('no X-Spoken-Hash is a 400', noHash.status === 400 && noHash.json?.reason === 'bad_hash');
    const empty = await put(worker, e, 'captains_log', new Uint8Array(0));
    check('an empty body is a 400', empty.status === 400 && empty.json?.reason === 'empty');
    const noAdmin = await put(worker, e, 'captains_log', bytes(10), { admin: '' });
    check('PUT without the admin secret is a 401', noAdmin.status === 401);
    check('and nothing was stored by any refusal', ![...e.HELM_KV.map.keys()].some((k) => k === 'spoken:captains_log'));
    const missing = await get(worker, e, 'captains_log');
    check('GET with nothing stored is a 404', missing.status === 404);
    const noTok = await get(worker, e, 'cap_edge', { token: '' });
    check('GET with no token is a 401', noTok.status === 401);
    const badTok = await get(worker, e, 'cap_edge', { token: 'nope' });
    check('GET with a wrong token is a 401', badTok.status === 401);
  }

  console.log('worker — two slots, health');
  {
    const e = env();
    const a = bytes(300, 1);
    const b = bytes(500, 9);
    await put(worker, e, 'captains_log', a, { hash: 'aaaaaaaaaaaaaaaa' });
    await put(worker, e, 'tide_table', b, { hash: 'bbbbbbbbbbbbbbbb' });
    const ga = await get(worker, e, 'captains_log');
    const gb = await get(worker, e, 'tide_table');
    check('two slots are stored and served apart', same(ga.buf, a) && same(gb.buf, b));
    await put(worker, e, 'captains_log', bytes(40, 3), { hash: 'cccccccccccccccc' });
    check('a new upload replaces only its own slot', (await get(worker, e, 'captains_log')).buf.length === 40 && same((await get(worker, e, 'tide_table')).buf, b));
    const res = await worker.fetch(new Request('https://worker.test/api/health', { headers: { Authorization: `Bearer ${TOKEN}` } }), e);
    const hj = await res.json();
    check('health gains spoken: one entry per stored slot', hj.spoken && Object.keys(hj.spoken).sort().join() === 'captains_log,tide_table', JSON.stringify(hj.spoken));
    check('  each {hash, stored_at}', hj.spoken?.captains_log?.hash === 'cccccccccccccccc' && /^\d{4}-/.test(hj.spoken?.tide_table?.stored_at || '')
      && Object.keys(hj.spoken.captains_log).sort().join() === 'hash,stored_at');
    const e2 = env();
    const h2 = await (await worker.fetch(new Request('https://worker.test/api/health', { headers: { Authorization: `Bearer ${TOKEN}` } }), e2)).json();
    check('health with nothing stored: spoken is {}', JSON.stringify(h2.spoken) === '{}', JSON.stringify(h2.spoken));
  }

  console.log('worker — source');
  {
    const src = read('worker', 'worker.js');
    const blk = src.slice(src.indexOf('// ------------------------------------------------------------ spoken messages'), src.indexOf('// ------------------------------------------------------------------ router'));
    check('the spoken block is found', blk.length > 500);
    check('SM15: no slot name lives in the Worker', !/captain/i.test(src));
    check('never logs: no console call in the spoken block', !/console\./.test(blk));
  }

  // -------------------------------------------------------------- page helper
  console.log('\npage — the helper');
  const played = [];
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.listeners = {};
      this.paused = true;
      FakeAudio.made.push(this);
    }
    addEventListener(t, fn) {
      (this.listeners[t] ||= []).push(fn);
    }
    fire(t) {
      for (const fn of this.listeners[t] || []) fn();
    }
    play() {
      this.paused = false;
      played.push(this);
      return FakeAudio.next ? FakeAudio.next() : Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  FakeAudio.made = [];
  global.Audio = FakeAudio;

  const S = await import('../docs/lib/spoken.js');
  const src = (slot, hash) => S.spokenUrl('https://worker.invalid', 'invented-token', slot, hash);
  const said = (over = {}) => ({ slot: 'captains_log', hash: '0123456789abcdef', text: 'An invented <b>line</b>.', chars: 24, made_at: '2026-01-01T00:00:00Z', ...over });
  const tile = (status = 'ok', spoken = said()) => ({ band: 'DAILY', status, error: null, updated_at: '2026-01-01T00:00:00Z', data: { spoken } });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  check('a control only with spoken and status ok', S.spokenButton(tile(), src) instanceof El && S.spokenButton(tile('stale'), src) === null && S.spokenButton(tile('error'), src) === null);
  check('no control without spoken, or with no tile', S.spokenButton({ status: 'ok', data: {} }, src) === null && S.spokenButton(null, src) === null && S.spokenButton({ status: 'ok', data: null }, src) === null);
  const hostile = [null, 'x', 7, [], { slot: 'Bad Slot', hash: '00' }, { slot: 'a'.repeat(41), hash: '00' }, { slot: 'ok_slot' }, { slot: 'ok_slot', hash: 'NOT-HEX' },
    { slot: 'ok_slot', hash: '00', text: { toString: () => 'x' } }, { slot: ['captains_log'], hash: '00' }];
  let threw = null;
  const drawn = hostile.map((h) => {
    try {
      return S.spokenButton(tile('ok', h), src);
    } catch (e) {
      threw = e;
      return 'threw';
    }
  });
  check('a hostile slot or spoken shape draws nothing and never throws', !threw && drawn.slice(0, 8).every((d) => d === null), String(threw || drawn));
  check('a non-string text still draws the control, with no text', drawn[8] instanceof El && S.spokenSheet(tile('ok', hostile[8]), src).querySelectorAll('.spoken-text').length === 0);

  const b1 = S.spokenButton(tile(), src);
  check('a real <button>, label Play as text, aria-label "Play the spoken message"', b1.tagName === 'BUTTON' && b1.getAttribute('type') === 'button'
    && b1.textContent === 'Play' && b1.getAttribute('aria-label') === 'Play the spoken message');
  check('nothing is fetched before the tap (no Audio made)', FakeAudio.made.length === 0);
  let stopped = 0;
  const tapEvt = { stopPropagation: () => stopped++ };
  b1.listeners.click[0](tapEvt);
  check('the tap makes one Audio and calls play() in the same tick', FakeAudio.made.length === 1 && played.length === 1);
  check('  the tap stops at the button (the card keeps its own tap and long-press)', stopped === 1);
  const a1 = FakeAudio.made[0];
  check('  src is the Worker, the slot, the token and the hash', a1.src === 'https://worker.invalid/api/spoken/captains_log?t=invented-token&h=0123456789abcdef', a1.src);
  check('  preload none', a1.preload === 'none');
  check('  the label reads Pause', b1.textContent === 'Pause');
  b1.listeners.click[0](tapEvt);
  check('a second tap pauses, label Play', a1.paused === true && b1.textContent === 'Play');
  b1.listeners.click[0](tapEvt);
  check('a third tap plays the same Audio again', FakeAudio.made.length === 1 && played.length === 2 && b1.textContent === 'Pause');
  a1.fire('ended');
  check('ended returns it to Play', b1.textContent === 'Play');

  console.log('page — rebuilds, new hashes, one at a time');
  b1.listeners.click[0](tapEvt);
  const b2 = S.spokenButton(tile(), src); // a feed tick / rebuilt board draws the card again
  check('a rebuilt card keeps the same Audio, still playing, and reads Pause', FakeAudio.made.length === 1 && a1.paused === false && b2.textContent === 'Pause');
  b2.listeners.click[0](tapEvt);
  check('  the new button drives the same Audio', a1.paused === true && b2.textContent === 'Play' && FakeAudio.made.length === 1);
  b2.listeners.click[0](tapEvt);
  const b3 = S.spokenButton(tile('ok', said({ hash: 'fedcba9876543210' })), src);
  check('a new hash for the slot stops the old one', a1.paused === true && b3.textContent === 'Play');
  b3.listeners.click[0](tapEvt);
  const a3 = FakeAudio.made[FakeAudio.made.length - 1];
  check('  and its tap makes a fresh Audio with the new hash', FakeAudio.made.length === 2 && a3.src.endsWith('&h=fedcba9876543210'));
  const other = S.spokenButton(tile('ok', said({ slot: 'tide_table', hash: 'aaaa' })), src);
  other.listeners.click[0](tapEvt);
  check('starting one message pauses any other', a3.paused === true && b3.textContent === 'Play' && other.textContent === 'Pause');

  console.log('page — failures');
  const bad = S.spokenButton(tile('ok', said({ slot: 'broken_one', hash: 'bbbb' })), src);
  bad.listeners.click[0](tapEvt);
  const aBad = FakeAudio.made[FakeAudio.made.length - 1];
  aBad.fire('error');
  check('a load error turns the label to unavailable, dim', bad.textContent === 'unavailable' && bad.classList.contains('spoken-off'));
  const madeBefore = FakeAudio.made.length;
  const playsBefore = played.length;
  bad.listeners.click[0](tapEvt);
  check('  and there is no retry: a tap does nothing', FakeAudio.made.length === madeBefore && played.length === playsBefore && bad.textContent === 'unavailable');
  FakeAudio.next = () => Promise.reject(Object.assign(new Error('invented'), { name: 'NotAllowedError' }));
  const rej = S.spokenButton(tile('ok', said({ slot: 'refused_one', hash: 'cccc' })), src);
  rej.listeners.click[0](tapEvt);
  await tick();
  check('a rejected play() is unavailable', rej.textContent === 'unavailable');
  FakeAudio.next = () => Promise.reject(Object.assign(new Error('invented'), { name: 'AbortError' }));
  const ab = S.spokenButton(tile('ok', said({ slot: 'aborted_one', hash: 'dddd' })), src);
  ab.listeners.click[0](tapEvt);
  ab.listeners.click[0](tapEvt);
  await tick();
  check('a play() aborted by a pause is not a failure', ab.textContent === 'Play');
  FakeAudio.next = null;

  console.log('page — the sheet');
  const sheet = S.spokenSheet(tile(), src);
  check('the sheet head is the control and the script under it', sheet.querySelectorAll('.spoken-btn').length === 1 && sheet.querySelectorAll('.spoken-text').length === 1
    && sheet.childNodes[0].classList.contains('spoken-btn'));
  check('the script prints as text, verbatim (textContent)', sheet.querySelector('.spoken-text').textContent === 'An invented <b>line</b>.' && sheet.querySelector('.spoken-text').childNodes.length === 0);
  check('no sheet head on stale, error or without spoken', S.spokenSheet(tile('stale'), src) === null && S.spokenSheet(tile('error'), src) === null && S.spokenSheet({ status: 'ok', data: {} }, src) === null);

  // -------------------------------------------------------------- source scans
  console.log('\nsource');
  const HELPER = read('docs', 'lib', 'spoken.js');
  const APP = read('docs', 'app.js');
  const SW = read('docs', 'sw.js');
  const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  check('rule 10: no innerHTML in the helper', !/innerHTML|insertAdjacentHTML|outerHTML/.test(HELPER));
  check('rule 7: no new Date( or Date.parse in the helper', !/new Date\(|Date\.parse/.test(HELPER));
  check('no fetch, no event, no prefetch in the helper', !/fetch\(|\/api\/event|submitEvent|preload = 'auto'|\.load\(\)/.test(code(HELPER)));
  check('SM15: the helper and the shell name no report', !/captain/i.test(HELPER) && !/spoken[\s\S]{0,200}captain/i.test(code(APP)));
  check('no token literal: the src takes the page\'s token variable', /spokenUrl\(API, token, slot, hash\)/.test(APP) && !/[?&]t=[A-Za-z0-9]/.test(code(HELPER) + code(APP)));
  const card = (APP.match(/function tileCard\(id, entry, tile\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  const panel = (APP.match(/function openPanel\(title, build, tileId\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  check('tileCard calls the helper for every card', /spokenButton\(tile, spokenSrc\)/.test(card));
  check('openPanel puts the sheet head first, after the builder, for any sheet opened with a tile id',
    /tileId \? spokenSheet\(state\.snapshot\?\.tiles\?\.\[tileId\], spokenSrc\)/.test(panel) && /body\.insertBefore\(spoken, body\.firstChild\)/.test(panel)
    && panel.indexOf('build(body)') < panel.indexOf('spokenSheet('));
  const tilesDir = path.join(__dirname, '..', 'docs', 'tiles');
  const touched = fs.readdirSync(tilesDir).filter((f) => /lib\/spoken|spokenButton|spokenSheet|spokenOf|\.spoken\b/.test(fs.readFileSync(path.join(tilesDir, f), 'utf8')));
  check('no tile module knows about it', touched.length === 0, touched.join(', '));
  check('the service worker never caches /api/spoken/', /url\.pathname\.includes\('\/api\/spoken\/'\)/.test(SW));
  check('the service worker precaches the helper', SW.includes("'./lib/spoken.js'"));

  console.log('\nservice worker — /api/spoken/ is left alone (evaluated)');
  {
    const listeners = {};
    const puts = [];
    const ctx = {
      self: { addEventListener: (t, fn) => (listeners[t] = fn), skipWaiting() {}, clients: { claim() {} } },
      caches: { open: async () => ({ put: (...a) => puts.push(a), addAll: async () => {} }), match: async () => null, keys: async () => [] },
      fetch: async () => ({ ok: true, clone() { return this; } }),
      location: { origin: 'https://helm.lannyai.com' },
      URL,
      Request,
      Response,
      Headers,
    };
    new Function(...Object.keys(ctx), SW)(...Object.values(ctx));
    for (const u of ['https://the-helm.example.workers.dev/api/spoken/captains_log?t=x&h=00', 'https://helm.lannyai.com/api/spoken/captains_log?t=x&h=00']) {
      let responded = false;
      listeners.fetch({ request: { method: 'GET', url: u }, respondWith: () => (responded = true), waitUntil() {} });
      check(`${new URL(u).host} /api/spoken/ is not handled`, responded === false);
    }
    check('nothing was written to a cache', puts.length === 0);
  }

  console.log(`\n${pass} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed:\n  - ' + failures.join('\n  - '));
    process.exit(1);
  }
})().catch((e) => {
  console.error('\ntest run crashed:', e && e.stack);
  process.exit(1);
});
