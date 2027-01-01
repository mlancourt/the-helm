#!/usr/bin/env node
/**
 * The Helm — the Worker's router (review 2026-11-30, H-23). Node, zero deps,
 * no wrangler, no network, no key.
 *
 *   node tools/test-router.js
 *
 * worker.js driven directly against a fake KV, the harness of
 * tools/test-top.js. A KV that rejects must come back as the Worker's own
 * JSON 500 with CORS headers (the page can read that), never a rejection that
 * escapes fetch() — on Cloudflare that is the HTML 1101 page with no CORS
 * header, which the page can only read as a network failure.
 */

const fs = require('fs');
const path = require('path');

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

const TOKEN = 'test-token-owner-000000';
const ORIGIN = 'https://helm.lannyai.com';

/** A KV whose reads of `failKey` (or whose writes, with failPut: all of them, or the keys a pattern names) reject the way a KV outage does. */
function makeKV(seed, { failKey = null, failPut = false } = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    async get(k) {
      if (k === failKey) throw new Error('invented KV outage');
      return map.has(k) ? map.get(k) : null;
    },
    async put(k, v) {
      if (failPut === true || (failPut && failPut.test(k))) throw new Error('invented KV write limit');
      map.set(k, String(v));
    },
    async delete(k) {
      map.delete(k);
    },
    async list({ prefix = '' } = {}) {
      if (failKey === '*list') throw new Error('invented KV outage');
      return { keys: [...map.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    },
  };
}

const SNAP = JSON.stringify({ schema: 1, tiles: {} });
function env(opts) {
  return {
    HELM_KV: makeKV({ tokens: JSON.stringify({ [TOKEN]: { name: 'Matt' } }), snapshot: SNAP }, opts),
    ADMIN_SECRET: 'test-admin',
  };
}

async function call(worker, e, method, p, { body, admin } = {}) {
  const headers = { Origin: ORIGIN };
  if (admin) headers['X-Admin-Secret'] = admin;
  else headers.Authorization = `Bearer ${TOKEN}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await worker.fetch(
      new Request(`https://worker.test${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      e
    );
  } catch (err) {
    return { escaped: err };
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json, text, cors: res.headers.get('Access-Control-Allow-Origin') };
}

(async () => {
  const W = await import('../worker/worker.js');
  const worker = W.default;

  console.log('router — a rejected handler is the Worker\'s own JSON error (H-23)');
  const cases = [
    ['GET /api/data with snapshot unreadable', env({ failKey: 'snapshot' }), 'GET', '/api/data'],
    ['POST /api/event with KV refusing the write', env({ failPut: true }), 'POST', '/api/event', { type: 'field_note', payload: { text: 'invented note' } }],
    ['GET /api/admin/events with KV list down', env({ failKey: '*list' }), 'GET', '/api/admin/events', undefined, 'test-admin'],
    ['POST /api/admin/publish with KV refusing the write', env({ failPut: true }), 'POST', '/api/admin/publish', { schema: 1, tiles: {} }, 'test-admin'],
  ];
  for (const [name, e, method, p, body, admin] of cases) {
    const r = await call(worker, e, method, p, { body, admin });
    check(`${name}: nothing escapes fetch()`, !r.escaped, r.escaped && r.escaped.message);
    check(`${name}: 500 JSON {reason: internal}`, r.status === 500 && r.json?.reason === 'internal', r.text);
    check(`${name}: carries the CORS header`, r.cors === ORIGIN, String(r.cors));
  }

  console.log('router — the success paths are unchanged');
  {
    const e = env();
    const d = await call(worker, e, 'GET', '/api/data');
    check('GET /api/data is still 200 with the snapshot', d.status === 200 && d.json?.snapshot?.schema === 1, d.text);
    const ev = await call(worker, e, 'POST', '/api/event', { body: { type: 'field_note', payload: { text: 'invented note' } } });
    check('POST /api/event still stores and returns the event', ev.status === 201 && ev.json?.type === 'field_note', ev.text);
    const nr = await call(worker, e, 'GET', '/api/nope');
    check('an unknown route is still 404', nr.status === 404 && nr.json?.reason === 'no_route', nr.text);
  }

  console.log('router — a paid answer survives a spend counter that cannot be written (H2-39)');
  {
    const usage = { input_tokens: 2000, output_tokens: 100 };
    const reply = (text) => async () => new Response(JSON.stringify({ model: 'claude-sonnet-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage }), { status: 200 });
    const news = { as_of: '2026-12-31T12:00:00Z', cards: [{ title: 'An invented headline', url: 'https://example.test/1', category: 'Tech' }] };
    const paid = [
      ['/api/ask', 'ask:sys', 'An invented answer', { q: 'an invented question' }, (j) => j.answer === 'An invented answer' && j.usd > 0],
      ['/api/draft', 'draft:sys', 'READ: invented\n---\nAn invented draft', { mode: 'compose', channel: 'text', to: { role: 'crew' }, intent: 'an invented intent' }, (j) => j.draft === 'An invented draft'],
      ['/api/top', 'top:sys', '[{"i":0,"s":50}]', {}, (j) => j.fresh === true && j.cards.length === 1],
    ];
    const [realFetch, realLog] = [globalThis.fetch, console.log];
    for (const [p, sys, text, body, good] of paid) {
      const e = { ...env({ failPut: /:cap:/ }), ANTHROPIC_API_KEY: 'test-key' };
      e.HELM_KV.map.set(sys, 'invented prompt');
      e.HELM_KV.map.set('snapshot', JSON.stringify({ schema: 1, tiles: { newsstand: { data: news } } }));
      const logs = [];
      globalThis.fetch = reply(text);
      console.log = (...a) => logs.push(a.join(' '));
      let r;
      try {
        r = await call(worker, e, 'POST', p, { body });
      } finally {
        [globalThis.fetch, console.log] = [realFetch, realLog];
      }
      check(`${p}: the answer comes back`, r.status === 200 && good(r.json), r.text);
      const said = logs.filter((l) => /spend not booked/.test(l));
      check(`${p}: the failure is logged by its type only`, said.length > 0 && said.every((l) => /error=Error$/.test(l)) && !/invented/.test(logs.join()), logs.join(' | '));
    }
  }

  console.log('router — events and tokens (H-44, S4-d, meal_verdict retired)');
  {
    const e = env();
    e.HELM_KV.map.set('tokens', JSON.stringify({ [TOKEN]: { name: 'Matt', role: 'reader' } }));
    const d = await call(worker, e, 'GET', '/api/data');
    check('a stored token that still carries a role works, and the role goes nowhere', d.status === 200 && JSON.stringify(d.json.me) === '{"name":"Matt"}', d.text);
    const t = await call(worker, e, 'POST', '/api/admin/tokens', { admin: 'test-admin', body: { [TOKEN]: { name: 'Matt' } } });
    check('a token map needs a name and nothing else', t.status === 200 && t.json.tokens === 1, t.text);
    const mv = await call(worker, e, 'POST', '/api/event', { body: { type: 'meal_verdict', payload: { date: '2026-12-31', verdict: 'HIT' } } });
    check('meal_verdict is a 400 bad_type', mv.status === 400 && mv.json.reason === 'bad_type', mv.text);

    const good = {
      build_request: { text: 'an invented tile' },
      field_note: { text: 'an invented note' },
      mileage: { odometer: 74812, kind: 'business', note: null },
      wren_answer: { qid: '0123456789', question: 'invented?', answer: 'yes' },
      wren_note: { text: 'an invented note' },
    };
    for (const [type, payload] of Object.entries(good)) {
      const r = await call(worker, e, 'POST', '/api/event', { body: { type, payload: { ...payload, extra: 'x', nested: { a: 1 } }, actor: 'Someone', id: 'x' } });
      const kept = r.status === 201 ? JSON.parse(e.HELM_KV.map.get(`evt:${r.json.id}`)) : {};
      check(`${type} is stored with its own fields only`, JSON.stringify(kept.payload) === JSON.stringify(payload) && Object.keys(kept).join() === 'id,ts,actor,type,payload' && kept.actor === 'Matt', r.text);
    }

    for (let i = 0; i < 194; i++) e.HELM_KV.map.set(`evt:2026-12-31T00:00:00.000Z:x${String(i).padStart(5, '0')}`, '{}');
    const last = await call(worker, e, 'POST', '/api/event', { body: { type: 'field_note', payload: { text: 'the 200th' } } });
    const over = await call(worker, e, 'POST', '/api/event', { body: { type: 'field_note', payload: { text: 'the 201st' } } });
    const held = [...e.HELM_KV.map.keys()].filter((k) => k.startsWith('evt:')).length;
    check('the 200th waiting event is taken; the next is a 429 and is not stored', last.status === 201 && over.status === 429 && over.json.reason === 'too_many_pending' && held === 200, `${last.status} ${over.status} ${held}`);

    const wide = 'é — 🏈';
    const real = Buffer.byteLength(wide);
    const sys = await worker.fetch(new Request('https://worker.test/api/admin/ask-system', { method: 'PUT', headers: { 'X-Admin-Secret': 'test-admin' }, body: wide }), e);
    check('ask-system reports real bytes', (await sys.json()).bytes === real);
    const snap = { schema: 1, tiles: {}, note: wide };
    const pub = await call(worker, e, 'POST', '/api/admin/publish', { admin: 'test-admin', body: snap });
    check('publish reports real bytes', pub.json?.bytes === Buffer.byteLength(JSON.stringify(snap)), pub.text);
  }

  console.log('router — every route is awaited inside the try (source scan)');
  {
    const src = fs.readFileSync(path.join(__dirname, '../worker/worker.js'), 'utf8');
    const start = src.indexOf('export default {');
    const router = src.slice(start, src.indexOf('} catch (e) {', start));
    const routes = router.match(/return (?:await )?handle\w+\(/g) || [];
    check('the router has its routes', routes.length >= 15, String(routes.length));
    check('every `return handleX(` is `return await handleX(`', routes.every((r) => r.startsWith('return await ')), routes.filter((r) => !r.startsWith('return await ')).join(', '));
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
