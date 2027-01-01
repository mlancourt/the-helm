/**
 * newsstand — DOWNLINK, one news feed (vault spec Downlink-Feed-Spec, DL1–DL17).
 *
 * The card draws two payloads: its own, and `entertainment`, which the registry
 * marks `dataOnly` (DL1). Three tabs: Priority is the Worker's ranked list
 * (`ctx.actions.top`, N11–N14), Latest is every story in the engine's order with
 * the entertainment arrivals placed among them by time (DL9), Screen + Audio is
 * `entertainment.js`'s four bodies (DL10). The face shows the active tab's first
 * four posts; the sheet is the whole feed.
 *
 * DL15: the model touches Priority only. Nothing here ranks, scores, folds or
 * rewrites a story.
 *
 * Seen marks (DL11) are per post and per device, one localStorage key. Only the
 * sheet marks a post seen. A stamp with no offset is not an arrival: it is never
 * parsed, and its post is never unseen (rule 7).
 *
 * The one write is Send to Hunter (DL17): the existing `field_note` event.
 *
 * Rule 10: every payload string lands via textContent, every link through extLink.
 */

import { clear, el, empty, extLink, genericCard, safeUrl } from '../lib/dom.js';
import { ago, ageChip, ctTime, msUntil, prettyDate } from '../lib/fmt.js';
import { episodeText, items, listeningBody, podcastsBody, top5Body, watchingBody } from './entertainment.js';

const TITLE = 'Downlink';
const FACE_POSTS = 4;
const LS_SEEN = 'helm.newsstand.seen';
const SEEN_EXTRA = 600; // seen keys kept past the ones still in the snapshot
const NOTE_MAX = 2000; // the Worker's MAX_TEXT_LEN for a field_note

/** The Screen + Audio tab, in the Entertainment tile's order (DL10). */
const SECTIONS = [
  ['watching', 'Watching', watchingBody],
  ['podcasts', 'Podcasts', podcastsBody],
  ['top5', 'Top 5', top5Body],
  ['listening', 'Listening', listeningBody],
];

/**
 * This tile reports its own feed trouble (the ⚠︎, DL13); the shell must not also
 * paint the red `tile.error` line above it (app.js `ownsErrorLine`). With
 * dozens of feeds, one failing is the normal cost of a run.
 */
export const ownsErrorLine = true;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const objs = (v) => (Array.isArray(v) ? v.filter(obj) : []);
const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** A UTC instant as epoch ms, or null for anything carrying no offset (`msUntil` refuses it). */
const instant = (stamp) => msUntil(stamp, 0);

// ------------------------------------------------------------------- state

let tab = null; // the chosen tab, or null until Matt picks one (DL6); never stored
let top = null; // the last ranked list
let feed = null; // the board's current model
let paintFace = () => {}; // repaints the card on the board now
let seen = null; // Set of seen post keys, or null when storage is unavailable
let firstSight = false; // this load baselined the device, and no ranked list has landed since
const hunter = new Map(); // url -> 'sending' | 'sent' (DL17)

/** Test seam: forget everything a page load remembers. */
export function _resetMemory() {
  tab = top = feed = seen = null;
  paintFace = () => {};
  firstSight = false;
  hunter.clear();
}

// ------------------------------------------------------------------- posts

/** One story as a post (DL5). `where` only keys a story that has no url. */
function newsPost(card, where) {
  const url = str(card.url);
  const title = str(card.title).trim() || '(untitled)';
  const at = instant(card.published_at);
  return {
    key: url || `${where}|${title}`,
    url,
    title,
    source: str(card.source),
    age: at === null ? '' : ageChip(card.published_at),
    tag: str(card.category),
    synopsis: str(card.synopsis),
    at,
  };
}

const topPosts = () => objs(top && top.cards).map((c) => newsPost(c, 'priority'));

/** The entertainment payload's arrivals, newest first, the unstamped ones last (DL9). */
function screenPosts(data) {
  const out = [];
  const add = (face, stamp, p) => {
    const at = instant(stamp);
    out.push({ key: p.url || `latest|${p.title}`, synopsis: '', url: '', face, at, age: at === null ? prettyDate(stamp) : ageChip(stamp), ...p });
  };
  for (const e of items(data.podcasts)) {
    add('podcasts', e.published_at || e.published, { url: str(e.url), title: str(e.title) || '(untitled)', source: str(e.show), tag: 'PODCAST' });
  }
  for (const show of items(data.watching)) {
    const last = obj(show.last);
    if (!last || !last.air_date) continue; // nothing has aired, so nothing arrived
    const url = str(show.link);
    // The link is the show's, the same for every episode: the episode is in the key too (H2-14).
    const key = url ? { key: `${url}|${str(last.season)}|${str(last.episode)}` } : {};
    add('watching', str(last.aired_at) || last.air_date, { url, title: episodeText(last), source: str(show.title), tag: 'SCREEN', ...key });
  }
  // The two lists have no url and a title that never changes, so their stamp is the key.
  const list = (face, title, source, tag) => {
    if (!items(data[face]).length) return;
    const stamp = data[face].updated_at;
    // The audiobook list is rebuilt every run while one series fails, so its week is the key (H2-54).
    const mark = (face === 'listening' && str(data[face].week_of)) || str(stamp);
    add(face, stamp, { key: `${face}|${mark}`, title, source, tag, list: true });
  };
  list('top5', 'Top 5 this week', 'TMDB', 'SCREEN');
  list('listening', 'Coming up in your series', 'Audible', 'AUDIO');
  return out.sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity) || 0);
}

/** Every story in payload order, each arrival put in front of the first older one. */
function merge(news, arrivals) {
  const rest = [...arrivals];
  const out = [];
  for (const post of news) {
    while (post.at !== null && rest.length && rest[0].at !== null && rest[0].at > post.at) out.push(rest.shift());
    out.push(post);
  }
  return [...out, ...rest];
}

function modelOf(tile, ctx) {
  const data = obj(tile.data) || {};
  const ent = obj((obj(obj(ctx && ctx.snapshot) && ctx.snapshot.tiles) || {}).entertainment);
  const screen = ent && ent.status !== 'error' ? obj(ent.data) : null;
  const arrivals = screen ? screenPosts(screen) : [];
  const news = objs(data.cards).map((c) => newsPost(c, 'latest'));
  return {
    data,
    error: str(tile.error),
    newsGone: tile.status === 'error' && !news.length,
    // Some feeds failed but there is news: the footer's ⚠︎ (DL13).
    troubled: tile.status === 'stale' || (tile.status === 'error' && news.length > 0),
    screen,
    screenError: str(ent && ent.error),
    screenTroubled: !!ent && ent.status === 'stale',
    arrivals,
    latest: merge(news, arrivals),
  };
}

const activeTab = () => {
  const ranked = topPosts().length > 0;
  return tab === 'priority' && !ranked ? 'latest' : tab || (ranked ? 'priority' : 'latest');
};

// -------------------------------------------------------------- seen marks

/** Reads the set. First sight baselines what is here; any storage failure means no marks at all. */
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
  if (seen || !feed.latest.length) return;
  seen = new Set();
  firstSight = true;
  markSeen([...feed.latest, ...topPosts()]);
}

function markSeen(posts) {
  if (!seen) return;
  for (const p of posts) seen.add(p.key);
  const here = new Set([...feed.latest, ...topPosts()].map((p) => p.key));
  const gone = [...seen].filter((k) => !here.has(k)).slice(-SEEN_EXTRA);
  seen = new Set([...gone, ...[...seen].filter((k) => here.has(k))]);
  try {
    globalThis.localStorage.setItem(LS_SEEN, JSON.stringify([...seen]));
  } catch {
    seen = null;
  }
}

const unseen = (p) => !!seen && p.at !== null && !seen.has(p.key);

/** Latest as it is read (DL18): what this device has not seen first, each half in the feed's own order. */
const unreadFirst = (posts) => [...posts.filter(unseen), ...posts.filter((p) => !unseen(p))];

/** DL12, or '' when this device keeps no marks. */
function headText() {
  if (!seen) return '';
  const n = feed.latest.filter(unseen).length;
  return n ? `INCOMING · ${n} NEW` : 'ALL RECEIVED';
}

// ------------------------------------------------------------------- parts

const warn = (reason) => el('span', { cls: 'dl-warn', text: '⚠︎', attrs: { title: reason || null, 'aria-label': reason || 'feed trouble' } });
const quiet = (text, reason) => el('p', { cls: 'dl-quiet' }, [`${text} `, warn(reason)]);

/** A control: its tap is its own, never the post's or the face's. */
function button(cls, text, onTap, attrs = {}) {
  return el('button', {
    cls,
    text,
    attrs: { type: 'button', ...attrs },
    on: {
      click: (e) => {
        e.stopPropagation();
        onTap();
      },
    },
  });
}

function tabRow(pick) {
  const now = activeTab();
  const tabs = [['latest', 'LATEST'], ['screen', 'SCREEN + AUDIO']];
  if (topPosts().length) tabs.unshift(['priority', 'PRIORITY']);
  return el('div', { cls: 'dl-tabs', attrs: { role: 'group', 'aria-label': 'Feed' } }, tabs.map(([id, label]) =>
    button('readout dl-tab', label, () => pick(id), { 'aria-pressed': String(id === now) })
  ));
}

/** One post: the meta line and the title. `sync()` redraws its seen state in place. */
/** DL20: a source's initials, the post's left edge. Two words give two initials, one word its first two letters. */
export function monogram(source) {
  const words = str(source).match(/[\p{L}\p{N}]+/gu) || [];
  const pick = words.length > 1 ? [words[0], words[1]].map((w) => Array.from(w)[0]) : Array.from(words[0] || '').slice(0, 2);
  return pick.join('').toUpperCase();
}

function postRow(post, onTap, onTag) {
  const dot = el('span', { cls: 'dl-dot', attrs: { role: 'img', 'aria-label': 'new' } });
  const node = el('div', { cls: 'dl-post', on: { click: (e) => { e.stopPropagation(); onTap(); } } }, [
    el('span', { cls: 'dl-badge', text: monogram(post.source), attrs: { 'aria-hidden': 'true' } }),
    el('div', { cls: 'dl-meta' }, [
      dot,
      post.source ? el('span', { cls: 'dl-source', text: post.source }) : null,
      post.age ? el('span', { cls: 'dl-age', text: post.age }) : null,
      !post.tag ? null : onTag
        ? button('readout dl-tag', post.tag, () => onTag(post.tag), { 'aria-label': `Only ${post.tag}` })
        : el('span', { cls: 'readout dl-tag', text: post.tag }),
    ]),
    // The keyboard's way in; its click rides up to the post's own handler.
    el('button', { cls: 'dl-title', text: post.title, attrs: { type: 'button' } }),
  ]);
  const sync = () => {
    dot.classList.toggle('hidden', !unseen(post));
    node.classList.toggle('dl-seen', !!seen && !unseen(post));
  };
  sync();
  return { post, node, sync };
}

/** DL17: the note, cut to the Worker's limit out of the title, never the url. */
export function noteText({ title, source, url }) {
  const wrap = (t) => `From Downlink: "${t}"${source ? ` (${source})` : ''} ${url}`;
  const over = wrap(title).length - NOTE_MAX;
  if (over <= 0) return wrap(title);
  const cut = title.slice(0, Math.max(0, title.length - over - 1)).replace(/[\uD800-\uDBFF]$/, '');
  return wrap(`${cut}…`);
}

function sendControl(post, ctx) {
  const failed = el('span', { cls: 'dl-note hidden', text: 'Not sent' });
  const paint = () => {
    const sent = hunter.get(post.url) === 'sent';
    btn.textContent = sent ? 'SENT TO HUNTER' : 'SEND TO HUNTER';
    btn.disabled = sent;
  };
  const btn = button('readout dl-ctl', '', async () => {
    if (hunter.has(post.url)) return paint();
    hunter.set(post.url, 'sending');
    failed.classList.add('hidden');
    try {
      await ctx.actions.submitEvent({ type: 'field_note', payload: { text: noteText(post) } }, { quiet: true });
      hunter.set(post.url, 'sent');
    } catch {
      hunter.delete(post.url);
      failed.classList.remove('hidden');
    }
    paint();
  });
  paint();
  return [btn, failed];
}

/** What a tap unfolds (DL8). */
function detail(post, ctx) {
  const linked = safeUrl(post.url);
  return el('div', { cls: 'dl-detail' }, [
    post.synopsis ? el('p', { cls: 'dl-synopsis', text: post.synopsis }) : null,
    linked
      ? el('div', { cls: 'dl-ctls', on: { click: (e) => e.stopPropagation() } }, [
          extLink(post.url, 'OPEN ↗', 'readout dl-ctl'),
          ...sendControl(post, ctx),
        ])
      : null,
  ]);
}

/** DL10: the four bodies under their labels. Returns each section's node by face. */
function screenBody(root, m) {
  if (!m.screen) {
    root.appendChild(quiet('Screen and audio unavailable', m.screenError));
    return {};
  }
  const nodes = {};
  for (const [face, label, build] of SECTIONS) {
    const node = el('section', { cls: 'dl-section' }, [el('h3', { cls: 'readout dl-section-head', text: label })]);
    const data = obj(m.screen[face]);
    // H2-30: a source that failed sends no list, or an empty one with its errors.
    const errors = data && Array.isArray(data.errors) ? data.errors.filter(Boolean).map(String) : [];
    if (data ? !items(data).length && errors.length : m.screenTroubled) {
      const why = errors.join(' · ') || m.screenError;
      node.appendChild(empty('Unavailable'));
      if (why) node.appendChild(el('p', { cls: 'ent-errors', text: why })); // on the page: a phone has no tooltip
    }
    else if (data) build(data, items(data), str(m.screen.attribution))(node);
    else node.appendChild(empty('Nothing here yet.'));
    root.appendChild(node);
    nodes[face] = node;
  }
  return nodes;
}

// ------------------------------------------------------------------- sheet

/** 'claude-sonnet-5-5' -> 'Sonnet 5.5'. An id it cannot read is printed as sent. */
function modelLabel(id) {
  const m = str(id).match(/^claude-([a-z]+)-(\d+(?:-\d+)*)$/);
  if (!m) return str(id);
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, '.')}`;
}

/** The footer's one quiet line when the ranker could not do its job, or ''. */
function topTrouble(res) {
  if (res && res.capped === true) return "over today's cap — showing the last list";
  if (res && res.error) return 'ranker failed — showing the last list';
  return '';
}

const edge = (node, side) => (node.getBoundingClientRect ? node.getBoundingClientRect()[side] : 0);

/** DL8. `start` is the post tapped on the face, if one was. */
function openFeed(ctx, m, start) {
  const open = ctx && ctx.actions && ctx.actions.openPanel;
  if (typeof open !== 'function') return;
  tab = start && start.list ? 'screen' : activeTab();

  open(TITLE, (body) => {
    let closed = false;
    let filter = '';
    let rows = [];
    let sections = {};
    let passed = 0; // rows[0..passed) have scrolled out past the pinned head
    let openRow = null;
    let asking = false;
    let trouble = '';

    const pin = el('div', { cls: 'dl-pin' });
    const list = el('div', { cls: 'dl-list' });
    const foot = el('div', { cls: 'dl-sheet-foot' });

    const see = (posts) => {
      if (!posts.some(unseen)) return;
      markSeen(posts);
      for (const r of rows) r.sync();
      paintPin();
      paintFace();
    };

    /** Rows whose bottom edge has gone above the pinned head since last asked. */
    const newlyPassed = () => {
      const from = passed;
      const line = edge(pin, 'bottom');
      while (passed < rows.length && edge(rows[passed].node, 'bottom') < line) passed++;
      return rows.slice(from, passed).map((r) => r.post);
    };

    const fold = () => {
      if (!openRow) return;
      clear(openRow.slot);
      openRow.node.classList.remove('dl-open');
      openRow = null;
    };

    const toSection = (face) => {
      if (sections[face]) body.scrollTop += edge(sections[face], 'top') - edge(pin, 'bottom');
    };

    const toggle = (row) => {
      if (row.post.list) {
        see([row.post]);
        go('screen');
        toSection(row.post.face);
        return;
      }
      const was = openRow === row;
      const y = edge(row.node, 'top');
      fold();
      if (!was) {
        row.slot.appendChild(detail(row.post, ctx));
        row.node.classList.add('dl-open');
        openRow = row;
        see([row.post]);
      }
      // A post folded above this one must not move it from under the finger.
      body.scrollTop += edge(row.node, 'top') - y;
    };

    const paintPin = () => {
      clear(pin);
      const head = headText();
      if (head) pin.appendChild(el('p', { cls: 'readout dl-count', text: head }));
      pin.appendChild(tabRow(go));
      if (filter) {
        pin.appendChild(button('readout dl-ctl dl-clear', `${filter} ✕`, () => setFilter(''), { 'aria-label': `Clear ${filter}` }));
      }
    };

    const paintList = () => {
      clear(list);
      rows = [];
      sections = {};
      passed = 0;
      openRow = null;
      const now = activeTab();
      if (now === 'screen') {
        sections = screenBody(list, m);
        return;
      }
      if (now === 'latest' && m.newsGone) list.appendChild(quiet('News feed unavailable', m.error));
      const posts = now === 'priority' ? topPosts() : unreadFirst(m.latest.filter((p) => !filter || p.tag === filter));
      rows = posts.map((p) => {
        const row = postRow(p, () => toggle(row), now === 'latest' ? setFilter : null);
        row.slot = el('div');
        row.node.appendChild(row.slot);
        list.appendChild(row.node);
        return row;
      });
      if (!posts.length && !m.newsGone) list.appendChild(empty('No stories yet.'));
    };

    const paintFoot = () => {
      clear(foot);
      const now = activeTab();
      if (now === 'priority' && top) {
        // DL19: opening the tab is the refresh; the footer says so while the Worker works.
        const bits = asking ? ['RANKING…'] : [top.ranked_at ? `ranked ${ago(top.ranked_at)}` : '', modelLabel(top.model)].filter(Boolean);
        foot.appendChild(el('span', { cls: 'dl-note dl-ranked', text: bits.join(' · ') }));
      }
      if (now !== 'screen' && seen) {
        foot.appendChild(button('readout dl-ctl dl-all', 'MARK ALL SEEN', () => see([...m.latest, ...topPosts()])));
      }
      if (now === 'priority' && trouble) foot.appendChild(el('p', { cls: 'dl-note dl-trouble', text: trouble }));
    };

    /** N14: the Worker decides whether a re-rank is due; the cached list is already on screen. */
    const ask = async (payload) => {
      if (asking) return;
      asking = true;
      paintFoot();
      let res;
      try {
        res = await ctx.actions.top(payload);
      } catch {
        res = { error: 'unreachable' };
      }
      asking = false;
      if (closed) return;
      trouble = topTrouble(res);
      if (res && res.fresh === true && objs(res.cards).length) {
        trouble = '';
        top = res;
        if (activeTab() === 'priority') {
          const held = body.scrollTop;
          const key = openRow && openRow.post.key;
          paintList();
          const again = key && rows.find((r) => r.post.key === key);
          if (again) toggle(again);
          body.scrollTop = held;
          newlyPassed(); // swapped in above the reader, so never scrolled past
        }
        paintFace();
      }
      paintFoot();
    };

    const paint = () => {
      paintPin();
      paintList();
      paintFoot();
      body.scrollTop = 0;
    };

    const setFilter = (tag) => {
      filter = tag;
      paint();
    };

    const go = (id) => {
      tab = id;
      filter = '';
      paint();
      paintFace();
      if (id === 'priority') ask({});
    };

    for (const node of [pin, list, foot]) body.appendChild(node);
    const onScroll = () => see(newlyPassed());
    body.addEventListener('scroll', onScroll);
    go(tab);
    if (start) {
      const row = rows.find((r) => r.post.key === start.key);
      if (row) toggle(row);
      else {
        see([start]);
        // The shell puts the sheet at its top once this builder returns.
        Promise.resolve().then(() => toSection(start.face));
      }
    }
    return () => {
      closed = true;
      body.removeEventListener('scroll', onScroll);
    };
  });
}

// -------------------------------------------------------------------- face

/** DL13's left side: the pass, and how many feeds answered it. Each half breaks as a whole. */
function footParts(data) {
  const s = obj(data.sources) || {};
  const time = instant(data.as_of) === null ? '' : ctTime(data.as_of);
  const counted = Number.isFinite(s.ok) && Number.isFinite(s.total);
  return [time ? `LAST DOWNLINK ${time}` : '', counted ? `${s.ok} OF ${s.total} SOURCES` : '']
    .filter(Boolean)
    .map((text, i, all) => el('span', { cls: 'dl-foot-part', text: i < all.length - 1 ? `${text} · ` : text }));
}

export function render(root, tile, ctx) {
  const t = obj(tile) || {};
  const m = modelOf(t, ctx);
  feed = m;
  if (m.newsGone && !m.screen) {
    genericCard(root, t);
    paintFace = () => {};
    return;
  }
  loadSeen();

  const face = el('div', { cls: 'dl-face', on: { click: () => openFeed(ctx, m) } });
  root.appendChild(face);

  paintFace = () => {
    if (ctx && ctx.readout) {
      clear(ctx.readout);
      const head = headText();
      if (head) ctx.readout.appendChild(el('span', { cls: 'readout', text: head }));
    }
    clear(face);
    face.appendChild(tabRow((id) => {
      tab = id;
      paintFace();
    }));
    const now = activeTab();
    if (now === 'screen' && !m.screen) face.appendChild(quiet('Screen and audio unavailable', m.screenError));
    if (now === 'latest' && m.newsGone) face.appendChild(quiet('News feed unavailable', m.error));
    const posts = now === 'priority' ? topPosts() : now === 'latest' ? unreadFirst(m.latest) : m.arrivals;
    for (const p of posts.slice(0, FACE_POSTS)) face.appendChild(postRow(p, () => openFeed(ctx, m, p)).node);
    if (!posts.length && !(now === 'screen' ? !m.screen : m.newsGone)) face.appendChild(empty('No stories yet.'));
    face.appendChild(el('div', { cls: 'readout dl-foot' }, [
      el('span', {}, [...footParts(m.data), m.troubled ? ' ' : null, m.troubled ? warn(m.error) : null]),
      button('readout dl-open-feed', 'OPEN FEED ›', () => openFeed(ctx, m)),
    ]));
  };
  paintFace();

  const get = ctx && ctx.actions && ctx.actions.top;
  if (typeof get !== 'function') return;
  // The Worker's cache, free (N12). Unreachable keeps whatever the last list was.
  Promise.resolve()
    .then(() => get())
    .then((res) => {
      top = objs(res && res.cards).length ? res : null;
      if (firstSight && top) {
        firstSight = false;
        markSeen(topPosts());
      }
      paintFace();
    })
    .catch(() => {});
}
