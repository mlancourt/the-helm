#!/usr/bin/env node
/**
 * The Helm — the mock folder (H2-75, H2-76, H2-77). Node, zero deps.
 *
 *   node tools/test-mock.js
 *
 * Git keeps five files in docs/mock/; the other faces are built. A kept file
 * must be what the generator makes: its own first stamp says when it was made,
 * the clock is pinned there, and the two must match byte for byte. A failure
 * means the generator changed and `npm run mock` was not run, or the file was
 * edited by hand.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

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

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, 'docs', 'mock', name), 'utf8');

/** The generator's output with its clock pinned at `ms`. */
const madeAt = (ms, flag) => execFileSync(
  process.execPath,
  ['--import', `data:text/javascript,Date.now=()=>${ms}`, path.join(__dirname, 'make-mock-data.js'), ...(flag ? [flag] : [])],
  { encoding: 'utf8', maxBuffer: 1 << 26 }
);

const MIN = 60000;
/** Each generated file: its flag, and when it was made, read off the file. */
const KEPT = {
  'espn-today.json': ['--espn', (j) => Date.parse(`${j.date_ct}T18:00:00Z`)], // carries a date and no instant
  'helm-data.json': [null, (j) => Date.parse(j.generated_at)],
  'pending.json': ['--pending', (j) => Date.parse(j[0].ts) + 9 * MIN],
  'top.json': ['--top', (j) => Date.parse(j.ranked_at) + 180 * MIN],
};

console.log('the kept mocks');
const tracked = execFileSync('git', ['ls-files', 'docs/mock'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').map((f) => path.basename(f)).sort();
check('git tracks the five and no other', tracked.join() === [...Object.keys(KEPT), 'radar-placeholder.svg'].sort().join(), tracked.join());
for (const [name, [flag, when]] of Object.entries(KEPT)) {
  const kept = read(name);
  const made = madeAt(when(JSON.parse(kept)), flag).split('\n');
  const at = kept.split('\n').findIndex((line, i) => line !== made[i]);
  check(`${name} is what the generator makes`, kept === made.join('\n'), `first difference at line ${at + 1}; run npm run mock`);
}

console.log('\nnpm run mock');
const script = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.mock;
check('it writes the three Hunter faces', ['none', 'one', 'text-only'].every((f) => script.includes(`--hunter-${f} > docs/mock/hunter-${f}.json`)));

console.log('\nthe mock sends what the engine sends (H2-77)');
const T = JSON.parse(read('helm-data.json')).tiles;
check('no retired key', !('glyphs' in T.weather.data) && !('date_next_ct' in T.today_games.data) && !('date_next_ct' in JSON.parse(read('espn-today.json'))));
const log = T.captains_log.data;
check('a settled item, counted, and a settled status row', log.settled_count === 1 && log.sections.flatMap((s) => s.items).filter((i) => i.settled && i.resolved).length === 1 && log.ship_state.rows.filter((r) => r.settled && r.emoji === '✅').length === 1);
check('an auction carries its bids and when they were read', T.cards.data.pc.finds.some((f) => f.type === 'AUCTION' && f.bids > 0 && Date.parse(f.bid_at)));
check('every last episode has a name and an instant', T.entertainment.data.watching.items.every((i) => i.last.name && Date.parse(i.last.aired_at)));
const school = T.calendar.data.days.flatMap((d) => d.events).filter((e) => e.source === 'Mock Schools');
check('two school days, all day, family, on weekdays', school.length === 2 && school.every((e) => e.all_day && e.cal === 'family' && ![0, 6].includes(new Date(`${e.date}T12:00:00Z`).getUTCDay())));
const ship = T.ship_status.data;
check("Ask's spend is not the day's total", ship.ask_today_usd === ship.spend.today_by_service.ask && ship.ask_today_usd < ship.spend.today_usd);

console.log(`\n${pass} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed:\n  - ' + failures.join('\n  - '));
  process.exit(1);
}
