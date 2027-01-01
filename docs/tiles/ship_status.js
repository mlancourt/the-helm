/**
 * ship_status — is the machinery running, and what has it spent?
 *
 * Every field here is the engine reporting on itself: when it last ran, whether
 * today's log got written, how far the drift audit has slipped, what the Worker
 * is holding, and the spend ledger behind `/ask`.
 *
 * Two rules do most of the work in this file:
 *
 *   6  money never moves from here. Every figure below is display-only. There
 *      is no top-up, no cap edit, no "reset today" button — the cap lives in a
 *      Worker secret and the ledger lives in the vault.
 *   9  the payload is the engine's to grow. Nothing here is required: a field
 *      the engine has not sent yet is skipped, not rendered as a zero or an
 *      "Invalid Date". A field it adds later shows up in the extras row rather
 *      than being silently dropped.
 *
 * `kill_switch` is a runbook line, not a control. It is printed so Matt can
 * read it off his phone and type it somewhere else — this page will never be
 * the thing that stops the engine.
 *
 * The face is a data feed (Ship-Status-Feed-Spec SF1–SF11): verdict, engine,
 * fuel, processes, log, vitals, cursor. The card's lamp is steel, on the
 * brackets, the title and a good bar's filled cells; green still means good.
 */

import { el, empty } from '../lib/dom.js';
import { ago, ctTime, ctWeekday, usdPrecise } from '../lib/fmt.js';
import { APP_VERSION } from '../config.js';

/** Fields this module renders itself. Anything else lands in "also reported". */
const KNOWN = new Set([
  'captains_log_today',
  'captains_log_file',
  'helm_last_run',
  'drift_audit_updated',
  'ask_today_usd',
  'ask_cap_usd',
  'pending_count',
  'worker_published_at',
  'spend',
  'plan',
  'hull',
  'kill_switch',
]);

const has = (v) => v !== null && v !== undefined && v !== '';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** A UTC instant as "4m ago · 11:29 AM CT", or the raw string if it is not one. */
function whenText(value) {
  const rel = ago(value);
  const clock = ctTime(value);
  if (rel && clock) return `${rel} · ${clock} CT`;
  // Not a parseable instant — the engine sends `helm_last_run` in its own
  // shape, so it is printed verbatim rather than guessed at (rule 7: never
  // hand a date-ish string to new Date() and hope).
  return String(value);
}

/** How stale is stale. Hours, from a UTC instant; null if it is not one. */
function hoursSince(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return (Date.now() - t) / 3_600_000;
}

function freshnessTone(iso, warnHours, badHours) {
  const h = hoursSince(iso);
  if (h === null) return 'neutral';
  if (h >= badHours) return 'bad';
  if (h >= warnHours) return 'warn';
  return 'good';
}

/** A section's name, in the shared readout style (SF3). */
const feedHead = (text) => el('h4', { cls: 'readout ship-head', text });

/**
 * One line of the feed: label, dot leader, value (SF5). The leader is an empty
 * element the stylesheet dots, so it cannot wrap or be read aloud.
 */
function feedRow(label, kids) {
  return el('div', { cls: 'ship-feed' }, [
    el('span', { cls: 'ship-key', text: label }),
    el('span', { cls: 'ship-lead', attrs: { 'aria-hidden': 'true' } }),
    el('span', { cls: 'ship-fig' }, kids),
  ]);
}

/** A value in square brackets, in its tone; no tone is the page's own text. */
function bracket(text, tone) {
  return el('span', { cls: tone ? `ship-val ship-val-${tone}` : 'ship-val', text: `[ ${text} ]` });
}

/** The faint words that ride beside a bracketed value. */
const aside = (text) => el('span', { cls: 'ship-aside', text });

const BAR_CELLS = 16;

/**
 * A meter as block cells (SF6). `width` is the 0-100 the caller already
 * computed; anything above zero lights at least one cell. Hidden from a screen
 * reader: the figure beside it is the reading.
 */
function blockBar(width, tone) {
  const lit = width > 0 ? Math.max(1, Math.round((width / 100) * BAR_CELLS)) : 0;
  return el('span', { cls: `ship-bar ship-bar-${tone}`, attrs: { 'aria-hidden': 'true' } },
    Array.from({ length: BAR_CELLS }, (_, i) => el('span', { cls: i < lit ? 'ship-cell ship-cell-on' : 'ship-cell' })));
}

/**
 * The cap meter. A bar is worth more than a number here: the useful question
 * is "how much of today is left", not "what is 0.0048 divided by 3".
 */
function capMeter(spent, cap) {
  const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
  const tone = pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : 'good';
  return el('div', { cls: 'ship-meter ship-gauge' }, [
    el('span', { cls: 'ship-key', text: 'ask_today' }),
    // An arrived-at-zero bar still shows a sliver, so the meter never looks
    // broken on a quiet morning.
    blockBar(Math.max(pct, 1.5), tone),
    el('span', { cls: 'ship-meter-label' }, [
      el('span', { cls: 'ship-meter-spent', text: usdPrecise(spent) }),
      el('span', { cls: 'ship-meter-cap', text: ` of ${usdPrecise(cap)}` }),
    ]),
  ]);
}

/**
 * The rounded track and fill: the nutrition tile's three meters
 * (Nutrition-Tile-Bars-Spec, Page rule 2). This tile's own bars are the block
 * cells above since SF6. `width` is already 0-100;
 * `fillCls` is the caller's tone class for the fill.
 */
export function meterTrack(width, fillCls) {
  return el('div', { cls: 'ship-meter-track' }, [
    el('div', { cls: `ship-meter-fill ${fillCls}`, attrs: { style: `width:${width.toFixed(2)}%` } }),
  ]);
}

/**
 * The hull: the Mac mini and the launchd crew on it, as the feed's verdict,
 * process table, event log and vitals.
 *
 * THE RULING: tone is the engine's. The page maps `tone` to a class and
 * touches no threshold — nothing here weighs percent_free, last_secs, load or
 * an age against a number. A tone the page does not know is `neutral`.
 *
 * THE ONE EXCEPTION (H8): the heartbeat. The engine cannot report its own
 * absence, so the age of `worker_published_at` goes through the same
 * `freshnessTone(iso, 3, 12)` as the "worker_publish" row, and the verdict says
 * so when it is not good: why a dark mini turns red on the phone within hours.
 */
const HULL_TONES = new Set(['good', 'warn', 'bad', 'neutral']);

/** The engine's tone, or neutral for one this page has never heard of. */
function hullTone(t) {
  return HULL_TONES.has(t) ? t : 'neutral';
}

/** Keep a tap on the panel from reaching the shell's long-press. */
function stop(e) {
  if (e && e.stopPropagation) e.stopPropagation();
}

/** A job's or a vital's dot. */
function hullDot(tone) {
  return el('span', { cls: `hull-dot hull-dot-${tone}`, attrs: { 'aria-hidden': 'true' } });
}

/** A job's name on the feed (SF7). */
function jobName(c) {
  return has(c.id) ? String(c.id).replace(/^com\.lannyai\./, '') : String(c.label ?? '');
}

/** The engine's state word; the stylesheet sets it in capitals. */
const stateWord = (c) => String(c.state ?? '').replace(/_/g, ' ');

/** What a tapped job says under its row. */
function jobDetail(c) {
  const parts = [];
  if (has(c.last_line)) parts.push(String(c.last_line));
  const seen = has(c.last_seen_at) ? ago(c.last_seen_at) : '';
  if (seen) parts.push(`last seen ${seen}`);
  if (!parts.length) parts.push('no run recorded');
  if (isNum(c.last_exit) && c.last_exit !== 0) parts.push(`exit ${c.last_exit}`);
  if (isNum(c.last_secs)) parts.push(`ran ${c.last_secs}s`);
  return parts.join(' · ');
}

/**
 * The verdict (SF4): what is not well, in the words the panel already uses, or
 * "every producer ok". It counts nothing and judges nothing: each part wears
 * its own tone (the heartbeat's is H8's, a job's is the engine's), and the
 * count is the producers'.
 */
function hullVerdict(hull, crew, publishedAt, section) {
  const said = [];
  const beat = freshnessTone(publishedAt, 3, 12);
  const beatAge = has(publishedAt) ? ago(publishedAt) : '';
  if (beat !== 'good') said.push({ text: beatAge ? `heartbeat ${beatAge}` : 'no heartbeat', tone: beat });
  for (const c of crew) {
    if (c.tone === 'warn' || c.tone === 'bad') said.push({ text: `${jobName(c)} ${stateWord(c)}`, tone: c.tone });
  }

  const p = hull.producers && typeof hull.producers === 'object' ? hull.producers : null;
  const counted = p && isNum(p.ok) && isNum(p.total);
  const notOk = counted && Array.isArray(p.not_ok) ? p.not_ok.filter(has).map(String) : [];
  if (notOk.length) said.push({ text: `not ok: ${notOk.join(', ')}`, tone: 'warn' });
  if (!said.length && counted) said.push({ text: 'every producer ok', tone: 'good' });
  if (!said.length) return;

  const chipLine = el('p', { cls: 'hull-notok' });
  section.appendChild(
    el('p', { cls: 'hull-verdict' }, [
      el('span', { text: '> ', attrs: { 'aria-hidden': 'true' } }),
      ...said.flatMap(({ text, tone }, i) => [i ? ' · ' : null, el('span', { cls: `hull-say hull-tone-${tone}`, text })]),
      counted ? ' · ' : null,
      counted ? chipButton(p, notOk, chipLine) : null,
    ])
  );
  section.appendChild(chipLine);
}

/** `{ok}/{total}` — tapping it lists the producers that are not ok. */
function chipButton(p, notOk, line) {
  const tone = notOk.length ? 'warn' : 'good';
  const btn = el('button', {
    cls: `hull-chip hull-tone-${tone}`,
    text: `${p.ok}/${p.total} producers`,
    attrs: { type: 'button', 'aria-expanded': 'false', title: 'producers reporting ok' },
  });
  btn.addEventListener('click', (e) => {
    stop(e);
    const open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    line.textContent = open ? (notOk.length ? `not ok: ${notOk.join(', ')}` : 'every producer ok') : '';
  });
  return btn;
}

/** How many jobs the face shows when fewer than this need a look (SF7). */
const JOBS_SHOWN = 5;

/**
 * The process table (SF7): a failed job first, then a stale one, each in payload
 * order, then the rest. Trouble never folds; a good or an idle job can. A tap opens one job's detail
 * under its own row, one at a time.
 */
function hullCrew(crew, section) {
  const table = el('div', { cls: 'hull-procs' }, [
    el('div', { cls: 'hull-proc hull-proc-head' }, ['', 'job', 'every', 'state'].map((text) => el('span', { text }))),
  ]);
  const trouble = [...crew.filter((c) => c.tone === 'bad'), ...crew.filter((c) => c.tone === 'warn')];
  const rows = [...trouble, ...crew.filter((c) => c.tone !== 'bad' && c.tone !== 'warn')];
  const shown = Math.max(JOBS_SHOWN, trouble.length);
  let open = null;

  rows.forEach((c, i) => {
    const tone = hullTone(c.tone);
    const fold = i >= shown ? ' hull-fold' : '';
    const detail = el('p', { cls: 'hull-detail', attrs: { 'aria-live': 'polite' } });
    const job = el('button', {
      cls: `hull-proc hull-job${fold}`,
      attrs: { type: 'button', 'aria-expanded': 'false', title: has(c.label) ? String(c.label) : null },
    }, [
      hullDot(tone),
      el('span', { cls: 'hull-job-name', text: jobName(c) }),
      el('span', { cls: 'hull-job-every', text: has(c.every) ? String(c.every) : '' }),
      el('span', { cls: `hull-state hull-tone-${tone}`, text: stateWord(c) }),
    ]);
    const close = () => {
      job.setAttribute('aria-expanded', 'false');
      detail.textContent = '';
    };
    job.addEventListener('click', (e) => {
      stop(e);
      const was = open;
      if (was) was();
      open = was === close ? null : close;
      if (!open) return;
      job.setAttribute('aria-expanded', 'true');
      detail.textContent = jobDetail(c);
    });
    table.appendChild(job);
    table.appendChild(detail);
  });

  section.appendChild(feedHead('Processes'));
  section.appendChild(table);
  if (rows.length <= shown) return;

  const closed = `+${rows.length - shown} more ›`;
  const more = el('button', { cls: 'hull-more', text: closed, attrs: { type: 'button', 'aria-expanded': 'false' } });
  more.addEventListener('click', (e) => {
    stop(e);
    const on = table.classList.toggle('hull-procs-open');
    more.setAttribute('aria-expanded', on ? 'true' : 'false');
    more.textContent = on ? 'fewer' : closed;
  });
  section.appendChild(more);
}

const LOG_ROWS = 5;

/**
 * The event log (SF8): the newest job runs off `last_seen_at`. The instants are
 * UTC ISO strings, so they sort as text; jobs sharing one print once, under the
 * first's name.
 */
function hullLog(crew, section) {
  const seen = new Set();
  const runs = crew
    .filter((c) => ctTime(c.last_seen_at) && !seen.has(c.last_seen_at) && seen.add(c.last_seen_at))
    .sort((a, b) => (a.last_seen_at < b.last_seen_at ? 1 : -1))
    .slice(0, LOG_ROWS);
  if (!runs.length) return;

  section.appendChild(feedHead('Log'));
  section.appendChild(
    el('div', { cls: 'hull-log' }, runs.map((c) => {
      const tone = hullTone(c.tone);
      return el('div', { cls: 'hull-event' }, [
        el('span', { cls: 'hull-event-time', text: ctTime(c.last_seen_at) }),
        el('span', { cls: 'hull-job-name', text: jobName(c) }),
        el('span', { cls: `hull-state hull-tone-${tone}`, text: stateWord(c) }),
        el('span', { cls: 'hull-event-secs', text: isNum(c.last_secs) ? `${c.last_secs}s` : '' }),
      ]);
    }))
  );
}

/** The value a vital cell prints, and whether it is a note standing in. */
function vitalValue(v) {
  if (has(v.note)) return { text: String(v.note), muted: true };
  if (v.id === 'backup') {
    const rel = has(v.value) ? ago(v.value) : '';
    if (rel) return { text: rel, muted: false };
    return has(v.value) ? { text: String(v.value), muted: false } : { text: '—', muted: true };
  }
  return has(v.value) ? { text: String(v.value), muted: false } : { text: '—', muted: true };
}

/** The two vitals that can go bad — a green dot there is the reassurance. */
const HULL_ALWAYS_DOT = new Set(['backup', 'tailscale']);

const vitalDotted = (v) => v.tone === 'warn' || v.tone === 'bad' || HULL_ALWAYS_DOT.has(v.id);

function hullVitals(vitals, section) {
  section.appendChild(feedHead('Vitals'));
  section.appendChild(
    el('div', { cls: 'hull-vitals' }, vitals.map((v) => {
      const val = vitalValue(v);
      return el('span', { cls: 'hull-cell', attrs: { title: has(v.detail) ? String(v.detail) : null } }, [
        vitalDotted(v) ? hullDot(hullTone(v.tone)) : null,
        el('span', { cls: 'hull-cell-label', text: String(v.label ?? v.id ?? '') }),
        ' ',
        el('span', { cls: val.muted ? 'hull-cell-value hull-cell-note' : 'hull-cell-value', text: val.text }),
      ]);
    }))
  );
}

/**
 * The hull as the feed's two blocks, `top` (the verdict) and `rest` (the table,
 * the log, the vitals), or null when the engine has not sent one (rule 9).
 * `state: "error"` is the verdict and the note, nothing else. The host and a
 * plain uptime go to the card's head; an uptime with something to say stays a
 * vital.
 */
function hullBlocks(hull, publishedAt, readout) {
  if (!hull || typeof hull !== 'object' || Array.isArray(hull)) return null;
  const top = el('div', { cls: 'hull' });
  const rest = el('div', { cls: 'hull' });
  const failed = hull.state === 'error';
  const list = (v) => (!failed && Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const crew = list(hull.crew);
  let vitals = list(hull.vitals);

  if (readout) {
    const up = vitals.find((v) => v.id === 'uptime' && has(v.value) && !has(v.note) && !vitalDotted(v));
    if (up) vitals = vitals.filter((v) => v !== up);
    readout.appendChild(
      el('span', { cls: 'hull-host', text: [has(hull.host) ? String(hull.host) : '', up ? `up ${up.value}` : ''].filter(has).join(' · ') })
    );
  }

  hullVerdict(hull, crew, publishedAt, top);
  if (failed && has(hull.note)) top.appendChild(el('p', { cls: 'hull-note', text: String(hull.note) }));
  if (crew.length) hullCrew(crew, rest);
  hullLog(crew, rest);
  if (vitals.length) hullVitals(vitals, rest);
  return { top, rest };
}

/**
 * The plan meters — Matt's Claude subscription, not the engine's API bill.
 *
 * The two live one under the other on purpose and must never be added
 * together: `spend` above is dollars the engine pays per call; `plan` here is
 * the percentage of a weekly subscription allowance already used. Same tile,
 * two different currencies, so they get two different headings and the plan
 * section says whose meter it is in its own title.
 *
 * THE RULING: tone comes off `severity` and nothing else. The server owns the
 * thresholds — it knows which limit is scoped, what the allowance is, and how
 * near the edge counts as near — and the page re-deriving that from `percent`
 * would be a second opinion that drifts the day the server moves its line.
 * Same shape as `purser_due`'s tone and `cards`' days_listed: a number here is
 * a fact and a colour on it would be a judgement, so the judgement is only
 * ever the one that arrived in the payload. `percent` is printed and used for
 * a bar width; it is never compared to anything.
 */
const PLAN_TONE = { normal: 'good', warning: 'warn' };

/** severity -> tone. An unknown severity is `bad`: a limit the page cannot
 * read is not quietly a good one. */
function planTone(severity) {
  return PLAN_TONE[severity] || 'bad';
}

/** 0-100 for a CSS width. The ONLY place percent meets a number. Exported: the nutrition tile's bars go through it too. */
export function barWidth(percent) {
  const v = Number(percent);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(100, v));
}

/**
 * One limit: its label, the bar, its own figure. The label is the server's
 * word as a feed key, "Weekly · all models" -> plan.all_models (the reset line
 * under the bars says which week); the word as sent stays in the tooltip.
 */
function planRow(limit) {
  const tone = planTone(limit.severity);
  const label = String(limit.label ?? limit.kind ?? '');
  const key = label.toLowerCase().replace(/^weekly\W+/, '').trim().replace(/\W+/g, '_');
  return el('div', { cls: 'ship-plan-row ship-gauge' }, [
    el('span', { cls: 'ship-key ship-plan-label', text: `plan.${key}`, attrs: { title: label } }),
    blockBar(barWidth(limit.percent), tone),
    isNum(limit.percent)
      ? el('span', { cls: `ship-plan-pct ship-plan-${tone}`, text: `${limit.percent}%` })
      : null,
  ]);
}

/**
 * The one line under the bars.
 *
 * Fresh, it says when the week turns over. Stale, it says how old the numbers
 * are and why they stopped — a cached percentage without its age would be a
 * live reading as far as the eye is concerned, and that is the one thing this
 * section must not do.
 */
function planNote(plan, limits) {
  if (plan.state === 'ok') {
    const at = limits.length ? limits[0].resets_at : null;
    if (!has(at)) return '';
    const day = ctWeekday(at);
    const clock = ctTime(at);
    // Not an instant this page can read — printed verbatim rather than guessed
    // at (rule 7), the same way `whenText` handles the engine's own stamp.
    if (!day || !clock) return `resets ${at}`;
    return `resets ${day} ${clock} CT`;
  }
  const note = has(plan.note) ? String(plan.note) : '';
  const age = ago(plan.fetched_at);
  if (!age) return note;
  return note ? `as of ${age} · ${note}` : `as of ${age}`;
}

/**
 * The whole section, or null when the engine has not sent one.
 *
 * Absent means absent: an older snapshot predates this field entirely, and
 * rule 9 says a module renders nothing for what it was not given rather than
 * a heading over a hole.
 */
function planSection(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;
  const limits = Array.isArray(plan.limits)
    ? plan.limits.filter((l) => l && typeof l === 'object')
    : [];
  // Cached numbers still show — greyed, and with their age on the line below.
  // A stale meter is worth more than a blank one, as long as it never passes
  // for live.
  const stale = plan.state !== 'ok';
  const section = el('div', { cls: stale ? 'ship-plan ship-plan-stale' : 'ship-plan' });

  for (const limit of limits) section.appendChild(planRow(limit));

  // Whose meter it is, then when it turns over or how old it is.
  const note = planNote(plan, limits);
  section.appendChild(
    el('p', { cls: 'ship-plan-foot' }, [
      el('span', { cls: 'ship-plan-name', text: has(plan.plan) ? `Claude · ${plan.plan}` : 'Claude' }),
      note ? ' · ' : null,
      note ? el('span', { cls: 'ship-plan-note', text: note }) : null,
    ])
  );

  return section;
}

function serviceRows(span, byService) {
  if (!byService || typeof byService !== 'object') return [];
  return Object.entries(byService)
    .filter(([, v]) => isNum(v))
    .sort((a, b) => b[1] - a[1])
    .map(([name, v]) => feedRow(`${span}.${name}`, [usdPrecise(v)]));
}

export function render(el_, tile, ctx) {
  const d = tile.data;
  if (!d || typeof d !== 'object' || !Object.keys(d).length) {
    el_.appendChild(empty('No status reported.'));
    return;
  }

  /** One section of the feed: its head and its lines, or nothing at all. */
  const block = (name, kids) => {
    const lines = kids.filter(Boolean);
    if (lines.length) el_.appendChild(el('div', { cls: 'ship-block' }, [feedHead(name), ...lines]));
  };

  const hull = hullBlocks(d.hull, d.worker_published_at, ctx && ctx.readout);
  if (hull) el_.appendChild(hull.top);

  // ---- the engine and the worker ---------------------------------------
  block('Engine', [
    typeof d.captains_log_today === 'boolean'
      ? feedRow('captains_log', [d.captains_log_today ? bracket('today', 'good') : bracket('not yet today', 'warn')])
      : null,
    typeof d.captains_log_today === 'boolean' && has(d.captains_log_file)
      ? el('p', { cls: 'ship-aside ship-file', text: String(d.captains_log_file) })
      : null,
    // The engine stamps this in its own format and it runs long; the row drops
    // the value to a second line rather than squeeze its label.
    has(d.helm_last_run) ? feedRow('helm_run', [bracket(whenText(d.helm_last_run))]) : null,
    // The drift audit runs once a week (Friday morning), so anything inside
    // the week is on time: eight days is a missed run, ten is a problem.
    has(d.drift_audit_updated)
      ? feedRow('drift_audit', [bracket(ago(d.drift_audit_updated) || 'unknown', freshnessTone(d.drift_audit_updated, 192, 240))])
      : null,
    has(d.worker_published_at)
      ? feedRow('worker_publish', [
          aside(`${ctTime(d.worker_published_at)} CT `),
          bracket(ago(d.worker_published_at) || 'unknown', freshnessTone(d.worker_published_at, 3, 12)),
        ])
      : null,
    // The page's own list, as the header's chip counts it: the payload's
    // `pending_count` was read before the engine applied them (H2-22).
    Array.isArray(ctx && ctx.pending)
      ? feedRow('pending', [
          ctx.pending.length > 0
            ? bracket(`${ctx.pending.length} awaiting the engine`, 'pending')
            : bracket('none — the engine is current', 'quiet'),
        ])
      : null,
  ]);

  // ---- fuel: the plan, the Ask cap, the spend (SF6) ---------------------
  //
  // The plan is a subscription's percentage and everything under it is dollars
  // the engine paid. Each line names its own currency; nothing adds them.
  const spend = d.spend && typeof d.spend === 'object' ? d.spend : {};
  // Ask's own spend against Ask's cap: `spend.today_usd` is every service's (H2-15).
  const asked = spend.today_by_service && spend.today_by_service.ask;
  const today = isNum(asked) ? asked : d.ask_today_usd;
  const cap = isNum(spend.ask_cap_usd) ? spend.ask_cap_usd : d.ask_cap_usd;
  block('Fuel', [
    planSection(d.plan),
    isNum(today) && isNum(cap) ? capMeter(today, cap) : null,
    isNum(spend.month_to_date_usd) ? feedRow('spend.month_to_date', [usdPrecise(spend.month_to_date_usd)]) : null,
    isNum(spend.all_time_usd) ? feedRow('spend.all_time', [usdPrecise(spend.all_time_usd)]) : null,
    ...serviceRows('today', spend.today_by_service),
    ...serviceRows('all_time', spend.all_time_by_service),
  ]);

  if (hull) el_.appendChild(hull.rest);

  // ---- anything the engine added since this module was written ---------
  block('Also reported', Object.keys(d).filter((k) => !KNOWN.has(k)).map((k) =>
    feedRow(k, [typeof d[k] === 'object' && d[k] !== null ? JSON.stringify(d[k]) : String(d[k])])
  ));

  // ---- provenance and the kill switch ----------------------------------
  if (has(d.kill_switch)) {
    el_.appendChild(
      el('div', { cls: 'ship-kill' }, [
        el('span', { cls: 'ship-kill-label', text: 'kill switch' }),
        // Printed to be read and typed elsewhere. This page does not run it.
        el('code', { cls: 'ship-kill-cmd', text: String(d.kill_switch) }),
      ])
    );
  }

  const notes = [];
  if (has(spend.basis)) notes.push(String(spend.basis));
  if (has(spend.ledger)) notes.push(`ledger: ${spend.ledger}`);
  notes.push('Display only. Nothing here moves money or stops the engine.');
  // The page's own build, in full. The header chip shows major.minor from the
  // same constant, so "what is my phone running" has one answer, not two.
  notes.push(`page ${APP_VERSION}`);
  el_.appendChild(el('p', { cls: 'tile-foot', text: notes.join(' · ') }));

  // The prompt, waiting (SF10).
  el_.appendChild(el('p', { cls: 'ship-prompt', attrs: { 'aria-hidden': 'true' } }, ['> ', el('span', { cls: 'ship-cursor' })]));
}
