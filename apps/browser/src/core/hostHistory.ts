// The host's history API (`GET/POST/DELETE /api/v1/history`, data-protection.md DP12) as the Browser uses it: the host keeps
// each visit with `actor: {kind: "person" | "agent", run?, runName?}`, sealed on disk. The Browser mirrors every visit it
// records there (private tabs never) and shows the host's list, with an agent marker and the run's name, next to its own
// older list. Pure functions; the calls are in state.ts.
import type { Context } from "@mini/types";
import type { HistoryEntry } from "./types";
import { isWebUrl } from "./url";
import { historyUrlKey } from "./history";

/** A row of `GET /api/v1/history`. */
export interface HostHistoryRow { id: string; url: string; title: string; visitedAt: number; actor?: { kind?: string; run?: string | null; app?: string | null; runName?: string | null; profile?: string | null }; workspace?: unknown }

export const hostHistoryReadScope = (context?: Context): string =>
  JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const optionalText = (value: unknown): boolean => value == null || typeof value === "string";

function hostRow(row: unknown): row is HostHistoryRow {
  if (!object(row) || typeof row.id !== "string" || !row.id || typeof row.url !== "string" || !isWebUrl(row.url) ||
      typeof row.title !== "string" || typeof row.visitedAt !== "number" || !Number.isFinite(new Date(row.visitedAt).getTime())) return false;
  const actor = row.actor;
  // Older Hosts can omit the actor. An actor included now must not silently turn an unknown visit into a human one.
  return actor === undefined || (object(actor) && (actor.kind === "person" || actor.kind === "agent") &&
    [actor.run, actor.app, actor.runName, actor.profile].every(optionalText));
}

/** Only a complete readable response, including an explicit empty array, may replace the last confirmed visits. */
export function hostHistoryRows(reply: unknown): HostHistoryRow[] | null {
  return object(reply) && Array.isArray(reply.entries) && reply.entries.every(hostRow) ? reply.entries : null;
}

/** One host row as a Browser history entry. */
export function fromHost(r: HostHistoryRow): HistoryEntry {
  const agent = r.actor?.kind === "agent";
  return {
    id: r.id, url: r.url, title: r.title ?? "", visitedAt: r.visitedAt, by: agent ? "agent" : "you",
    ...(agent && r.actor?.run ? { run: r.actor.run } : {}),
    ...(agent && r.actor?.runName ? { runName: r.actor.runName } : {}),
    ...(!agent && r.actor?.profile ? { profile: r.actor.profile } : {}),
    // One that does not read is as good as none: the visit is still listed.
    ...(typeof r.workspace === "string" && r.workspace ? { workspace: r.workspace } : {}),
  };
}

/** `POST /api/v1/history` body for one visit. The Browser app may state the actor and, with History by workspace on (Labs), the workspace; the host never trusts anyone else's. */
export function toHostBody(v: { url: string; title?: string; at: number; by: "you" | "agent"; run?: string; runName?: string; profile?: string }, workspace?: string) {
  return {
    url: v.url, title: v.title ?? "", visitedAt: v.at,
    ...(v.by === "you" && v.profile ? { profile: v.profile } : {}),
    ...(v.by === "agent" ? { actor: { kind: "agent", ...(v.run ? { run: v.run } : {}), ...(v.runName ? { runName: v.runName } : {}) } } : {}),
    ...(workspace ? { workspace } : {}),
  };
}

// `historyUrlKey` per entry: a merge runs on every visit while the History page is open, and all but the new entry were keyed before.
const keys = new WeakMap<HistoryEntry, { url: string; key: string }>();
function keyOf(e: HistoryEntry): string {
  const k = keys.get(e);
  if (k && k.url === e.url) return k.key;
  const key = historyUrlKey(e.url);
  keys.set(e, { url: e.url, key });
  return key;
}

/** Same page, close in time: the Browser's own list folds revisits into one entry, the host keeps every visit. */
export const SAME_VISIT_MS = 30 * 60_000;
// Older local agent rows can lack the run id that the host recorded.
const sameVisit = (l: HistoryEntry, r: HistoryEntry) =>
  l.by === r.by && l.profile === r.profile && (!l.run || l.run === r.run) && Math.abs(r.visitedAt - l.visitedAt) < SAME_VISIT_MS;
function byPage(list: readonly HistoryEntry[]): Map<string, HistoryEntry[]> {
  const byKey = new Map<string, HistoryEntry[]>();
  for (const r of list) {
    const k = keyOf(r);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  return byKey;
}
/** Whether the Browser's own list has one of the host's visits, by the same rule as `mergeHistory`. */
export function sameVisitNear(local: readonly HistoryEntry[]): (r: HistoryEntry) => boolean {
  const mine = byPage(local);
  return (r) => (mine.get(keyOf(r)) ?? []).some((l) => sameVisit(l, r));
}

/**
 * The list the History page shows, oldest first. The host's rows are the truth where there are any; an entry from the
 * Browser's own (older) list stays only when the host has no row for the same page near that time, so history from before
 * the host kept it is not lost and nothing is listed twice.
 */
export function mergeHistory(local: HistoryEntry[], remote: HistoryEntry[]): HistoryEntry[] {
  if (!remote.length) return local;
  const byKey = byPage(remote);
  const keep = local.filter((l) => !(byKey.get(keyOf(l)) ?? []).some((r) => sameVisit(l, r)));
  return mergeByTime(keep, remote);
}

const ordered = (list: readonly HistoryEntry[]) => {
  let last = -Infinity;
  for (const e of list) { if (e.visitedAt < last) return false; last = e.visitedAt; }
  return true;
};

/**
 * Two lists, each oldest first, as one oldest-first list in one pass (no re-sort of the whole history per visit). Ties
 * keep the local entry first, as the stable sort did. A list out of order (a clock change) falls back to the sort.
 */
export function mergeByTime(a: readonly HistoryEntry[], b: readonly HistoryEntry[]): HistoryEntry[] {
  if (!ordered(a) || !ordered(b)) return [...a, ...b].sort((x, y) => x.visitedAt - y.visitedAt);
  const out: HistoryEntry[] = [];
  let j = 0;
  for (const x of a) {
    for (let y = b[j]; y && y.visitedAt < x.visitedAt; y = b[++j]) out.push(y);
    out.push(x);
  }
  for (; j < b.length; j++) { const y = b[j]; if (y) out.push(y); }
  return out;
}
