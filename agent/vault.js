/**
 * The vault, read-only — the three tools the brain has and the one guard they
 * share (Brain-Service-Spec §3, A5).
 *
 * By construction: this file can read a file, run ripgrep with fixed flags and
 * list a directory. It has no write, no delete, no fetch and no shell. Every
 * failure is a short string handed back to the model as a tool error — never
 * a throw that would take the whole /ask down with it.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn as realSpawn } from 'node:child_process';

export const DEFAULT_VAULT = '/Users/mattlancourt/Library/Mobile Documents/com~apple~CloudDocs/LannyAI-Vault';
export const RG_BIN = '/opt/homebrew/bin/rg';

export const READ_CAP_BYTES = 200 * 1024;
export const LIST_CAP = 500;
export const GREP_TIMEOUT_MS = 10_000;
export const GREP_MAX_DEFAULT = 40;
/** A grep that matches every line of a big vault must not buffer it all. */
const GREP_STDOUT_CAP = 512 * 1024;

const DENY = new Set(['.git', '.obsidian', '.trash']);

/**
 * How read_file opens the path the guard approved. That path is already real,
 * so a symlink anywhere in it was put there after the check, and the open is
 * refused (S4-d). macOS has a flag for the whole path, O_NOFOLLOW_ANY, which
 * Node does not name; elsewhere only the last part is covered. O_NONBLOCK: a
 * named pipe must not hang the open.
 */
const O_NOFOLLOW_ANY = 0x20000000;
export const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (process.platform === 'darwin' ? O_NOFOLLOW_ANY : fs.constants.O_NOFOLLOW);

export function vaultRoot(env = process.env) {
  const v = typeof env.HELM_VAULT === 'string' && env.HELM_VAULT.trim() ? env.HELM_VAULT.trim() : DEFAULT_VAULT;
  return path.resolve(v);
}

/**
 * Resolve a model-supplied path against the vault and prove it stays there.
 *
 * The path is ALWAYS vault-relative — a leading "/" is stripped, not honoured,
 * so "/etc/passwd" means "<vault>/etc/passwd" (which does not exist). Then the
 * real path is taken, so a symlink inside the vault that points out of it is
 * caught by the prefix check rather than followed. Any segment on the deny
 * list, before or after resolving, is refused. The real path is the NATIVE one:
 * it spells each folder as the disk does, so a spelling macOS folds to a denied
 * folder (`.traſh`, with the old long s) is seen as that folder (H2-66).
 *
 * Returns {abs, rel} or {error}. `allowRoot` lets list_dir show the vault's
 * top level; nothing else may name the root itself.
 */
export function guardPath(vault, input, { allowRoot = false } = {}) {
  if (typeof input !== 'string') return { error: 'path must be a string' };
  if (input.includes('\0')) return { error: 'path refused' };
  const cleaned = input.replace(/^[/\\]+/, '');
  // H-04: APFS is case-insensitive, so `.Obsidian` IS `.obsidian` — every deny check compares lower-cased segments.
  if (cleaned.split(/[/\\]+/).some((s) => DENY.has(s.toLowerCase()))) return { error: 'path refused (excluded folder)' };

  let realVault;
  try {
    realVault = fs.realpathSync.native(vault);
  } catch {
    return { error: 'vault not reachable' };
  }

  const candidate = path.resolve(realVault, cleaned || '.');
  let real;
  try {
    real = fs.realpathSync.native(candidate);
  } catch {
    return { error: 'not found' };
  }

  const inside = real.startsWith(realVault + path.sep) || (allowRoot && real === realVault);
  if (!inside) return { error: 'path refused (outside the vault)' };

  const rel = real === realVault ? '' : real.slice(realVault.length + 1);
  if (rel.split(path.sep).some((s) => DENY.has(s.toLowerCase()))) return { error: 'path refused (excluded folder)' };
  return { abs: real, rel };
}

/** Bytes of `buf` that end on a whole utf-8 character, so the next read starts on one. */
function wholeChars(buf) {
  let i = buf.length - 1;
  while (i > 0 && i > buf.length - 4 && (buf[i] & 0xc0) === 0x80) i--;
  const need = buf[i] >= 0xf0 ? 4 : buf[i] >= 0xe0 ? 3 : buf[i] >= 0xc0 ? 2 : 1;
  return i + need > buf.length ? i : buf.length;
}

/**
 * read_file — utf-8 text, 200 KB a read from byte `offset` (H2-41). The last
 * line says where the read stopped and how many bytes the file has.
 */
export async function readFile(vault, p, offset = 0) {
  const g = guardPath(vault, p);
  if (g.error) return { error: g.error };
  let fh;
  try {
    fh = await fsp.open(g.abs, OPEN_FLAGS);
  } catch {
    return { error: 'not found' };
  }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { error: 'not a file' };
    if (!Number.isInteger(offset) || offset < 0) return { error: 'offset must be a whole number of bytes, 0 or more' };
    if (offset > 0 && offset >= st.size) return { error: `offset is past the end (the file has ${st.size} bytes)` };
    // The binary check is on the head of the file, wherever this read starts.
    const head = Buffer.alloc(Math.min(st.size, 8192));
    await fh.read(head, 0, head.length, 0);
    if (head.includes(0)) return { error: 'binary file — not read' };
    const n = Math.min(st.size - offset, READ_CAP_BYTES);
    const buf = Buffer.alloc(n);
    await fh.read(buf, 0, n, offset);
    const len = offset + n < st.size ? wholeChars(buf) : n;
    const stop = offset + len;
    const more = stop < st.size ? `; pass offset ${stop} to read on` : ', the end of the file';
    return { text: `${buf.toString('utf8', 0, len)}\n[read bytes ${offset} to ${stop} of ${st.size}${more}]`, rel: g.rel };
  } catch {
    return { error: 'could not read' };
  } finally {
    await fh.close();
  }
}

/**
 * The exact argv ripgrep is spawned with. Exported so a test can hold the
 * shape: fixed flags, the optional glob, the deny globs, then `--`, then the
 * pattern — a pattern beginning "-" is a pattern, never a flag.
 *
 * H-03: ripgrep gives the LATER glob precedence, so the deny globs come after
 * the model's — a glob of `**` or `*` cannot re-include them — and they are
 * `--iglob`, case-insensitive, because APFS is (H-04).
 */
export function grepArgv(vault, pattern, glob) {
  return [
    '-n', '-C', '1', '--max-count', '5', '--color', 'never',
    // H-43: one minified or single-line file could fill the whole stdout cap with one match; a line past 400
    // columns prints as a preview of its first 400, never in full.
    '--max-columns', '400', '--max-columns-preview',
    ...(glob ? ['-g', glob] : []),
    '--iglob', '!.git', '--iglob', '!.obsidian', '--iglob', '!.trash',
    '--', pattern, vault,
  ];
}

/**
 * grep_vault — ripgrep over the vault. argv array, no shell, 10 s, at most
 * `max` matching lines (context lines ride free), paths made vault-relative.
 */
export function grepVault(vault, { pattern, glob, max } = {}, { spawn = realSpawn, rgBin = RG_BIN } = {}) {
  if (typeof pattern !== 'string' || !pattern.length) return Promise.resolve({ error: 'pattern must be a non-empty string' });
  if (glob !== undefined && glob !== null && typeof glob !== 'string') return Promise.resolve({ error: 'glob must be a string' });
  const cap = Math.max(1, Math.min(Number.isFinite(Number(max)) ? Math.floor(Number(max)) : GREP_MAX_DEFAULT, 200));

  let realVault;
  try {
    realVault = fs.realpathSync.native(vault);
  } catch {
    return Promise.resolve({ error: 'vault not reachable' });
  }

  return new Promise((resolve) => {
    let out = '';
    let errText = '';
    let done = false;
    let child;
    let timer = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    try {
      child = spawn(rgBin, grepArgv(realVault, pattern, glob || undefined), { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      return finish({ error: 'ripgrep unavailable' });
    }
    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish({ error: 'grep timed out after 10 s' });
    }, GREP_TIMEOUT_MS);

    child.stdout?.on('data', (d) => {
      if (out.length < GREP_STDOUT_CAP) out += d.toString('utf8');
      else try { child.kill('SIGKILL'); } catch { /* gone */ }
    });
    child.stderr?.on('data', (d) => {
      if (errText.length < 4096) errText += d.toString('utf8');
    });
    child.on('error', () => finish({ error: 'ripgrep unavailable' }));
    child.on('close', (code) => {
      if (code === 1 && !out) return finish({ text: 'no matches', matches: 0 });
      if (code !== 0 && code !== null && !out) return finish({ error: `grep failed: ${errText.trim().split('\n')[0] || `exit ${code}`}` });
      finish(shapeGrep(out, realVault, cap));
    });
  });
}

/** Strip the vault prefix and stop after `cap` match lines. */
export function shapeGrep(raw, realVault, cap) {
  const prefix = realVault + path.sep;
  const lines = [];
  let matches = 0;
  let clipped = false;
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const rel = line.startsWith(prefix) ? line.slice(prefix.length) : line;
    // ripgrep marks a match `path:N:` and a context line `path-N-`. Vault
    // names are full of dates ("2026-10-04 - …md"), so anchor on the file
    // extension first and only fall back to the leftmost marker.
    const m = rel.match(/^.*?\.[A-Za-z0-9]{1,8}([:-])\d+\1/) || rel.match(/([:-])\d+\1/);
    const isMatch = !!m && m[1] === ':';
    if (isMatch) {
      if (matches >= cap) {
        clipped = true;
        break;
      }
      matches++;
    }
    lines.push(rel);
  }
  if (clipped) lines.push(`[stopped at ${cap} matches]`);
  return { text: lines.join('\n') || 'no matches', matches };
}

/** list_dir — names, sizes, mtimes; 500 entries; the deny list hidden. */
export async function listDir(vault, p) {
  const g = guardPath(vault, p || '', { allowRoot: true });
  if (g.error) return { error: g.error };
  let entries;
  try {
    entries = await fsp.readdir(g.abs, { withFileTypes: true });
  } catch {
    return { error: 'not a directory' };
  }
  const visible = entries.filter((e) => !DENY.has(e.name.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const rows = [];
  for (const e of visible.slice(0, LIST_CAP)) {
    let size = null;
    let mtime = null;
    try {
      const st = await fsp.lstat(path.join(g.abs, e.name));
      size = e.isDirectory() ? null : st.size;
      mtime = st.mtime.toISOString();
    } catch {
      /* vanished mid-listing (iCloud) — list it bare */
    }
    rows.push({ name: e.isDirectory() ? `${e.name}/` : e.name, size, mtime });
  }
  const more = visible.length > LIST_CAP ? `\n[${visible.length - LIST_CAP} more entries not shown]` : '';
  return { text: JSON.stringify({ dir: g.rel || '.', entries: rows }) + more, rel: g.rel };
}
