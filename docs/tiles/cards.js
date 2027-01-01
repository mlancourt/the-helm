/**
 * PAYLOAD KEYS vs PAGE LABELS — READ THIS BEFORE "FIXING" THE MISMATCH.
 * `data.pc` feeds the face labelled 🎯 Watching. `data.shop` feeds the face
 * labelled 🏷️ Selling (🎖️ PC until v1.34.0 — the name now belongs to the
 * keeper set, not the storefront). `data.keep` feeds the face labelled 🎖️ PC
 * (v1.35.0) — the one face whose key and label agree in meaning, if not in
 * spelling. `data.watch` is ignored entirely. The payload keys are the
 * engine's contract and do not change; only the page's labels did (Matt,
 * 2026-09-30). The CSS classes follow the payload keys (`pc-*`, `shop-*`,
 * `keep-*`).
 */

/**
 * cards — the trading-card desk. Three faces: 🎯 Watching · 🏷️ Selling · 🎖️ PC.
 *
 * A menu tile in the `entertainment` mould: the board carries the buttons and
 * a faint line per live face, and everything with a price on it lives in the
 * sheet. A shopping list is never urgent enough to earn board height.
 *
 * The buy-side hunt against the FMV book (the old 🎯 Watch face) is RETIRED
 * (Matt, 2026-09-30). The engine publishes `watch: null` and will keep doing
 * so; a cached snapshot that still carries a populated `watch` renders the
 * identical buttons, because this module never reads the key.
 *
 * THE THREE FACES ASK THREE DIFFERENT QUESTIONS, AND NONE IS A GATE.
 *
 *   Watching (`data.pc`) asks "does this exist?" — the first-off-the-press
 *   net. There is no matched-grade tape behind a first-of-run card, so there
 *   is no FMV, no percentage and no MAX. Price is Matt's to judge. Its badges
 *   are the SERIAL and the GRADE, and nothing on it is green or ticked.
 *
 *   Selling (`data.shop`) asks "what is up, and what has left?" — Matt's own
 *   storefront. No serial, no grade, and an age that is a number rather than
 *   a verdict — see that section's own header.
 *
 *   PC (`data.keep`) asks "what am I keeping?" — the keepers, NOT for sale.
 *   Not a gate and not a store: basis and book, printed, and nothing that
 *   asks him to buy, sell or list anything. See that section's own header.
 *
 * Amber means nothing here. On Watching the one-of-one gold carries the only
 * accent a badge wears, so an auction countdown never goes amber: two
 * meanings for one colour on one screen is how somebody buys the wrong card.
 *
 * THE DIVISION OF LABOUR. The engine does all of the judgement and sorts
 * every list before publishing. This module recomputes NONE of it:
 *
 *   - `all_in` is printed, never derived from `price + ship`. If the engine's
 *     arithmetic and this page's ever disagree, the engine is right, and a
 *     number invented here would be indistinguishable from a real one.
 *   - the order of every list is the order it arrived in.
 *
 * RULE 7, SATISFIED RATHER THAN BENT. An auction arrives with two end times
 * and they do very different jobs:
 *
 *   - `ends_utc` — '2026-09-21T00:48:00.000Z', a real instant. THE SOURCE OF
 *     TRUTH for both the countdown and the clock time on the screen (Matt,
 *     2026-09-20). Parsing it is exact in every timezone because it carries
 *     its offset; there is nothing left to guess. It is displayed through
 *     `ctTime`, which pins America/Chicago explicitly — this is a Central
 *     board, and a device in another zone must not shift it.
 *   - `ends_ct` — '2026-09-20T19:48', Central WALL-CLOCK text with no offset.
 *     NOT a display field. It is the pre-v1.6 fallback and nothing else: the
 *     only row that prints it is one whose `ends_utc` is missing, and it is
 *     printed raw. It is never handed to Date, Date.parse or msUntil, because
 *     a browser given a string with no offset has to guess a zone and guesses
 *     the device's — the disqualifying bug rule 7 exists to forbid.
 *
 * The maths lives in `msUntil`/`countdown` in lib/fmt.js, so no date is
 * parsed in this file at all — `new Date` does not appear below, which keeps
 * the source scan in the tests a straight yes/no. `msUntil` is the
 * enforcement point: it refuses any string without an offset, so `ends_ct`
 * arriving there by mistake yields no countdown rather than a wrong one.
 *
 * A row whose `ends_utc` is missing or unreadable — an older snapshot still
 * in the service worker's cache — falls back to the pre-v1.6 line: `ends`
 * plus the raw wall stamp, no countdown, no error.
 *
 * RULE 4: the thumbnails are `<img>` tags pointing at the listing host's own
 * CDN — the snapshot-image carve-out. Kept as narrow as possible: http(s)
 * only via `safeUrl`, `referrerpolicy="no-referrer"` so the URL of Matt's
 * homepage never reaches the host, `loading="lazy"` so nothing is fetched
 * until the sheet is actually open, and a plain grey box whenever there is no
 * usable image. The service worker never caches them.
 *
 * RULE 10: every title, seller and player lands via textContent, the alt text
 * included, and every row's anchor goes through `safeUrl` — a row whose URL is
 * junk stays a row, it just stops being tappable.
 */

import { el, empty, genericCard, safeUrl } from '../lib/dom.js';
import { ctTime, usd, msUntil, countdown } from '../lib/fmt.js';
import { stat } from './bets_live.js';

/**
 * The two cadences, and the line between them.
 *
 * Inside an hour the minutes are the story and a stale figure is a wrong one,
 * so the sheet beats every second. Outside it, a lot closing on Thursday
 * gains nothing from 3,600 repaints an hour on a phone — it beats every
 * thirty. One interval serves the whole sheet either way; it is re-armed only
 * when the cadence itself has to change, so there is never more than one.
 */
const HOUR_MS = 3600000;
const FAST_MS = 1000;
const SLOW_MS = 30000;

const LS_SEEN = 'helm.cards.seen';
const SEEN_EXTRA = 2000; // seen keys kept past the finds still in the snapshot
const IN_VIEW = 0.99; // a row's whole height, give or take a subpixel
const LS_TRACK = 'helm.cards.track';
const TRACK_EXTRA = 50; // tracked keys kept while their find is out of the snapshot

let finds = []; // the Watching finds of the last render
let seen = null; // Set of seen find keys, or null when storage is unavailable
let tracked = null; // Set of tracked auction keys, or null when storage is unavailable
let paintPill = () => {}; // redraws the pill and the tracking count on the board as it stands now

/** A plain object, or {} — the payload is untrusted in shape as well as text. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (v === null || v === undefined ? '' : String(v));

/** A finite number, or null. Never 0 for a missing field — this is money. */
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 1204 -> '1,204'. A feedback score, so it is a count and not a currency. */
function count(v) {
  const n = num(v);
  return n === null ? '' : n.toLocaleString('en-US');
}

/** classList.toggle with a force flag, which not every shim implements. */
function setClass(node, cls, on) {
  if (on) node.classList.add(cls);
  else node.classList.remove(cls);
}

// ---------------------------------------------------------- seen marks (CT6)

/** Reads the set. First sight baselines what is here; any storage failure means no pill and no marks. */
function loadSeen() {
  seen = null;
  let raw;
  try {
    raw = globalThis.localStorage.getItem(LS_SEEN);
  } catch {
    return;
  }
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) seen = new Set(v.filter((k) => typeof k === 'string'));
  } catch {
    /* unreadable: baselined again below */
  }
  if (seen || !finds.length) return;
  seen = new Set();
  markSeen(finds);
}

function markSeen(list) {
  if (!seen) return;
  for (const f of list) if (f.key) seen.add(f.key);
  const here = new Set(finds.map((f) => f.key));
  const gone = [...seen].filter((k) => !here.has(k)).slice(-SEEN_EXTRA);
  seen = new Set([...gone, ...[...seen].filter((k) => here.has(k))]);
  try {
    globalThis.localStorage.setItem(LS_SEEN, JSON.stringify([...seen]));
  } catch {
    seen = null;
  }
}

const unseen = (find) => !!seen && !!find.key && !seen.has(find.key);

// ------------------------------------------------- tracking (Matt, 2026-12-27)
// An auction Matt pins on this device. A pin is a key in localStorage and
// nothing else: no event, nothing the engine or eBay hears about. The row's
// bid and clock are whatever the snapshot carries.

/** Reads the set. No key is an empty set; storage that throws means no pins are drawn. */
function loadTracked() {
  tracked = null;
  let raw;
  try {
    raw = globalThis.localStorage.getItem(LS_TRACK);
  } catch {
    return;
  }
  tracked = new Set();
  try {
    const v = JSON.parse(raw);
    if (Array.isArray(v)) tracked = new Set(v.filter((k) => typeof k === 'string'));
  } catch {
    /* unreadable: nothing tracked */
  }
}

const isTracked = (find) => !!tracked && !!find.key && tracked.has(find.key);

/** Pins or unpins one find and stores the set, trimmed like the seen marks. */
function toggleTracked(find) {
  if (!find.key) return;
  loadTracked(); // another tab may have pinned since this board was drawn
  if (!tracked) return;
  if (!tracked.delete(find.key)) tracked.add(find.key);
  const here = new Set(finds.map((f) => f.key));
  const gone = [...tracked].filter((k) => !here.has(k)).slice(-TRACK_EXTRA);
  tracked = new Set([...gone, ...[...tracked].filter((k) => here.has(k))]);
  try {
    globalThis.localStorage.setItem(LS_TRACK, JSON.stringify([...tracked]));
  } catch {
    tracked = null;
  }
}

/** The pin on an auction row. Its tap never reaches the row's link. */
function trackButton(find) {
  if (!tracked || !find.key || find.type !== 'AUCTION') return null;
  const paint = (btn) => {
    const on = isTracked(find);
    btn.textContent = on ? 'Tracking' : 'Track';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  const btn = el('button', {
    cls: 'readout pc-track',
    attrs: { type: 'button' },
    on: {
      click: (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleTracked(find);
        if (tracked) paint(btn);
        else btn.setAttribute('hidden', ''); // the write failed: no pin is better than one that lies
      },
    },
  });
  paint(btn);
  return btn;
}

/**
 * Marks each unseen find seen once its row has been fully in view. The mark
 * itself stays on the row until the sheet closes (Matt, 2026-12-27: it came
 * off before he could read it); the next opening draws the row without it.
 * Storage that breaks mid-sheet still drops every mark (CT6). `rows` is `[{find, row}]`. Returns a teardown, or null when
 * there is nothing to watch.
 */
function watchRows(rows) {
  const waiting = rows.filter((r) => unseen(r.find));
  if (!waiting.length || typeof IntersectionObserver !== 'function') return null;
  const io = new IntersectionObserver(
    (entries) => {
      const met = entries.filter((e) => e.intersectionRatio >= IN_VIEW).map((e) => e.target);
      if (!met.length) return;
      markSeen(waiting.filter((r) => met.includes(r.row)).map((r) => r.find));
      for (const r of waiting) {
        const line = r.row.querySelector('.pc-foot-line');
        const mark = r.row.querySelector('.cards-new-mark');
        if (mark && !seen) line.removeChild(mark);
      }
    },
    { threshold: IN_VIEW }
  );
  for (const r of waiting) io.observe(r.row);
  return () => io.disconnect();
}

// ---------------------------------------------------------------------- bits

/** The dot between two parts of a line. Decoration, so it is hidden from AT. */
function sep() {
  return el('span', { cls: 'cards-sep', attrs: { 'aria-hidden': 'true' }, text: '·' });
}

const newMark = () => el('span', { cls: 'cards-new-mark', text: 'new' });

const chip = (text, tone = 'neutral') => el('span', { cls: `cards-chip cards-chip-${tone}`, text });

/**
 * The 40px listing photo — or a grey box in its place.
 *
 * See the rule-4 note in the header. The box is not decoration: a row that
 * shrinks when the photo is missing makes the list jump as images arrive, and
 * on one bar of LTE that is most of the time you are looking at it.
 */
function thumb(item) {
  const safe = safeUrl(item.image);
  if (!safe) return el('div', { cls: 'cards-thumb cards-thumb-none', attrs: { 'aria-hidden': 'true' } });
  return el('img', {
    cls: 'cards-thumb',
    attrs: {
      src: safe,
      // Untrusted text, set as an attribute rather than parsed as markup.
      alt: item.title || 'listing photo',
      width: '40',
      height: '40',
      loading: 'lazy',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    },
  });
}

/**
 * `$129 + $4.99 ship → $133.99`, with the all-in bold.
 *
 * The all-in is the only number that decides anything, so it is the only one
 * with weight on it. An auction leads with `bid`, because a current bid is not
 * a price and should not read like one.
 *
 * eBay does not always say what postage costs, and when it does not there is
 * no all-in to print. The line says `+ ship?` and STOPS — no arrow pointing at
 * nothing, and certainly no total this page invented out of a missing number.
 */
function priceLine(item, { auction = false } = {}) {
  const parts = [];
  const price = usd(item.price);
  parts.push(el('span', { cls: 'cards-price', text: auction ? `bid ${price}` : price }));
  if (item.ship === null) {
    parts.push(el('span', { cls: 'cards-ship', text: '+ ship?' }));
    return el('div', { cls: 'cards-money' }, parts);
  }
  parts.push(el('span', { cls: 'cards-ship', text: `+ ${usd(item.ship)} ship` }));
  parts.push(el('span', { cls: 'cards-arrow', attrs: { 'aria-hidden': 'true' }, text: '→' }));
  parts.push(el('span', { cls: 'cards-allin', text: usd(item.allIn) }));
  return el('div', { cls: 'cards-money' }, parts);
}

/**
 * The end-time line: a live countdown, with the wall-clock time behind it.
 *
 *     ⏱ 1h 42m        ends 7:48 PM
 *
 * BOTH halves come from `ends_utc` (Matt, 2026-09-20). The countdown is the
 * number he reads at a glance; the clock time is the one he can trust without
 * arithmetic, and it is formatted by `ctTime`, which pins America/Chicago
 * explicitly. That pin is the whole point: this is a Central-time board, and
 * opening it on a laptop in Denver must not quietly shift every auction by an
 * hour.
 *
 * `ends_ct` is NOT a display field. It is the pre-v1.6 fallback below and
 * nothing else — the one place it reaches the DOM, printed raw and unparsed.
 *
 * Pushes a clock entry onto `clocks` when there is a real instant to count
 * from, so the sheet's single interval can repaint it. Returns null when the
 * listing carries no end time at all.
 */
function endsLine(item, clocks) {
  const ms = msUntil(item.endsUtc);

  // No instant, or one this browser cannot read: the pre-v1.6.0 line, intact.
  // A legacy payload must lose the countdown, not the row. The raw stamp is
  // all there is to show, so it is shown — as text, never parsed.
  if (ms === null) {
    if (!item.endsCt) return null;
    return { node: el('div', { cls: 'cards-ends' }, [el('span', { text: `ends ${item.endsCt}` })]), entry: null };
  }

  const value = el('span', { cls: 'cards-countdown-value', text: countdown(ms) });
  const clock = ctTime(item.endsUtc);
  const node = el('div', { cls: 'cards-ends' }, [
    el('span', { cls: 'cards-countdown' }, [
      el('span', { cls: 'cards-clock-glyph', attrs: { 'aria-hidden': 'true' }, text: '⏱' }),
      value,
    ]),
    clock ? el('span', { cls: 'cards-ends-at', text: `ends ${clock}` }) : null,
  ]);

  // `ms` is kept so the row can be greyed at build time without a second
  // subtraction — two reads of the clock a microsecond apart could in
  // principle disagree about whether a lot has closed.
  const entry = { endsUtc: item.endsUtc, value, node, row: null, ms };
  if (clocks) clocks.push(entry);
  return { node, entry };
}

/**
 * Repaint one row from a remaining-milliseconds figure the caller worked out.
 *
 * The subtraction is the caller's so that every row in a beat is painted
 * against ONE reading of the clock — twenty rows each calling `Date.now()`
 * could straddle a second boundary and disagree with each other.
 */
function paintClock(c, ms) {
  if (ms === null) return null;
  c.value.textContent = countdown(ms);
  const ended = ms <= 0;
  // At zero the row goes grey — it has not gone wrong, it is over — and it
  // stays exactly where it is until the engine's next pass removes it. A row
  // vanishing under Matt's thumb mid-scroll would be the worse bug.
  setClass(c.node, 'cards-ends-done', ended);
  if (c.row) setClass(c.row, 'cards-row-ended', ended);
  return ms;
}

/**
 * Start the sheet's clock. Returns a teardown, or null if nothing ticks.
 *
 * ONE interval for the whole sheet, never one per row: twenty auctions must
 * not mean twenty timers, and every row wants the same `Date.now()` anyway —
 * two rows drawn a millisecond apart must not disagree about what now is.
 *
 * The cadence is chosen from the soonest live row and re-armed only when it
 * actually changes, so a sheet whose lots are all days out beats twice a
 * minute and quietly speeds up as the first one comes inside the hour. At
 * every instant exactly one timer exists.
 *
 * A phone that slept through the afternoon comes back with a countdown an
 * hour stale, and up to thirty seconds would pass before the next beat fixed
 * it — so the return to visibility repaints immediately rather than waiting.
 */
function startClock(clocks) {
  if (!clocks.length) return null;

  let timer = null;
  let every = 0;

  const beat = () => {
    const now = Date.now();
    let fast = false;
    for (const c of clocks) {
      const ms = paintClock(c, msUntil(c.endsUtc, now));
      if (ms !== null && ms > 0 && ms <= HOUR_MS) fast = true;
    }
    const want = fast ? FAST_MS : SLOW_MS;
    if (want !== every) {
      if (timer !== null) clearInterval(timer);
      every = want;
      timer = setInterval(beat, every);
    }
  };

  beat();

  const listens = typeof document.addEventListener === 'function';
  const wake = () => {
    if (!document.hidden) beat();
  };
  if (listens) document.addEventListener('visibilitychange', wake);

  return () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    every = 0;
    if (listens && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', wake);
    }
  };
}

/** A section heading, printed only when the section has something under it. */
const sectionHead = (text) => el('h4', { cls: 'readout cards-head', text });

/** A sheet's totals (CT8, CT9), or null. A figure that never arrived is a null cell, and is not drawn. */
function totals(cells) {
  const drawn = cells.filter(Boolean);
  return drawn.length ? el('div', { cls: 'bets-stats' }, drawn) : null;
}

/**
 * The small ⚠︎ a stale tile wears, or null.
 *
 * Keyed off the TILE's own status and nothing else — `stale` means the sweep
 * half-answered. What DID arrive is still real, so the rows render and the
 * mark carries the reason (rule 8): the tile's `error`, else what the faces
 * say they could not reach, else when each face last swept (its `updated_at`,
 * in Central), else a plain sentence.
 *
 * `faces` is `[[label, payload], …]` — the two faces on the board, or the one
 * whose sheet is open.
 */
function staleMark(tile, faces) {
  if (str(tile && tile.status) !== 'stale') return null;
  const errors = faces.flatMap(([, f]) => arr(obj(f).errors).filter(Boolean).map(String));
  const swept = faces
    .map(([label, f]) => {
      const at = ctTime(obj(f).updated_at);
      return at ? `${label} ${at}` : '';
    })
    .filter(Boolean);
  const reason =
    str(tile.error).trim() ||
    errors.join(' · ') ||
    (swept.length ? `last sweep: ${swept.join(' · ')}` : '') ||
    'the listing pull did not finish';
  return el('p', { cls: 'tile-foot cards-stale' }, [
    el('span', {
      cls: 'cards-warn',
      text: '⚠︎',
      attrs: { title: reason, 'aria-label': `feed trouble: ${reason}` },
    }),
  ]);
}

// --------------------------------------------------------- 🎯 Watching (data.pc)

/**
 * One find — a listing, plus the two things that make it first off the press.
 *
 * `serial` is the engine's own display string and is printed verbatim — the
 * page does not build "1/25" out of `num` and `den`, it is handed it. The
 * ints ride along for anyone who needs to count, and nothing here does.
 *
 * `grade` is always a string from the engine, which only emits graded cards.
 * It is treated as possibly-null anyway: a row with no grade still renders,
 * it just loses the chip. Raw cards are out of scope by ruling, so there is
 * deliberately no "ungraded" affordance to fall into.
 */
function planFind(raw) {
  const f = obj(raw);
  return {
    key: str(f.item_id).trim() || str(f.url).trim(),
    title: str(f.title).trim(),
    player: str(f.player).trim(),
    type: str(f.type).trim().toUpperCase(),
    price: num(f.price),
    ship: num(f.ship),
    allIn: num(f.all_in),
    endsCt: str(f.ends_ct).trim(),
    // The instant. `ends_ct` is its wall-clock twin and stays text forever.
    endsUtc: str(f.ends_utc).trim(),
    seller: str(f.seller).trim(),
    sellerFb: num(f.seller_fb),
    listed: str(f.listed).trim(),
    url: str(f.url),
    image: str(f.image),
    serial: str(f.serial).trim(),
    num: num(f.num),
    den: num(f.den),
    oneOfOne: f.one_of_one === true,
    grade: str(f.grade).trim(),
    bids: num(f.bids),
    bidAt: str(f.bid_at).trim(), // when the engine last read that bid
  };
}

/**
 * The serial badge — the visual anchor of a Watching row.
 *
 * Violet, because this is a collection and not a deal: there is no gate to
 * clear and so no green. A one-of-one wears the same badge in gold, reading
 * its own serial, which for a 1/1 is "1/1" — one badge, not two saying the
 * same thing. The gold is its own token and NOT the warn amber.
 */
function serialBadge(find) {
  const text = find.serial || (find.num !== null && find.den !== null ? `${find.num}/${find.den}` : '');
  if (!text) return null;
  return el('span', { cls: `pc-serial${find.oneOfOne ? ' pc-one' : ''}` }, [
    el('span', { cls: 'pc-badge-glyph', attrs: { 'aria-hidden': 'true' }, text: find.oneOfOne ? '★' : '⬥' }),
    el('span', { text }),
  ]);
}

/** `◆ PSA 10`, secondary to the serial. Verbatim, and absent when absent. */
function gradeChip(find) {
  if (!find.grade) return null;
  return el('span', { cls: 'pc-grade' }, [
    el('span', { cls: 'pc-badge-glyph', attrs: { 'aria-hidden': 'true' }, text: '◆' }),
    el('span', { text: find.grade }),
  ]);
}

/** `cardvault · 2,410 fb · listed 2026-09-19`, with the new mark at the end of an unseen one (CT7). */
function pcFootLine(find) {
  const bits = [];
  // The engine's count on an auction it re-read this pass; absent otherwise.
  if (find.bids !== null) bits.push(el('span', { text: `${find.bids} ${find.bids === 1 ? 'bid' : 'bids'}` }));
  // H2-52: how old the bid is. An instant only, so a stamp with no offset prints nothing (rule 7).
  if (find.type === 'AUCTION' && msUntil(find.bidAt) !== null) {
    if (bits.length) bits.push(sep());
    bits.push(el('span', { cls: 'readout', text: `as of ${ctTime(find.bidAt)}` }));
  }
  if (find.seller) {
    if (bits.length) bits.push(sep());
    bits.push(el('span', { text: find.seller }));
  }
  const fb = count(find.sellerFb);
  if (fb) {
    if (bits.length) bits.push(sep());
    bits.push(el('span', { text: `${fb} fb` }));
  }
  // A business date, printed as text — rule 7. It is never parsed, here or
  // anywhere: `listed` is a Central YYYY-MM-DD and that is what it stays.
  if (find.listed) {
    if (bits.length) bits.push(sep());
    bits.push(el('span', { text: `listed ${find.listed}` }));
  }
  const fresh = unseen(find);
  if (!bits.length && !fresh) return null;
  return el('div', { cls: 'pc-foot-line' }, [
    el('span', { cls: 'pc-who-line' }, bits),
    fresh ? newMark() : null,
  ]);
}

/**
 * One find, laid out: serial-and-grade first, money second, because the
 * question this sheet answers is "does it exist, and in what grade".
 */
function pcRow(find, clocks) {
  const auction = find.type === 'AUCTION';
  const ends = auction ? endsLine(find, clocks) : null;

  const marks = [serialBadge(find), gradeChip(find)].filter(Boolean);
  if (find.type === 'OBO') marks.push(chip('OBO', 'obo'));

  const kids = [
    thumb(find),
    el('div', { cls: 'cards-main' }, [
      el('div', { cls: 'cards-title-line' }, [
        el('span', { cls: 'cards-title', text: find.title || '(untitled listing)' }),
      ]),
      find.player ? el('div', { cls: 'cards-who', text: find.player }) : null,
      // Badges and money share a line where there is room for both, and wrap
      // to two on a phone. The serial is the anchor, so it leads.
      el('div', { cls: 'pc-line' }, [
        marks.length ? el('div', { cls: 'pc-marks' }, marks) : null,
        priceLine(find, { auction }),
      ]),
      ends ? ends.node : null,
      pcFootLine(find),
      trackButton(find),
    ]),
  ];

  const safe = safeUrl(find.url);
  const row = safe
    ? el(
        'a',
        { cls: 'pc-row cards-row-link', attrs: { href: safe, target: '_blank', rel: 'noopener noreferrer' } },
        kids
      )
    : el('div', { cls: 'pc-row' }, kids);

  // The clock greys the whole row at zero, not just its own line, so it needs
  // a handle on the row — which only exists once the kids are built. The
  // first paint happens here, for the same reason.
  if (ends && ends.entry) {
    ends.entry.row = row;
    paintClock(ends.entry, ends.entry.ms);
  }
  return row;
}

/**
 * The Watching sheet: one list, newest listed first (Matt, 2026-12-27).
 *
 * `finds` arrives in that order and is drawn in it — the engine sorts, this
 * sorts nothing. A one-of-one is told apart by its gold badge, not a section.
 * The auctions tracked on this device lead, under their own head, in the same
 * order; a pin made or dropped while the sheet is open moves at the next open.
 *
 * The builder returns one teardown for the clock, the row watch and the
 * pill's redraw. The shell holds it and calls it when the sheet closes or
 * another one opens — a countdown left running behind a closed sheet would
 * tick against detached nodes forever.
 */
function pcBody(pc, data, tile) {
  const errors = arr(pc.errors).filter(Boolean).map(String);
  const counts = obj(pc.counts);
  const shown = num(counts.shown);
  const found = num(pc.total_found);

  return (body) => {
    const clocks = [];
    const rows = [];
    const list = (some) =>
      el('div', { cls: 'pc-list' }, some.map((find) => {
        const row = pcRow(find, clocks);
        rows.push({ find, row });
        return row;
      }));

    // What the net could not reach, said once and quietly, at the top —
    // because everything below it may be an incomplete picture.
    if (errors.length) {
      body.appendChild(el('p', { cls: 'cards-errors', text: `feed trouble: ${errors.join(' · ')}` }));
    }
    const warn = staleMark(tile, [['Watching', pc]]);
    if (warn) body.appendChild(warn);

    // The engine publishes every find since 2026-12-27, so this speaks only
    // for a payload that holds fewer than it found (an older cached one).
    if (shown !== null && found !== null && found > shown) {
      body.appendChild(el('p', { cls: 'pc-showing', text: `Showing ${shown} of ${found}` }));
    }

    if (!finds.length) {
      body.appendChild(empty('nothing new — 1/N PSA only'));
    } else {
      const pinned = finds.filter(isTracked);
      if (pinned.length) {
        body.appendChild(sectionHead('Tracking'));
        body.appendChild(list(pinned));
      }
      const rest = finds.filter((f) => !isTracked(f));
      if (pinned.length && rest.length) body.appendChild(sectionHead('Everything else'));
      if (rest.length) body.appendChild(list(rest));
    }

    const foot = [str(data.pc_footer).trim(), 'eBay data via Browse API'].filter(Boolean).join(' · ');
    body.appendChild(el('p', { cls: 'cards-foot', text: foot }));

    const stops = [startClock(clocks), watchRows(rows)];
    return () => {
      for (const stop of stops) if (stop) stop();
      paintPill();
    };
  };
}

// ------------------------------------------------------- 🏷️ Selling (data.shop)

/**
 * 🏷️ Selling — Matt's OWN eBay storefront (thelannylp): the cards he is
 * moving. (Labelled 🎖️ PC v1.25–v1.33; renamed 2026-10-05 when the true PC
 * — the keepers, not for sale — became its own thing.) What is up, and what has dropped off.
 *
 * WHAT THIS FACE IS NOT. It is not a gate and it is not a hunt. There is no
 * FMV, no percentage, no ✓, no MAX, and unlike Watching there is no serial
 * and no grade either: these are Matt's listings, not finds. The only things
 * a row carries are the photo, the title, the asking price, what kind of
 * listing it is, and how long it has been up.
 *
 * NOR does it show watchers or pending best offers. Both need user OAuth and
 * the legacy Trading API, and eBay's own app already pushes them to his phone
 * the moment they happen — so they are out of scope by ruling, and there is
 * deliberately no stub here promising them later.
 *
 * THE AGE IS A NUMBER, NOT A VERDICT. `days_listed` renders plain and grey at
 * every value. No red, no amber, no "stale" badge, no reordering that implies
 * judgement, no "45 days and no offers" line. Matt owns this board and has a
 * standing ruling against the tile narrating his own shop back at him: the
 * number is information, and a colour would be an opinion. If this ever needs
 * changing it is his call, not a styling decision.
 *
 * SOLD OR ENDED — THE PAGE CANNOT TELL. eBay's public Browse API shows what is
 * active; a listing that has left the board either sold or expired and nothing
 * in the data says which. So the section is headed `No longer active` and NOT
 * "Sold", and a muted line says the ambiguity out loud. Those rows are also
 * not tappable: the listing is gone and the URL 404s, so a link there would be
 * a promise the page cannot keep.
 *
 * ORDER IS THE ENGINE'S. `listings` arrives newest-listed first and is
 * rendered in that order — see the division-of-labour note in the header.
 */

/** One of Matt's listings, cleaned up. Nothing is computed, only formatted. */
function planShopItem(raw) {
  const i = obj(raw);
  return {
    id: str(i.item_id).trim(),
    title: str(i.title).trim(),
    price: num(i.price),
    type: str(i.type).trim().toUpperCase(),
    // Best Offer, as the engine found it. A boolean, treated as one: anything
    // that is not literally true is not an invitation to make an offer.
    offers: i.offers === true,
    // A Central business date and a plain count. Both are printed, never
    // parsed and never compared — rule 7, and the age ruling above.
    listed: str(i.listed).trim(),
    days: num(i.days_listed),
    url: str(i.url),
    image: str(i.image),
  };
}

/** A listing that has left the board. Less of everything, on purpose. */
function planGone(raw) {
  const g = obj(raw);
  return {
    id: str(g.item_id).trim(),
    title: str(g.title).trim(),
    price: num(g.price),
    listed: str(g.listed).trim(),
    since: str(g.gone_since).trim(),
  };
}

/**
 * One live listing.
 *
 *     [thumb]  2024 Cosmic Chrome Jackson Chourio Planetary Pursuit
 *              $179.00 · OBO · 45 days
 *
 * The chip says what kind of listing it is and nothing else. An auction says
 * AUCTION; a fixed price that takes offers says OBO; a plain Buy It Now says
 * nothing at all, because "BIN" on a row with a single price is a word that
 * earns no space. AUCTION wins where both could apply — an auction's format
 * is the more consequential fact about it.
 *
 * The chip is deliberately the neutral tone. A coloured one would rank these
 * listings against each other, and they are not in a race.
 */
function shopRow(item) {
  const line = [el('span', { cls: 'shop-price', text: usd(item.price) })];

  const mark = item.type === 'AUCTION' ? chip('AUCTION') : item.offers ? chip('OBO', 'obo') : null;
  if (mark) {
    line.push(sep());
    line.push(mark);
  }

  // Grey at three days and grey at three hundred. See the age ruling above:
  // there is no branch here on purpose, and adding one would be the bug.
  // A listing with no age at all simply loses the clause — never "null days".
  if (item.days !== null) {
    line.push(sep());
    line.push(el('span', { cls: 'shop-days', text: `${item.days} day${item.days === 1 ? '' : 's'}` }));
  }

  const kids = [
    thumb(item),
    el('div', { cls: 'cards-main' }, [
      el('div', { cls: 'cards-title-line' }, [
        el('span', { cls: 'cards-title', text: item.title || '(untitled listing)' }),
      ]),
      el('div', { cls: 'shop-line' }, line),
    ]),
  ];

  const safe = safeUrl(item.url);
  if (!safe) return el('div', { cls: 'shop-row' }, kids);
  return el(
    'a',
    { cls: 'shop-row cards-row-link', attrs: { href: safe, target: '_blank', rel: 'noopener noreferrer' } },
    kids
  );
}

/**
 * One listing that has gone. Muted, and a plain div rather than a link.
 *
 * `gone_since` is a Central `YYYY-MM-DD` and is printed exactly as it arrived
 * (rule 7). The price is the last thing Matt was asking, which is worth
 * knowing whether it sold or expired — and is the only figure here, because
 * there is no sale price in this data and inventing one would be worse than
 * silence.
 */
function goneRow(g) {
  const tail = [];
  if (g.price !== null) tail.push(el('span', { text: usd(g.price) }));
  if (g.since) {
    if (tail.length) tail.push(sep());
    tail.push(el('span', { text: `since ${g.since}` }));
  }
  return el('div', { cls: 'shop-gone-row' }, [
    el('span', { cls: 'shop-gone-title', text: g.title || '(untitled listing)' }),
    tail.length ? el('span', { cls: 'shop-gone-line' }, tail) : null,
  ]);
}

/**
 * The Selling sheet: errors, its totals, what is listed, what has dropped off, one footer.
 *
 * Nothing in here ticks, so — unlike Watching — the builder hands back no
 * teardown. A storefront is a slow-moving thing and a countdown on it would
 * be the tile inventing urgency it has no evidence for.
 */
function shopBody(shop, data, tile) {
  const listings = arr(shop.listings).map(planShopItem);
  const gone = arr(shop.gone).map(planGone);
  const errors = arr(shop.errors).filter(Boolean).map(String);
  const active = num(shop.active);
  // The engine's sum of the asking prices, printed. This page adds up no money.
  const asking = num(shop.ask_total);

  return (body) => {
    // What the sweep could not reach, said once and quietly, at the top —
    // because everything below it may be an incomplete picture.
    if (errors.length) {
      body.appendChild(el('p', { cls: 'cards-errors', text: `feed trouble: ${errors.join(' · ')}` }));
    }
    const warn = staleMark(tile, [['Selling', shop]]);
    if (warn) body.appendChild(warn);

    const cells = totals([
      active === null ? null : stat('listed', String(active)),
      asking === null ? null : stat('asking', usd(asking)),
    ]);
    if (cells) body.appendChild(cells);

    body.appendChild(sectionHead('Listed'));
    if (!listings.length) {
      body.appendChild(empty('Nothing listed right now.'));
    } else {
      // Newest-listed first, as delivered. No re-sort — an order chosen here
      // would be this page having an opinion about which listing matters.
      body.appendChild(el('div', { cls: 'shop-list' }, listings.map(shopRow)));
    }

    // Nothing has dropped off: no heading, no empty state. A header over
    // "none" would read as a section that broke rather than a quiet week.
    if (gone.length) {
      body.appendChild(sectionHead('No longer active'));
      body.appendChild(
        el('p', { cls: 'shop-note', text: "Sold or ended — eBay's public data can't tell them apart." })
      );
      body.appendChild(el('div', { cls: 'shop-gone' }, gone.map(goneRow)));
    }

    const foot = [str(data.shop_footer).trim(), 'eBay data via Browse API'].filter(Boolean).join(' · ');
    body.appendChild(el('p', { cls: 'cards-foot', text: foot }));
  };
}

// ------------------------------------------------------------ 🎖️ PC (data.keep)

/**
 * 🎖️ PC — Matt's true personal collection: the keepers. NOT for sale.
 *
 * Read off the Breaker's tracker by the engine. A row is a card he owns and
 * means to keep, what he paid for it (`basis`) and what the Breaker books it
 * at (`book`). Today those are the same number for every card — the Breaker
 * books at cost until a comp is written — so the sheet draws a net cell
 * ONLY when the two totals actually differ. `net +$0.00` would be the tile
 * pretending to know something.
 *
 * PC IS NOT A GATE AND NOT A STORE. No FMV, no percentage, no ✓, no MAX, no
 * floor, no "list it", no countdown. `still_listed` is a faint note that a
 * delist is owed — muted, uncoloured, no icon, no count on the button, no age.
 * `item_url` (that listing) is never rendered: the lookup is `search_url`,
 * and a keeper's own listing is a thing Matt is removing.
 *
 * `booked` is a Central `YYYY-MM-DD` and is printed verbatim (rule 7). Order
 * is the engine's. Nothing here ticks.
 */
function planKeeper(raw) {
  const k = obj(raw);
  const serial = str(k.serial).trim();
  // A true one-of-one reads "1/1" — "001/N" is a bookend, and wears ⬥.
  const parts = serial.split('/').map((p) => p.trim());
  const oneOfOne = parts.length === 2 && parts.every((p) => p !== '' && Number(p) === 1);
  const cardNo = str(k.card_no).trim();
  return {
    player: str(k.player).trim(),
    set: [str(k.year).trim(), str(k.set).trim(), cardNo ? (cardNo.startsWith('#') ? cardNo : `#${cardNo}`) : '']
      .filter(Boolean)
      .join(' '),
    // The shape serialBadge reads. Num/den are never derived here: the
    // engine's serial string is the badge.
    serial,
    num: null,
    den: null,
    oneOfOne,
    grade: str(k.grade).trim(),
    basis: num(k.basis),
    book: num(k.book),
    noBook: str(k.book_state).trim() === 'no book',
    booked: str(k.booked).trim(),
    stillListed: k.still_listed === true,
    searchUrl: str(k.search_url),
  };
}

/** One keeper. The whole row is the search; there is no listing link. */
function keeperRow(k) {
  const marks = [serialBadge(k), gradeChip(k)].filter(Boolean);

  const money = [el('span', { text: `basis ${usd(k.basis)}` }), sep()];
  // "no book" in place of the figure — never $0.00, which would be a value.
  money.push(k.noBook ? el('span', { cls: 'keep-nobook', text: 'no book' }) : el('span', { text: `book ${usd(k.book)}` }));

  const foot = [];
  if (k.booked) foot.push(el('span', { text: `booked ${k.booked}` }));
  if (k.stillListed) {
    if (foot.length) foot.push(sep());
    foot.push(el('span', { cls: 'keep-listed', text: 'still listed' }));
  }

  const kids = [
    el('div', { cls: 'cards-main' }, [
      el('div', { cls: 'keep-player', text: k.player || '(unnamed card)' }),
      k.set ? el('div', { cls: 'keep-set', text: k.set }) : null,
      el('div', { cls: 'pc-line' }, [
        marks.length ? el('div', { cls: 'pc-marks' }, marks) : null,
        el('div', { cls: 'keep-money' }, money),
      ]),
      foot.length ? el('div', { cls: 'keep-foot' }, foot) : null,
    ]),
  ];

  const safe = safeUrl(k.searchUrl);
  if (!safe) return el('div', { cls: 'keep-row' }, kids);
  return el(
    'a',
    { cls: 'keep-row cards-row-link', attrs: { href: safe, target: '_blank', rel: 'noopener noreferrer' } },
    kids
  );
}

/** `+$12.00` / `-$5.00` — the only place a net is spoken, and only when real. */
const signedUsd = (n) => (n > 0 ? `+${usd(n)}` : usd(n));

/** The PC sheet: errors, its totals, the keepers, one footer. No teardown. */
function keepBody(keep, data, tile) {
  const keepers = arr(keep.cards).map(planKeeper);
  const errors = arr(keep.errors).filter(Boolean).map(String);
  const total = num(keep.count);
  const basis = num(keep.basis_total);
  const book = num(keep.book_total);
  const noBook = num(keep.no_book);

  return (body) => {
    if (errors.length) {
      body.appendChild(el('p', { cls: 'cards-errors', text: `feed trouble: ${errors.join(' · ')}` }));
    }
    const warn = staleMark(tile, [['PC', keep]]);
    if (warn) body.appendChild(warn);

    // Compared in cents, so float dust never prints a net of nothing.
    const net = basis === null || book === null ? 0 : Math.round((book - basis) * 100) / 100;
    const cells = totals([
      total === null ? null : stat('cards', String(total)),
      book === null ? null : stat('book', usd(book)),
      basis === null ? null : stat('basis', usd(basis)),
      net === 0 ? null : stat('net', signedUsd(net), net > 0 ? 'good' : 'bad'),
      noBook > 0 ? stat('no book', String(noBook)) : null,
    ]);
    if (cells) body.appendChild(cells);

    if (!keepers.length) {
      body.appendChild(empty('No keepers on file.'));
    } else {
      body.appendChild(el('div', { cls: 'keep-list' }, keepers.map(keeperRow)));
    }

    const foot = [str(data.keep_footer).trim(), str(keep.source).trim()].filter(Boolean).join(' · ');
    if (foot) body.appendChild(el('p', { cls: 'cards-foot', text: foot }));
  };
}

// ---------------------------------------------------------------------- tile

/** A button for a face the engine has not lit: visible, inert, wearing "soon". */
function soonButton(face) {
  return el('button', { cls: 'cards-btn cards-btn-soon', attrs: { type: 'button', disabled: 'disabled' } }, [
    el('span', { cls: 'cards-emoji', attrs: { 'aria-hidden': 'true' }, text: face.emoji }),
    el('span', { cls: 'readout cards-btn-label', text: face.label }),
    el('span', { cls: 'cards-soon', text: 'soon' }),
  ]);
}

function liveButton(face, open) {
  return el(
    'button',
    {
      cls: `cards-btn cards-btn-${face.tone}`,
      attrs: { type: 'button' },
      on: {
        click: (e) => {
          // Don't let the tap ride up into the card's Explain handler.
          e.stopPropagation();
          // No sheet to open (the test harness, an older shell): inert rather
          // than broken.
          if (typeof open === 'function') open();
        },
      },
    },
    [
      el('span', { cls: 'cards-emoji', attrs: { 'aria-hidden': 'true' }, text: face.emoji }),
      el('span', { cls: 'readout cards-btn-label', text: face.label }),
    ]
  );
}

// Label ≠ key, on purpose — see the note at the top of this file.
const WATCHING_FACE = { key: 'pc', emoji: '🎯', label: 'Watching', tone: 'pc' };
const SELLING_FACE = { key: 'shop', emoji: '🏷️', label: 'Selling', tone: 'shop' };
const KEEP_FACE = { key: 'keep', emoji: '🎖️', label: 'PC', tone: 'keep' };

/** Is this payload a face the engine has actually lit up? */
const isFace = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function render(root, tile, ctx) {
  const data = obj(tile && tile.data);
  paintPill = () => {};

  // Rule 9: the pull failed outright and there is no shape to lay out. The
  // generic card prints what IS there instead of this module inventing a desk.
  if (str(tile && tile.status) === 'error') {
    genericCard(root, tile || {});
    return;
  }

  const openPanel =
    ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;

  const buttons = [];

  // A null face is the engine degraded, so its button greys to "soon" rather
  // than vanishing off the menu.
  const button = (lit, face, build) =>
    buttons.push(lit ? liveButton(face, openPanel ? () => openPanel(face.label, build()) : null) : soonButton(face));

  // 🎯 Watching (`data.pc`) — first, and the only button with a pill: the
  // finds this device has not scrolled through (CT6). None means no pill; the
  // button stays tappable, because "nothing new tonight" is worth confirming.
  const hasPc = isFace(data.pc);
  const pc = obj(data.pc);
  finds = arr(pc.finds).map(planFind);
  loadSeen();
  loadTracked();
  button(hasPc, WATCHING_FACE, () => pcBody(pc, data, tile));
  // One faint line under the menu for Watching: the engine's two counts, then
  // how many auctions this device is tracking, when any.
  const pcFoot = el('p', { cls: 'tile-foot' });
  if (hasPc) {
    const watching = buttons[0];
    let pill = null;
    const c = obj(pc.counts);
    paintPill = () => {
      if (pill) watching.removeChild(pill);
      const n = finds.filter(unseen).length;
      pill = n ? watching.appendChild(el('span', { cls: 'cards-count', text: `${n} NEW` })) : null;
      // Every part is omitted rather than guessed at, so a payload that
      // half-arrived says less instead of saying something wrong.
      const pcBits = [];
      const bookends = num(c.bookend);
      if (bookends !== null) pcBits.push(`${bookends} 1/N`);
      const oneOfOnes = num(c.one_of_one);
      if (oneOfOnes !== null) pcBits.push(`${oneOfOnes} 1/1s`);
      const pins = finds.filter(isTracked).length;
      if (pins) pcBits.push(`${pins} tracking`);
      pcFoot.textContent = pcBits.join(' · ');
    };
    paintPill();
  }

  // 🏷️ Selling (`data.shop`) and 🎖️ PC (`data.keep`): no count on either
  // button (CT5). Their totals open their sheets.
  const hasShop = isFace(data.shop);
  const shop = obj(data.shop);
  const shopActive = num(shop.active);
  button(hasShop, SELLING_FACE, () => shopBody(shop, data, tile));
  const keep = obj(data.keep);
  button(isFace(data.keep), KEEP_FACE, () => keepBody(keep, data, tile));

  root.appendChild(el('div', { cls: 'cards-menu', attrs: { role: 'group', 'aria-label': 'Cards' } }, buttons));

  // One faint line per live face, in the menu's order.
  if (hasPc && pcFoot.textContent) root.appendChild(pcFoot);

  // `{n} listed`, and what has left the board only when something has —
  // "0 dropped off" would be the tile reporting on a week nothing happened.
  if (hasShop) {
    const shopBits = [];
    if (shopActive !== null) shopBits.push(`${shopActive} listed`);
    const dropped = arr(shop.gone).length;
    if (dropped) shopBits.push(`${dropped} dropped off`);
    if (shopBits.length) root.appendChild(el('p', { cls: 'tile-foot', text: shopBits.join(' · ') }));
  }

  const warn = staleMark(tile, [['Watching', data.pc], ['Selling', data.shop], ['PC', data.keep]]);
  if (warn) root.appendChild(warn);
}
