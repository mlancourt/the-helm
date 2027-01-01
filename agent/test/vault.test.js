import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { guardPath, readFile, grepVault, grepArgv, listDir, READ_CAP_BYTES, RG_BIN } from '../vault.js';
import { makeVault } from './helpers.js';
import { makeVaultTools } from '../brain.js';

const V = makeVault();

test('path guard: a vault-relative path resolves inside', () => {
  const g = guardPath(V.vault, 'Notes/hello.md');
  assert.equal(g.rel, path.join('Notes', 'hello.md'));
});

test('path guard: ../ cannot climb out', () => {
  assert.match(guardPath(V.vault, '../outside.txt').error, /outside the vault/);
  assert.match(guardPath(V.vault, 'Notes/../../outside.txt').error, /outside the vault/);
});

test('path guard: a leading slash is vault-relative, never absolute', () => {
  assert.equal(guardPath(V.vault, '/etc/passwd').error, 'not found');
  assert.equal(guardPath(V.vault, '/Notes/hello.md').rel, path.join('Notes', 'hello.md'));
});

test('path guard: a symlink inside the vault pointing out is refused', () => {
  assert.ok(fs.lstatSync(path.join(V.vault, 'Notes', 'escape.md')).isSymbolicLink());
  assert.match(guardPath(V.vault, 'Notes/escape.md').error, /outside the vault/);
});

test('path guard: .git / .obsidian / .trash are denied', () => {
  assert.match(guardPath(V.vault, '.git/config').error, /excluded/);
  assert.match(guardPath(V.vault, 'Notes/../.git/config').error, /excluded/);
  assert.match(guardPath(V.vault, '.obsidian/app.json').error, /excluded/);
  assert.match(guardPath(V.vault, '.trash').error, /excluded/);
});

test('H-04: the deny list ignores case (APFS does) — path guard, read_file, list_dir', async () => {
  fs.mkdirSync(path.join(V.vault, '.obsidian', 'plugins', 'p'), { recursive: true });
  fs.writeFileSync(path.join(V.vault, '.obsidian', 'plugins', 'p', 'data.json'), '{"invented":"plugin key"}');
  fs.mkdirSync(path.join(V.vault, '.trash'), { recursive: true });
  fs.writeFileSync(path.join(V.vault, '.trash', 'x'), 'an invented trashed note');
  for (const p of ['.Obsidian/plugins/p/data.json', '.GIT/config', '.TRASH/x', 'Notes/../.OBSIDIAN/app.json', '.Git']) {
    assert.match(guardPath(V.vault, p).error, /excluded/, `guard: ${p}`);
    assert.match((await readFile(V.vault, p)).error, /excluded/, `read_file: ${p}`);
  }
  for (const p of ['.OBSIDIAN', '.Obsidian/plugins', '.GIT', '.TRASH', '.Trash/']) {
    assert.match((await listDir(V.vault, p)).error, /excluded/, `list_dir: ${p}`);
  }
});

test('H-04: a capitalised deny folder on disk is refused after resolving and hidden from list_dir', async () => {
  const root = fs.mkdtempSync(path.join(path.dirname(V.vault), 'case-'));
  fs.mkdirSync(path.join(root, '.Trash'));
  fs.writeFileSync(path.join(root, '.Trash', 'y.md'), 'an invented trashed note');
  fs.mkdirSync(path.join(root, 'Notes'));
  fs.symlinkSync(path.join(root, '.Trash'), path.join(root, 'Notes', 'trashlink'));
  assert.match(guardPath(root, 'Notes/trashlink/y.md').error, /excluded/);
  const names = JSON.parse((await listDir(root, '')).text).entries.map((e) => e.name);
  assert.deepEqual(names, ['Notes/']);
});

test('path guard: the root itself only for list_dir', () => {
  assert.match(guardPath(V.vault, '').error, /outside/);
  assert.equal(guardPath(V.vault, '', { allowRoot: true }).rel, '');
});

test('path guard: a symlinked dir into .git is denied after resolving', () => {
  const link = path.join(V.vault, 'Notes', 'gitlink');
  fs.symlinkSync(path.join(V.vault, '.git'), link);
  try {
    assert.match(guardPath(V.vault, 'Notes/gitlink/config').error, /excluded/);
  } finally {
    fs.unlinkSync(link);
  }
});

test('read_file: errors are strings, never throws', async () => {
  assert.deepEqual(await readFile(V.vault, '../outside.txt'), { error: 'path refused (outside the vault)' });
  assert.equal((await readFile(V.vault, 'Notes')).error, 'not a file');
  assert.equal((await readFile(V.vault, 42)).error, 'path must be a string');
});

test('read_file: 200 KB cap, tail truncated with a note', async () => {
  const big = 'a'.repeat(READ_CAP_BYTES + 5000);
  fs.writeFileSync(path.join(V.vault, 'Notes', 'big.md'), big);
  const r = await readFile(V.vault, 'Notes/big.md');
  const note = `\n[read bytes 0 to ${READ_CAP_BYTES} of ${READ_CAP_BYTES + 5000}; pass offset ${READ_CAP_BYTES} to read on]`;
  assert.ok(r.text.endsWith(note));
  assert.equal(r.text.length, READ_CAP_BYTES + note.length);
  const small = await readFile(V.vault, 'Notes/hello.md');
  assert.equal(small.text, 'hello from an invented note\n[read bytes 0 to 27 of 27, the end of the file]');
});

test('H2-41 read_file: offset reads the rest of a big file, and no character is lost at a cut', async () => {
  // 3-byte characters: 200 KB is not a multiple of 3, so a plain cut would split one.
  const body = '€'.repeat(150_000);
  fs.writeFileSync(path.join(V.vault, 'Notes', 'euro.md'), body);
  let offset = 0;
  let got = '';
  let reads = 0;
  for (;;) {
    const r = await readFile(V.vault, 'Notes/euro.md', offset);
    const m = /\n\[read bytes (\d+) to (\d+) of 450000(; pass offset (\d+) to read on|, the end of the file)\]$/.exec(r.text);
    assert.ok(m, r.error || r.text.slice(-120));
    assert.equal(Number(m[1]), offset);
    assert.ok(Number(m[2]) - offset <= READ_CAP_BYTES);
    got += r.text.slice(0, m.index);
    reads++;
    if (!m[4]) break;
    offset = Number(m[4]);
  }
  assert.equal(reads, 3);
  assert.equal(got, body);
});

test('H2-41 read_file: a bad offset is an error string', async () => {
  for (const bad of [-1, 1.5, '10', NaN]) assert.match((await readFile(V.vault, 'Notes/hello.md', bad)).error, /offset/);
  assert.match((await readFile(V.vault, 'Notes/hello.md', 27)).error, /past the end \(the file has 27 bytes\)/);
});

test('H2-41 read_file: the guard, the deny list and the binary check run on an offset read too', async () => {
  for (const p of ['../outside.txt', '.git/config', '.OBSIDIAN/app.json', 'Notes/../.trash/x.md']) {
    const at0 = await readFile(V.vault, p);
    assert.ok(at0.error, p);
    assert.deepEqual(await readFile(V.vault, p, 5), at0, p);
  }
  fs.writeFileSync(path.join(V.vault, 'Notes', 'late.bin'), Buffer.concat([Buffer.from([1, 0, 2]), Buffer.from('a'.repeat(20_000))]));
  assert.match((await readFile(V.vault, 'Notes/late.bin', 10_000)).error || '', /binary/);
});

test('read_file: binary refused', async () => {
  fs.writeFileSync(path.join(V.vault, 'Notes', 'img.png'), Buffer.from([0x89, 0x50, 0, 0, 1]));
  assert.match((await readFile(V.vault, 'Notes/img.png')).error, /binary/);
});

function fakeSpawn(stdout, code = 0) {
  const calls = [];
  const spawn = (bin, argv, opts) => {
    calls.push({ bin, argv, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (stdout) child.stdout.emit('data', Buffer.from(stdout));
      child.emit('close', code);
    });
    return child;
  };
  return { spawn, calls };
}

test('grep argv: an array, fixed flags, the glob, then the deny globs, pattern after --', async () => {
  const real = fs.realpathSync(V.vault);
  const f = fakeSpawn('');
  await grepVault(V.vault, { pattern: '-rf --pre=sh', glob: '*.md' }, { spawn: f.spawn });
  assert.equal(f.calls.length, 1);
  const { bin, argv, opts } = f.calls[0];
  assert.equal(bin, '/opt/homebrew/bin/rg');
  assert.ok(Array.isArray(argv));
  assert.ok(!opts || !opts.shell, 'never a shell');
  assert.deepEqual(argv, [
    '-n', '-C', '1', '--max-count', '5', '--color', 'never',
    '--max-columns', '400', '--max-columns-preview',
    '-g', '*.md',
    '--iglob', '!.git', '--iglob', '!.obsidian', '--iglob', '!.trash',
    '--', '-rf --pre=sh', real,
  ]);
  const deny = argv.indexOf('--iglob');
  assert.ok(argv.indexOf('*.md') < deny, "H-03: the model's glob comes BEFORE the deny globs (rg: the later glob wins)");
  const dd = argv.indexOf('--');
  assert.equal(argv[dd + 1], '-rf --pre=sh', 'the pattern sits right after --');
  assert.deepEqual(grepArgv(real, 'x').slice(-3), ['--', 'x', real], 'no glob → no -g for it');
  assert.ok(!grepArgv(real, 'x').includes('-g'), 'no glob → no -g at all');
  const mc = argv.indexOf('--max-columns');
  assert.ok(mc >= 0 && argv[mc + 1] === '400' && argv.includes('--max-columns-preview'), 'H-43: a long line is cut to a 400-column preview');
  assert.ok(mc < argv.indexOf('--'), 'H-43: the cap is a flag, before --, never part of the pattern');
});

test('grep: paths come back vault-relative; match cap holds; context rides free', async () => {
  const real = fs.realpathSync(V.vault);
  const out = [
    `${real}/Daily/2026-10-04 - Note.md-1-context before`,
    `${real}/Daily/2026-10-04 - Note.md:2:first hit`,
    `${real}/Daily/2026-10-04 - Note.md-3-context after`,
    '--',
    `${real}/A.md:7:second hit`,
    `${real}/B.md:9:third hit`,
  ].join('\n');
  const f = fakeSpawn(out);
  const r = await grepVault(V.vault, { pattern: 'hit', max: 2 }, { spawn: f.spawn });
  assert.equal(r.matches, 2);
  assert.ok(!r.text.includes(real), 'no absolute paths');
  assert.ok(r.text.includes('Daily/2026-10-04 - Note.md:2:first hit'));
  assert.ok(r.text.includes('A.md:7:second hit'));
  assert.ok(!r.text.includes('third hit'));
  assert.ok(r.text.endsWith('[stopped at 2 matches]'));
});

test('grep: no matches and failures are strings', async () => {
  assert.equal((await grepVault(V.vault, { pattern: 'x' }, { spawn: fakeSpawn('', 1).spawn })).text, 'no matches');
  assert.ok((await grepVault(V.vault, { pattern: '' })).error);
  const boom = () => {
    throw new Error('ENOENT');
  };
  assert.equal((await grepVault(V.vault, { pattern: 'x' }, { spawn: boom })).error, 'ripgrep unavailable');
});

test('list_dir: names, sizes, mtimes; deny list hidden; root allowed', async () => {
  const r = await listDir(V.vault, '');
  const j = JSON.parse(r.text);
  const names = j.entries.map((e) => e.name);
  assert.ok(names.includes('Notes/'));
  assert.ok(!names.some((n) => n.startsWith('.git') || n.startsWith('.obsidian')));
  const notes = JSON.parse((await listDir(V.vault, 'Notes')).text);
  const hello = notes.entries.find((e) => e.name === 'hello.md');
  assert.equal(hello.size, 'hello from an invented note'.length);
  assert.match(hello.mtime, /^\d{4}-\d\d-\d\dT/);
  assert.match((await listDir(V.vault, '../')).error, /outside/);
});

test('list_dir: 500-entry cap', async () => {
  const dir = path.join(V.vault, 'Many');
  fs.mkdirSync(dir);
  for (let i = 0; i < 510; i++) fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, '0')}.md`), '');
  const r = await listDir(V.vault, 'Many');
  const [jsonPart, note] = r.text.split('\n');
  assert.equal(JSON.parse(jsonPart).entries.length, 500);
  assert.match(note, /10 more entries/);
});

/** A real ripgrep: the mini's pinned path first, else an `rg` executable on PATH. Null when there is none. */
function findRg() {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const c of [RG_BIN, ...dirs.map((d) => path.join(d, 'rg'))]) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      if (fs.statSync(c).isFile()) return c;
    } catch { /* not this one */ }
  }
  return null;
}
const RG = findRg();

test(
  'H-03: real ripgrep — a glob of ** or * (or none) never reaches .git, .obsidian or .trash',
  { skip: RG ? false : `ripgrep not installed (looked for ${RG_BIN} and rg on PATH) — the argv test above still pins the order` },
  async () => {
    const root = fs.mkdtempSync(path.join(path.dirname(V.vault), 'rg-'));
    const w = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    const TOKEN = 'INVENTED-NEEDLE-7Q';
    w('Notes/ok.md', `a visible ${TOKEN}`);
    w('.git/config', `[remote] ${TOKEN}`);
    w('.obsidian/plugins/p/data.json', `{"k":"${TOKEN}"}`);
    w('.trash/old.md', `trashed ${TOKEN}`);
    w('Sub/.obsidian/inner.json', `nested ${TOKEN}`);
    for (const glob of ['**', '*', '**/*', '.git/**', '.obsidian/**', undefined]) {
      const r = await grepVault(root, { pattern: TOKEN, glob }, { rgBin: RG });
      assert.ok(!r.error, `glob ${glob}: ${r.error}`);
      for (const denied of ['.git', '.obsidian', '.trash']) {
        assert.ok(!r.text.includes(denied), `glob ${glob} reached ${denied}: ${r.text}`);
      }
      if (glob === undefined || glob === '**' || glob === '*' || glob === '**/*') {
        assert.ok(r.text.includes('Notes/ok.md'), `glob ${glob} still finds the visible note: ${r.text}`);
      }
    }
  }
);

test(
  'H-43: real ripgrep — one long line comes back as a 400-column preview, not in full',
  { skip: RG ? false : `ripgrep not installed (looked for ${RG_BIN} and rg on PATH) — the argv test above still pins the flags` },
  async () => {
    const root = fs.mkdtempSync(path.join(path.dirname(V.vault), 'rg-cols-'));
    const TOKEN = 'INVENTED-NEEDLE-9K';
    fs.writeFileSync(path.join(root, 'minified.json'), `{"a":"${TOKEN}","pad":"${'x'.repeat(50_000)}"}`);
    const r = await grepVault(root, { pattern: TOKEN }, { rgBin: RG });
    assert.ok(!r.error, r.error);
    assert.ok(r.text.includes(TOKEN), 'the match itself is still reported');
    assert.ok(r.text.length < 2_000, `one 50 KB line came back as ${r.text.length} characters`);
  }
);

test('H2-41: the read_file tool passes offset through, and takes only a whole number of bytes', async () => {
  const tools = makeVaultTools({ tool: (name, description, schema, run) => ({ name, schema, run }) }, V.vault, { files_read: [], grep_count: 0, list_count: 0 });
  const read = tools.find((t) => t.name === 'read_file');
  const r = await read.run({ path: 'Notes/hello.md', offset: 6 });
  assert.equal(r.content[0].text, 'from an invented note\n[read bytes 6 to 27 of 27, the end of the file]');
  assert.ok(read.schema.offset.safeParse(undefined).success && read.schema.offset.safeParse(204800).success);
  assert.ok(!read.schema.offset.safeParse(-1).success && !read.schema.offset.safeParse(1.5).success);
});

// A file system that folds the long s (macOS) opens these; on any other, the folder is simply not there. Refused either way.
test('H2-66: a spelling macOS folds to a denied folder is refused', async () => {
  fs.mkdirSync(path.join(V.vault, '.trash'), { recursive: true });
  fs.writeFileSync(path.join(V.vault, '.trash', 'x'), 'an invented trashed note');
  const folds = fs.existsSync(path.join(V.vault, '.traſh', 'x'));
  const want = folds ? /excluded/ : /not found/;
  for (const p of ['.traſh/x', '.obſidian/app.json', 'Notes/../.traſh/x']) {
    assert.match(guardPath(V.vault, p).error || '', want, `guard: ${p}`);
    assert.match((await readFile(V.vault, p)).error || '', want, `read_file: ${p}`);
  }
  for (const p of ['.traſh', '.obſidian']) assert.match((await listDir(V.vault, p)).error || '', want, `list_dir: ${p}`);
  if (process.platform === 'darwin') assert.ok(folds, 'this Mac folds the spelling, so the refusal above is the guard, not a missing folder');
});

test('S4-d: a symlink put in the path after the check is refused at the open', async () => {
  const real = fs.realpathSync.native(V.vault);
  fs.writeFileSync(path.join(path.dirname(real), 'swap.md'), 'outside the vault');
  fs.mkdirSync(path.join(real, 'Swap'));
  fs.writeFileSync(path.join(real, 'Swap', 'swap.md'), 'inside');
  const open = fsp.open;
  const swapThenOpen = (make) => {
    fsp.open = (...a) => {
      fsp.open = open;
      make();
      return open(...a);
    };
  };
  try {
    swapThenOpen(() => {
      fs.unlinkSync(path.join(real, 'Swap', 'swap.md'));
      fs.symlinkSync(path.join(path.dirname(real), 'swap.md'), path.join(real, 'Swap', 'swap.md'));
    });
    assert.deepEqual(await readFile(V.vault, 'Swap/swap.md'), { error: 'not found' }, 'the file swapped');
    fs.unlinkSync(path.join(real, 'Swap', 'swap.md'));
    fs.writeFileSync(path.join(real, 'Swap', 'swap.md'), 'inside');
    if (process.platform !== 'darwin') return; // the whole-path flag is macOS's
    swapThenOpen(() => {
      fs.renameSync(path.join(real, 'Swap'), path.join(real, 'Swap-was'));
      fs.symlinkSync(path.dirname(real), path.join(real, 'Swap'));
    });
    assert.deepEqual(await readFile(V.vault, 'Swap/swap.md'), { error: 'not found' }, 'a folder on the way swapped');
  } finally {
    fsp.open = open;
  }
});
