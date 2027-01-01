#!/usr/bin/env node
/**
 * The Helm — app-shell tests. Node, zero deps, no browser.
 *
 *   node tools/test-shell.js
 *
 * The header and the two sheets have no coverage anywhere else, because
 * app.js cannot be imported outside a browser — it reads `location` and the
 * DOM at module scope. So this file tests the three things that can be tested
 * without booting it, which happen to be the three that break silently:
 *
 *   1  the version chip comes from ONE constant. A version typed into the
 *      markup drifts from the one in Ship Status within a deploy, and then
 *      the board is lying about which build a phone is running.
 *   2  the subhead never prints `me.name`. /api/data still returns it and the
 *      page still reads it; the board just never says it. That is enforced by
 *      subheadText() having no parameter that could carry a name, which is a
 *      thing a test can actually assert.
 *   3  the phone sheets have no fixed height. A `height` on .sheet is the bug
 *      Matt photographed — a mostly-empty panel with the composer floating in
 *      the middle of it — and it would come back the moment someone "fixes"
 *      the sheet by nailing it to a number.
 *
 * Plus a standing rule-4 guard: the stylesheet may not reference anything off
 * this origin, and the inlined face may not grow past 15 KB.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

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
const CSS = read('docs', 'style.css');
const HTML = read('docs', 'index.html');
const APP = read('docs', 'app.js');
const CONFIG = read('docs', 'config.js');
const SW = read('docs', 'sw.js');

/** The code points a woff2's format 4 cmap covers: enough to prove a subset holds a string. */
function woff2Chars(b) {
  let p = 48;
  const num = () => { let v = 0, c; do { c = b[p++]; v = v * 128 + (c & 127); } while (c & 128); return v; };
  let at = 0, cmapAt = -1;
  for (let i = 0; i < b.readUInt16BE(12); i++) {
    const flags = b[p++];
    const known = flags & 63; // 0 is cmap, 10 glyf, 11 loca
    if (known === 63) p += 4;
    const orig = num();
    const transformed = known === 10 || known === 11 ? flags >> 6 === 0 : flags >> 6 !== 0;
    if (known === 0) cmapAt = at;
    at += transformed ? num() : orig;
  }
  const c = zlib.brotliDecompressSync(b.subarray(p, p + b.readUInt32BE(20))).subarray(cmapAt);
  const out = new Set();
  for (let i = 0; i < c.readUInt16BE(2); i++) {
    const t = c.subarray(c.readUInt32BE(8 + i * 8));
    if (t.readUInt16BE(0) !== 4) continue;
    const segs = t.readUInt16BE(6);
    for (let s = 0; s < segs; s += 2) {
      const [end, start] = [t.readUInt16BE(14 + s), t.readUInt16BE(16 + segs + s)];
      const [delta, rangeAt] = [t.readUInt16BE(16 + segs * 2 + s), 16 + segs * 3 + s];
      const range = t.readUInt16BE(rangeAt);
      for (let ch = start; ch <= end && ch !== 0xffff; ch++) {
        const g = range ? t.readUInt16BE(rangeAt + range + (ch - start) * 2) : ch + delta;
        if (g & 0xffff) out.add(ch);
      }
    }
  }
  return out;
}

// ------------------------------------------------------------ css parsing

/**
 * Split a stylesheet into top-level items by brace matching. At-rules come
 * back with their body so a media query can be recursed into separately;
 * everything else is a {selector, body} pair. Comments are stripped first so a
 * `{` inside prose cannot throw the depth off.
 */
function topLevelRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open === -1) break;
    const prelude = src.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}') depth--;
      j++;
    }
    out.push({ prelude, body: src.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}

/** Every rule whose selector list mentions `selector`, outside any @media. */
function baseRules(selector) {
  return topLevelRules(CSS)
    .filter((r) => !r.prelude.startsWith('@'))
    .filter((r) => r.prelude.split(',').some((s) => s.trim() === selector));
}

/**
 * Every `@media (min-width: 720px)` body, joined. There is more than one —
 * the desktop rules are written next to the phone rules they override rather
 * than collected at the bottom — so this must not stop at the first.
 */
function desktopBlock() {
  return topLevelRules(CSS)
    .filter((x) => /^@media[^{]*min-width:\s*720px/.test(x.prelude))
    .map((x) => x.body)
    .join('\n');
}

/** Source with comments stripped — prose about a rule is not the rule. */
const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

/** Declarations of `prop` in a rule body, ignoring longhands that contain it. */
function decls(body, prop) {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:([^;]*)`, 'g');
  return [...body.matchAll(re)].map((m) => m[1].trim());
}

// ------------------------------------------------------------------- tests

console.log('The Helm — app shell tests\n');

// -- 1. the version chip ----------------------------------------------------
console.log('version chip renders from the constant');
{
  const APP_VERSION = (CONFIG.match(/APP_VERSION\s*=\s*'([^']+)'/) || [])[1];
  check('config.js exports APP_VERSION', !!APP_VERSION, 'not found');
  check('and it is a full major.minor.patch', /^\d+\.\d+\.\d+$/.test(APP_VERSION || ''), APP_VERSION);

  // Derive the label the way config.js does, then confirm config.js agrees.
  const label = `v${String(APP_VERSION).split('.').slice(0, 2).join('.')}`;
  check(`the label is v + major.minor (${label})`, /^v\d+\.\d+$/.test(label));
  check(
    'config.js derives the label rather than repeating the number',
    /APP_VERSION_LABEL\s*=\s*`v\$\{APP_VERSION/.test(CONFIG)
  );

  check('index.html carries an empty chip element', /<span id="version-chip"[^>]*>\s*<\/span>/.test(HTML));
  check('app.js fills it from the constant', /version-chip'\)[\s\S]{0,120}APP_VERSION_LABEL/.test(APP));
  check('app.js imports the constant', /import\s*\{[^}]*APP_VERSION_LABEL[^}]*\}\s*from '\.\/config\.js'/.test(APP));

  // The whole point: nobody may type the version anywhere but config.js.
  const literal = new RegExp(`v${String(APP_VERSION).split('.').slice(0, 2).join('\\.')}\\b`);
  check('index.html does not hardcode the version', !literal.test(stripJsComments(HTML.replace(/<!--[\s\S]*?-->/g, ''))));
  check('app.js does not hardcode the version', !literal.test(stripJsComments(APP)));
  check('style.css does not hardcode the version', !literal.test(stripCssComments(CSS)));

  // ...and Ship Status prints the full one from that same constant.
  const SHIP = read('docs', 'tiles', 'ship_status.js');
  check('ship_status imports APP_VERSION', /import\s*\{\s*APP_VERSION\s*\}\s*from '\.\.\/config\.js'/.test(SHIP));
  check('ship_status does not hardcode the version', !new RegExp(String(APP_VERSION).replace(/\./g, '\\.')).test(SHIP));

  // The chip is a readout of the build, so the build had better be cached as
  // its own generation: a version bump with a stale CACHE_VERSION ships a chip
  // that says v1.1 over a v1.0 shell.
  const cacheV = (SW.match(/CACHE_VERSION\s*=\s*'([^']+)'/) || [])[1];
  check(`sw.js has a CACHE_VERSION (${cacheV})`, !!cacheV);
}

// -- 2. the subhead ---------------------------------------------------------
console.log('\nsubhead never contains me.name');
(async () => {
  const header = await import('../docs/lib/header.js');

  check('the operator label is LannyAI', header.OPERATOR === 'LannyAI', header.OPERATOR);

  const fresh = new Date(Date.now() - 49 * 60 * 1000).toISOString();
  const line = header.subheadText({ generated_at: fresh });
  check('the line leads with the label', line.startsWith('LannyAI'), line);
  check('and keeps the snapshot age after it', /snapshot 49m ago$/.test(line), line);

  // The structural guarantee: one parameter, and it is the snapshot. There is
  // no argument a caller could pass that carries a person's name.
  check('subheadText takes exactly one argument', header.subheadText.length === 1);

  // Belt and braces — even a snapshot that somehow carries an identity cannot
  // put it on screen.
  const hostile = header.subheadText({ generated_at: fresh, me: { name: 'Matt' }, name: 'Matt', owner: 'Matt' });
  check('a name smuggled into the snapshot is not rendered', !/Matt/.test(hostile), hostile);

  // No snapshot at all: the label alone, never a stray separator.
  check('with no snapshot it is just the label', header.subheadText(null) === 'LannyAI');
  check('with an unparseable timestamp, no empty "snapshot" bit', header.subheadText({ generated_at: 'soon' }) === 'LannyAI');

  // And app.js must not have grown its own copy of the line.
  const CODE = stripJsComments(APP);
  const renderHeader = (CODE.match(/function renderHeader\(\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  check('renderHeader was found', renderHeader.length > 0);
  check('renderHeader delegates to subheadText', /subheadText\(state\.snapshot\)/.test(renderHeader));
  check('renderHeader does not read state.me', !/state\.me/.test(renderHeader), 'me is back in the header');
  check(
    'state.me is only ever assigned, never rendered',
    [...CODE.matchAll(/state\.me\b(?!\s*=)/g)].length === 0,
    'something reads state.me'
  );
  check('the board does not print me.name anywhere', !/\bme\?\.name|\bme\.name\b/.test(CODE));

  // -- 2b. the tile error line, and who may opt out of it -------------------
  //
  // The shell paints `tile.error` as a red line above every tile body. One
  // tile — `newsstand`, an aggregator over dozens of feeds — says it better
  // itself ("36 OF 40 SOURCES" and a ⚠︎), so it exports a flag and the shell
  // stands down for it.
  //
  // An earlier cut had the TILE delete the node the shell had painted. That
  // worked and was backwards: a tile reaching into the shell's own markup
  // breaks silently the day the shell changes it. So the direction is tested
  // here, from the shell's side, on the shipped source — and the predicate is
  // pulled out and actually RUN, rather than pattern-matched.
  console.log('\nthe tile error line is opt-out, and the opt-out is opt-in');
  {
    const src = (CODE.match(/function ownsErrorLine\(id\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    check('app.js defines ownsErrorLine', src.length > 0);

    // The real function, with a stub standing in for the module map it closes
    // over. If the shipped predicate changes shape, this stops compiling.
    const ns = new Map();
    const ownsErrorLine = new Function('moduleNs', `${src}\nreturn ownsErrorLine;`)(ns);

    ns.set('newsstand', { render() {}, ownsErrorLine: true });
    ns.set('calendar', { render() {} });
    check('a module that exports the flag opts out', ownsErrorLine('newsstand') === true);
    check('a module WITHOUT the flag still gets the shell\u2019s error line', ownsErrorLine('calendar') === false);
    check('and so does a tile whose module never loaded', ownsErrorLine('nothing_here') === false);

    // Strictly `=== true`: a tile that grows some unrelated truthy export of
    // the same name must not silently lose its error line.
    ns.set('almost', { render() {}, ownsErrorLine: 'yes' });
    check('truthy is not enough — the flag must be exactly true', ownsErrorLine('almost') === false);

    // The shell's half: exactly one place prints the SNAPSHOT's error, and it
    // is gated. (`card-error` is also the class on "this tile threw", which
    // is a different thing and deliberately not covered below.)
    const paints = [...CODE.matchAll(/text:\s*String\(tile\.error\)/g)].length;
    check('one place in the shell prints the snapshot error', paints === 1, String(paints));
    check(
      'and it is gated on the flag',
      /if\s*\(tile\.error\s*&&\s*!ownsErrorLine\(id\)\)/.test(CODE),
      'the error line is no longer gated'
    );

    // The opt-out covers the ENGINE's error, not a crash. A module that
    // throws has just proved it cannot report anything, including itself, so
    // the shell says so whatever flag the module exports.
    const crash = (CODE.match(/catch \(e\) \{[\s\S]{0,400}?This tile failed to render[^\n]*\n/) || [''])[0];
    check('a tile that throws is still reported by the shell', crash.length > 0);
    check('and that line is not gated on the flag', !/ownsErrorLine/.test(crash));

    // The tile's half: declared, never done by hand.
    const NEWS = read('docs', 'tiles', 'newsstand.js');
    check('newsstand exports the flag', /export const ownsErrorLine = true;/.test(NEWS));
    check('and never touches card-error itself', !/card-error/.test(NEWS));
    check('nor removes nodes from the body it was handed', !/removeChild/.test(NEWS));
  }

  // -- 3. the sheets --------------------------------------------------------
  console.log('\nsheets size to content in the phone breakpoint');
  const sheet = baseRules('.sheet');
  check('there is a base .sheet rule', sheet.length === 1, `found ${sheet.length}`);
  const sheetBody = sheet[0]?.body || '';

  check('.sheet sets no height', decls(sheetBody, 'height').length === 0, decls(sheetBody, 'height').join(', '));
  check('.sheet sets no min-height', decls(sheetBody, 'min-height').length === 0);
  check('.sheet caps itself with max-height instead', decls(sheetBody, 'max-height').length === 1);
  check('and that cap is against the visible viewport', /var\(--vvh/.test(decls(sheetBody, 'max-height')[0] || ''));
  check('.sheet sits on the keyboard, not the layout viewport', /var\(--kb/.test(decls(sheetBody, 'bottom')[0] || ''));
  check(
    '.sheet drops the safe-area inset once the keyboard covers it',
    /var\(--safe-b\)\s*-\s*var\(--kb/.test(decls(sheetBody, 'padding')[0] || '')
  );

  const trans = decls(sheetBody, 'transition')[0] || '';
  // v1.46: 200ms ease-out became the system sheet's curve — front-loaded, so it
  // lands fast and settles slow. The curve lives in :root as --ease-sheet.
  check('.sheet slides on the sheet curve', /transform\s+380ms\s+var\(--ease-sheet\)/.test(trans) && /--ease-sheet:\s*cubic-bezier\(/.test(CSS), trans);
  check('.sheet is translated, not resized, to open', /translateY/.test(sheetBody));

  for (const sel of ['.sheet-body', '.ask-transcript', '.panel-body', '.ask-compose']) {
    const rules = baseRules(sel);
    check(`${sel} exists`, rules.length >= 1);
    const body = rules.map((r) => r.body).join(';');
    check(`${sel} sets no fixed height`, decls(body, 'height').length === 0, decls(body, 'height').join(', '));
  }

  const transcript = baseRules('.ask-transcript').map((r) => r.body).join(';');
  check('.ask-transcript has no min-height floor', /min-height:\s*0/.test(transcript));
  const tMax = decls(transcript, 'max-height')[0] || '';
  check('.ask-transcript is capped at 40vh', /40vh/.test(tMax), tMax);
  check('and also against the visible viewport', /var\(--vvh/.test(tMax), tMax);
  check('.ask-transcript grows with content', /flex:\s*0 1 auto/.test(transcript));

  check('.ask-compose never shrinks', /flex:\s*0 0 auto/.test(baseRules('.ask-compose').map((r) => r.body).join(';')));

  const panel = baseRules('.panel-body').map((r) => r.body).join(';');
  check('.panel-body is capped the same way', /var\(--vvh/.test(decls(panel, 'max-height')[0] || ''));

  // Desktop is explicitly unchanged: docked, 70vh, body fills it.
  const desk = desktopBlock();
  check('desktop still docks at a fixed offset', /bottom:\s*18px/.test(desk));
  check('desktop keeps its 70vh panel', /max-height:\s*70vh/.test(desk));
  check('desktop restores the filling transcript', /\.ask-transcript\s*\{[^}]*max-height:\s*none/.test(desk));
  check('desktop restores the filling body', /\.sheet-body\s*\{[^}]*flex:\s*1 1 auto/.test(desk));
  check('desktop restores the uncapped panel body', /\.panel-body\s*\{[^}]*max-height:\s*none/.test(desk));

  /**
   * ...and each of those overrides must come after the rule it overrides.
   * Media queries add no specificity, so a desktop override written ABOVE its
   * phone rule loses the cascade — silently, and only on a wide screen, which
   * is the one place these tests cannot see. This is that bug's tripwire: it
   * was real, and presence alone did not catch it.
   */
  const ordered = topLevelRules(CSS);
  const lastBaseIndex = (sel) =>
    ordered.reduce((acc, r, i) =>
      !r.prelude.startsWith('@') && r.prelude.split(',').some((x) => x.trim() === sel) ? i : acc, -1);
  const overrideIndex = (sel) =>
    ordered.reduce((acc, r, i) =>
      /^@media[^{]*min-width:\s*720px/.test(r.prelude) && new RegExp(`(^|[},])\\s*\\${sel}\\s*\\{`).test(r.body) ? i : acc, -1);

  for (const sel of ['.sheet', '.sheet-body', '.ask-transcript', '.panel-body']) {
    const base = lastBaseIndex(sel);
    const over = overrideIndex(sel);
    check(`${sel} has a desktop override`, over !== -1);
    check(
      `${sel}'s desktop override wins the cascade`,
      over > base,
      `override at rule ${over}, phone rule at ${base} — the override is above the rule it overrides`
    );
  }

  // Reduced motion. There is more than one such block now — the sheets stop
  // sliding and the live-dot stops pulsing — so every one of them counts.
  const rms = topLevelRules(CSS).filter((r) => /prefers-reduced-motion/.test(r.prelude));
  check('prefers-reduced-motion is honoured at all', rms.length > 0);
  check(
    'the sheets stop sliding under reduced motion',
    rms.some((r) => /\.sheet[^{]*\{[^}]*transition:\s*none/.test(r.body)),
    `${rms.length} reduced-motion blocks`
  );
  // Anything that animates forever has to be switchable off; a pulsing dot in
  // the corner of the eye is exactly what the setting exists for.
  const keyframed = [...CSS.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
  for (const name of keyframed) {
    const users = [...CSS.matchAll(new RegExp(`animation:[^;]*\\b${name}\\b[^;]*;`, 'g'))];
    const infinite = users.some((u) => /infinite/.test(u[0]));
    if (!infinite) continue;
    check(
      `the endless @keyframes ${name} is stilled under reduced motion`,
      rms.some((r) => /animation:\s*none/.test(r.body))
    );
  }

  // app.js side of the contract.
  check('app.js publishes --kb and --vvh', /--kb/.test(APP) && /--vvh/.test(APP));
  check('app.js reads them off visualViewport', /visualViewport/.test(APP));
  check('app.js subtracts offsetTop from the keyboard height', /vv\.offsetTop/.test(APP));
  check('app.js listens for both resize and scroll', /addEventListener\('resize'/.test(APP) && /addEventListener\('scroll'/.test(APP));
  check('app.js survives a browser with no visualViewport', /if\s*\(!vv\)/.test(APP));

  // -- 4. rule 4: nothing leaves this origin --------------------------------
  console.log('\nrule 4 — the stylesheet reaches nowhere');
  const urls = [...CSS.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)].map((m) => m[2].trim());
  check('every url() in style.css is inline data', urls.every((u) => u.startsWith('data:')), urls.filter((u) => !u.startsWith('data:')).join(', '));

  const faces = [...CSS.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map((m) => m[1]);
  // Two faces since v1.69.0 (Matt, 2026-12-26): the wordmark's, and the console face of the twelve bracketed cards.
  check('there are exactly two @font-face rules', faces.length === 2, `found ${faces.length}`);
  check('they are Helm Display and Helm Console', /'Helm Display'/.test(faces[0] || '') && /'Helm Console'/.test(faces[1] || ''));
  const blobs = [...CSS.matchAll(/base64,([A-Za-z0-9+/=]+)\)/g)].map((m) => Buffer.from(m[1], 'base64'));
  check('each face is one inlined blob', blobs.length === 2, `found ${blobs.length}`);
  for (const [i, blob] of blobs.entries()) {
    check(`inlined face ${i + 1} is ${blob.length} bytes`, blob.length > 0);
    check('and it is under the 15 KB ceiling', blob.length <= 15 * 1024, `${blob.length} bytes`);
    check('it is a woff2', /^wOF2/.test(blob.subarray(0, 4).toString('latin1')));
    check('the face declares a fallback-friendly display', /font-display:\s*swap/.test(faces[i] || ''));
  }
  // The weather sheet's title carries a place name from the payload (WS4), so the console face must hold
  // whatever a place can be spelled with. Money's sheet heads carry a date label and its totals can print a
  // payload key (MS5), so `_` and `:` are in the list too.
  const missing = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ·,.'’-–/()&_:+›"].filter((ch) => !woff2Chars(blobs[1]).has(ch.codePointAt(0)));
  check('the console face holds every character a title, a Money label or a WSS link can print', missing.length === 0, missing.join(''));
  check('the wordmark names a system fallback after it', /\.wordmark\s*\{[\s\S]*?font-family:[^;]*sans-serif/.test(CSS));
  // The twelve bracketed titles — Central Wagering, Calendar, Architect, Cards, Health, Hunter, Downlink, Money, Ship Status, Weather, WSS and Comms — wear the console face, and still name a
  // system fallback, so a corrupt blob leaves the title readable.
  check(
    "the Calendar, Architect, Cards, Health, Hunter, Downlink, Money, Ship Status, Weather, WSS and Comms titles are set in 'Helm Console' with a sans-serif fallback",
    /\.card\[data-tile="calendar"\] \.card-title,\s*\.card\[data-tile="captains_log"\] \.card-title,\s*\.card\[data-tile="cards"\] \.card-title,\s*\.card\[data-tile="doc"\] \.card-title,\s*\.card\[data-tile="hunter"\] \.card-title,\s*\.card\[data-tile="newsstand"\] \.card-title,\s*\.card\[data-tile="purser_due"\] \.card-title,\s*\.card\[data-tile="ship_status"\] \.card-title,\s*\.card\[data-tile="weather"\] \.card-title,\s*\.card\[data-tile="wss_gm"\] \.card-title,\s*\.card\[data-tile="yeoman"\] \.card-title\s*\{[^}]*font-family:\s*'Helm Console',[^;]*sans-serif/.test(CSS)
  );
  check("the readout is the console face over a mono fallback", /\.readout\s*\{[^}]*font:[^;]*'Helm Console',[^;]*monospace/.test(CSS));
  // One weight and no tabular figures: the per-second clock and Comms' silent sentence keep the mono stack,
  // by rules that come after `.readout` (same specificity, so source order decides).
  for (const sel of ['.hunter-clock', '.wren-silent-line']) {
    const at = CSS.search(new RegExp(`\\${sel}\\s*\\{[^}]*font-family:[^;]*monospace`));
    check(`${sel} keeps the mono stack, after .readout`, at > CSS.search(/\.readout\s*\{/) && CSS.search(/\.readout\s*\{/) > 0);
  }
  check(
    'the console face is named nowhere else',
    (CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/'Helm Console'/g) || []).length === 3
  );
  check('Helm Display is the wordmark alone', (CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/'Helm Display'/g) || []).length === 2);

  // Cards' lamp (Cards-Station-Spec CT1–CT4): the brackets, the titles, the Watching pill and an unseen
  // find's mark. `lamps` is every rule that reads it off this card.
  {
    const rules = [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().split(/,\s*/), body: m[2] }));
    const uses = rules.filter((r) => /--cardstock\b/.test(r.body));
    check('CT1: --cardstock is #e6cfa9, read only by this card and its panel', uses.length === 2 && uses[0].sel.join() === ':root' && /--cardstock: #e6cfa9;/.test(uses[0].body)
      && uses[1].sel.join() === '.card[data-tile="cards"],.panel[data-tile="cards"]' && uses[1].body.trim() === '--lamp: var(--cardstock);');
    const lamps = rules.filter((r) => /var\(--lamp\)/.test(r.body)).flatMap((r) => r.sel).filter((s) => /cards|pc-|shop-|keep-|stat(?!us)/.test(s));
    check('CT3: the lamp is on the brackets, the titles, the pill and the mark alone', lamps.join() === '.card[data-tile="cards"]::before,.panel[data-tile="cards"] .panel-title,.card[data-tile="cards"] .card-title,.cards-count,.cards-new-mark', lamps.join());
    check('CT2: a plain line at --r-sm, by the shared rule', rules.some((r) => r.sel.includes('.card[data-tile="cards"]') && /border: 1px solid var\(--line\); border-radius: var\(--r-sm\)/.test(r.body)));
    const own = rules.filter((r) => r.sel.some((s) => /\.cards-|data-tile="cards"\]$/.test(s)));
    check('no glow, gradient or motion of its own', own.length > 10 && !own.some((r) => /gradient|shadow|animation|transition/.test(r.body)));
    check('no colour literal outside :root', !rules.some((r) => !r.sel.includes(':root') && /#[0-9a-f]{3,8}\b/i.test(r.body)));
    check('CT5: the two retired chip rules are gone', !/cards-count-(shop|keep)/.test(CSS));
    check('CT8: the cells are the book\'s rule, not a copy', rules.filter((r) => r.sel.includes('.stat')).length === 1 && rules.filter((r) => r.sel.some((s) => /data-tile="cards"\] \.stat$/.test(s))).every((r) => r.body.trim() === 'flex-basis: auto; padding-inline: 8px;'));
  }
  // Money's lamp (Money-Station-Spec MS1–MS5): the brackets and the two titles, nothing else.
  {
    const rules = [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().split(/,\s*/), body: m[2].trim() }));
    const uses = rules.filter((r) => /--mint\b/.test(r.body));
    check('MS1: --mint is #00f5a0, read only by this card and its panel', uses.length === 2 && uses[0].sel.join() === ':root' && /--mint: #00f5a0;/.test(uses[0].body)
      && uses[1].sel.join() === '.card[data-tile="purser_due"],.panel[data-tile="purser_due"]' && uses[1].body === '--lamp: var(--mint);');
    const lamps = rules.filter((r) => /var\(--lamp\)/.test(r.body)).flatMap((r) => r.sel).filter((s) => /purser/.test(s));
    check('MS2, MS4, MS6: the lamp is on the brackets and the two titles alone', lamps.join() === '.card[data-tile="purser_due"]::before,.panel[data-tile="purser_due"] .panel-title,.card[data-tile="purser_due"] .card-title', lamps.join());
    check('MS3: a plain line at --r-sm, by the shared rule', rules.some((r) => r.sel.includes('.card[data-tile="purser_due"]') && r.body === 'position: relative; border: 1px solid var(--line); border-radius: var(--r-sm);'));
    const own = rules.filter((r) => r.sel.some((s) => /\.purser|data-tile="purser_due"\]$/.test(s)));
    check('no glow, gradient or motion of its own', own.length > 10 && !own.some((r) => /gradient|shadow|animation|transition/.test(r.body)));
    const labels = own.filter((r) => r.sel.some((s) => /purser-(sec-head|total-label)/.test(s)));
    check('MS5: the heads and labels keep the readout\'s own face and colour', labels.length > 0 && !labels.some((r) => /font|color/.test(r.body)));
  }
  // WSS's lamp (WSS-Station-Spec WH2, WH3): the brackets, the titles and the card's links, nothing else.
  {
    const rules = [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim().split(/,\s*/), body: m[2].trim() }));
    const uses = rules.filter((r) => /--wss\b/.test(r.body));
    check('WH2: --wss is #cc2630, read only by this card and its panel', uses.length === 2 && uses[0].sel.join() === ':root' && /--wss: #cc2630;/.test(uses[0].body)
      && uses[1].sel.join() === '.card[data-tile="wss_gm"],.panel[data-tile="wss_gm"]' && uses[1].body === '--lamp: var(--wss);');
    const lamps = rules.filter((r) => /var\(--lamp\)/.test(r.body)).flatMap((r) => r.sel).filter((s) => /"wss_gm"|\.wss-|\.gm-|\.inv-|\.ap-|\.pulse-|\.tape-|\.stat/.test(s));
    check('WH2, WH11: the lamp is on the brackets, the titles and the links alone', lamps.join() === '.card[data-tile="wss_gm"]::before,.panel[data-tile="wss_gm"] .panel-title,.card[data-tile="wss_gm"] .card-title,.wss-link', lamps.join());
    check('WH3: a plain line at --r-sm, by the shared rule', rules.some((r) => r.sel.includes('.card[data-tile="wss_gm"]') && r.body === 'position: relative; border: 1px solid var(--line); border-radius: var(--r-sm);'));
    check('the bracketed cards are twelve', rules.find((r) => r.sel.includes('.card[data-tile="wss_gm"]::before')).sel.length === 12);
    const own = rules.filter((r) => r.sel.some((s) => /\.wss-|\.gm-|data-tile="wss_gm"\]$/.test(s)));
    check('no glow, gradient or motion of its own', own.length > 10 && !own.some((r) => /gradient|shadow|animation|transition/.test(r.body)));
    check('the retired cards\' own scopes are gone', !/data-tile="wss_(ap|invoices|traffic|tape)"/.test(CSS));
  }
  check('neither face is applied to body text', !/^\s*(html, body|body)\s*\{[^}]*Helm (Display|Console)/m.test(CSS));

  check('index.html links nothing off-origin', !/<link[^>]+href=["']https?:/i.test(HTML));
  check('index.html loads no external script', !/<script[^>]+src=["']https?:/i.test(HTML));

  // The new module has to be in the precache list or an offline open loses
  // the subhead entirely.
  check('sw.js precaches lib/header.js', SW.includes("'./lib/header.js'"));

  // -- 5. the board is ONE flat grid, in Matt's order -----------------------
  //
  // Ruling, 2026-09-20: no band headers, no grouping. `band` stays in the
  // registry — it still gates the ask tile off the board and out of module
  // preloading, and it still describes refresh cadence — but `position` is the
  // whole of the layout now.
  //
  // The order is the point, so it is asserted twice: once against the registry
  // (the source of truth) and once against the cards the SHIPPED renderAll
  // actually appends, run here with stubs. A registry whose numbers are right
  // and a render pass that sorts by something else is exactly the bug this
  // change could introduce, and only the second assertion would see it.
  console.log('\nthe board is one grid, in the registry order');
  {
    const { El } = require('./dom-shim.js'); // installs global.document
    const { REGISTRY, ...rest } = await import('../docs/tiles/_registry.js');
    const dom = await import('../docs/lib/dom.js');
    const fmt = await import('../docs/lib/fmt.js');
    const REG = read('docs', 'tiles', '_registry.js');

    const ORDER = [
      'hunter', 'yeoman', 'calendar', 'captains_log', 'doc', 'weather', 'newsstand',
      'bets_live',
      'purser_due', 'wss_gm', 'cards', 'ship_status',
    ];

    // The tens, and the first tile to cash them in. `captains_log` was slotted
    // between reminders (20) and dinner (30) on 2026-09-21 and NO other number
    // moved — which is the whole reason the grid was renumbered in tens rather
    // than one-per-tile. Asserted as what it is: an insert, not a renumber.
    // The Yeoman (2026-10-04) is the third, at 15 between calendar and
    // reminders — band ASK, on the board anyway (Y1, Y15). Wren moved it to 5
    // on 2026-10-25 (WT13): the first insert to LEAD the board, so it has no
    // left neighbour and only needs the next tile on a ten above it.
    // Site Pulse (2026-11-02, S1) is the fourth, at 132 between Crew Tape and
    // Ship Status. (Watch Bill sat at 135 until it was retired, v1.46.2.)
    // Vendor Bills (2026-11-12, AP1) is the fifth, at 134 right after Site
    // Pulse — its left neighbour is itself an insert.
    // Doc (2026-11-15, Doc-Tile-Spec) is the sixth, at 27 between Captain's
    // Log (25, an insert) and dinner (30).
    // 📈 WSS (2026-11-17, WSS-GM-Tile-Spec) is the seventh, at 136 right after
    // Vendor Bills (134, an insert) and before Ship Status (140).
    // 📤 Invoices Out (2026-12-01, IO1) is the eighth, at 135 between Vendor
    // Bills (134) and 📈 WSS (136) — both of its neighbours are inserts.
    // 📌 Open Items (2026-12-04, OI1) was the ninth, at 26; the Architect's
    // card draws it since 2026-12-26 (Architect-Tile-Spec AT1), and 26 is empty.
    // 🥗 Nutrition (2026-12-09, Nutrition-Tile-Spec Page rule 5) is
    // was the tenth, at 28; Health draws it since 2026-12-27
    // (Health-Vitals-Spec HV1), and 28 is empty.
    // Dinner's 30 is empty since 2026-12-27: the calendar draws it
    // (Calendar-Dinner-Spec DN1).
    // Hunter (2026-12-21, Hunter-Messages-Spec Part 3) is the eleventh, at 7
    // straight after Comms (5, an insert) and before Calendar (10). The two
    // swapped on 2026-12-26 (Hunter-Station-Spec HS1): Hunter 5, Comms 7.
    // Entertainment's 60 is empty since 2026-12-27: Downlink draws it
    // (Downlink-Feed-Spec DL1).
    // Reminders (20) and Lake Country (70) left the board on 2026-12-26: the
    // calendar draws them (Calendar-Agenda-Spec CA1). Their tens stay empty.
    // Crew Tape (130), Site Pulse (132), Vendor Bills (134) and Invoices Out
    // (135) are empty since 2026-12-27: WSS draws them (WSS-Station-Spec WH1).
    // Cards moved from 110 to 139 on 2026-12-27 (Cards-Station-Spec CT11):
    // second to last, straight above Ship Status. 110 is empty.
    const INSERTS = { hunter: 5, yeoman: 7, captains_log: 25, doc: 27, wss_gm: 136, cards: 139 };
    const anchored = (id) => REGISTRY[id].position % 10 === 0 || id in INSERTS;

    // -- the registry ------------------------------------------------------
    const onBoard = Object.entries(REGISTRY)
      .filter(([id, e]) => id !== 'ask' && !e.dataOnly)
      .sort((a, b) => a[1].position - b[1].position)
      .map(([id]) => id);

    check(`the registry carries ${ORDER.length} board tiles`, onBoard.length === ORDER.length, String(onBoard.length));
    check('and their positions put them in Matt’s order', onBoard.join(' ') === ORDER.join(' '), onBoard.join(' '));
    check(
      'the positions rise, so the order is unambiguous',
      ORDER.every((id, i) => i === 0 || REGISTRY[id].position > REGISTRY[ORDER[i - 1]].position),
      ORDER.map((id) => REGISTRY[id]?.position).join(' ')
    );
    check(
      'every tile that has not been inserted between two others is still on a ten',
      ORDER.filter((id) => !(id in INSERTS)).every((id) => REGISTRY[id].position % 10 === 0),
      ORDER.filter((id) => !(id in INSERTS)).map((id) => REGISTRY[id]?.position).join(' ')
    );
    for (const [id, pos] of Object.entries(INSERTS)) {
      const i = ORDER.indexOf(id);
      check(
        `${id} slotted in at ${pos} and moved nobody`,
        // Neighbours still on their tens and the insert strictly between
        // them. Index arithmetic would only hold for the first insert — the
        // second shifts every index after the first.
        // A neighbour may itself be an insert (`anchored`).
        REGISTRY[id].position === pos &&
          (i === 0 || anchored(ORDER[i - 1])) &&
          anchored(ORDER[i + 1]) &&
          (i === 0 || REGISTRY[ORDER[i - 1]].position < pos) &&
          pos < REGISTRY[ORDER[i + 1]].position,
        `${REGISTRY[ORDER[i - 1]]?.position} ${REGISTRY[id]?.position} ${REGISTRY[ORDER[i + 1]]?.position}`
      );
    }
    check('CT4, CT11: Cards, no emoji, at 139 between wss_gm and ship_status', REGISTRY.cards.title === 'Cards' && REGISTRY.cards.position === 139 && onBoard.slice(-3).join() === 'wss_gm,cards,ship_status');
    check('ask is band ASK, off-board at 999', REGISTRY.ask.band === 'ASK' && REGISTRY.ask.position === 999);
    check('yeoman is band ASK and still on the board (Y15)', REGISTRY.yeoman.band === 'ASK' && onBoard.includes('yeoman'));
    check('the shell skips ask BY ID, not by band', /if \(id === 'ask'\) continue;/.test(CODE) && !/entry\?\.band === 'ASK'\) continue/.test(CODE));
    check('loadModules skips ask by id too', /if \(!entry\.module \|\| id === 'ask'\) return;/.test(CODE));
    check('every board tile still declares a band', onBoard.every((id) => !!REGISTRY[id].band));

    // The dead exports. Nothing imports them after this change, and a dead
    // export rots — the next person to read one would believe it.
    check('BAND_ORDER and BAND_LABEL are gone from the registry', !/BAND_ORDER|BAND_LABEL/.test(REG));
    check('and nothing is left exported but REGISTRY', Object.keys(rest).length === 0, Object.keys(rest).join(', '));
    check('app.js imports REGISTRY alone', /import\s*\{\s*REGISTRY\s*\}\s*from '\.\/tiles\/_registry\.js'/.test(APP));
    check('bandRank() is gone from the shell', !/bandRank/.test(CODE));
    check('the stylesheet has no .band-label rule', baseRules('.band-label').length === 0);
    check('the board still has exactly one .grid rule', baseRules('.grid').length === 1, String(baseRules('.grid').length));

    // -- the shipped renderAll ---------------------------------------------
    //
    // Both halves are the real source, pulled out and RUN: renderAll for the
    // order, tileCard for what each card actually is.
    const ownsSrc = (CODE.match(/function ownsErrorLine\(id\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    const cardSrc = (CODE.match(/function tileCard\(id, entry, tile\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    const allSrc = (CODE.match(/function renderAll\(\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    check('renderAll was found', allSrc.length > 0);
    // v1.24.0: a tile render may hand back a teardown (bets_live's stamp
    // clock). tileCard files it on state; renderAll runs them all first.
    check('tileCard files a returned teardown on state', /const teardown = mod\(body[\s\S]*?state\.tileTeardowns \|\|= \[\]\)\.push\(teardown\)/.test(cardSrc));
    check('renderAll runs every teardown before it clears the board', /state\.tileTeardowns[\s\S]*?state\.tileTeardowns = \[\];[\s\S]*?clear\(main\)/.test(allSrc));
    check('tileCard was found', cardSrc.length > 0);

    const noop = () => {};
    const shellModules = new Map();
    const shellState = { snapshot: null, pending: [], live: null, weather: null, error: null };
    const tileCard = new Function(
      'el', 'pill', 'empty', 'clear', 'genericCard', 'ago', 'ctTime',
      'actions', 'modules', 'moduleNs', 'attachExplain', 'state', 'tileActions',
      `${ownsSrc}\n${cardSrc}\nreturn tileCard;`
    )(
      dom.el, dom.pill, dom.empty, dom.clear, dom.genericCard, fmt.ago, fmt.ctTime,
      { openAsk: noop }, shellModules, new Map(), noop, shellState, noop
    );

    {
      // B54: no tile has a long press. Any timer a touch starts runs out at once.
      const src = (CODE.match(/function attachExplain\(card, tileId, data\)\s*\{[\s\S]*?\n\}/) || [''])[0];
      const asked = [];
      const card = new El('section');
      new Function('actions', 'setTimeout', 'clearTimeout', `${src}\nreturn attachExplain;`)({ openAsk: (...a) => asked.push(a) }, (fn) => fn(), noop)(card, 'dinner', { n: 1 });
      const send = (type) => (card.listeners[type] || []).forEach((f) => f({ target: { closest: () => null }, preventDefault: noop }));
      send('touchstart');
      check('a touch held past 500 ms on a card opens nothing', asked.length === 0);
      send('contextmenu');
      check('right-click still opens Explain with the tile pinned', JSON.stringify(asked) === '[["dinner",{"n":1}]]', JSON.stringify(asked));
    }

    {
      // H2-69: a module's greys() that throws costs its own card, not the board.
      const ns = new Map([['cards', { greys() { throw new Error('mock: greys'); } }], ['yeoman', { greys: () => true }]]);
      const guarded = new Function(
        'el', 'pill', 'empty', 'clear', 'genericCard', 'ago', 'ctTime',
        'actions', 'modules', 'moduleNs', 'attachExplain', 'state', 'tileActions',
        `${ownsSrc}\n${cardSrc}\nreturn tileCard;`
      )(dom.el, dom.pill, dom.empty, dom.clear, dom.genericCard, fmt.ago, fmt.ctTime, { openAsk: noop }, shellModules, ns, noop, shellState, noop);
      const ok = { band: 'HOURLY', status: 'ok', error: null, data: { n: 1 } };
      let card = null;
      try { card = guarded('cards', REGISTRY.cards, ok); } catch { /* the finding */ }
      check('H2-69: a greys() that throws is caught on its own card', !!card && card.classList.contains('card-degraded') && /failed to render: mock: greys/.test(card.textContent));
      check('  and one that says true still greys', guarded('yeoman', REGISTRY.yeoman, ok).classList.contains('card-degraded'));
    }
    {
      // H2-40: `?` pins what the card draws, and names it as the board does.
      const grab = (re) => (CODE.match(re) || [''])[0];
      const open = grab(/openAsk\(tileId, data\) \{[\s\S]*?\n  \},/).replace(/,$/, '');
      const pins = [];
      const tiles = Object.fromEntries(Object.keys(REGISTRY).map((id) => [id, { data: { from: id } }]));
      const ask = new Function('openSheet', 'askController', 'REGISTRY', 'state',
        `${grab(/function pinData\(id, data\)\s*\{[\s\S]*?\n\}/)}\nreturn { ${open} };`)(noop, { pin: (...a) => pins.push(a), focus: noop }, REGISTRY, { snapshot: { tiles } });
      const FOLDS = { bets_live: ['today_games', 'bets_ledger'], calendar: ['reminders', 'local_events', 'dinner'], doc: ['nutrition'], newsstand: ['entertainment'], captains_log: ['open_items'], wss_gm: ['wss_invoices', 'wss_ap', 'wss_traffic', 'wss_tape'] };
      for (const [host, folds] of Object.entries(FOLDS)) {
        pins.length = 0;
        ask.openAsk(host, tiles[host].data);
        const want = Object.fromEntries([host, ...folds].map((id) => [id, { from: id }]));
        check(`H2-40: ${host} pins its own data and ${folds.join(', ')}`, JSON.stringify(pins[0]) === JSON.stringify([host, want, REGISTRY[host].title, tiles[host].data]), JSON.stringify(pins[0]));
      }
      check('H2-40: every dataOnly tile rides with exactly one card', Object.keys(REGISTRY).filter((id) => REGISTRY[id].dataOnly).sort().join() === Object.values(REGISTRY).flatMap((e) => e.draws || []).sort().join());
      pins.length = 0;
      ask.openAsk('cards', { n: 1 });
      ask.openAsk('frobnicator', { n: 2 });
      check('a card that draws only itself pins its data as it was', JSON.stringify(pins) === '[["cards",{"n":1},"Cards",{"n":1}],["frobnicator",{"n":2},"frobnicator",{"n":2}]]', JSON.stringify(pins));
      check('job 3: nothing in the shell asks /api/top to force', !/\bforce\b/.test(grab(/async function mockTop\(body\)\s*\{[\s\S]*?\n\}/)) && !/force: true/.test(APP));
    }

    const boardEl = new El('main');
    const renderAll = new Function(
      'renderBanner', 'renderBoardBanner', 'renderHeader',
      'document', 'clear', 'el', 'empty', 'REGISTRY', 'tileCard', 'state',
      `${allSrc}\nreturn renderAll;`
    )(noop, noop, noop, { getElementById: () => boardEl }, dom.clear, dom.el, dom.empty, REGISTRY, tileCard, shellState);

    const tile = (band) => ({ band, updated_at: '2026-09-20T12:00:00.000Z', status: 'ok', error: null, data: { n: 1 } });
    const fullSnapshot = () => {
      const tiles = {};
      for (const [id, e] of Object.entries(REGISTRY)) tiles[id] = tile(e.band);
      return { schema: 1, generated_at: '2026-09-20T12:00:00.000Z', tiles };
    };

    const titles = () => boardEl.querySelectorAll('.card-title').map((n) => n.textContent);

    shellState.snapshot = fullSnapshot();
    renderAll();

    const grids = boardEl.querySelectorAll('.grid');
    check('the board holds exactly one grid', grids.length === 1, `${grids.length} grids`);
    check('and the grid is the only thing in it', boardEl.childNodes.length === 1, String(boardEl.childNodes.length));
    check('no band header survives anywhere on the board', boardEl.querySelectorAll('.band-label').length === 0);
    check(`the grid holds all ${ORDER.length} cards`, grids[0].childNodes.length === ORDER.length, String(grids[0].childNodes.length));
    check(
      'in exactly Matt’s order',
      titles().join(' | ') === ORDER.map((id) => REGISTRY[id].title).join(' | '),
      titles().join(' | ')
    );
    {
      // WT14: every card the shell builds carries its own id as data-tile.
      const cards = grids[0].childNodes;
      check(
        'every built card carries data-tile equal to its id',
        cards.length === ORDER.length && cards.every((c, i) => c.getAttribute('data-tile') === ORDER[i]),
        cards.map((c) => c.getAttribute('data-tile')).join(' ')
      );
      check('Hunter leads the board and Comms is second (HS1)', cards[0].getAttribute('data-tile') === 'hunter' && cards[1].getAttribute('data-tile') === 'yeoman');
      check('their rendered titles read Hunter and Comms (CM1)', titles()[0] === 'Hunter' && titles()[1] === 'Comms', titles().slice(0, 2).join());
      const wide = (CSS.match(/@media \(min-width: 640px\) \{\s*\.grid > [\s\S]*?\n\}/) || [''])[0].replace(/\/\*[\s\S]*?\*\//g, '');
      check('both span the full row at 640px and wider', /\.card\[data-tile="hunter"\],\s*\.card\[data-tile="yeoman"\] \{ grid-column: 1 \/ -1; \}/.test(wide), wide);
      check('every head carries one empty readout slot, which takes no room', cards.every((c) => c.querySelectorAll('.card-readout').length === 1 && c.querySelector('.card-readout').textContent === '')
        && /\.card-readout:empty \{ display: none; \}/.test(CSS));
      check('the slot reaches the tile as ctx.readout', /mod\(body, tile, \{ id, title, readout,/.test(cardSrc));
    }
    check('ask is in the snapshot and NOT on the board', !!shellState.snapshot.tiles.ask && !titles().includes('Ask'));

    // -- rule 9, still true in one grid -------------------------------------
    const drifted = fullSnapshot();
    drifted.tiles.frobnicator = { band: 'HOURLY', updated_at: '2026-09-20T12:00:00.000Z', status: 'ok', error: null, data: { widgets: 3 } };
    shellState.snapshot = drifted;
    renderAll();

    const grid = boardEl.querySelectorAll('.grid')[0];
    check('an unregistered snapshot tile is rendered', grid.childNodes.length === ORDER.length + 1, String(grid.childNodes.length));
    check('and it sorts to the end at 500', titles()[ORDER.length] === 'frobnicator', titles().slice(-2).join(' | '));
    check('the registered order is untouched by it', titles().slice(0, ORDER.length).join(' | ') === ORDER.map((id) => REGISTRY[id].title).join(' | '));

    const last = grid.childNodes[ORDER.length];
    check('it renders as the generic key/value card', last.querySelectorAll('.generic').length === 1);
    check('with a row per key', last.querySelectorAll('.row-label').map((n) => n.textContent).join(',') === 'widgets');
    check('and says why it looks like that', /No render module for this tile yet\./.test(last.textContent));

    // Hunter-Messages-Spec Part 3: the shell's any-tile play seam is gone — a payload that still carries `spoken` draws no control.
    {
      const old = { band: 'HOURLY', updated_at: '2026-09-20T12:00:00.000Z', status: 'ok', error: null,
        data: { widgets: 3, spoken: { slot: 'invented_slot', hash: '00ff00ff00ff00ff', text: 'An invented line.' } } };
      check('a tile carrying data.spoken gets no control from the shell', tileCard('frobnicator', undefined, old).querySelectorAll('.spoken-btn').length === 0);
    }

    // A registered tile the snapshot has dropped is the other direction, and
    // it must keep its slot rather than falling to the bottom.
    const thin = { schema: 1, generated_at: '2026-09-20T12:00:00.000Z', tiles: { purser_due: tile('DAILY') } };
    shellState.snapshot = thin;
    renderAll();
    {
      // WH10: WSS without its own payload still draws the other four, so its module is called.
      const without = fullSnapshot();
      delete without.tiles.wss_gm;
      const seen = [];
      shellModules.set('wss_gm', (body, tile, ctx) => { seen.push(tile.status, ctx.snapshot); });
      shellState.snapshot = without;
      renderAll();
      check('WH10: WSS is still drawn without its own payload, and handed the snapshot', seen.length === 2 && seen[0] === 'missing' && seen[1] === without);
      shellModules.delete('wss_gm');
      shellState.snapshot = thin;
      renderAll();
    }
    check('a snapshot with one tile still renders the whole board', titles().length === ORDER.length, String(titles().length));
    check('and the missing ones keep their slots, greyed', titles().join(' | ') === ORDER.map((id) => REGISTRY[id].title).join(' | '));
    {
      // The NO-ENTRY case only (v1.39.0): Wren's producer normally publishes
      // tiles.yeoman, but a snapshot written before it — or a run that skipped
      // it — must still get the ASK stand-in rather than rule 9's "missing".
      const grid = boardEl.querySelectorAll('.grid')[0];
      const yeo = grid.childNodes[ORDER.indexOf('yeoman')];
      check('an ASK-band tile with no snapshot entry is not greyed', !yeo.classList.contains('card-degraded'), yeo.className);
      check('and does not say "Not in this snapshot."', !/Not in this snapshot\./.test(yeo.textContent));
      check('and carries no missing pill', yeo.querySelectorAll('.pill').length === 0);
    }
    {
      // With an entry, the entry is what renders — so a stale one greys (rule 8).
      shellState.snapshot = { ...thin, tiles: { ...thin.tiles, yeoman: { ...tile('DAILY'), status: 'stale', error: 'invented stale brief' } } };
      renderAll();
      const yeo = boardEl.querySelectorAll('.grid')[0].childNodes[ORDER.indexOf('yeoman')];
      check('a yeoman snapshot entry is used, not the stand-in: stale greys', yeo.classList.contains('card-degraded'), yeo.className);
      check('and carries its own stale pill and error line', yeo.querySelectorAll('.pill').some((n) => n.textContent === 'stale') && /invented stale brief/.test(yeo.textContent));
      shellState.snapshot = thin;
      renderAll();
    }
    check(
      'a missing tile says so',
      // by id, not by index — Comms is near the top and an ASK tile is never "missing"
      /Not in this snapshot\./.test(boardEl.querySelectorAll('.grid')[0].childNodes[ORDER.indexOf('calendar')].textContent)
    );

    {
      // CA1: reminders and local_events are data the calendar draws, and AT1:
      // open_items is data the Architect's card draws, HV1: nutrition is
      // data the Health card draws, CW1: today_games and bets_ledger Central Wagering's, DN1: dinner is the calendar's too, WH1: four are WSS's. No card of
      // any kind — not a generic one, not a grey "missing" one — in any snapshot.
      const DATA_ONLY = ['reminders', 'local_events', 'open_items', 'nutrition', 'dinner', 'entertainment', 'today_games', 'bets_ledger', 'wss_invoices', 'wss_ap', 'wss_traffic', 'wss_tape'];
      const idsOn = () => boardEl.querySelectorAll('.grid')[0].childNodes.map((c) => c.getAttribute('data-tile'));
      const full = fullSnapshot();
      const without = (...ids) => ({ ...full, tiles: Object.fromEntries(Object.entries(full.tiles).filter(([id]) => !ids.includes(id))) });
      check('CA1, AT1, HV1, DN1, DL1, CW1, WH1: the registry marks exactly the twelve', Object.keys(REGISTRY).filter((id) => REGISTRY[id].dataOnly).sort().join() === [...DATA_ONLY].sort().join());
      for (const [name, snap] of [['all present', full], ['reminders missing', without('reminders')], ['local_events missing', without('local_events')], ['open_items missing', without('open_items')], ['nutrition missing', without('nutrition')], ['dinner missing', without('dinner')], ['entertainment missing', without('entertainment')], ['today_games missing', without('today_games')], ['bets_ledger missing', without('bets_ledger')], ...DATA_ONLY.slice(8).map((id) => [`${id} missing`, without(id)]), ['all missing', without(...DATA_ONLY)], ['an older snapshot', thin]]) {
        shellState.snapshot = snap;
        renderAll();
        check(`CA1: ${name} — no card for any, the rest in order`, idsOn().join(' ') === ORDER.join(' '), idsOn().join(' '));
      }
      check('CA1: the payloads are left where they are', DATA_ONLY.every((id) => !!full.tiles[id]));
      shellState.snapshot = thin;
      renderAll();
    }

    // The tile teardown seam, run for real: what the last board started is
    // stopped before the next one, and one that throws cannot stop the board.
    let stopped = 0;
    shellState.tileTeardowns = [() => { stopped++; }, () => { throw new Error('boom'); }, () => { stopped++; }];
    renderAll();
    check('renderAll runs the last board\'s teardowns', stopped === 2, String(stopped));
    check('a throwing teardown does not stop the board', titles().length === ORDER.length);
    check('and the list is emptied for the next board', Array.isArray(shellState.tileTeardowns) && shellState.tileTeardowns.length === 0);

    // -- a feed tick redraws its own cards, not the board (v1.46) -----------
    //
    // The contract is the registry's `feed:` field. It is checked against the
    // tile SOURCES, because the failure it guards is silent: a tile that
    // reads ctx.live without declaring it still renders — it just stops
    // ticking, and only on a game night.
    const feedSrc = (CODE.match(/function renderFeed\(feed\)\s*\{[\s\S]*?\n\}/) || [''])[0];
    check('renderFeed was found', feedSrc.length > 0);
    check('the live band redraws through it', /state\.live = next;\s*renderFeed\('live'\)/.test(CODE));
    check('and so does the weather band', /state\.weather = next;\s*renderFeed\('weather'\)/.test(CODE));
    check('no feed callback rebuilds the whole board', !/state\.(live|weather) = next;\s*renderAll\(\)/.test(CODE));
    check('it falls back to the full render when there is no board to patch', /if \(!grid \|\| !tiles[^)]*\) \{\s*renderAll\(\);/.test(feedSrc));
    check('it retires only the replaced card\'s teardowns', /fn\.tile === id/.test(feedSrc) && /fn\.tile !== id/.test(feedSrc) && /teardown\.tile = id/.test(cardSrc));
    check('and swaps the card in place', /old\.replaceWith\(tileCard\(id, entry, tiles\[id\] \|\| null\)\)/.test(feedSrc));
    for (const [id, entry] of Object.entries(REGISTRY)) {
      if (id === 'ask' || !entry.module) continue;
      const src = read('docs', entry.module.replace('./', ''));
      const reads = (f) => new RegExp(`ctx(\\?)?\\.${f}\\b|ctx && ctx\\.${f}\\b`).test(src);
      const want = reads('live') ? 'live' : reads('weather') ? 'weather' : undefined;
      check(`${id}: registry feed matches what the module reads (${want || 'none'})`, entry.feed === want, String(entry.feed));
    }
  }

  // The load path (review 2026-11-30, S3). Same move as ownsErrorLine above:
  // the SHIPPED functions are pulled out of app.js and run against stubs, so
  // the behaviour is asserted, not the spelling.
  //   H-26  a 401 is never papered over with the cache — it reaches the gate
  //   H-27  GETs time out at 15 s, and the saved board is painted first
  //   H-28  a snapshot the service worker served from its cache is offline
  console.log('\nthe load path: 401 → gate, GETs time out, the saved board first, the SW copy is offline');
  {
    const SRC = stripJsComments(APP);
    const fnSrc = (name) => (SRC.match(new RegExp(`(?:async )?function ${name}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}`)) || [''])[0];
    const constSrc = (name) => (SRC.match(new RegExp(`const ${name} = [^;]+;`)) || [''])[0];
    for (const n of ['api', 'timeoutSignal', 'loadData', 'paintCached', 'refresh']) check(`app.js defines ${n}()`, fnSrc(n).length > 0);
    check('the GET timeout is 15 s', /const GET_TIMEOUT_MS = 15_?000;/.test(constSrc('GET_TIMEOUT_MS')), constSrc('GET_TIMEOUT_MS'));

    // ---- api()
    const makeApi = (fetchImpl, AbortSignalStub) =>
      new Function(
        'fetch',
        'AbortSignal',
        `const token = 'tok'; const API = 'https://w.test'; ${constSrc('GET_TIMEOUT_MS')}\n${fnSrc('timeoutSignal')}\n${fnSrc('api')}\nreturn api;`
      )(fetchImpl, AbortSignalStub);
    const respond = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => JSON.stringify(body) });
    const timeouts = [];
    const AS = { timeout: (ms) => (timeouts.push(ms), { fake: 'signal', ms }) };
    const seen = [];
    const api = makeApi(async (url, init) => (seen.push(init), respond(200, { ok: 1 })), AS);
    await api('/api/data');
    check('a GET carries a timeout signal', seen[0].signal && seen[0].signal.ms === 15000, JSON.stringify(seen[0].signal));
    await api('/api/event', { method: 'POST', body: { a: 1 } });
    check('a POST carries none (an ask has its own clock)', seen[1].signal === undefined);
    const timedOut = makeApi(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }, AS);
    const tErr = await timedOut('/api/data').catch((e) => e);
    check('a stalled GET fails as a timeout, not a hang', /timed out/.test(tErr && tErr.message), tErr && tErr.message);
    const fromSw = makeApi(async () => respond(200, { snapshot: { schema: 1, from: 'sw' } }, { 'X-Helm-Cached': '1' }), AS);
    const swErr = await fromSw('/api/data').catch((e) => e);
    check('a response the SW served from cache is an offline answer', swErr instanceof Error && swErr.status === undefined, String(swErr));
    check('and carries the saved copy with it', swErr && swErr.saved && swErr.saved.snapshot.from === 'sw');
    const rejected = makeApi(async () => respond(401, { reason: 'unauthorized' }), AS);
    const rErr = await rejected('/api/data').catch((e) => e);
    check('a 401 keeps its status', rErr && rErr.status === 401);

    // ---- loadData()
    const LOCAL = { snapshot: { schema: 1, from: 'local' }, cached_at: '2026-11-30T12:00:00.000Z' };
    const makeLoad = (apiImpl, local) => {
      const st = { snapshot: null, offline: false, cachedAt: null, error: null };
      const load = new Function(
        'state', 'api', 'readCachedSnapshot', 'cacheSnapshot',
        `const MOCK = false;\n${fnSrc('loadData')}\nreturn loadData;`
      )(st, apiImpl, () => local, () => {});
      return { st, load };
    };
    const thrower = (props) => async () => { throw Object.assign(new Error(props.message || 'x'), props); };
    {
      const { st, load } = makeLoad(thrower({ status: 401, message: 'unauthorized' }), LOCAL);
      const e = await load().catch((x) => x);
      check('a 401 is rethrown even with a saved board on hand (H-26)', e && e.status === 401);
      check('and the saved board is not adopted', st.snapshot === null && st.offline === false);
    }
    {
      const { st, load } = makeLoad(thrower({ message: 'offline — could not reach the Worker' }), LOCAL);
      await load();
      check('any other failure still falls back to the saved board', st.snapshot.from === 'local' && st.offline === true && st.cachedAt === LOCAL.cached_at);
    }
    {
      const { st, load } = makeLoad(thrower({ message: 'offline', saved: { snapshot: { schema: 1, from: 'sw' } } }), null);
      await load();
      check('the SW copy stands in when this device kept none (H-28)', st.snapshot.from === 'sw' && st.offline === true && st.cachedAt === null);
    }
    {
      const { st, load } = makeLoad(thrower({ message: 'offline', saved: { snapshot: { schema: 1, from: 'sw' } } }), LOCAL);
      await load();
      check('this device\'s own copy wins over the SW\'s, with its age', st.snapshot.from === 'local' && st.offline === true && st.cachedAt === LOCAL.cached_at);
    }

    // ---- refresh() + paintCached()
    const makeRefresh = (loadImpl, local, tab = 'visible') => {
      const log = { renders: [], gates: [], wakes: [] };
      const bandOf = (name) => ({ wake: (get) => log.wakes.push(`${name}:${get().from}`), start: () => log.wakes.push(`${name}:restarted`) });
      const st = { snapshot: null, offline: false, cachedAt: null, error: null };
      const refresh = new Function(
        'state', 'loadData', 'readCachedSnapshot', 'renderAll', 'showGate', 'localStorage', 'document', 'liveBand', 'weatherBand',
        `const MOCK = false; const LS_TOKEN = 'k'; let token = 'tok';\n${fnSrc('startLiveBand')}\n${fnSrc('paintCached')}\n${fnSrc('refresh')}\nreturn refresh;`
      )(st, loadImpl, () => local, () => log.renders.push(st.snapshot && st.snapshot.from), (t) => log.gates.push(t), { removeItem() {} }, { visibilityState: tab }, bandOf('scores'), bandOf('sky'));
      return { st, log, refresh };
    };
    {
      const { log, refresh } = makeRefresh(() => new Promise(() => {}), LOCAL); // a fetch that never settles
      refresh();
      await Promise.resolve();
      check('the saved board is painted before the network answers (H-27)', log.renders.length === 1 && log.renders[0] === 'local', JSON.stringify(log.renders));
    }
    {
      const { st, log, refresh } = makeRefresh(async () => {}, LOCAL);
      st.snapshot = { from: 'live' };
      await refresh();
      check('a board already on screen is not repainted from the saved copy', log.renders.length === 1 && log.renders[0] === 'live', JSON.stringify(log.renders));
    }
    {
      const { log, refresh } = makeRefresh(async () => { throw Object.assign(new Error('unauthorized'), { status: 401 }); }, LOCAL);
      await refresh();
      check('a rotated token reaches the gate even after the saved board painted', log.gates[0] === 'Token rejected', JSON.stringify(log.gates));
    }
    {
      // H2-75: a face the served site no longer carries is one plain line, not a JSON error under a Worker title.
      const gates = [];
      const page = new Function(
        'state', 'fetch', 'showGate',
        `const MOCK = true; const MOCK_PARAM = 'hunter-none'; const MOCK_FILE = './mock/hunter-none.json'; let token = '';\n${fnSrc('loadData')}\n${fnSrc('refresh')}\nreturn refresh;`
      )({}, async () => ({ ok: false, json: async () => JSON.parse('<html>') }), (title, lines) => gates.push([title, ...lines]));
      await page();
      check('H2-75: ?mock=<a face that is not there> is a plain one-line message', JSON.stringify(gates) === '[["Mock not found","There is no mock named hunter-none on this server."]]', JSON.stringify(gates));
    }
    {
      // H2-50: a 401 that answers a token since replaced is not about the new one.
      const wiped = [];
      const gates = [];
      let reject;
      const box = new Function(
        'state', 'loadData', 'readCachedSnapshot', 'renderAll', 'showGate', 'localStorage', 'document',
        `const MOCK = false; const LS_TOKEN = 'k'; let token = 'old-token';\n${fnSrc('startLiveBand')}\n${fnSrc('paintCached')}\n${fnSrc('refresh')}\nreturn { refresh, save: (t) => { token = t; }, token: () => token };`
      )({ snapshot: { from: 'live' } }, () => new Promise((_, no) => { reject = no; }), () => null, () => {}, (t) => gates.push(t), { removeItem: (k) => wiped.push(k) }, { visibilityState: 'visible' });
      const late = box.refresh();
      const no = () => reject(Object.assign(new Error('unauthorized'), { status: 401 }));
      box.save('new-token');
      no();
      await late;
      check('H2-50: a late 401 for the old token leaves the new one alone', wiped.length === 0 && gates.length === 0 && box.token() === 'new-token', JSON.stringify([wiped, gates, box.token()]));
      const own = box.refresh();
      no();
      await own;
      check('  its own 401 still reaches the gate', wiped.length === 1 && gates[0] === 'Token rejected');
    }
    {
      // S4-e: after a rejected token there is none to send, so the timed refresh leaves the gate and its box alone.
      let asked = 0;
      const gates = [];
      const box = new Function(
        'state', 'loadData', 'readCachedSnapshot', 'renderAll', 'showGate', 'localStorage', 'document',
        `const MOCK = false; const LS_TOKEN = 'k'; let token = 'old-token';\n${fnSrc('startLiveBand')}\n${fnSrc('paintCached')}\n${fnSrc('refresh')}\nreturn { refresh };`
      )({ snapshot: { from: 'live' } }, async () => { asked++; throw Object.assign(new Error('unauthorized'), { status: 401 }); }, () => null, () => {}, (t) => gates.push(t), { removeItem() {} }, { visibilityState: 'visible' });
      await box.refresh();
      await box.refresh();
      check('S4-e: the refresh behind the token gate does not redraw it', gates.length === 1 && asked === 1, JSON.stringify([gates, asked]));
    }
    {
      // S4-e: a takeover reloads the page once; the first install takes control with no reload.
      const wire = SRC.slice(SRC.indexOf('let controlled'), SRC.indexOf('boot();', SRC.indexOf('let controlled')));
      const run = (controller, flips) => {
        let reloads = 0;
        let fire = null;
        const sw = { controller, addEventListener: (_, fn) => { fire = fn; } };
        new Function('navigator', 'location', wire.slice(0, wire.lastIndexOf('}')))({ serviceWorker: sw }, { reload: () => reloads++ });
        for (let i = 0; i < flips; i++) { sw.controller = {}; fire(); }
        return reloads;
      };
      check('S4-e: the first install does not reload', run(null, 1) === 0, String(run(null, 1)));
      check('  the next deploy on that open page does, and one on a controlled page, once each', run(null, 2) === 1 && run({}, 1) === 1 && run({}, 3) === 1);
    }
    {
      // H2-51: two taps on Save token, one start.
      const { El } = require('./dom-shim.js');
      const dom = await import('../docs/lib/dom.js');
      const main = new El('main');
      const starts = [];
      const nodes = { board: main, banner: new El('div'), 'board-banner': new El('div') };
      new Function(
        'document', 'clear', 'el', 'localStorage', 'modules', 'refresh', 'boot',
        `const LS_TOKEN = 'k'; let token = null;\n${SRC.match(/function showGate\([\s\S]*?\n\}/)[0]}\nshowGate('No token', ['x'], { tokenForm: true });`
      )({ getElementById: (id) => nodes[id] }, dom.clear, dom.el, { setItem() {} }, new Map(), () => starts.push('refresh'), () => starts.push('boot'));
      const box = main.querySelector('.gate-input');
      const btn = main.querySelector('.gate-btn');
      box.value = 'short';
      btn.listeners.click[0]({});
      check('a malformed token starts nothing and can be tried again', starts.length === 0 && !btn.disabled);
      box.value = 'invented-token-1';
      btn.listeners.click[0]({});
      btn.listeners.click[0]({});
      box.listeners.keydown[0]({ key: 'Enter' });
      check('H2-51: Save token starts the page once', starts.join() === 'boot', starts.join());
    }
    {
      const good = (st) => async () => { st.st.snapshot = { from: 'live' }; };
      const run = async (tab, offline) => {
        const box = {};
        const r = makeRefresh(async () => { await good(box)(); r.st.offline = !!offline; }, null, tab);
        box.st = r.st;
        await r.refresh();
        return r.log.wakes.join();
      };
      check('a good refresh wakes both bands (H2-19); a saved token\'s first load is one (H2-44)', (await run('visible')) === 'scores:live,sky:live', await run('visible'));
      check('  not behind a hidden tab, nor off the cached board', (await run('hidden')) === '' && (await run('visible', true)) === '');
    }
    {
      // ...and stays there: a live-band tick behind the gate must not fall
      // through to renderAll() and paint the saved board back over it.
      let renders = 0;
      const renderFeed = new Function(
        'document', 'renderAll', 'state',
        `${fnSrc('renderFeed')}\nreturn renderFeed;`
      )({ querySelector: (s) => (s === '#board > .gate' ? {} : null) }, () => renders++, { snapshot: { tiles: {} } });
      renderFeed('live');
      check('a feed tick behind the token gate paints nothing', renders === 0, String(renders));
    }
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
