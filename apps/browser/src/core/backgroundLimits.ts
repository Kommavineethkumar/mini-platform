// What a page loaded in the background may cost: how many at once, how often, for how long and how much data.
// Pure and without imports, so the Browser's worker, its view and the measuring tools (tools/performance) share one set of numbers.
//
// This is not a scheduler. Whoever owns the schedule (the page watcher) does three things with it:
//   1. asks `admit` right before each load, and when the answer is no, waits until `retryAt`;
//   2. while the page loads, asks `overLimit` and closes the page as soon as it answers;
//   3. always closes the page once it has been read, and writes `started` / `finished` into the ledger.
// Before it opens a page in an engine (a plain request needs none of this), it also waits `restBefore`.
// `nextCheckAt` spaces the checks of one page. The numbers and how they were measured: docs/performance/background-pages.md.

const MIN = 60_000;
const HOUR = 60 * MIN;
const MB = 1_000_000;

export const BACKGROUND_LIMITS = {
  /** Background pages open at the same time, over all watches. One: a second renderer costs memory and saves nobody any waiting. */
  atOnce: 1,
  /** A page is closed this long after its load began, whether or not it finished. */
  loadMs: 30_000,
  /** After the load event, a page gets this long to draw itself before it is read and closed. */
  settleMs: 3_000,
  /** The same for a page that is still bare or says "Loading": what was asked for is not there yet. */
  bareMs: 12_000,
  /** From closing one page to opening the next. The engine holds on to a closed page's memory for up to half a minute. */
  restMs: 15_000,
  /** Data one load may bring. */
  loadBytes: 10 * MB,
  /** Data all background loads together may bring in one day (the person's own day). */
  dayBytes: 500 * MB,
  /** Two checks of one page are never closer than this, whatever was asked. */
  everyMs: 15 * MIN,
  /** The same while the computer runs on its battery. */
  everyOnBatteryMs: HOUR,
  /** Checks fall on shared marks this far apart, so the computer wakes once for several pages. */
  slotMs: 5 * MIN,
  /** A page that keeps failing is asked for less and less often, up to this. */
  backOffMs: 24 * HOUR,
  /** No load starts with less free memory than this: room for a private Chromium and two heavy pages. */
  freeMemoryBytes: 600 * 1024 * 1024,
  /** No load starts while the processor is this busy (percent of all cores)... */
  busyCpuPct: 70,
  /** ...but a check this late no longer waits for a quiet moment. Memory and battery still hold it back. */
  lateMs: 30 * MIN,
} as const;

/** "saving": the person or the system asked the computer to save its battery. Absent when the engine cannot tell. */
export type Power = "plugged" | "battery" | "saving";

/** What is known about the computer now. Everything is optional: a missing fact never holds a load back. */
export interface Conditions {
  power?: Power;
  /** The host's `memoryPressure` level. */
  pressure?: "normal" | "warning" | "critical";
  availableMemoryBytes?: number;
  cpuUsedPct?: number;
  /** "Pause background work" is on, or the organization does not allow it. */
  paused?: boolean;
  /** False when the computer has no way out to any site. */
  online?: boolean;
}

export interface Load {
  id: string;
  startedAt: number;
}

/** What the background loads have used. Plain JSON: the owner of the schedule keeps it in `storage.kv` with its watches. */
export interface Ledger {
  /** The day `bytes` counts for, as `dayOf` names it. */
  day: string;
  bytes: number;
  loads: number;
  open: Load[];
}

export type Hold = "paused" | "offline" | "saving" | "memory" | "open" | "data" | "busy";
export type Verdict = { go: true; loadMs: number; loadBytes: number } | { go: false; why: Hold; retryAt: number };

export interface Ask {
  /** When this check was due. Lets a late one through a busy processor. */
  dueAt: number;
  /** The person pressed "Check now": only an open page, short memory and the day's data hold it back. */
  byPerson?: boolean;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** The person's own calendar day. */
export function dayOf(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const nextDay = (now: number): number => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};

export const emptyLedger = (now: number): Ledger => ({ day: dayOf(now), bytes: 0, loads: 0, open: [] });

/** A load on the books for longer than this was cut short: more than the plain request, the rest, the page and a model's answer take. */
const LOST_MS = BACKGROUND_LIMITS.loadMs * 5;

/** The ledger as it stands now: a new day starts at zero, and a load that outlived its time (Mini quit meanwhile) is let go. */
export function current(l: Ledger, now: number): Ledger {
  const open = l.open.filter((o) => o.startedAt <= now && now - o.startedAt < LOST_MS);
  const day = dayOf(now);
  if (l.day !== day) return { day, bytes: 0, loads: 0, open };
  return open.length === l.open.length ? l : { ...l, open };
}

/** May one more page be loaded in the background now? */
export function admit(ledger: Ledger, ask: Ask, now: number, c: Conditions = {}): Verdict {
  const L = BACKGROUND_LIMITS;
  const l = current(ledger, now);
  const hold = (why: Hold, ms: number): Verdict => ({ go: false, why, retryAt: now + ms });
  if (!ask.byPerson) {
    if (c.paused) return hold("paused", L.everyMs);
    if (c.online === false) return hold("offline", L.slotMs);
    if (c.power === "saving") return hold("saving", L.everyMs);
  }
  const free = num(c.availableMemoryBytes);
  if (c.pressure === "warning" || c.pressure === "critical" || (free !== undefined && free < L.freeMemoryBytes)) return hold("memory", L.slotMs);
  if (l.open.length >= L.atOnce) return hold("open", 5_000);
  const left = L.dayBytes - l.bytes;
  if (left <= 0) return { go: false, why: "data", retryAt: nextDay(now) };
  const cpu = num(c.cpuUsedPct);
  if (!ask.byPerson && cpu !== undefined && cpu >= L.busyCpuPct && now - ask.dueAt < L.lateMs) return hold("busy", 2 * MIN);
  return { go: true, loadMs: L.loadMs, loadBytes: Math.min(L.loadBytes, left) };
}

export function started(ledger: Ledger, id: string, now: number): Ledger {
  const l = current(ledger, now);
  return { ...l, loads: l.loads + 1, open: [...l.open.filter((o) => o.id !== id), { id, startedAt: now }] };
}

/** `bytes` as far as the engine can tell; a load of unknown size counts as `loadBytes`, so not knowing never means free. */
export function finished(ledger: Ledger, id: string, now: number, bytes?: number): Ledger {
  const l = current(ledger, now);
  return { ...l, bytes: l.bytes + (num(bytes) ?? BACKGROUND_LIMITS.loadBytes), open: l.open.filter((o) => o.id !== id) };
}

/** Why a page that is loading now has to be closed, or undefined while it may go on. */
export function overLimit(used: { startedAt: number; bytes?: number }, now: number, allowed: { loadMs: number; loadBytes: number } = BACKGROUND_LIMITS): "time" | "data" | undefined {
  if (now - used.startedAt >= allowed.loadMs) return "time";
  return (num(used.bytes) ?? 0) > allowed.loadBytes ? "data" : undefined;
}

/** How long to wait before the next page is opened. 0 when none was closed lately. */
export function restBefore(closedAt: number | undefined, now: number): number {
  const since = now - (num(closedAt) ?? 0);
  return since >= 0 && since < BACKGROUND_LIMITS.restMs ? BACKGROUND_LIMITS.restMs - since : 0;
}

/** When a page checked at `lastAt` is due again: never sooner than allowed, later after failures, on a mark shared with the others. */
export function nextCheckAt(lastAt: number, everyMs: number, opts: { failures?: number; power?: Power } = {}): number {
  const L = BACKGROUND_LIMITS;
  const least = opts.power === "battery" || opts.power === "saving" ? L.everyOnBatteryMs : L.everyMs;
  const asked = Math.max(num(everyMs) ?? least, least);
  const failures = Math.min(num(opts.failures) ?? 0, 16);
  // Backing off stops at a day, but never makes a page that is checked once a week come sooner.
  const wait = failures > 0 ? Math.max(asked, Math.min(asked * 2 ** failures, L.backOffMs)) : asked;
  return Math.ceil((lastAt + wait) / L.slotMs) * L.slotMs;
}
