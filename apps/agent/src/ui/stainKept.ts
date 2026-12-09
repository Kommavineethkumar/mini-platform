// Stain (labs, moonshots.html#stain): the person's washes and vouches, kept on this device so a reload does not lose them.
//
// Each press is kept with the run it was made in (a sub-agent's under its lead run), the chat and the workspace, and ends a
// day after the press (`WASH_KEEP_MS`). Kept presses come back only for that same run: a wash covers the exact value it was
// pressed on in that run, a vouch only its one step, as before the reload. Nothing here widens a press, and a kept list read
// back from storage is checked again (the key must be the value's own key, the end at most a day after the press), so an
// edited entry cannot cover another value or last longer. The memory sheet lists them with Take back (StainKeptList.tsx).
//
// None of this changes a call, the stain the host is told about or the host's card: a wash or a vouch only changes what the
// Agent's card says, and the host still asks with only Allow once and Don't allow.
import { WASH_KEEP_MS, washKey, type VouchSaid, type WashEntry, type WashRecord, type WashSource } from "../core/stain-wash";

/** The Agent's own local storage key for kept presses. */
export const STAIN_KEPT_KEY = "mini.agent.stainKept.v1";
/** The most presses kept, across chats and workspaces; the oldest goes first. */
export const MAX_STAIN_KEPT = 200;
/** A press dated this far ahead of the clock is not believed (a clock that moved, or an edited entry). */
const SKEW_MS = 5 * 60_000;

const SOURCES: readonly WashSource[] = ["yours", "contact", "member", "sent", "typed"];
const SAID: readonly VouchSaid[] = ["wrote", "checked"];

export interface StainKeptEntry extends WashEntry {
  /** The run the press was made in (the lead run). It covers nothing in any other run. */
  runId: string;
  /** The chat of that run: deleting the chat forgets its presses. */
  conversationId: string;
  /** The workspace of that run: the memory sheet lists a workspace's own presses. */
  workspace: string;
  until: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const local = (): StorageLike | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** One kept press as it may be used, or undefined: malformed, ended at `now`, or claiming more than a press can. */
function cleanOne(e: unknown, now: number): StainKeptEntry | undefined {
  if (!isRecord(e) || !id(e.runId) || !id(e.conversationId) || !id(e.workspace)) return undefined;
  if (typeof e.value !== "string" || !id(e.origin) || !num(e.at) || !num(e.until)) return undefined;
  // The key is the value's own: an entry cannot cover a value other than the one the card showed.
  const key = washKey(e.value);
  if (!key || e.key !== key) return undefined;
  if (e.at > now + SKEW_MS || e.until <= now || e.until > e.at + WASH_KEEP_MS) return undefined;
  const base = { key, value: e.value, origin: e.origin, at: e.at, until: e.until, runId: e.runId, conversationId: e.conversationId, workspace: e.workspace };
  if (e.how === "wash" && SOURCES.includes(e.source as WashSource)) return { ...base, how: "wash", source: e.source as WashSource };
  if (e.how === "vouch" && SAID.includes(e.said as VouchSaid) && id(e.stepId)) return { ...base, how: "vouch", said: e.said as VouchSaid, stepId: e.stepId };
  return undefined;
}

const slot = (e: Pick<StainKeptEntry, "runId" | "key" | "how" | "stepId">) => `${e.runId}\n${e.key}\n${e.how}\n${e.how === "vouch" ? e.stepId : ""}`;

/** Keep only presses still in force at `now`, one per run, value and step (the newest), newest last, capped. */
export function cleanStainKept(raw: unknown, now: number): StainKeptEntry[] {
  const by = new Map<string, StainKeptEntry>();
  for (const r of Array.isArray(raw) ? raw : []) {
    const e = cleanOne(r, now);
    if (!e) continue;
    const had = by.get(slot(e));
    if (!had || had.at <= e.at) by.set(slot(e), e);
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-MAX_STAIN_KEPT);
}

export function readStainKept(now: number, store: StorageLike | undefined = local()): StainKeptEntry[] {
  try {
    const raw = store?.getItem(STAIN_KEPT_KEY);
    return raw ? cleanStainKept(JSON.parse(raw), now) : [];
  } catch {
    return [];
  }
}

function write(list: readonly StainKeptEntry[], store: StorageLike | undefined): void {
  try {
    if (!list.length) store?.removeItem(STAIN_KEPT_KEY);
    else store?.setItem(STAIN_KEPT_KEY, JSON.stringify(list));
  } catch {
    // full or blocked storage: the presses live on in memory for this session
  }
}

/** The kept presses as the run records the controller uses: `{ [runId]: WashRecord }`. */
export function keptRecords(list: readonly StainKeptEntry[]): Record<string, WashRecord> {
  const out: Record<string, WashRecord> = {};
  for (const { runId, conversationId: _c, workspace: _w, ...e } of list) (out[runId] ??= { entries: [] }).entries.push(e);
  return out;
}

/**
 * The run's presses after a press, an Undo or a take-back: its kept entries are replaced by `rec`'s (so an Undo forgets the
 * press here too). Only entries with an end are kept; the list is written and returned.
 */
export function keepRunStain(list: readonly StainKeptEntry[], run: { runId: string; conversationId: string; workspace: string }, rec: WashRecord | undefined, now: number, store: StorageLike | undefined = local()): StainKeptEntry[] {
  const rest = list.filter((e) => e.runId !== run.runId);
  const mine = (rec?.entries ?? []).filter((e) => num(e.until)).map((e) => ({ ...e, ...run, until: e.until! }));
  const next = cleanStainKept([...rest, ...mine], now);
  write(next, store);
  return next;
}

/** Forget every kept press of a chat (the chat was deleted). Returns the list, written only when something went. */
export function forgetStainKeptChat(list: readonly StainKeptEntry[], conversationId: string, store: StorageLike | undefined = local()): StainKeptEntry[] {
  const next = list.filter((e) => e.conversationId !== conversationId);
  if (next.length !== list.length) write(next, store);
  return next;
}

/** A workspace's kept presses still in force at `now`, newest first. */
export const stainKeptIn = (list: readonly StainKeptEntry[], workspace: string | undefined, now: number): StainKeptEntry[] =>
  workspace ? list.filter((e) => e.workspace === workspace && e.until > now).sort((a, b) => b.at - a.at) : [];

/** "Ends in 23 h", "Ends in 40 min", "Ends in under a minute". */
export function endsIn(until: number, now: number): string {
  const min = Math.floor((until - now) / 60_000);
  if (min < 1) return "Ends in under a minute";
  if (min < 60) return `Ends in ${min} min`;
  return `Ends in ${Math.floor(min / 60)} h`;
}
