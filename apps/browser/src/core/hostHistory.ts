// The host's history API (`GET/POST/DELETE /api/v1/history`, data-protection.md DP12) as the Browser uses it: the host keeps
// each visit with `actor: {kind: "person" | "agent", run?, runName?}`, sealed on disk. The Browser mirrors every visit it
// records there (private tabs never) and shows the host's list, with an agent marker and the run's name, next to its own
// older list. Pure functions; the calls are in state.ts.
import type { HistoryEntry } from "./types";
import { urlKey } from "./url";

/** A row of `GET /api/v1/history`. */
export interface HostHistoryRow { id: string; url: string; title: string; visitedAt: number; actor?: { kind?: string; run?: string | null; app?: string | null; runName?: string | null; profile?: string | null } }

/** One host row as a Browser history entry. */
export function fromHost(r: HostHistoryRow): HistoryEntry {
  const agent = r.actor?.kind === "agent";
  return {
    id: r.id, url: r.url, title: r.title ?? "", visitedAt: r.visitedAt, by: agent ? "agent" : "you",
    ...(agent && r.actor?.run ? { run: r.actor.run } : {}),
    ...(agent && r.actor?.runName ? { runName: r.actor.runName } : {}),
    ...(!agent && r.actor?.profile ? { profile: r.actor.profile } : {}),
  };
}

/** `POST /api/v1/history` body for one visit. The Browser app may state the actor; the host never trusts anyone else's. */
export function toHostBody(v: { url: string; title?: string; at: number; by: "you" | "agent"; run?: string; runName?: string; profile?: string }) {
  return {
    url: v.url, title: v.title ?? "", visitedAt: v.at,
    ...(v.by === "you" && v.profile ? { profile: v.profile } : {}),
    ...(v.by === "agent" ? { actor: { kind: "agent", ...(v.run ? { run: v.run } : {}), ...(v.runName ? { runName: v.runName } : {}) } } : {}),
  };
}

/** Same page, close in time: the Browser's own list folds revisits into one entry, the host keeps every visit. */
const SAME_VISIT_MS = 30 * 60_000;

/**
 * The list the History page shows, oldest first. The host's rows are the truth where there are any; an entry from the
 * Browser's own (older) list stays only when the host has no row for the same page near that time, so history from before
 * the host kept it is not lost and nothing is listed twice.
 */
export function mergeHistory(local: HistoryEntry[], remote: HistoryEntry[]): HistoryEntry[] {
  if (!remote.length) return local;
  const byKey = new Map<string, number[]>();
  for (const r of remote) {
    const k = urlKey(r.url);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r.visitedAt);
  }
  const keep = local.filter((l) => !(byKey.get(urlKey(l.url)) ?? []).some((t) => Math.abs(t - l.visitedAt) < SAME_VISIT_MS));
  return [...keep, ...remote].sort((a, b) => a.visitedAt - b.visitedAt);
}
