// The live entries the host kept while this page was not here (docs/CONTRACT.md § 3.11 "What is up now"). The registry
// (islandActivities.ts) lives in the page, so a reload, a second window or a restarted one would start without the countdown that is
// still running, and would drop its later updates. Pure but for the device's memory of what the person closed: the reading itself is in
// islandWire.ts.
import { activityKey, MAX_AGE_MS, type ActivityKind, type ActivityState, type ActivityTint, type LiveActivity } from "@mini/sdk/activities";

/** One entry as the host has it. `at`: when its start was sent; the start's event carries the same time, so it names this life of the id. */
export interface KeptEntry { key: string; at: number; entry: Omit<LiveActivity, "seq"> }
/** One that ended lately, as the host has it. `how`: its app said so, its time ran out, Mini closed before it finished, or it just stopped. */
export interface EndedEntry { key: string; appId: string; kind: ActivityKind; title: string; subtitle?: string; icon?: string; tint?: ActivityTint; startedAt?: number; endedAt: number; how: "done" | "timeUp" | "cut" | "lost" }
/** `since`: when that host process began to keep the list. */
export interface KeptList { since: number; list: KeptEntry[]; ended: EndedEntry[] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** The answer, read defensively, or null when it is not one this Mini knows. */
export function parseKept(raw: unknown): KeptList | null {
  if (!isObj(raw) || raw.v !== 1 || !isTime(raw.since) || !Array.isArray(raw.activities)) return null;
  const list: KeptEntry[] = [];
  for (const r of raw.activities) {
    if (!isObj(r) || typeof r.appId !== "string" || !r.appId || typeof r.id !== "string" || !r.id || !isTime(r.at) || !isObj(r.activity)) continue;
    if (typeof r.activity.title !== "string" || typeof r.activity.kind !== "string") continue;
    const key = activityKey(r.appId, r.id);
    // `updatedAt` stays the time it really changed, so nothing takes an old entry for one that just began (Focus dims the world).
    const entry = {
      ...r.activity, id: r.id, key, appId: r.appId, source: "api", startedSeenAt: isTime(r.firstAt) ? r.firstAt : r.at, updatedAt: isTime(r.changedAt) ? r.changedAt : r.at,
      ...(isTime(r.endedAt) && isTime(r.dismissAt) ? { endedAt: r.endedAt, dismissAt: r.dismissAt } : {}),
      ...(isTime(r.resumedAt) ? { resumedAt: r.resumedAt } : {}),
    } as unknown as Omit<LiveActivity, "seq">;
    list.push({ key, at: r.at, entry });
  }
  return { since: raw.since, list, ended: parseEnded(raw.ended) };
}

const HOW = ["done", "timeUp", "cut", "lost"] as const;
/** What ended lately, read defensively. A host that does not know it sends none. */
function parseEnded(raw: unknown): EndedEntry[] {
  return (Array.isArray(raw) ? raw : []).flatMap((r): EndedEntry[] => {
    if (!isObj(r) || typeof r.appId !== "string" || typeof r.id !== "string" || typeof r.title !== "string" || typeof r.kind !== "string" || !isTime(r.endedAt)) return [];
    const word = (k: "subtitle" | "icon" | "tint") => (typeof r[k] === "string" ? { [k]: r[k] } : {});
    return [{ key: activityKey(r.appId, r.id), appId: r.appId, kind: r.kind as ActivityKind, title: r.title, ...word("subtitle"), ...word("icon"), ...word("tint"), ...(isTime(r.startedAt) ? { startedAt: r.startedAt } : {}), endedAt: r.endedAt, how: HOW.find((h) => h === r.how) ?? "done" }];
  });
}

/** These are made by a page of an app (a microphone, a voice that reads), and end with it: after a reload nothing is behind them. */
const WITH_ITS_PAGE = new Set(["recording", "call", "media"]);

export interface KeptCtx {
  /** Entries whose start or end this window heard while it asked: what it heard is newer than the answer. */
  settled: ReadonlySet<string>;
  /** Whether the person closed this life of the entry. */
  closed(key: string, at: number): boolean;
  /** The start this window heard for each entry it has from the host; entries Mini made itself are not here. */
  known: ReadonlyMap<string, number>;
  /** Whether this is the same host process the window last read, so that what is missing has ended. */
  sameHost: boolean;
  now: number;
}

/**
 * The registry with what the host has: entries this window did not know are added, those it has are brought up to date, and those that
 * ended while it was not listening go. When Mini was started again meanwhile, one it does not know may have ended with it: that one stays,
 * as not heard of since. `added`: the ones that came back, which nothing should announce.
 */
export function applyKept(st: ActivityState, kept: KeptList, ctx: KeptCtx): { state: ActivityState; added: string[]; known: Map<string, number> } {
  const items = { ...st.items }, known = new Map(ctx.known), added: string[] = [], listed = new Set<string>();
  const dismissed = { ...st.dismissed };
  let seq = st.seq;
  for (const { key, at, entry } of kept.list) {
    listed.add(key);
    if (ctx.settled.has(key) || st.dismissed[key]) continue;
    // Closed before this page was loaded: out of sight still, and known to be, so it can be shown again.
    if (ctx.closed(key, at)) { if (!items[key]) dismissed[key] = true; continue; }
    const mine = items[key];
    if (mine && known.get(key) === undefined) continue; // Mini's own entry of that name
    if (!mine && WITH_ITS_PAGE.has(entry.kind)) continue;
    if (!mine) added.push(key);
    items[key] = { ...entry, seq: mine?.seq ?? ++seq } as LiveActivity;
    known.set(key, at);
  }
  for (const [key, a] of Object.entries(items)) {
    if (!known.has(key) || listed.has(key) || ctx.settled.has(key) || a.endedAt) continue;
    if (ctx.sameHost) { delete items[key]; known.delete(key); }
    else if (!WITH_ITS_PAGE.has(a.kind)) items[key] = { ...a, resumedAt: a.resumedAt ?? ctx.now };
  }
  return { state: { ...st, items, seq, dismissed }, added, known };
}

// ---------------------------------------------------------------- what the person closed

// Kept on this device, so a reload does not bring it back: the entry's app and id and when it started, never its words.
export const CLOSED_KEY = "mini.island.closed.v1";
/** More than can be up at once (`MAX_TOTAL`), so none that is still up is forgotten. */
const CLOSED_MAX = 64;

const readClosed = (): Record<string, number> => { try { return parseClosed(localStorage.getItem(CLOSED_KEY)); } catch { return {}; } };
/** The kept list as another window wrote it. */
export function parseClosed(raw: string | null): Record<string, number> {
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    return isObj(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => isTime(e[1]))) : {};
  } catch { return {}; }
}
function writeClosed(all: Record<string, number>, now: number): void {
  // No entry is up for longer than that, unless it was started again, which is another life of it.
  const rows = Object.entries(all).filter(([, at]) => now - at <= MAX_AGE_MS).sort((a, b) => b[1] - a[1]).slice(0, CLOSED_MAX);
  try { if (rows.length) localStorage.setItem(CLOSED_KEY, JSON.stringify(Object.fromEntries(rows))); else localStorage.removeItem(CLOSED_KEY); } catch { /* private mode: until the page goes */ }
}

export const wasClosed = (key: string, at: number): boolean => readClosed()[key] === at;
export function rememberClosed(key: string, at: number, now = Date.now()): void { writeClosed({ ...readClosed(), [key]: at }, now); }
/** Its app ended it or began it again: closing it says nothing about the next one. */
export function forgetClosed(key: string, now = Date.now()): void {
  const all = readClosed();
  if (!(key in all)) return;
  delete all[key];
  writeClosed(all, now);
}
