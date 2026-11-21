// Open-tabs memory per workspace (pure: storage is passed in, so it is tested without a DOM).
//
// Which files were open, which one was in front and where its cursor was, kept in the webview's localStorage next to the
// drafts (drafts.ts) and keyed by workspace the same way. Only files from the workspace folder are remembered: a draft tab
// (text handed over from another app) has no file to reopen, and its text is not kept here. Reopening goes through the
// normal open path, so a file deleted since is simply skipped, and a newer unsaved draft still comes back as a draft.

import type { DraftKV } from "./drafts";

export interface OpenSession { paths: string[]; active: string | null; /** 1-based cursor of the active file. */ line?: number; column?: number }

export const SESSION_PREFIX = "mini.editor.open.v1:";
/** More tabs than this are not remembered (the oldest are dropped): reopening reads each file. */
export const MAX_SESSION_TABS = 30;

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

export class SessionStore {
  constructor(private kv: DraftKV | null) {}

  save(workspace: string, s: OpenSession | null): void {
    if (!this.kv) return;
    const key = sessionKey(workspace);
    try { if (s) this.kv.setItem(key, JSON.stringify(s)); else this.kv.removeItem(key); } catch { /* storage refused: not remembered */ }
  }

  load(workspace: string): OpenSession | null {
    if (!this.kv) return null;
    try { return readSession(JSON.parse(this.kv.getItem(sessionKey(workspace)) ?? "null")); } catch { return null; }
  }
}
