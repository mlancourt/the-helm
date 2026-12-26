/**
 * Tile registry: id -> {band, position, module, title}.
 *
 * This is the layout authority, and `position` is the whole of it: the board
 * is ONE flat grid in Matt's order (ruling, 2026-09-20). There are no band
 * headers and no grouping — `position` alone decides where a card lands.
 * Numbers step by 10 so a tile can be slotted in between two without a
 * renumber.
 *
 * `band` survives that ruling because it never described layout in the first
 * place: it says how often the engine refreshes a tile. ASK means on demand —
 * no producer, no snapshot entry — so an ASK tile's face renders from nothing
 * (the Yeoman). The `ask` tile itself is the one kept off the board, by id:
 * it lives in the sheet. The LIVE fetch
 * clocks in live/band.js key off the snapshot payloads (tiles.bets_live,
 * tiles.today_games, tiles.weather), never off this field.
 *
 * `feed` names the browser-side feed a tile's face reads through `ctx` —
 * 'live' (ESPN, ctx.live) or 'weather' (NWS, ctx.weather). When that feed
 * ticks the shell redraws exactly those cards (renderFeed in app.js) and
 * leaves the rest of the board alone. A tile that reads ctx.live or
 * ctx.weather MUST declare it here, or it only updates on the 5-minute
 * snapshot refresh.
 *
 * `dataOnly` marks a snapshot tile another tile draws: the shell gives it no
 * card at all, present or missing (Calendar-Agenda-Spec CA1).
 *
 * Rule 9 — the page tolerates schema growth in both directions:
 *   - a snapshot tile with no entry here renders as a generic key/value card
 *   - an entry here missing from the snapshot renders as an empty grey card
 *     (except band ASK, which never has a snapshot entry to miss)
 * Neither throws. Adding a tile to the engine never requires a page deploy.
 */

export const REGISTRY = {
  // Hunter's messages (Hunter-Messages-Spec Part 3): what he chose to tell
  // Matt, in his voice. Position 5 (Hunter-Station-Spec HS1, 2026-12-26): his
  // station leads the board.
  hunter: { band: 'DAILY', position: 5, module: './tiles/hunter.js', title: 'Hunter' },
  // Comms (Comms-Card-Spec CM1, 2026-12-15; was Wren, WT1): the id stays
  // `yeoman` — plumbing — and the label is the job's name now. Band ASK; the engine publishes `tiles.yeoman` (her brief +
  // questions, H9 waived — WT3), and the Yeoman's drafter lives on inside her
  // sheet as the Draft face. Position 7 (HS1; 5 from WT13 until then):
  // straight under Hunter, above Calendar.
  yeoman: { band: 'ASK', position: 7, module: './tiles/yeoman.js', title: 'Comms' },
  // The one agenda (Calendar-Agenda-Spec CA1): it draws the next two as well,
  // and its day headers read the weather band's week.
  calendar: { band: 'DAILY', position: 10, module: './tiles/calendar.js', title: '📅 Calendar', feed: 'weather' },
  reminders: { band: 'DAILY', dataOnly: true },
  local_events: { band: 'DAILY', dataOnly: true },
  // The morning brief, above Dinner. Slotted in
  // at 25 without touching a single other number — which is what the tens
  // were for (ruling, 2026-09-20).
  captains_log: { band: 'DAILY', position: 25, module: './tiles/captains_log.js', title: "⚓ Captain's Log" },
  // 📌 Open Items (Open-Items-Tile-Spec OI1): what is still open across the
  // stack, straight after the morning brief and before Health. 26,
  // nothing moved.
  open_items: { band: 'DAILY', position: 26, module: './tiles/open_items.js', title: '📌 Open Items' },
  // Health (Doc-Tile-Spec; the health desk's tile, titled Health since
  // v1.59.1, id still `doc`): the watch's day against the day before and the
  // weight-loss pace line, after the morning brief and before dinner. 27,
  // nothing moved.
  doc: { band: 'DAILY', position: 27, module: './tiles/doc.js', title: 'Health' },
  // 🥗 Nutrition (Nutrition-Tile-Spec N1–N20): today against the
  // food targets and the weekly calorie bank, beside Health. 28,
  // nothing moved.
  nutrition: { band: 'DAILY', position: 28, module: './tiles/nutrition.js', title: '🥗 Nutrition' },
  dinner: { band: 'DAILY', position: 30, module: './tiles/dinner.js', title: 'Dinner' },
  weather: { band: 'LIVE', position: 40, module: './tiles/weather.js', title: 'Weather', feed: 'weather' },
  newsstand: { band: 'HOURLY', position: 50, module: './tiles/newsstand.js', title: '📰 Newsstand' },
  entertainment: { band: 'DAILY', position: 60, module: './tiles/entertainment.js', title: 'Entertainment' },
  today_games: { band: 'LIVE', position: 80, module: './tiles/today_games.js', title: "Today's Games", feed: 'live' },
  bets_live: { band: 'LIVE', position: 90, module: './tiles/bets_live.js', title: 'Open Bets', feed: 'live' },
  // The look-back to `bets_live`'s sweat, and directly under it.
  bets_ledger: { band: 'DAILY', position: 100, module: './tiles/bets_ledger.js', title: '📒 The Ledger' },
  cards: { band: 'HOURLY', position: 110, module: './tiles/cards.js', title: '🃏 Cards' },
  purser_due: { band: 'DAILY', position: 120, module: './tiles/purser_due.js', title: 'Money' },
  wss_tape: { band: 'DAILY', position: 130, module: './tiles/wss_tape.js', title: 'Crew Tape' },
  // Site Pulse (S1): with the WSS cluster, straight after the tape — the tape
  // is what the crew did, the pulse is who showed up. 132, nothing moved.
  wss_traffic: { band: 'DAILY', position: 132, module: './tiles/wss_traffic.js', title: '📈 Site Pulse' },
  // Vendor Bills (AP1): the bill ledger's face, straight after Site Pulse —
  // the WSS cluster's third. 134, nothing moved.
  wss_ap: { band: 'DAILY', position: 134, module: './tiles/wss_ap.js', title: '🧾 Vendor Bills' },
  // 📤 Invoices Out (Invoices-Out-Tile-Spec IO1): which invoices never went
  // out, between Vendor Bills (134) and 📈 WSS (136) — money in beside money
  // out. 135, nothing moved.
  wss_invoices: { band: 'DAILY', position: 135, module: './tiles/wss_invoices.js', title: '📤 Invoices Out' },
  // 📈 WSS (WSS-GM-Tile-Spec): the business's scorecard, straight after
  // Vendor Bills — the WSS cluster's fourth. 136, nothing moved.
  wss_gm: { band: 'DAILY', position: 136, module: './tiles/wss_gm.js', title: '📈 WSS' },
  ship_status: { band: 'DAILY', position: 140, module: './tiles/ship_status.js', title: 'Ship Status' },
  // Off-board: the shell skips `ask` by id (it is the sheet), not by band or position.
  ask: { band: 'ASK', position: 999, module: './tiles/ask.js', title: 'Ask' },
};
