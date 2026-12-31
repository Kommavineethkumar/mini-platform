// Legacy local storage and the timer shared by the host-backed draft writer.
// The Editor keeps a differing draft for comparison even when the disk version changed.

import type { SnippetAbout } from "./hostDrafts";

export interface Draft { text: string; /** When the draft was written (ms). */ at: number; /** The disk file's mtime the draft was based on (ms). */ mtime: number }

/** The part of `Storage` this needs. */
export interface DraftKV { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

export const DRAFT_PREFIX = "mini.editor.draft.v1:";
/** Larger buffers are not kept as drafts: localStorage is small (about 5 MB for the whole app). */
export const MAX_DRAFT_CHARS = 1_000_000;
export const DRAFT_DELAY_MS = 600;

export const draftKey = (workspace: string, path: string): string => `${DRAFT_PREFIX}${encodeURIComponent(workspace)}:${path}`;

/** The webview's localStorage, or null where it is not available (a sandbox without storage, a test). */
export function browserStorage(): DraftKV | null {
  try { const s = globalThis.localStorage; s.getItem(DRAFT_PREFIX); return s; } catch { return null; }
}

export class DraftStore {
  constructor(private kv: DraftKV | null, private now: () => number = Date.now) {}

  /** Returns false when the draft could not be kept (no storage, too large, quota): any older draft is removed so a stale one is never restored. */
  save(workspace: string, path: string, text: string, mtime: number): boolean {
    if (!this.kv) return false;
    const key = draftKey(workspace, path);
    if (text.length > MAX_DRAFT_CHARS) { this.remove(key); return false; }
    try { this.kv.setItem(key, JSON.stringify({ text, at: this.now(), mtime } satisfies Draft)); return true; } catch { this.remove(key); return false; }
  }

  load(workspace: string, path: string): Draft | null {
    if (!this.kv) return null;
    try {
      const d = JSON.parse(this.kv.getItem(draftKey(workspace, path)) ?? "null") as Partial<Draft> | null;
      return d && typeof d.text === "string" && typeof d.at === "number" ? { text: d.text, at: d.at, mtime: typeof d.mtime === "number" ? d.mtime : 0 } : null;
    } catch { return null; }
  }

  clear(workspace: string, path: string): void { this.remove(draftKey(workspace, path)); }

  private remove(key: string): void { try { this.kv?.removeItem(key); } catch { /* storage refused: nothing to remove */ } }
}

/** Restore only a draft that differs from the file and was written after the file last changed on disk. */
export function shouldRestore(draft: Draft | null, disk: { text: string; mtime: number }): draft is Draft {
  return !!draft && draft.text !== disk.text && draft.at > disk.mtime;
}

export interface Timers { set(fn: () => void, ms: number): unknown; clear(id: unknown): void }
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };

/** What to write for a buffer right now: its text and base mtime, or null when it is clean or closed (the draft is removed). */
export type DraftSource = () => { text: string; mtime: number; external?: boolean; base?: string; about?: SnippetAbout; crlf?: boolean } | null;

/** Checkpoint writer: one pending write per workspace + path. The workspace is fixed when the edit happens, so a write that lands after a context switch still goes to the right key. */
export class DraftSaver {
  private pending = new Map<string, { id: unknown; source: DraftSource; run(): void }>();
  constructor(private store: { save(ws: string, path: string, text: string, mtime: number, external?: boolean, base?: string, about?: SnippetAbout, crlf?: boolean): void; clear(ws: string, path: string): void }, private delay = DRAFT_DELAY_MS, private timers: Timers = realTimers) {}

  schedule(workspace: string, path: string, source: DraftSource): void {
    const key = draftKey(workspace, path);
    const prev = this.pending.get(key);
    // Continuous typing must not push the next checkpoint arbitrarily far into the future.
    if (prev) { prev.source = source; return; }
    const run = () => {
      const cur = this.pending.get(key)?.source();
      this.pending.delete(key);
      if (cur) this.store.save(workspace, path, cur.text, cur.mtime, cur.external, cur.base, cur.about, cur.crlf); else this.store.clear(workspace, path);
    };
    this.pending.set(key, { id: this.timers.set(run, this.delay), source, run });
  }

  /** Drop the pending write and the stored draft (saved, reverted, or closed without saving). */
  discard(workspace: string, path: string): void {
    const key = draftKey(workspace, path);
    const prev = this.pending.get(key);
    if (prev) { this.timers.clear(prev.id); this.pending.delete(key); }
    this.store.clear(workspace, path);
  }

  /** Write everything that is waiting now (the view is being hidden, or the workspace is changing). */
  flush(): void {
    for (const p of [...this.pending.values()]) { this.timers.clear(p.id); p.run(); }
  }
}
