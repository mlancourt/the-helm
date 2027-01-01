/**
 * ask — the chat panel. A bottom sheet on the phone, a docked panel on desktop.
 *
 * Rendered ONCE by app.js, because the transcript lives in this closure and a
 * re-render on every data refresh would wipe it. `ctx.actions` are stable
 * closures over app state, so they stay correct across refreshes. History is in memory only: never localStorage, never the snapshot,
 * never an event. Closing the sheet keeps it; reloading the page drops it.
 *
 * Rule 10: every answer lands via textContent. A model reply is untrusted data
 * exactly like a snapshot string.
 *
 * Every /api/ask failure is a reason string from the Worker, not a stack
 * trace: the chat says what went wrong in Matt's words and keeps the
 * transcript (rule 8).
 *
 * Phase 2 (A10): `ctx.actions.ask` tries the vault-smart brain first and
 * falls back to the Worker, so the mode chip says WHICH brain answered —
 * vault · snapshot — or why none did: sign in · off · cap. "sign in" is a
 * button: it opens the brain's /health top-level, where Access sends the OTP,
 * and the next ask carries the cookie. A vault answer wears a footer,
 * "read N files ▸", that opens to the files it read — the audit made visible.
 */

import { el, clear, pill } from '../lib/dom.js';
import { ctTime } from '../lib/fmt.js';

const MAX_TURNS = 10;

/**
 * Worker reason -> what the chat says, and what the mode chip reads.
 * An unmapped reason falls through to the Worker's own message, which is
 * already short and human.
 */
export const FAILURES = {
  cap: ['The day\u2019s ask budget is spent.', 'cap'],
  signin: ['The brain wants you to sign in. Tap \u201csign in\u201d, enter the code, then ask again.', 'sign in'],
  timeout: ['The model did not answer in time. Worth another go.', 'slow'],
  upstream: ['The model API is not answering right now.', 'off'],
  no_key: ['Ask is not configured on the Worker yet (no model key).', 'unset'],
  no_system: ['Ask has no system prompt installed yet.', 'unset'],
  too_large: ['That question carried too much with it.', 'snapshot'],
  unauthorized: ['The Worker did not recognise this token.', 'off'],
};

/**
 * What a failed ask says, as [text, chip], or [] for a reason nobody mapped.
 * There are two caps (H2-56): the brain's day is Central and ends at midnight;
 * the Worker's is the UTC day, so it ends at 6 PM Central (7 PM in summer).
 * `brain` is set by lib/brain.js on a 429 the brain itself sent.
 */
export function failureOf(e) {
  // hasOwnProperty, not a bare lookup: a reason of "constructor" would
  // otherwise hand back an Object method and throw inside the catch.
  if (!e || !Object.prototype.hasOwnProperty.call(FAILURES, e.reason)) return [];
  const [text, chip] = FAILURES[e.reason];
  if (e.reason !== 'cap') return [text, chip];
  const resets = e.brain === true ? 'midnight' : ctTime(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  return [`${text} It resets at ${resets}.`, chip];
}

/** `[[Some-Note]]` → `Some-Note`; a plain path passes through. */
const unbracket = (f) => String(f).replace(/^\[\[|\]\]$/g, '');

/** The build-request affordance from the brief. */
const BUILD_RE = /^\s*(add a tile\b|build\b|i want a tile\b)/i;

const MAX_PIN_CHARS = 60000; // inside both rails' 128 KB body limit for the mostly-Latin text tiles carry
const PIN_TOO_BIG = { _note: 'tile data omitted: too large to send' };

/** Is this pin small enough to post? */
function pinFits(data) {
  try {
    return JSON.stringify(data ?? null).length <= MAX_PIN_CHARS;
  } catch {
    return false;
  }
}

/**
 * A pin over the limit, cut to fit: every key stays, and the longest list
 * gives up its last item until the whole fits (the lists lead with what is
 * newest or matters most). `_note` names each list cut. Null when it cannot
 * fit. Sized in bytes, as both rails size a pin.
 */
function cutToFit(data) {
  const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
  const lists = [];
  const copy = (v, path) => {
    if (Array.isArray(v)) {
      const sizes = v.map(bytes);
      lists.push({ path, of: v.length, kept: [...v], sizes, size: sizes.reduce((a, b) => a + b, 0) });
      return lists[lists.length - 1].kept;
    }
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x, path ? `${path}.${k}` : k)]));
  };
  const out = copy(data, '');
  let left = bytes(out);
  for (;;) {
    const cut = lists.filter((l) => l.kept.length < l.of).map((l) => `${l.path} showing ${l.kept.length} of ${l.of}`);
    const noted = { _note: `lists cut to fit: ${cut.join('; ')}` };
    if (left + bytes(noted) <= MAX_PIN_CHARS) return { ...out, ...noted };
    const longest = lists.reduce((a, b) => (b.size > a.size ? b : a), { size: 0 });
    if (!longest.size) return null;
    longest.kept.pop();
    const gone = longest.sizes.pop();
    longest.size -= gone;
    left -= gone;
  }
}

/** The pin as posted (H2-40): all the card draws, else its own data alone, else that cut to fit, else the note. */
function pinToSend({ data, own }) {
  if (pinFits(data)) return data;
  if (own != null && pinFits(own)) return own;
  return cutToFit(own ?? data) ?? PIN_TOO_BIG;
}

export function render(root, tile, ctx) {
  /** @type {{role:'user'|'assistant', content:string}[]} */
  const history = [];
  let pinned = null; // {tile_id, data, title, own}
  let busy = false;

  // ---------------------------------------------------------------- layout
  const transcript = el('div', { cls: 'ask-transcript' });
  const modeChip = pill('vault', 'mode');
  // Shown in the chip's place when the brain's door wants a sign-in. The URL
  // is the one app.js pinned (BRAIN_BASE + /health), never the server's.
  let loginUrl = null;
  const signInBtn = el('button', {
    cls: 'pill pill-mode ask-signin hidden',
    text: 'sign in',
    attrs: { type: 'button', title: 'Open the brain\u2019s sign-in in a new tab' },
    on: { click: () => loginUrl && window.open(loginUrl, '_blank') },
  });

  function setChip(text, title = '') {
    modeChip.textContent = text;
    modeChip.title = title;
    const signin = text === 'sign in' && !!loginUrl;
    modeChip.classList.toggle('hidden', signin);
    signInBtn.classList.toggle('hidden', !signin);
  }
  const pinBar = el('div', { cls: 'ask-pin hidden' });

  const input = el('textarea', {
    cls: 'ask-input',
    attrs: { rows: '1', placeholder: 'Ask about the board…', 'aria-label': 'Ask a question' },
  });

  const sendBtn = el('button', {
    cls: 'btn btn-send',
    text: 'Ask',
    attrs: { type: 'button' },
    on: { click: () => submit() },
  });

  const offer = el('div', { cls: 'ask-offer hidden' });

  // -------------------------------------------------------------- helpers
  function bubble(role, text, cls = '') {
    return el('div', { cls: `bubble bubble-${role} ${cls}`.trim() }, [
      el('div', { cls: 'bubble-text', text }),
    ]);
  }

  /** "read N files ▸" under a vault answer; tap to list them (textContent only). */
  function filesFooter(m) {
    const n = m.files.length;
    const wrap = el('div', { cls: 'ask-files' });
    const list = el(
      'ul',
      { cls: `ask-files-list${m.filesOpen ? '' : ' hidden'}` },
      m.files.map((f) => el('li', { text: unbracket(f) }))
    );
    const toggle = el('button', {
      cls: 'link-btn ask-files-toggle',
      text: `read ${n} file${n === 1 ? '' : 's'} ${m.filesOpen ? '\u25be' : '\u25b8'}`,
      attrs: { type: 'button', 'aria-expanded': m.filesOpen ? 'true' : 'false' },
      on: {
        click: () => {
          m.filesOpen = !m.filesOpen;
          list.classList.toggle('hidden', !m.filesOpen);
          toggle.textContent = `read ${n} file${n === 1 ? '' : 's'} ${m.filesOpen ? '\u25be' : '\u25b8'}`;
          toggle.setAttribute('aria-expanded', m.filesOpen ? 'true' : 'false');
        },
      },
    });
    wrap.appendChild(toggle);
    wrap.appendChild(list);
    return wrap;
  }

  function scrollDown() {
    transcript.scrollTop = transcript.scrollHeight;
  }

  function paint() {
    clear(transcript);
    if (!history.length) {
      // One line, deliberately: the empty state IS the sheet's height before
      // the first question, and a two-line hint opens a sheet twice as tall as
      // it needs to be.
      transcript.appendChild(
        el('p', { cls: 'empty ask-hint', text: 'Ask about the board, or tap the ? on a tile.' })
      );
    }
    for (const m of history) {
      const b = bubble(m.role, m.content);
      if (m.files && m.files.length) b.appendChild(filesFooter(m));
      transcript.appendChild(b);
    }
    scrollDown();
  }

  function setPinned(next) {
    pinned = next;
    clear(pinBar);
    if (!next) {
      pinBar.classList.add('hidden');
      return;
    }
    pinBar.classList.remove('hidden');
    pinBar.appendChild(el('span', { cls: 'ask-pin-label', text: `pinned: ${next.title}` }));
    pinBar.appendChild(
      el('button', {
        cls: 'link-btn',
        text: 'unpin',
        attrs: { type: 'button' },
        on: { click: () => setPinned(null) },
      })
    );
  }

  function clearOffer() {
    clear(offer);
    offer.classList.add('hidden');
  }

  /**
   * A message that reads like a build request gets filed as one instead of
   * burning an /ask call on it — but it stays Matt's choice, so "Ask anyway"
   * is right there.
   */
  function offerBuildRequest(text) {
    clear(offer);
    offer.classList.remove('hidden');
    offer.appendChild(el('span', { cls: 'ask-offer-text', text: 'That reads like a build request.' }));
    offer.appendChild(
      el('button', {
        cls: 'btn btn-small',
        text: 'File as build request',
        attrs: { type: 'button' },
        on: {
          click: async () => {
            clearOffer();
            history.push({ role: 'user', content: text });
            paint();
            try {
              await ctx.actions.submitEvent({ type: 'build_request', payload: { text } });
              history.push({
                role: 'assistant',
                content: 'Filed as a build request. It stays pending until the engine picks it up.',
              });
            } catch (e) {
              history.push({ role: 'assistant', content: `Could not file that: ${e.message}` });
            }
            input.value = '';
            paint();
          },
        },
      })
    );
    offer.appendChild(
      el('button', {
        cls: 'btn btn-small btn-ghost',
        text: 'Ask anyway',
        attrs: { type: 'button' },
        on: {
          click: () => {
            clearOffer();
            submit({ force: true });
          },
        },
      })
    );
  }

  async function submit({ force = false } = {}) {
    if (busy) return;
    const q = input.value.trim();
    if (!q) return;

    if (!force && BUILD_RE.test(q)) {
      offerBuildRequest(q);
      return;
    }
    clearOffer();

    busy = true;
    sendBtn.disabled = true;
    clearBtn.disabled = true; // H-34: clearing mid-answer detached the "thinking…" bubble, threw, and lost the answer's chip
    input.value = '';
    history.push({ role: 'user', content: q });
    paint();

    const thinking = bubble('assistant', 'thinking…', 'bubble-wait');
    transcript.appendChild(thinking);
    scrollDown();

    try {
      // Last MAX_TURNS entries, excluding the question we are about to send.
      // Role + content only: the files footer is page state, not a turn.
      const priorTurns = history
        .slice(0, -1)
        .slice(-MAX_TURNS)
        .map((m) => ({ role: m.role, content: m.content }));
      const res = await ctx.actions.ask({
        q,
        history: priorTurns,
        tile_id: pinned?.tile_id,
        // Both rails refuse a body over 128 KB and read a pin over 64 KB as a
        // size note anyway, so a pin too big to send is cut, or goes as that
        // note: the model is told what was left out, not handed a null.
        tile_data: pinned ? pinToSend(pinned) : undefined,
      });
      transcript.removeChild(thinking);
      const turn = { role: 'assistant', content: String(res.answer ?? '') };
      if (res.mode === 'vault' && Array.isArray(res.files_read) && res.files_read.length) {
        turn.files = res.files_read.map(String);
        turn.filesOpen = false;
      }
      history.push(turn);
      // The cap is real money on a card, so the cost of the last answer is
      // one long-press away rather than buried in the Worker log.
      setChip(res.mode ? String(res.mode) : modeChip.textContent, typeof res.usd === 'number' ? `last answer cost $${res.usd.toFixed(4)}` : '');
    } catch (e) {
      transcript.removeChild(thinking);
      // Rule 8: /ask down means the chat says so, plainly.
      const [text, chip] = failureOf(e);
      history.push({ role: 'assistant', content: text || e.message || 'Ask is unavailable right now.' });
      if (e.reason === 'signin' && typeof e.login === 'string') loginUrl = e.login;
      setChip(chip || 'off', e.reason ? `/ask failed: ${e.reason}` : '/ask failed');
    } finally {
      busy = false;
      sendBtn.disabled = false;
      clearBtn.disabled = false;
      // Trim the in-memory transcript so it cannot grow without bound.
      while (history.length > MAX_TURNS * 2) history.shift();
      paint();
    }
  }

  input.addEventListener('keydown', (e) => {
    // Enter sends; Shift+Enter is a newline. On a phone the on-screen keyboard
    // sends a plain Enter, which is the behaviour we want.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  });

  // --------------------------------------------------------------- assemble
  // Disabled while an answer is pending (H-34); submit() turns it back on.
  const clearBtn = el('button', {
    cls: 'link-btn ask-clear',
    text: 'clear',
    attrs: { type: 'button' },
    on: {
      click: () => {
        if (busy) return;
        history.length = 0;
        setPinned(null);
        clearOffer();
        setChip('vault');
        paint();
      },
    },
  });
  root.appendChild(el('div', { cls: 'ask-head' }, [el('span', { cls: 'ask-title', text: 'Ask' }), modeChip, signInBtn, clearBtn]));
  root.appendChild(pinBar);
  root.appendChild(transcript);
  root.appendChild(offer);
  root.appendChild(el('div', { cls: 'ask-compose' }, [input, sendBtn]));

  paint();

  // The controller app.js drives when a tile asks to be explained.
  return {
    pin(tile_id, data, title, own) {
      setPinned({ tile_id, data, title, own });
      input.value = `Explain this tile.`;
      input.focus();
    },
    focus() {
      input.focus();
    },
  };
}
