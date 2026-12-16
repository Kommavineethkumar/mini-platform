// What needs you, first (labs.attention), the pure model. No signals, no DOM, no storage: unit-tested.
//
// Every sidebar row is in one of four classes, most demanding first:
//   needs    it waits on the person: a run that asks for approval, a terminal agent that asks, a tab whose permission card
//            waits, or the row above one
//   unseen   it finished or was replied to and the person has not looked at it since (the shell's own latch, below)
//   working  an agent is at work in it, or a run, chat, session or task is loading
//   idle     everything else, in the order the list already had
//
// The latch is the shell's own "unread". An app clears its `state.unread` when its tab becomes the active one, even with
// Mini's window behind another, so that mark says "shown", not "seen". The ledger here keeps a row's key from the moment it
// finishes or is marked unread until the row was on screen with the window in front, the person there and Mini unlocked.
// It holds row keys and times only, never a title. Private and redacted rows are never read, latched or stored.
import type { ApprovalRequest } from "@mini/types";
import { askingOf } from "./askPulse";
import { keyOf, timeOf, type EntryKind, type SbEntry } from "./sidebarModel";

export type AttentionClass = "needs" | "unseen" | "working" | "idle";
export const ATTENTION_RANK: Record<AttentionClass, 0 | 1 | 2 | 3> = { needs: 0, unseen: 1, working: 2, idle: 3 };
export interface Attention { cls: AttentionClass; rank: 0 | 1 | 2 | 3; at: number }
export const IDLE_ATTENTION: Attention = { cls: "idle", rank: 3, at: 0 };
export type AttentionLookup = (e: SbEntry) => Attention;
export const NO_ATTENTION: AttentionLookup = () => IDLE_ATTENTION;

/** Person input older than this no longer proves presence. */
export const PRESENT_MS = 120_000;
/** Most keys kept in storage, per map. */
export const LEDGER_MAX = 200;
/** A latch nobody looked at for this long is dropped. */
export const UNSEEN_TTL_MS = 14 * 24 * 3_600_000;
/** A "seen working" time this old is dropped (its row is long gone, or an app left `loading` on). */
export const WORKING_TTL_MS = 24 * 3_600_000;

/**
 * Row key → ms since.
 * - `working`: when the shell first saw the row working.
 * - `unseen`: when the row finished or was marked unread by its app, until it is seen.
 * - `read`: the person saw the row while its app still said unread, so that same mark does not latch it again; the entry
 *   leaves when the app clears its mark.
 */
export interface AttentionLedger {
  working: Readonly<Record<string, number>>;
  unseen: Readonly<Record<string, number>>;
  read: Readonly<Record<string, number>>;
}
export const EMPTY_LEDGER: AttentionLedger = { working: {}, unseen: {}, read: {} };

const LOADING_KINDS: ReadonlySet<EntryKind> = new Set<EntryKind>(["run", "chat", "session", "task"]);
/** The rule of `isPrivate` in state/rooms.ts: the app marked the row private, or the shell swapped it for a placeholder. */
const isHidden = (e: SbEntry) => !!(e.private || e.redacted);
/** `isWaitingRun` of state/drift.ts, restated: importing drift.ts would pull the Rooms and Mise models into this leaf. */
const isWaitingRun = (e: SbEntry) => e.kind === "run" && !!e.state?.agent && !e.state.loading;
/**
 * A terminal session whose agent has something for the person. Terminal keeps `agent` on a session for as long as an agent
 * is in it, whatever the agent is doing (`agentSidebarState` in apps/terminal/src/agents.ts): with `loading` while it
 * works, with `unread` while it asks or after a turn that ended with nobody looking, and alone once that was looked at.
 * So `agent` alone says nothing here. Terminal says which `unread` it is with `asks` (docs/CHANGE_REQUESTS.md,
 * "orca-attention-session"): only an agent that asks waits, and a finished turn latches as unseen like any unread row. A
 * row with no `asks` at all (an older Terminal) keeps the old reading: `unread` without `loading` waits.
 */
const isWaitingSession = (e: SbEntry) =>
  e.kind === "session" && !!e.state?.agent && !e.state.loading && (typeof e.state.asks === "boolean" ? e.state.asks : !!e.state.unread);
/** `agent` means "at work" everywhere but in a terminal session, where it only says an agent is there: that one works while it loads. */
const agentAtWork = (e: SbEntry) => e.state?.agent === true && e.kind !== "session";
const waitsItself = (e: SbEntry) => isWaitingRun(e) || isWaitingSession(e) || askingOf(e) !== null;
/** A stored time that can be trusted: one bad value must not pin a row to the top. */
const stored = (map: Readonly<Record<string, number>>, k: string): number | undefined => {
  const at = Object.hasOwn(map, k) ? map[k] : undefined;
  return typeof at === "number" && Number.isFinite(at) ? at : undefined;
};
const attention = (cls: AttentionClass, at: number): Attention => ({ cls, rank: ATTENTION_RANK[cls], at });

/** An agent is at work in the row, or a run, chat, session or task is loading. A plain tab loading a page is not working. */
export const isWorkingRow = (e: SbEntry): boolean =>
  !waitsItself(e) && (agentAtWork(e) || (!!e.state?.loading && LOADING_KINDS.has(e.kind)));

export type AttentionRequest = Pick<ApprovalRequest, "id" | "status" | "actor" | "expiresAt">;
/** Keys of the run rows a pending, unexpired approval names (`run:<runId>`, else `<runId>`). */
export function requestRowKeys(requests: readonly AttentionRequest[], entries: readonly SbEntry[], now: number): Set<string> {
  const out = new Set<string>();
  if (!requests.length) return out;
  const keys = new Set(entries.map(keyOf));
  for (const q of requests) {
    if (q.status !== "pending" || (q.expiresAt && q.expiresAt <= now) || q.actor.kind !== "agent") continue;
    const { appId, runId } = q.actor;
    const run = keyOf({ appId, id: `run:${runId}` });
    const bare = keyOf({ appId, id: runId });
    if (keys.has(run)) out.add(run);
    else if (keys.has(bare)) out.add(bare);
  }
  return out;
}

/** The row itself waits on the person. Private and redacted rows never do. */
export const needsRow = (e: SbEntry, asked: ReadonlySet<string>): boolean => !isHidden(e) && (waitsItself(e) || asked.has(keyOf(e)));

/**
 * Every row that waits, with its attention time: the rows that wait themselves, and the row a waiting one names as its
 * `parentId` in the same app (the chat above a run that asks), which takes the newest such child's time.
 */
function waiting(entries: readonly SbEntry[], asked: ReadonlySet<string>): Map<string, number> {
  const out = new Map<string, number>();
  const parents = new Map<string, number>();
  for (const e of entries) {
    if (!needsRow(e, asked)) continue;
    const at = timeOf(e) ?? 0;
    out.set(keyOf(e), at);
    if (e.parentId) {
      const p = keyOf({ appId: e.appId, id: e.parentId });
      parents.set(p, Math.max(parents.get(p) ?? 0, at));
    }
  }
  if (!parents.size) return out;
  for (const e of entries) {
    const k = keyOf(e);
    const at = parents.get(k);
    if (at !== undefined && !out.has(k) && !isHidden(e)) out.set(k, at);
  }
  return out;
}

/** One step of the ledger. Returns `prev` itself when nothing changed. Keys with no row in `entries` are left alone; entries past their TTL are dropped. */
export function stepLedger(
  prev: AttentionLedger, entries: readonly SbEntry[], asked: ReadonlySet<string>, seen: ReadonlySet<string>, now: number,
): AttentionLedger {
  const working: Record<string, number> = { ...prev.working };
  const unseen: Record<string, number> = { ...prev.unseen };
  const read: Record<string, number> = { ...prev.read };
  let changed = false;
  const put = (map: Record<string, number>, k: string, at: number) => { map[k] = at; changed = true; };
  const drop = (map: Record<string, number>, k: string) => { if (Object.hasOwn(map, k)) { delete map[k]; changed = true; } };

  const needs = waiting(entries, asked);
  /** Keys a listed row still stands behind: it works now, or its app still shows the mark the person saw. These do not age. */
  const live = new Set<string>();
  for (const e of entries) {
    if (isHidden(e)) continue;
    const k = keyOf(e);
    const waits = needs.has(k);
    const works = !waits && isWorkingRow(e);
    const worked = stored(prev.working, k) !== undefined;
    const unread = !!e.state?.unread;
    if (works || unread) live.add(k);
    // Working bookkeeping.
    if (works && !worked) put(working, k, now);
    if (!works) drop(working, k);
    // Finished: it worked on the last step, and now neither works nor waits.
    if (worked && !works && !waits) put(unseen, k, now);
    // The app's own unread mark latches once; a mark the person already saw does not latch again.
    if (!unread) drop(read, k);
    else if (!waits && stored(unseen, k) === undefined && stored(read, k) === undefined) put(unseen, k, now);
    // Seen, last: a run that finishes in front of the person is never marked.
    if (seen.has(k)) {
      drop(unseen, k);
      if (unread && stored(read, k) === undefined) put(read, k, now);
    }
  }
  // Age, for every key (a row that is not listed here may be in another workspace or window, so absence removes nothing).
  // A row that has worked for longer than the TTL keeps its first time (dropping it would only write it back on the next step,
  // with a new time, every other step), and a seen mark its app still shows is not forgotten (it would latch again).
  const expire = (map: Record<string, number>, ttl: number, keep?: ReadonlySet<string>) => {
    for (const [k, at] of Object.entries(map)) if (!Number.isFinite(at) || (now - at > ttl && !keep?.has(k))) drop(map, k);
  };
  expire(working, WORKING_TTL_MS, live);
  expire(unseen, UNSEEN_TTL_MS);
  expire(read, UNSEEN_TTL_MS, live);
  return changed ? { working, unseen, read } : prev;
}

/** The four conditions of "really seen", as one pure gate. */
export function canSee(w: { attended: boolean; lastInputAt: number | null; locked: boolean; now: number }): boolean {
  if (!w.attended || w.locked || w.lastInputAt === null) return false;
  const since = w.now - w.lastInputAt;
  return since >= 0 && since <= PRESENT_MS;
}

/** The class of one row on its own. `lookupOf` adds what a row takes from its children. */
export function attentionOf(e: SbEntry, ledger: AttentionLedger, asked: ReadonlySet<string>): Attention {
  if (isHidden(e)) return IDLE_ATTENTION;
  if (needsRow(e, asked)) return attention("needs", timeOf(e) ?? 0);
  const k = keyOf(e);
  const latched = stored(ledger.unseen, k);
  if (latched !== undefined) return attention("unseen", latched);
  if (isWorkingRow(e)) return attention("working", stored(ledger.working, k) ?? timeOf(e) ?? 0);
  return IDLE_ATTENTION;
}

/** Every listed row's class by key, idle ones included. A row is also `needs` when a child row of the same app is, with the child's time. */
export function lookupOf(entries: readonly SbEntry[], ledger: AttentionLedger, asked: ReadonlySet<string>): Map<string, Attention> {
  const needs = waiting(entries, asked);
  const out = new Map<string, Attention>();
  for (const e of entries) {
    const k = keyOf(e);
    const at = needs.get(k);
    out.set(k, at !== undefined ? attention("needs", at) : attentionOf(e, ledger, asked));
  }
  return out;
}

/** While the person is at the list, drawn rows keep the class they had; rows new to the list take their fresh one. */
export function holdAttention(prev: ReadonlyMap<string, Attention>, fresh: ReadonlyMap<string, Attention>): Map<string, Attention> {
  const out = new Map<string, Attention>();
  for (const [k, a] of fresh) out.set(k, prev.get(k) ?? a);
  return out;
}

/** Entries with the latch laid over `state.unread`. Returns `entries` itself when no row changes. */
export function withUnseen(entries: readonly SbEntry[], ledger: AttentionLedger): readonly SbEntry[] {
  let changed = false;
  const out = entries.map((e) => {
    if (isHidden(e) || e.state?.unread || stored(ledger.unseen, keyOf(e)) === undefined) return e;
    changed = true;
    return { ...e, state: { ...e.state, unread: true } };
  });
  return changed ? out : entries;
}

const before = (a: Attention, b: Attention) => a.rank - b.rank || b.at - a.at;
/** Most demanding first; equals keep their order. The same array comes back when every item is idle. */
function lift<T>(items: T[], attOf: (item: T) => Attention): T[] {
  const ranked = items.map((item, i) => ({ item, i, a: attOf(item) }));
  if (ranked.every((x) => x.a.rank === IDLE_ATTENTION.rank)) return items;
  return ranked
    .sort((x, y) => (x.a.rank === IDLE_ATTENTION.rank && y.a.rank === IDLE_ATTENTION.rank ? 0 : before(x.a, y.a)) || x.i - y.i)
    .map((x) => x.item);
}

/** Stable: non-idle rows first by rank, then newest `at`; idle rows keep their order. Returns the input when all are idle. */
export function liftRows<R>(rows: R[], entryOf: (r: R) => SbEntry, att: AttentionLookup): R[] {
  return lift(rows, (r) => att(entryOf(r)));
}

/** Tabs lens post-pass: non-idle rows leave `earlier` and `sunk` for `rows`, then `liftRows`. `earlier` is null when emptied. */
export function liftLens<R extends { entry: SbEntry }>(
  m: { rows: R[]; earlier: { label: string; rows: R[] } | null; sunk?: R[] }, att: AttentionLookup,
): { rows: R[]; earlier: { label: string; rows: R[] } | null; sunk: R[] } {
  const entryOf = (r: R) => r.entry;
  const calls = (r: R) => att(r.entry).rank !== IDLE_ATTENTION.rank;
  const sunk = m.sunk ?? [];
  const old = m.earlier?.rows ?? [];
  const raised = [...old, ...sunk].filter(calls);
  if (!raised.length) return { rows: liftRows(m.rows, entryOf, att), earlier: m.earlier, sunk };
  const rest = old.filter((r) => !calls(r));
  return {
    rows: liftRows([...m.rows, ...raised], entryOf, att),
    earlier: m.earlier && rest.length ? { label: m.earlier.label, rows: rest } : null,
    sunk: sunk.filter((r) => !calls(r)),
  };
}

/** Groups (piles) by their most demanding row: lowest rank, then newest `at`; all-idle groups keep their order. */
export function liftGroups<G>(groups: G[], entriesOf: (g: G) => readonly SbEntry[], att: AttentionLookup): G[] {
  return lift(groups, (g) => entriesOf(g).map(att).reduce((best, a) => (before(a, best) < 0 ? a : best), IDLE_ATTENTION));
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function timesOf(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRecord(raw)) for (const [k, at] of Object.entries(raw)) if (typeof at === "number" && Number.isFinite(at)) out[k] = at;
  return out;
}

/** Tolerant: anything that is not a ledger reads as empty, and non-finite times are dropped. */
export function parseLedger(raw: unknown): AttentionLedger {
  if (!isRecord(raw)) return EMPTY_LEDGER;
  const l = { working: timesOf(raw.working), unseen: timesOf(raw.unseen), read: timesOf(raw.read) };
  return Object.keys(l.working).length || Object.keys(l.unseen).length || Object.keys(l.read).length ? l : EMPTY_LEDGER;
}

const newest = (map: Readonly<Record<string, number>>, max: number): Record<string, number> =>
  Object.fromEntries(Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, max)));

/** What goes to storage: the newest `max` keys of each map. */
export function serializeLedger(l: AttentionLedger, max: number = LEDGER_MAX): { v: 1; working: Record<string, number>; unseen: Record<string, number>; read: Record<string, number> } {
  return { v: 1, working: newest(l.working, max), unseen: newest(l.unseen, max), read: newest(l.read, max) };
}
