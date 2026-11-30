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

/** A KV whose reads of `failKey` (or whose writes, with failPut) reject the way a KV outage does. */
function makeKV(seed, { failKey = null, failPut = false } = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    async get(k) {
      if (k === failKey) throw new Error('invented KV outage');
      return map.has(k) ? map.get(k) : null;
    },
    async put(k, v) {
      if (failPut) throw new Error('invented KV write limit');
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
    HELM_KV: makeKV({ tokens: JSON.stringify({ [TOKEN]: { name: 'Matt', role: 'owner' } }), snapshot: SNAP }, opts),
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
