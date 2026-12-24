// The core room `asked` of the workspace or project in front: polls (pollsStore.ts) and look backs (lookBackStore.ts), kept live for as
// long as the window shows the place, so that a teammate's question is seen without opening Home. One small read for each place.
import { effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { parseCoreDoc, readCoreRoom, roomClosed, writeCoreRoom } from "./coreRooms";
import { peopleOf } from "./firstDayStore";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { afterRead, missedOps, patchEntries, startedOver } from "./itemDiscussionsLogic";
import { CORE } from "./layout";
import { selfWindowId } from "./runtimeBus";
import { connection, eventTaps } from "./store";

export interface AskedRoom { scope: CollabScope; head: number; /** `failed`: the Portal did not answer, and `entries` is what was known before. */ status: "loading" | "ready" | "failed"; entries: ReadonlyMap<string, CoreEntry> }
export const askedRoom = signal<AskedRoom | null>(null);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const same = (e: CoreEntry): CoreEntry => e;

function put(scope: CollabScope, change: Partial<AskedRoom>): void {
  const cur = askedRoom.peek();
  if (cur?.scope.key === scope.key) askedRoom.value = { ...cur, ...change };
}

const reads = new Map<string, Promise<void>>();
/** Read what is new. One read of a place at a time. */
export function loadAsked(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key);
  if (under) return under;
  const read = (async () => {
    const have = askedRoom.peek(), since = have?.scope.key === scope.key && have.status === "ready" ? have.head : 0;
    const lost = () => { const now = askedRoom.peek(); return now?.scope.key === scope.key && startedOver(since, now); };
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "asked", since), cur = askedRoom.peek();
      again = lost();
      if (!again && doc && cur?.scope.key === scope.key) put(scope, { status: "ready", ...afterRead(cur, since, doc, same) });
    } catch (e) {
      again = lost();
      // Out of reach: what is known stays. No longer this person's to see: nothing.
      if (!again) put(scope, { status: "failed", ...(roomClosed(e) ? { head: 0, entries: new Map() } : {}) });
    } finally { reads.delete(scope.key); if (again) await loadAsked(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}
/** Something changed that a read under way may have missed: read once more after it. */
export const readAskedAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => loadAsked(scope)) ?? loadAsked(scope);
/** The room as it is on the Portal now, or null when that cannot be read. Also of a place the person has left since, for its Undo. */
export async function askedNow(scope: CollabScope): Promise<ReadonlyMap<string, CoreEntry> | null> {
  if (askedRoom.peek()?.scope.key === scope.key) await readAskedAgain(scope);
  const r = askedRoom.peek();
  if (r?.scope.key === scope.key) return r.status === "ready" ? r.entries : null;
  const doc = await readCoreRoom(scope, "asked");
  return doc && new Map(doc.entries.map((e) => [e.id, e]));
}
/** What a person pressed (`from` became `to`) on what stands there now: another window of theirs may have pressed something else. */
export const pressedOn = <T>(from: readonly T[], to: readonly T[], now: readonly T[]): T[] =>
  [...now.filter((x) => to.includes(x) || !from.includes(x)), ...to.filter((x) => !from.includes(x) && !now.includes(x))];

/** What a place holds now. The one in front is read into the window; another one, for an Undo pressed after a switch, only for whoever asks. Null when out of reach. */
export async function entriesNow(scope: CollabScope): Promise<ReadonlyMap<string, CoreEntry> | null> {
  if (askedRoom.peek()?.scope.key !== scope.key) return readCoreRoom(scope, "asked").then((d) => d && new Map(d.entries.map((e) => [e.id, e])), () => null);
  await readAskedAgain(scope);
  const r = askedRoom.peek();
  // Another place came in front while it was read.
  return r?.scope.key !== scope.key ? entriesNow(scope) : r.status === "ready" ? r.entries : null;
}

/** Told of what teammates just wrote, not of what a read brought: those entries may be days old. */
export const askedNews = new Set<(scope: CollabScope, entries: readonly CoreEntry[]) => void>();
/** Asked just now, going by the Portal's clock: one that was put back, or opened again, was told before. This computer's clock may be some minutes off. */
export const justAsked = (x: { asked: number; at: number }): boolean => x.at - x.asked <= 60_000 && Date.now() - x.at < 600_000;
export function onAskedEvent(ev: MiniEvent): void {
  const r = askedRoom.peek();
  if (!r) return;
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    if (ev.type === "events.lagged" || !ev.account || ev.account === r.scope.account) void readAskedAgain(r.scope);
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/asked` || !eventIn(ev, r.scope)) return;
  const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null, doc = parseCoreDoc(ev.data);
  if (!ops || r.status !== "ready" || missedOps(r.head, doc, ops.length)) { void readAskedAgain(r.scope); return; }
  const fresh = doc.entries.filter((e) => !r.entries.has(e.id));
  put(r.scope, { head: Math.max(r.head, doc.head), entries: patchEntries(r.entries, doc, same) });
  if (fresh.length) for (const tell of askedNews) tell(r.scope, fresh);
}

const session = `asked-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
/** The Portal takes this many changes in one request. */
const OPS = 50;
/**
 * Write, and show what the Portal took at once. The answer has the seq of each change that got in, by its place in `ops`; one that is
 * missing met a teammate's. Throws what the Portal says when it takes none (view only, full, out of reach).
 */
export async function writeAsked(scope: CollabScope, ops: readonly CoreOp[]): Promise<Map<number, number>> {
  const took = new Map<number, number>();
  for (let from = 0; from < ops.length; from += OPS) {
    const part = ops.slice(from, from + OPS), r = await writeCoreRoom(scope, "asked", session, part), cur = askedRoom.peek();
    for (const { i, seq } of r?.applied ?? []) took.set(from + i, seq);
    if (!r?.applied.length || cur?.scope.key !== scope.key) continue;
    const entries = new Map(cur.entries);
    for (const { i, seq } of r.applied) {
      const op = part[i];
      if (!op || (entries.get(op.id)?.seq ?? 0) >= seq) continue;
      if (op.op === "del") entries.delete(op.id); else entries.set(op.id, { id: op.id, value: op.value, seq, by: scope.self?.id ?? "", at: Date.now() });
    }
    // The head stays: a change between ours and the last one read has still to arrive.
    put(scope, { entries });
  }
  return took;
}

/** Who is in a place, by user id, once a name was needed. */
const names = signal<ReadonlyMap<string, ReadonlyMap<string, string>>>(new Map());
const looked = new Map<string, number>(), asking = new Map<string, Promise<void>>();
const NAMES_MS = 60_000;
/** Read who is here when one of `ids` is not known yet. Asked at most once a minute: somebody who has left is known to nobody. */
export function needNames(scope: CollabScope, ids: Iterable<string>): void {
  const have = names.peek().get(scope.key), me = scope.self?.id ?? "";
  if (![...ids].some((id) => id !== me && !have?.has(id)) || Date.now() - (looked.get(scope.key) ?? 0) < NAMES_MS) return;
  looked.set(scope.key, Date.now());
  const read = peopleOf(scope, me).then((all) => { names.value = new Map(names.peek()).set(scope.key, new Map(all.map((m) => [m.userId, m.name]))); }, () => { looked.delete(scope.key); }).finally(() => { asking.delete(scope.key); });
  asking.set(scope.key, read);
}
export const peopleKnown = (scope: CollabScope): ReadonlyMap<string, string> => names.value.get(scope.key) ?? new Map();
/** Somebody's name as the place has it. What their entry calls them is only their own word: it is for whoever has left. */
export const nameIn = (scope: CollabScope, user: string, said: string): string => peopleKnown(scope).get(user) ?? said;
/** The same, for a line that is said once: with the name read first. */
export function withName(scope: CollabScope, user: string, said: string, then: (name: string) => void): void {
  needNames(scope, [user]);
  const read = asking.get(scope.key);
  if (read && !peopleKnown(scope).has(user)) void read.then(() => then(nameIn(scope, user, said))); else then(nameIn(scope, user, said));
}

/** A dialog about a place closes when another one comes in front: what it shows is only known for that one. What was typed is kept. */
export function closesWithPlace(sheet: { peek: () => { scope: CollabScope } | null }, close: () => void): void {
  let was = activeTeamScope.peek()?.key;
  effect(() => {
    const now = activeTeamScope.value?.key;
    if (now === was) return;
    was = now;
    untracked(() => { const at = sheet.peek()?.scope.key; if (at && at !== now) close(); });
  });
}

let wired = false;
/** Once per window: the room of the place in front, live. */
export function wireAsked(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onAskedEvent);
  let was = false;
  effect(() => {
    const scope = activeTeamScope.value, online = connection.value === "online";
    untracked(() => {
      const cur = askedRoom.peek();
      if (cur?.scope.key !== scope?.key) askedRoom.value = scope?.self ? { scope, head: 0, status: "loading", entries: new Map() } : null;
      // The same place with other rights: a person who may write now, or no longer.
      else if (cur && scope && cur.scope !== scope) put(scope, { scope });
      // Back after a break: what teammates wrote meanwhile was told to nobody.
      const back = online && !was;
      was = online;
      if (scope?.self && online && (back || askedRoom.peek()?.status !== "ready")) void (back ? readAskedAgain(scope) : loadAsked(scope));
    });
  });
  // Who wrote what is said by the name the place has for them.
  effect(() => {
    const r = askedRoom.value;
    if (r?.status === "ready" && r.entries.size) untracked(() => needNames(r.scope, new Set([...r.entries.values()].map((e) => e.by))));
  });
}

/** For tests: forget everything this window holds. */
export function resetAskedForTests(): void { askedRoom.value = null; reads.clear(); names.value = new Map(); looked.clear(); asking.clear(); }
