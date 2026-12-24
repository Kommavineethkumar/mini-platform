// The definitions of a whole folder, kept in memory: read once when first needed, nearest files first, a little at a time so
// typing is never held up, and only within its limits. What was not read is said (`note`). Files are read again when they
// change; a folder is listed again (never read whole again) when the last look is old. Everything it touches is passed in.
import { type Def, type Family, distance, familyOf, isTestPath, isVendorPath } from "./model";
import { defsIn, isMade } from "./scan";

export const MAX_FILES = 15_000;
export const MAX_BYTES = 200 * 1024 * 1024;
export const MAX_FILE_BYTES = 512 * 1024;
/** Reading stops here, however much is left. */
export const MAX_MS = 45_000;
export const MAX_LISTED = 60_000;
const MAX_DEPTH = 16;
/** How far it is is said this often. */
const TELL_MS = 200;
/** Files asked for at once, and how long the page may be kept from drawing by one stretch of work. */
const AT_ONCE = 24, SLICE_MS = 8;
/** A look at the folder older than this is taken again (sizes and times only) when a name is asked for. */
export const FRESH_MS = 20_000;

const SLOW_LOOK_MS = 300;

export interface Entry { name: string; kind: string; size: number; mtime: number }
export interface IndexDeps {
  list(dir: string): Promise<Entry[]>;
  read(path: string): Promise<string>;
  skipDir(name: string): boolean;
  /** The text of an open file, unsaved edits included. */
  open?(path: string): string | undefined;
  now(): number;
  /** Lets the page draw and the person type before going on. */
  rest(): Promise<void>;
}

export interface Hit extends Def { path: string }
interface Scanned { defs: Def[]; words: Words }
interface FileEntry { path: string; size: number; mtime: number; family: Family | null; scanned?: Scanned; /** Too big, packed or not text: left out on purpose. */ skipped?: boolean }
export interface Progress { state: "idle" | "listing" | "reading" | "ready" | "failed"; done: number; total: number; /** What was left out, in words, or null. */ note: string | null; error?: unknown }

// ---------------------------------------------------------------- which words a file has

/** A small record of a file's words that can say "certainly not in here" (a Bloom filter), so a use is looked for in few files. */
export type Words = Uint32Array;
const SCRATCH_BITS = 1 << 16, scratch = new Uint32Array(SCRATCH_BITS >> 5);
const IN_WORD = Uint8Array.from({ length: 128 }, (_, c) => ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36 ? 1 : 0));
const mixed = (h: number): number => { h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); return (h ^ (h >>> 15)) >>> 0; };
function hashOf(s: string): number { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return mixed(h); }

export function wordsOf(text: string): Words {
  scratch.fill(0);
  let bits = 0, h = 0x811c9dc5, run = 0;
  for (let i = 0, end = text.length; i <= end; i++) {
    const c = i < end ? text.charCodeAt(i) : 32;
    if (c > 127 || IN_WORD[c]) { h = Math.imul(h ^ c, 0x01000193); run++; continue; }
    if (!run) continue;
    if (run > 1) {
      const x = mixed(h);
      for (let k = 0, b = x & 0xffff; k < 2; k++, b = x >>> 16) { const at = b >>> 5, m = 1 << (b & 31), v = scratch[at] ?? 0; if (!(v & m)) { scratch[at] = v | m; bits++; } }
    }
    h = 0x811c9dc5; run = 0;
  }
  // As small as keeps about one bit in eight set.
  let size = SCRATCH_BITS;
  while (size > 256 && size / 2 >= bits * 8) size /= 2;
  const out = new Uint32Array(size >> 5);
  for (let i = 0; i < scratch.length; i++) { const at = i & (out.length - 1); out[at] = (out[at] ?? 0) | (scratch[i] ?? 0); }
  return out;
}
export function mayHave(words: Words, name: string): boolean {
  const mask = words.length * 32 - 1;
  for (const part of name.match(/[\w$\u0080-\uffff]{2,}/g) ?? []) {
    const h = hashOf(part);
    for (const b of [h & mask & 0xffff, (h >>> 16) & mask]) if (!((words[b >>> 5] ?? 0) & (1 << (b & 31)))) return false;
  }
  return true;
}

// ---------------------------------------------------------------- the index

/** A name taken out of a text keeps that whole text in memory with it; this one stands alone. */
const alone = (() => { const kept = new Map<string, string>(); return { of: (s: string): string => { const k = kept.get(s); if (k !== undefined) return k; const own = JSON.parse(JSON.stringify(s)) as string; kept.set(own, own); return own; }, clear: () => kept.clear() }; })();

export function scanText(path: string, text: string): Scanned {
  return { words: wordsOf(text), defs: defsIn(path, text).map((d) => ({ ...d, name: alone.of(d.name), ...(d.owner ? { owner: alone.of(d.owner) } : {}) })) };
}

export class NameIndex {
  private files = new Map<string, FileEntry>();
  private byName = new Map<string, Set<string>>();
  private progress: Progress = { state: "idle", done: 0, total: 0, note: null };
  private fns = new Set<(p: Progress) => void>();
  private listed: Promise<void> | null = null;
  private built: Promise<void> | null = null;
  private lookedAt = 0;
  private closed = false;
  /** Changed since it was read: read again before it is trusted. */
  private dirty = new Set<string>();

  constructor(private deps: IndexDeps, private limits: { files?: number; bytes?: number; ms?: number } = {}) {}

  now(): Progress { return this.progress; }
  subscribe(fn: (p: Progress) => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  private tell(next: Partial<Progress>): void { if (this.closed) return; this.progress = { ...this.progress, ...next }; for (const fn of [...this.fns]) fn(this.progress); }

  /** Of a folder that was left, or no longer wanted: nothing goes on, and what is kept is let go. */
  close(): void { this.closed = true; this.files.clear(); this.byName.clear(); this.fns.clear(); alone.clear(); }

  // -------------------------------------------------------------- the list of files

  /** Every file of the folder, once: enough to follow an import, long before the files themselves are read. */
  list(): Promise<void> { this.listed ??= this.look().catch((e: unknown) => { this.listed = null; throw e; }); return this.listed; }

  private async look(): Promise<void> {
    const from = this.deps.now();
    if (this.progress.state === "idle" || this.progress.state === "failed") this.tell({ state: "listing", error: undefined });
    const found = new Map<string, FileEntry>();
    let queue: [string, number][] = [["", 0]], cut = false;
    const one = async ([dir, depth]: [string, number]): Promise<void> => {
      let entries: Entry[];
      try { entries = await this.deps.list(dir); } catch (e) { if (!dir) throw e; return; }
      for (const e of entries) {
        const path = dir ? `${dir}/${e.name}` : e.name;
        if (e.kind === "dir") { if (this.deps.skipDir(e.name)) continue; if (depth < MAX_DEPTH) queue.push([path, depth + 1]); else cut = true; }
        else if (e.kind === "file") { if (found.size >= MAX_LISTED) { cut = true; continue; } found.set(path, { path, size: e.size, mtime: e.mtime, family: familyOf(path) }); }
      }
    };
    while (queue.length && !this.closed) { const batch = queue.slice(0, AT_ONCE); queue = queue.slice(AT_ONCE); await Promise.all(batch.map(one)); if (found.size >= MAX_LISTED) { cut = true; break; } }
    if (this.closed) return;
    for (const [path, was] of this.files) {
      const e = found.get(path);
      if (!e) { if (!cut) this.forget(path); else found.set(path, was); }
      else if (e.mtime === was.mtime && e.size === was.size) { found.set(path, was); }
      else { e.scanned = was.scanned; if (was.scanned || was.skipped) this.dirty.add(path); }
    }
    this.files = found;
    this.lookedAt = this.deps.now();
    this.lookCost = this.lookedAt - from;
    if (cut) this.cut = true;
  }
  private cut = false;

  /** The file is in the folder, as last listed. Before that nothing is known: null. */
  has(path: string): boolean | null { return this.lookedAt ? this.files.has(path) : null; }
  paths(): string[] { return [...this.files.keys()]; }

  // -------------------------------------------------------------- reading

  private forget(path: string): void {
    const e = this.files.get(path);
    if (e?.scanned) for (const d of e.scanned.defs) { const at = this.byName.get(d.name); at?.delete(path); if (at && !at.size) this.byName.delete(d.name); }
    this.files.delete(path);
    this.dirty.delete(path);
  }
  private keep(path: string, scanned: Scanned | null): void {
    const e = this.files.get(path);
    if (!e) return;
    if (e.scanned) for (const d of e.scanned.defs) this.byName.get(d.name)?.delete(path);
    e.scanned = scanned ?? undefined;
    e.skipped = !scanned;
    this.dirty.delete(path);
    if (scanned) for (const d of scanned.defs) { const at = this.byName.get(d.name); if (at) at.add(path); else this.byName.set(d.name, new Set([path])); }
  }

  /** What is in the file now, said by whoever has just read or saved it. A file never listed is taken in too. */
  put(path: string, text: string): void {
    if (this.closed || !familyOf(path) || !this.lookedAt) return;
    if (!this.files.has(path)) this.files.set(path, { path, size: text.length, mtime: 0, family: familyOf(path) });
    this.keep(path, isMade(path, text) || text.length > MAX_FILE_BYTES ? null : scanText(path, text));
  }
  /** The file changed on disk, or may have. */
  touch(path: string): void { if (this.files.get(path)?.scanned || this.files.get(path)?.skipped) this.dirty.add(path); }
  /** Something was added or taken away: the folder is listed again before the next answer. */
  stale(): void { this.lookedAt = Math.min(this.lookedAt, 1); }

  private async readOne(e: FileEntry): Promise<void> {
    if (e.size > MAX_FILE_BYTES) { e.skipped = true; this.keep(e.path, null); return; }
    let text: string | null;
    try { text = this.deps.open?.(e.path) ?? await this.deps.read(e.path); } catch { text = null; }
    if (this.closed || !this.files.has(e.path)) return;
    this.keep(e.path, text === null || text.includes("\0") || isMade(e.path, text) ? null : scanText(e.path, text));
  }

  /** Read what has not been read yet, nearest to `near` first. Asked for twice, it is one job. */
  build(near = ""): Promise<void> {
    this.built ??= this.run(near).catch((e: unknown) => { this.built = null; this.tell({ state: "failed", error: e }); throw e; });
    return this.built;
  }
  private async run(near: string): Promise<void> {
    await this.list();
    const maxFiles = this.limits.files ?? MAX_FILES, maxBytes = this.limits.bytes ?? MAX_BYTES, maxMs = this.limits.ms ?? MAX_MS;
    const from = this.deps.now(), family = familyOf(near);
    const all = [...this.files.values()].filter((e) => e.family && !e.scanned && !e.skipped);
    // The kind of file being read and what lies near it first; tests, bundled copies and prose last.
    const far = new Map(all.map((e) => [e, distance(near, e.path) + (e.family === family ? 0 : e.family === "md" ? 60 : 20) + (isTestPath(e.path) ? 40 : 0) + (isVendorPath(e.path) ? 30 : 0)]));
    all.sort((a, b) => (far.get(a) ?? 0) - (far.get(b) ?? 0));
    let bytes = 0, end = 0;
    for (; end < all.length && end < maxFiles; end++) { const size = all[end]?.size ?? 0; if (size > MAX_FILE_BYTES) continue; if (bytes + size > maxBytes) break; bytes += size; }
    const total = end;
    let next = 0, done = 0, slice = performance.now(), told = slice, late = false, resting: Promise<void> | null = null;
    this.tell({ state: "reading", done: 0, total });
    const hand = async (): Promise<void> => {
      while (next < end && !this.closed) {
        if (this.deps.now() - from > maxMs) { late = true; return; }
        const e = all[next++];
        if (!e) return;
        if (!e.scanned) await this.readOne(e);
        done++;
        if (performance.now() - slice > SLICE_MS) { resting ??= this.deps.rest().then(() => { slice = performance.now(); resting = null; }); if (slice - told > TELL_MS) { told = slice; this.tell({ done }); } await resting; }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, hand));
    if (this.closed) return;
    const left = late || end < all.length || this.cut;
    this.tell({ state: "ready", done, total, note: left ? `Only the first ${done.toLocaleString()} files were read.` : null });
  }

  /**
   * Before an answer is given: files that changed are read again, and a folder last listed a while ago is listed again.
   * `enough`: there is an answer already, so in a very large folder that look goes on behind it.
   */
  async fresh(enough = false): Promise<void> {
    if (this.closed) return;
    await this.list();
    if (this.deps.now() - this.lookedAt > FRESH_MS) {
      this.looking ??= this.look().catch(() => {}).finally(() => { this.looking = null; });
      if (!enough || this.lookCost < SLOW_LOOK_MS) await this.looking;
    }
    await this.settle();
  }
  private lookCost = 0;
  private looking: Promise<void> | null = null;
  private async settle(): Promise<void> {
    if (this.closed) return;
    const extra = this.progress.state === "ready" && !this.progress.note ? [...this.files.values()].filter((e) => e.family && !e.scanned && !e.skipped) : [];
    const todo = [...new Set([...[...this.dirty].flatMap((p) => this.files.get(p) ?? []), ...extra])].slice(0, 2_000);
    for (let i = 0; i < todo.length && !this.closed; i += AT_ONCE) { await Promise.all(todo.slice(i, i + AT_ONCE).map((e) => this.readOne(e))); await this.deps.rest(); }
  }

  // -------------------------------------------------------------- asking

  /** The definitions of `name` found so far, in files that can refer to each other. */
  of(name: string, family?: Family): Hit[] {
    const out: Hit[] = [];
    for (const path of this.byName.get(name) ?? []) { const e = this.files.get(path); if (e?.scanned && (!family || e.family === family)) for (const d of e.scanned.defs) if (d.name === name) out.push({ ...d, path }); }
    return out;
  }
  /** The files that may hold `name`. */
  holding(name: string, family: Family): string[] {
    const out: string[] = [];
    for (const e of this.files.values()) if (e.family === family && e.scanned && mayHave(e.scanned.words, name)) out.push(e.path);
    return out;
  }
  /** Every name there is, once. */
  names(): IterableIterator<string> { return this.byName.keys(); }
  size(): { files: number; names: number } { let files = 0, names = 0; for (const e of this.files.values()) if (e.scanned) { files++; names += e.scanned.defs.length; } return { files, names }; }
}
