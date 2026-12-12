// Open-tabs memory per workspace (storage is passed in, so it is tested without a DOM or a host).
//
// Which files were open, which one was in front and where its cursor was, kept in the host key-value store (storage.kv),
// which is already scoped to app + workspace; the key repeats the workspace so a value is self-describing. Every call passes
// the workspace as expectedWorkspace, so a write that lands after a switch is refused rather than stored in the wrong
// workspace. Writes are debounced and coalesced (latest state per workspace). An entry an earlier version kept in
// localStorage is moved to kv on first read. Only files from the workspace folder are remembered: a draft tab (text handed
// over from another app) has no file to reopen, and its text is not kept here. Reopening goes through the normal open path,
// so a file deleted since is simply skipped, and a newer unsaved draft still comes back as a draft.

import type { DraftKV } from "./drafts";

/** The slice of the sdk's `mini.kv` used here. */
export interface SessionKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
}

export interface OpenSession { paths: string[]; active: string | null; /** 1-based cursor of the active file. */ line?: number; column?: number }

export const SESSION_PREFIX = "mini.editor.open.v1:";
/** More tabs than this are not remembered (the oldest are dropped): reopening reads each file. */
export const MAX_SESSION_TABS = 30;
/** A write waits this long for further changes, so a cursor move per keystroke is one host call, not many. */
export const SESSION_WRITE_DELAY_MS = 500;

export const sessionKey = (workspace: string): string => `${SESSION_PREFIX}${encodeURIComponent(workspace)}`;

const isFilePath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && !p.startsWith("draft:");
const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : undefined);

/** What to keep for these tabs, or null when nothing worth remembering is open. */
export function toSession(paths: string[], active: string | null, cursor?: { line: number; column: number }): OpenSession | null {
  const kept = [...new Set(paths.filter(isFilePath))].slice(-MAX_SESSION_TABS);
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

export class SessionStore {
  private pending = new Map<string, OpenSession | null>();
  private writes = new Map<string, Promise<void>>();
  private failed = new Set<string>();
  private reads = new Map<string, Set<SessionRead>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private delay: number;
  private log: (msg: string, err: unknown) => void;

  /** `legacy` is the localStorage the first version used: read once for migration, then emptied. */
  constructor(private kv: SessionKv | null, private legacy: DraftKV | null = null, opts: SessionStoreOptions = {}) {
    this.delay = opts.delayMs ?? SESSION_WRITE_DELAY_MS;
    this.log = opts.log ?? ((msg, err) => console.warn(`[editor] ${msg}`, err));
  }

  /** Remember `s` for `workspace` (null forgets). Replaces any write still waiting for that workspace; sent after the delay. */
  save(workspace: string, s: OpenSession | null): void {
    if (!this.kv) return;
    // A get can answer after this state has already been written and left both write queues.
    for (const read of this.reads.get(workspace) ?? []) read.latest = s;
    this.pending.set(workspace, s);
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
    for (const [ws, s] of batch) {
      const key = sessionKey(ws);
      // An explicit empty state also supersedes the old fallback. Remove only the legacy entry it saw.
      const legacy = s ? null : this.readLegacy(key);
      this.queueWrite(ws, async () => {
        await (s ? kv.set(key, s, ws) : kv.delete(key, ws));
        if (legacy !== null && this.readLegacy(key) === legacy) this.dropLegacy(key);
      }, `could not save the open tabs of ${ws}`);
    }
  }

  async confirmed(workspace: string, required: readonly string[] = []): Promise<boolean> {
    this.flush();
    while (this.writes.has(workspace)) await this.writes.get(workspace);
    if (!this.kv || this.failed.has(workspace) || this.pending.has(workspace)) return false;
    // A different pane can replace the workspace tab list. A draft that cannot be
    // found on reopen is insufficient evidence for discarding the dirty view.
    if (!required.length) return true;
    try {
      const session = readSession(await this.kv.get(sessionKey(workspace), workspace));
      return !!session && required.every(path => session.paths.includes(path));
    } catch { return false; }
  }

  /** Writes for one workspace land in sequence, including an older session's migration. */
  private queueWrite(ws: string, run: () => Promise<void>, message: string): Promise<void> {
    // With nothing in flight, issue the write synchronously so a closing view reaches the host.
    const prev = this.writes.get(ws);
    const next: Promise<void> = (prev ? prev.then(run) : (async () => run())())
      .then(() => { this.failed.delete(ws); }, (e) => { this.failed.add(ws); this.log(message, e); })
      .finally(() => { if (this.writes.get(ws) === next) this.writes.delete(ws); });
    this.writes.set(ws, next);
    return next;
  }

  /**
   * What was remembered for `workspace`. A kv failure or refusal logs and returns null (nothing restored, the old entry is
   * left alone). With nothing in kv, an old localStorage entry is used, written to kv, then deleted; with a value in kv the
   * old entry is just deleted.
   */
  async load(workspace: string, reopen = true): Promise<OpenSession | null> {
    const kv = this.kv;
    if (!kv || !reopen) return null;
    const active = this.reads.get(workspace) ?? new Set<SessionRead>();
    const read: SessionRead = {};
    active.add(read);
    this.reads.set(workspace, active);
    try {
      return await this.loadReading(kv, workspace, read);
    } finally {
      active.delete(read);
      if (!active.size) this.reads.delete(workspace);
    }
  }

  private async loadReading(kv: SessionKv, workspace: string, read: SessionRead): Promise<OpenSession | null> {
    const key = sessionKey(workspace);
    await this.writes.get(workspace); // never read behind our own in-flight write
    if (read.latest !== undefined) return read.latest;
    if (this.pending.has(workspace)) return this.pending.get(workspace) ?? null; // newer than anything stored
    let stored: unknown;
    try { stored = await kv.get(key, workspace); } catch (e) { this.log(`could not read the open tabs of ${workspace}`, e); return read.latest ?? null; }
    if (read.latest !== undefined) return read.latest; // even a completed save must beat the old read
    if (stored !== undefined && stored !== null) { this.dropLegacy(key); return readSession(stored); }
    const raw = this.readLegacy(key);
    if (raw === null) return null;
    let old: OpenSession | null = null;
    try { old = readSession(JSON.parse(raw)); } catch { /* malformed: dropped below */ }
    if (!old) { this.dropLegacy(key); return null; }
    await this.queueWrite(workspace, async () => {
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
