// Island state: one entry per app, the top-band island shows the winner by priority, latest wins on ties.
// Priority (S5): Needs you › Listening › Working › Done › Admin › Rest.
import type { ApprovalRequest } from "@mini/types";

export type IslandKind = "needs" | "listening" | "working" | "done" | "admin" | "rest";
export const ISLAND_PRIORITY: Record<IslandKind, number> = { needs: 5, listening: 4, working: 3, done: 2, admin: 1, rest: 0 };
export const ISLAND_LABEL: Record<IslandKind, string> = { needs: "Needs you", listening: "Listening", working: "Working", done: "Done", admin: "Admin", rest: "Idle" };
/** "Done" is a moment, not a place: it fades after this long. */
export const DONE_TTL_MS = 10_000;

export interface IslandEntry {
  appId: string;
  kind: IslandKind;
  text: string;
  /** 0..1 */
  progress?: number;
  at: number;
  /** Optional "n of m" label. */
  label?: string;
  requestId?: string;
}

const ALIASES: Record<string, IslandKind> = {
  needs: "needs", needs_you: "needs", "needs-you": "needs", needsyou: "needs", attention: "needs", approval: "needs", waiting: "needs",
  listening: "listening", listen: "listening", voice: "listening",
  working: "working", running: "working", busy: "working", active: "working", progress: "working",
  done: "done", complete: "done", completed: "done", success: "done", ok: "done",
  admin: "admin",
  rest: "rest", idle: "rest", clear: "rest", none: "rest", "": "rest",
};

export function normalizeIslandState(s: unknown): IslandKind {
  const k = String(s ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  return ALIASES[k] ?? "working";
}

/** progress may be a fraction (0..1), a percent (>1) or `{done,total}`. */
export function progressOf(p: unknown): { frac: number; label?: string } | undefined {
  if (typeof p === "number" && Number.isFinite(p)) return { frac: Math.max(0, Math.min(1, p > 1 ? p / 100 : p)) };
  if (p && typeof p === "object") {
    const { done, total } = p as { done?: unknown; total?: unknown };
    if (typeof done === "number" && typeof total === "number" && total > 0) return { frac: Math.max(0, Math.min(1, done / total)), label: `${done} of ${total}` };
  }
  return undefined;
}

export type IslandMap = Record<string, IslandEntry>;

/** Apply an `island` event/message. A "rest" state removes the app's entry. */
export function applyIsland(map: IslandMap, ev: { appId: string; state?: unknown; text?: unknown; progress?: unknown }, at = Date.now()): IslandMap {
  const kind = normalizeIslandState(ev.state);
  if (kind === "rest") {
    if (!(ev.appId in map)) return map;
    const { [ev.appId]: _gone, ...rest } = map;
    return rest;
  }
  const pr = progressOf(ev.progress);
  return { ...map, [ev.appId]: { appId: ev.appId, kind, text: String(ev.text ?? "").slice(0, 160), progress: pr?.frac, label: pr?.label, at } };
}

export function pruneIsland(map: IslandMap, keepApp: (id: string) => boolean): IslandMap {
  const keys = Object.keys(map);
  const kept = keys.filter((k) => keepApp(k));
  if (kept.length === keys.length) return map;
  return Object.fromEntries(kept.map((k) => [k, map[k]!]));
}

/** Expired "done" entries are dropped. */
export function sweepIsland(map: IslandMap, now = Date.now(), ttl = DONE_TTL_MS): IslandMap {
  const dead = Object.values(map).filter((e) => e.kind === "done" && now - e.at > ttl).map((e) => e.appId);
  if (!dead.length) return map;
  const next = { ...map };
  for (const k of dead) delete next[k];
  return next;
}

/** Pending requests become one synthetic "Needs you" entry (one request: its summary; several: a count). */
export function requestEntry(reqs: Pick<ApprovalRequest, "id" | "summary" | "createdAt">[], dismissed: ReadonlySet<string> = new Set()): IslandEntry | null {
  const live = reqs.filter((r) => !dismissed.has(r.id));
  if (!live.length) return null;
  const latest = live.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
  return {
    appId: "core.requests",
    kind: "needs",
    text: live.length === 1 ? latest.summary : `${live.length} requests need you`,
    at: latest.createdAt,
    requestId: live.length === 1 ? latest.id : undefined,
  };
}

/** The entry the island shows: highest priority, then most recent. Expired "done" entries do not count. */
export function pickIsland(entries: IslandEntry[], now = Date.now()): IslandEntry | null {
  let best: IslandEntry | null = null;
  for (const e of entries) {
    if (e.kind === "rest") continue;
    if (e.kind === "done" && now - e.at > DONE_TTL_MS) continue;
    if (!best || ISLAND_PRIORITY[e.kind] > ISLAND_PRIORITY[best.kind] || (ISLAND_PRIORITY[e.kind] === ISLAND_PRIORITY[best.kind] && e.at > best.at)) best = e;
  }
  return best;
}

export function sortEntries(entries: IslandEntry[]): IslandEntry[] {
  return [...entries].sort((a, b) => ISLAND_PRIORITY[b.kind] - ISLAND_PRIORITY[a.kind] || b.at - a.at);
}
