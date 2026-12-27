/**
 * wss_invoices — 📤 Invoices Out.
 *
 * Which QuickBooks invoices never went out (never emailed, or bounced), and
 * whether each recent day's invoices did. Vault spec
 * `Invoices-Out-Tile-Spec.md`, IO1–IO14. The engine joins the fleet engine's
 * send ledger with the ignore folder and publishes finished rows; this module
 * prints them, as a section of the WSS card (WSS-Station-Spec WH7, 2026-12-27).
 *
 * THE FACE (rows, the Vendor Bills rhythm; the WSS card hands in the head):
 *   - `{n} to send` in warn when anything needs Matt, and `{k} bounced` in bad
 *     beside it when any of those bounced; up to three rows under it —
 *     customer · doc · total;
 *   - the last invoice day before today (`last_day`, its own label — Monday
 *     shows Friday): `· all out`, or `· {out} out · {n} not sent` in warn;
 *   - `Today · {count} invoices · …` when today has any;
 *   - `{n} unsent, older than 120 days`, faint, when the engine counted any;
 *   - always last and faint: `checked {checked_label}`.
 *   `status: "empty"` is `Nothing to review.` plus that checked line, and the
 *   card does not grey (`greys()` is for error/stale only).
 *
 * THE SHEET (tap the face): Needs you → one section per day → Ignored, last
 * 30 days. A section with no rows is not drawn.
 *
 * THE ONE WRITE (IO4 — rule 6's one carve-out, Matt 2026-12-01): each "Needs
 * you" row has a real <button>, Ignore. It files ONE `invoice_ignore` event
 * through the shell's shared `submitEvent` (the path Wren's answers take) and
 * does nothing else: the engine writes one file in the vault on its drain and
 * nothing reaches QuickBooks. RULE 5: while that event is pending the row is
 * dimmed, its button is gone and it reads `ignoring… · Undo`; Undo is the
 * shell's `withdrawEvent` (DELETE /api/event/:id). A row is never drawn as
 * ignored until the SNAPSHOT says so — the engine moves it to `ignored`.
 *
 * IO11 — MONEY IS DISPLAY-ONLY AND THE PAGE DOES NO ARITHMETIC ON IT. Every
 * total prints as given through the Purser's `usd()`; a total that is not a
 * finite number prints NOTHING. Every per-day count is the producer's. The
 * only counting here is the length of the `needs` list the engine sent (it
 * carries no count of its own) and how many of those bounced.
 *
 * RULE 7: every date is a `*_label` string formatted in Central by the
 * engine. This module parses no date and reads no clock.
 *
 * RULE 10: customer, doc, email and send_note are untrusted and land as
 * textContent through `el()`. `qbo_url` goes through `safeUrl()`; anything
 * that is not http(s) gets no anchor. IO8 waives H9: names print as sent.
 *
 * RULE 9 / IO14: unknown keys are ignored, a missing array is an empty one, a
 * state this module does not know prints as its own text, faint, and a
 * hostile shape renders or vanishes — it never throws.
 */

import { el, clear, extLink, safeUrl } from '../lib/dom.js';
import { usd } from '../lib/fmt.js';

const TITLE = '📤 Invoices Out';
const FACE_ROWS = 3;
const TXN_RE = /^[0-9]{1,12}$/;
const DOC_MAX = 40;

const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** A plain object, or null. An array is not one. */
function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
}
const rows = (v) => arr(v).filter((r) => obj(r));

/** A count the payload carries: a non-negative integer, or null. */
function count(v) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/** Money as given, through the Purser's formatter — or '' for anything that is not a finite number. */
function money(v) {
  return typeof v === 'number' && Number.isFinite(v) ? usd(v) : '';
}

const invoices = (n) => (n === 1 ? '1 invoice' : `${n} invoices`);

/**
 * The words and tone of one state. `kind` on a need row and `state` on a day
 * row share it; a state the module does not know is its own text, faint.
 */
const STATES = {
  viewed: { text: 'Viewed', tone: 'good' },
  sent: { text: 'Sent', tone: null },
  unsent: { text: 'Not sent', tone: 'warn' },
  bounced: { text: 'Bounced', tone: 'bad' },
  paid: { text: 'Paid', tone: null },
  ignored: { text: 'Ignored', tone: 'faint' },
};
function stateOf(s) {
  const key = str(s);
  if (Object.prototype.hasOwnProperty.call(STATES, key)) return STATES[key];
  return { text: key || '—', tone: 'faint' };
}

/** customer · doc … total — the first line of every row, face and sheet. */
function mainLine(o) {
  const total = money(o.total);
  return el('div', { cls: 'inv-row-main' }, [
    el('span', { cls: 'inv-cust', text: str(o.customer) || '—' }),
    str(o.doc) ? el('span', { cls: 'inv-doc', text: str(o.doc) }) : null,
    total ? el('span', { cls: 'inv-amt', text: total }) : null,
  ]);
}

/** The QuickBooks anchor, or nothing — never a link the guard refused. */
function qboLink(o) {
  const href = safeUrl(o.qbo_url);
  return href ? extLink(href, 'QuickBooks', 'inv-link') : null;
}

// ------------------------------------------------------------------ the face

function headline(needs) {
  if (!needs.length) return null;
  const bounced = needs.filter((n) => n.kind === 'bounced').length;
  return el('div', { cls: 'inv-head' }, [
    el('span', { cls: 'inv-head-num inv-num-warn', text: `${needs.length} to send` }),
    bounced ? el('span', { cls: 'inv-head-mark inv-num-bad', text: `${bounced} bounced` }) : null,
  ]);
}

/** `Mon 11/30 · 6 invoices · all out` / `… · 5 out · 1 not sent` — the not-sent part in warn. */
function dayLine(key, lead, block, withOut) {
  const o = obj(block);
  if (!o || !lead) return null;
  const n = count(o.count);
  const out = count(o.out);
  const notOut = count(o.not_out);
  const parts = [lead];
  if (n !== null) parts.push(invoices(n));
  let warn = '';
  if (notOut !== null && notOut > 0) {
    if (withOut && out !== null) parts.push(`${out} out`);
    warn = `${notOut} not sent`;
  } else if (notOut === 0) {
    parts.push('all out');
  }
  return el('div', { cls: `inv-line inv-line-${key}` }, [
    el('span', { cls: 'inv-line-text', text: parts.join(' · ') }),
    warn ? el('span', { cls: 'inv-line-sep', text: ' · ' }) : null,
    warn ? el('span', { cls: 'inv-line-warn', text: warn }) : null,
  ]);
}

function faceBody(data, needs) {
  const kids = [];
  const head = headline(needs);
  if (head) kids.push(head);
  if (needs.length) {
    kids.push(
      el(
        'div',
        { cls: 'inv-face-rows' },
        needs.slice(0, FACE_ROWS).map((n) => el('div', { cls: 'inv-face-row' }, [mainLine(n)]))
      )
    );
  }
  const last = obj(data.last_day);
  const lastLine = last ? dayLine('last', str(last.label), last, true) : null;
  if (lastLine) kids.push(lastLine);
  const today = obj(data.today_so_far);
  const tn = today ? count(today.count) : null;
  if (tn !== null && tn > 0) kids.push(dayLine('today', 'Today', today, false));
  const older = count(data.needs_older) || 0;
  if (older > 0) kids.push(el('p', { cls: 'inv-faint inv-older', text: `${older} unsent, older than 120 days` }));
  return kids;
}

function checkedLine(data) {
  const label = str(data.checked_label);
  return label ? el('p', { cls: 'inv-faint inv-checked', text: `checked ${label}` }) : null;
}

// ----------------------------------------------------------------- the sheet

function section(key, head, kids) {
  return el('div', { cls: `inv-sec inv-sec-${key}` }, [el('h3', { cls: 'inv-sec-head', text: head }), ...kids]);
}

/** The pending `invoice_ignore` events the shell handed us, as {txn_id -> event}. */
function pendingIgnores(ctx) {
  const out = new Map();
  for (const ev of arr(ctx && ctx.pending)) {
    const p = obj(ev) && obj(ev.payload);
    if (p && ev.type === 'invoice_ignore' && typeof p.txn_id === 'string') out.set(p.txn_id, ev);
  }
  return out;
}

/** Whether a need row can be filed as the Worker will take it: txn_id 1–12 digits, doc 1–40 chars. */
function ignorable(n) {
  return typeof n.txn_id === 'string' && TXN_RE.test(n.txn_id) && typeof n.doc === 'string' && n.doc.trim() !== '' && n.doc.length <= DOC_MAX;
}

function needsSection(needs, ctx, pending) {
  if (!needs.length) return null;
  const list = el('div', { cls: 'inv-needs' });
  const say = el('p', { cls: 'inv-status hidden', attrs: { role: 'status' } });
  const actions = (ctx && ctx.actions) || {};

  function status(text) {
    say.textContent = text || '';
    say.classList.toggle('hidden', !text);
  }

  function needRow(n) {
    const st = stateOf(n.kind);
    const ev = typeof n.txn_id === 'string' ? pending.get(n.txn_id) : null;
    const second = el('div', { cls: 'inv-meta' }, [
      el('span', { cls: `inv-kind${st.tone ? ` inv-tone-${st.tone}` : ''}`, text: st.text }),
      str(n.built_label) ? el('span', { cls: 'inv-built', text: `built ${str(n.built_label)}` }) : null,
      el('span', { cls: str(n.email) ? 'inv-email' : 'inv-email inv-faint', text: str(n.email) || 'no email on file' }),
    ]);
    const marks = [qboLink(n)];
    if (ev) {
      marks.push(el('span', { cls: 'inv-ignoring', text: 'ignoring…' }));
      marks.push(el('span', { cls: 'inv-sep', text: ' · ' }));
      marks.push(undoButton(ev, n));
    } else if (ignorable(n) && typeof actions.submitEvent === 'function') {
      marks.push(ignoreButton(n));
    }
    return el('div', { cls: `inv-row inv-row-need${ev ? ' inv-row-pending' : ''}` }, [
      el('div', { cls: 'inv-row-body' }, [
        mainLine(n),
        second,
        str(n.send_note) ? el('div', { cls: 'inv-faint inv-note', text: str(n.send_note) }) : null,
        el('div', { cls: 'inv-marks' }, marks.filter(Boolean)),
      ]),
    ]);
  }

  function ignoreButton(n) {
    const b = el('button', {
      cls: 'link-btn inv-ignore',
      text: 'Ignore',
      attrs: { type: 'button', 'aria-label': `Ignore ${str(n.doc)}` },
      on: {
        click: async () => {
          b.disabled = true;
          status('');
          try {
            // The one write: exactly these two keys, through the shell's
            // shared event path. Quiet — renderAll() would close this sheet.
            const stored = await actions.submitEvent(
              { type: 'invoice_ignore', payload: { txn_id: n.txn_id, doc: n.doc } },
              { quiet: true }
            );
            pending.set(n.txn_id, stored && typeof stored === 'object' ? stored : { id: null });
            paint();
          } catch (e) {
            b.disabled = false;
            status(`couldn’t send that — ${String((e && e.message) || 'try again')}`);
          }
        },
      },
    });
    return b;
  }

  function undoButton(ev, n) {
    const b = el('button', {
      cls: 'link-btn inv-undo',
      text: 'Undo',
      attrs: { type: 'button', 'aria-label': `Undo ignoring ${str(n.doc)}` },
      on: {
        click: async () => {
          b.disabled = true;
          try {
            if (ev && ev.id && typeof actions.withdrawEvent === 'function') await actions.withdrawEvent(ev.id, { quiet: true });
            pending.delete(n.txn_id);
            paint();
          } catch {
            b.disabled = false;
            b.textContent = 'undo failed — it may have landed';
          }
        },
      },
    });
    return b;
  }

  function paint() {
    clear(list);
    for (const n of needs) list.appendChild(needRow(n));
  }
  paint();
  return section('needs', 'Needs you', [list, say]);
}

function dayRow(r) {
  const st = stateOf(r.state);
  const text = r.state === 'sent' && str(r.when_label) ? `Sent ${str(r.when_label)}` : st.text;
  return el('div', { cls: 'inv-row inv-row-day' }, [
    el('div', { cls: 'inv-row-body' }, [
      mainLine(r),
      el('div', { cls: 'inv-marks' }, [
        el('span', { cls: `inv-chip${st.tone ? ` inv-tone-${st.tone}` : ''}`, text }),
        qboLink(r),
      ].filter(Boolean)),
    ]),
  ]);
}

function daySection(day) {
  const label = str(day.label);
  const list = rows(day.rows);
  if (!list.length) return null;
  const n = count(day.count);
  const head = [label, n === null ? '' : invoices(n)].filter(Boolean).join(' · ');
  return section('day', head || '—', list.map(dayRow));
}

function ignoredSection(data) {
  const list = rows(data.ignored);
  if (!list.length) return null;
  return section(
    'ignored',
    'Ignored, last 30 days',
    list.map((x) =>
      el('div', { cls: 'inv-row inv-row-ignored inv-faint' }, [
        el('span', {
          text: [str(x.doc), str(x.customer), str(x.at_label) ? `ignored ${str(x.at_label)}` : ''].filter(Boolean).join(' · ') || '—',
        }),
      ])
    )
  );
}

/** Builds every section that has rows, or null when there are none. */
function sheetSections(data, needs, ctx, pending) {
  const parts = [needsSection(needs, ctx, pending), ...rows(data.days).map(daySection), ignoredSection(data)].filter(Boolean);
  return parts.length ? parts : null;
}

// ---------------------------------------------------------------------- tile

/** The shell's grey, for a tile that has gone wrong — and never for a quiet day. */
export function greys(tile) {
  return !!tile && (tile.status === 'error' || tile.status === 'stale');
}

export function invoicesFace(root, tile, ctx, head) {
  // A failed payload is the card's to say (WH10).
  if (tile && tile.status === 'error') return;
  const data = obj(tile && tile.data) || {};
  const needs = rows(data.needs);
  // One map per board render: the sheet reads it, a tap writes it, so a sheet
  // reopened before the next board still shows what this one filed.
  const pending = pendingIgnores(ctx);

  const face = el('div', { cls: 'inv-face' }, [head]);
  if (data.status === 'empty') {
    face.appendChild(el('p', { cls: 'inv-quiet', text: 'Nothing to review.' }));
  } else {
    for (const k of faceBody(data, needs)) face.appendChild(k);
  }
  const checked = checkedLine(data);
  if (checked) face.appendChild(checked);

  const openPanel = ctx && ctx.actions && typeof ctx.actions.openPanel === 'function' ? ctx.actions.openPanel : null;
  const hasSheet = !!(needs.length || rows(data.days).some((d) => rows(d.rows).length) || rows(data.ignored).length);
  if (openPanel && hasSheet) {
    // A role=button div, not a <button>: a button would swallow the shell's
    // long-press-to-Explain, which every tile owes (the Ledger's pattern).
    const open = () =>
      openPanel(TITLE, (body) => {
        for (const p of sheetSections(data, needs, ctx, pending) || []) body.appendChild(p);
      });
    face.setAttribute('role', 'button');
    face.setAttribute('tabindex', '0');
    face.setAttribute('aria-label', 'Open the invoices breakdown');
    face.addEventListener('click', open);
    face.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        open();
      }
    });
    face.classList.add('inv-tappable');
  }

  root.appendChild(face);
}
