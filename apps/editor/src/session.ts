// Open-tabs memory per workspace (storage is passed in, so it is tested without a DOM or a host).
//
// Which files were open, which one was in front and where its cursor was, kept in the host key-value store (storage.kv),
// which is already scoped to app + workspace; the key repeats the workspace so a value is self-describing. Every call passes
// the workspace as expectedWorkspace, so a write that lands after a switch is refused rather than stored in the wrong
// workspace. Writes are debounced and coalesced (latest state per workspace). An entry an earlier version kept in
// localStorage is moved to kv on first read. Only files from the workspace folder are remembered: a draft tab (text handed
// over from another app) has no file to reopen, and its text is not kept here. Reopening goes through the normal open path,
// so a file deleted since is simply skipped, and a newer unsaved draft still comes back as a draft.
// A list that could not be read is not one that is empty: `failure` says so, and nothing open is not written over it.
//
// A project's files kept together (Labs, ./desk) have an entry of their own beside the workspace's: `desk` is the project's id,
// and null, the files open outside any project, is the workspace's entry as it always was. An empty desk is kept as empty, so a
// project whose files were all closed is told from one never opened here.

import type { DraftKV } from "./drafts";

/** The slice of the sdk's `mini.kv` used here. */
export interface SessionKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
}

export interface OpenSession { paths: string[]; active: string | null; /** 1-based cursor of the active file. */ line?: number; column?: number }

export const SESSION_PREFIX = "mini.editor.open.v1:";
/** More tabs than this are not remembered (the oldest are dropped, never the one in front): reopening reads each file. */
export const MAX_SESSION_TABS = 30;
/** A write waits this long for further changes, so a cursor move per keystroke is one host call, not many. */
export const SESSION_WRITE_DELAY_MS = 500;

/** Both parts are encoded, so the colon between them is in neither. */
export const sessionKey = (workspace: string, desk: string | null = null): string => `${SESSION_PREFIX}${encodeURIComponent(workspace)}${desk === null ? "" : `:${encodeURIComponent(desk)}`}`;
const nothingOpen = (): OpenSession => ({ paths: [], active: null });

const isFilePath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && !p.startsWith("draft:");
const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : undefined);

/** What to keep for these tabs, or null when nothing worth remembering is open. */
export function toSession(paths: string[], active: string | null, cursor?: { line: number; column: number }): OpenSession | null {
  const files = [...new Set(paths.filter(isFilePath))], last = files.slice(-MAX_SESSION_TABS);
  // The file in front is the one the person is in: it stays, wherever its tab stands in the row, and the oldest of the others goes for it.
  const kept = active && files.includes(active) && !last.includes(active) ? [active, ...last.slice(1)] : last;
  if (!kept.length) return null;
  const front = active && kept.includes(active) ? active : null;
  return front && cursor ? { paths: kept, active: front, line: whole(cursor.line), column: whole(cursor.column) } : { paths: kept, active: front };
}

/** A stored value read back defensively: anything malformed is dropped rather than half-restored. */
export function readSession(raw: unknown): OpenSession | null {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  if (!Array.isArray(v.paths)) return null;
  const s = toSession(v.paths.filter(isFilePath), isFilePath(v.active) ? v.active : null,
    whole(v.line) ? { line: whole(v.line)!, column: whole(v.column) ?? 1 } : undefined);
  return s;
}

type SessionRead = { latest?: OpenSession | null };

export interface SessionStoreOptions { delayMs?: number; log?: (msg: string, err: unknown) => void }

/** Everything here is held by the key of the entry (`sessionKey`), so two desks of a workspace never wait or fail for each other. */
export class SessionStore {
  private pending = new Map<string, { workspace: string; desk: string | null; s: OpenSession | null }>();
  private writes = new Map<string, Promise<void>>();
  private failed = new Set<string>();
  private reads = new Map<string, Set<SessionRead>>();
  /** Entries whose last read failed, and why: what they hold is not known, so an empty strip is no reason to forget it. */
  private unread = new Map<string, unknown>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delay: number;
  private log: (msg: string, err: unknown) => void;

  /** `legacy` is the localStorage the first version used: read once for migration, then emptied. */
  constructor(private kv: SessionKv | null, private legacy: DraftKV | null = null, opts: SessionStoreOptions = {}) {
    this.delay = opts.delayMs ?? SESSION_WRITE_DELAY_MS;
    this.log = opts.log ?? ((msg, err) => console.warn(`[editor] ${msg}`, err));
  }

  /** Remember `s` for `workspace` (null forgets). Replaces any write still waiting for that entry; sent after the delay. */
  save(workspace: string, open: OpenSession | null, desk: string | null = null): void {
    if (!this.kv) return;
    const key = sessionKey(workspace, desk), s = open ?? (desk === null ? null : nothingOpen());
    if (open) this.unread.delete(key); else if (this.unread.has(key)) return;
    // A get can answer after this state has already been written and left both write queues.
    for (const read of this.reads.get(key) ?? []) read.latest = s;
    this.pending.set(key, { workspace, desk, s });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  /** Send what is waiting now (page hidden, workspace switched, view closing). Fire and forget: failures are logged. */
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const kv = this.kv;
    if (!kv || !this.pending.size) return;
    const batch = [...this.pending];
    this.pending.clear();
    for (const [key, { workspace: ws, desk, s }] of batch) {
      // An explicit empty state also supersedes the old fallback. Remove only the legacy entry it saw.
      const legacy = s || desk !== null ? null : this.readLegacy(key);
      this.queueWrite(key, async () => {
        await (s ? kv.set(key, s, ws) : kv.delete(key, ws));
        if (legacy !== null && this.readLegacy(key) === legacy) this.dropLegacy(key);
      }, `could not save the open tabs of ${ws}`);
    }
  }

  /** Why the last read of this entry failed, or undefined when it did not. */
  failure(workspace: string, desk: string | null = null): unknown { return this.unread.get(sessionKey(workspace, desk)); }

  async confirmed(workspace: string, required: readonly string[] = [], desk: string | null = null): Promise<boolean> {
    const key = sessionKey(workspace, desk);
    this.flush();
    while (this.writes.has(key)) await this.writes.get(key);
    if (!this.kv || this.failed.has(key) || this.pending.has(key)) return false;
    // A different pane can replace the workspace tab list. A draft that cannot be
    // found on reopen is insufficient evidence for discarding the dirty view.
    if (!required.length) return true;
    try {
      const session = readSession(await this.kv.get(key, workspace));
      return !!session && required.every(path => session.paths.includes(path));
    } catch { return false; }
  }

  /** Writes for one entry land in sequence, including an older session's migration. */
  private queueWrite(key: string, run: () => Promise<void>, message: string): Promise<void> {
    // With nothing in flight, issue the write synchronously so a closing view reaches the host.
    const prev = this.writes.get(key);
    const next: Promise<void> = (prev ? prev.then(run) : (async () => run())())
      .then(() => { this.failed.delete(key); }, (e) => { this.failed.add(key); this.log(message, e); })
      .finally(() => { if (this.writes.get(key) === next) this.writes.delete(key); });
    this.writes.set(key, next);
    return next;
  }

  /**
   * What was remembered for `workspace`. A kv failure or refusal logs and returns null (nothing restored, the old entry is
   * left alone). With nothing in kv, an old localStorage entry is used, written to kv, then deleted; with a value in kv the
   * old entry is just deleted. Of a project's desk, null means that nothing was ever remembered; an empty one has no paths.
   */
  async load(workspace: string, reopen = true, desk: string | null = null): Promise<OpenSession | null> {
    const kv = this.kv;
    if (!kv || !reopen) return null;
    const key = sessionKey(workspace, desk);
    const active = this.reads.get(key) ?? new Set<SessionRead>();
    const read: SessionRead = {};
    active.add(read);
    this.reads.set(key, active);
    try {
      return await this.loadReading(kv, workspace, desk, read);
    } finally {
      active.delete(read);
      if (!active.size) this.reads.delete(key);
    }
  }

  private async loadReading(kv: SessionKv, workspace: string, desk: string | null, read: SessionRead): Promise<OpenSession | null> {
    const key = sessionKey(workspace, desk);
    await this.writes.get(key); // never read behind our own in-flight write
    if (read.latest !== undefined) return read.latest;
    if (this.pending.has(key)) return this.pending.get(key)?.s ?? null; // newer than anything stored
    let stored: unknown;
    try { stored = await kv.get(key, workspace); this.unread.delete(key); } catch (e) { if (read.latest === undefined) this.unread.set(key, e ?? new Error("unread")); this.log(`could not read the open tabs of ${workspace}`, e); return read.latest ?? null; }
    if (read.latest !== undefined) return read.latest; // even a completed save must beat the old read
    if (desk !== null) return stored === undefined || stored === null ? null : readSession(stored) ?? nothingOpen();
    if (stored !== undefined && stored !== null) { this.dropLegacy(key); return readSession(stored); }
    const raw = this.readLegacy(key);
    if (raw === null) return null;
    let old: OpenSession | null = null;
    try { old = readSession(JSON.parse(raw)); } catch { /* malformed: dropped below */ }
    if (!old) { this.dropLegacy(key); return null; }
    await this.queueWrite(key, async () => {
      await kv.set(key, old, workspace);
      this.dropLegacy(key);
    }, `could not move the open tabs of ${workspace} to kv`);
    return read.latest !== undefined ? read.latest : old;
  }

  private readLegacy(key: string): string | null {
    try { return this.legacy?.getItem(key) ?? null; } catch { return null; }
  }

  private dropLegacy(key: string): void {
    try { this.legacy?.removeItem(key); } catch { /* storage refused: it stays, harmless */ }
  }
}
