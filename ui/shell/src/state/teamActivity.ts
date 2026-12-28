// "What changed" (docs/design/collaboration-framework.md): what teammates did to the items of a workspace or project, kept live
// from the core room `activity`, what this person did, told to the others, and the mark of what they have seen. The rules are in
// teamActivityLogic.ts, the sheet in frame/TeamActivity.tsx.
//
// Writing is quiet: one entry for each item and person, at most one write a minute for each item from this window, and nothing
// that fails is said, because the change itself went through.
import { effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { appWords, discussionEntryId } from "@mini/types/itemDiscussion";
import { parseSharedItem } from "@mini/types/sharedItem";
import { DID_STOPPED } from "@mini/types/teamActivity";
import { HostError } from "../api/client";
import { awayNews, forgetAway } from "./awayHanded";
import { parseCoreDoc, readCoreRoom, writeCoreRoom } from "./coreRooms";
import { activeTeamScope, closeDiscussions, discussionSheet, eventIn, indexOf } from "./itemDiscussions";
import { missedOps, patchEntries, startedOver } from "./itemDiscussionsLogic";
import { yours } from "./itemYours";
import { CORE } from "./layout";
import { showOpen } from "./peopleHere";
import { selfWindowId } from "./runtimeBus";
import { didTaps, goneTaps, owing, sharedRef, type DoneItem, type GoneItem } from "./sharedItems";
import { appById, contexts, eventTaps } from "./store";
import { closeShelf, reachable, shelfSheet } from "./teamShelf";
import { activityId, activityValue, addDid, changedItems, liveEntries, markIn, newsLine, nextEntry, parseMarks, parseSlot, putMark, takenAt, takenOps, thinned, type ActivityEntry, type ActivitySlot, type ChangedItem } from "./teamActivityLogic";

// ---------------------------------------------------------------- the sheet

/** Whose changes the sheet shows; null when it is closed. */
export const activitySheet = signal<CollabScope | null>(null);
export const closeActivity = (): void => { activitySheet.value = null; };
export function openActivity(scope: CollabScope | null = activeTeamScope.peek()): void { if (scope) activitySheet.value = scope; }

// ---------------------------------------------------------------- the mark, on this computer

const MARKS_KEY = "mini.activity.seen.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function storedMarks(): Record<string, number> | null { try { const raw = ls?.getItem(MARKS_KEY); return raw ? parseMarks(JSON.parse(raw)) : null; } catch { return null; } }
const marks = signal<Record<string, number>>(storedMarks() ?? {});
const placeOf = (s: CollabScope): string => JSON.stringify([s.self?.id ?? "", s.key]);

/** What is in the room up to `seq` has been seen. */
function setMark(scope: CollabScope, seq: number): void {
  // Another window may have moved a mark since: start from what is stored.
  marks.value = putMark(storedMarks() ?? marks.peek(), placeOf(scope), seq);
  try { ls?.setItem(MARKS_KEY, JSON.stringify(marks.peek())); } catch { /* kept for this session */ }
}

// ---------------------------------------------------------------- the room, live

export interface Activity {
  scope: CollabScope;
  /** The room's seq this holds. */
  head: number;
  /** `failed`: the Portal did not answer; `slots` is what was known before. */
  status: "loading" | "ready" | "failed";
  slots: ReadonlyMap<string, ActivitySlot>;
}
const rooms = signal<ReadonlyMap<string, Activity>>(new Map());
export const activityOf = (scope: Pick<CollabScope, "key">): Activity | undefined => rooms.value.get(scope.key);
const entriesOf = (a: Activity | undefined): ActivityEntry[] => liveEntries(a?.slots);

function put(scope: CollabScope, change: Partial<Activity>): void {
  const cur = rooms.peek().get(scope.key) ?? { head: 0, status: "loading" as const, slots: new Map() };
  rooms.value = new Map(rooms.peek()).set(scope.key, { ...cur, scope, ...change });
}

const reads = new Map<string, Promise<void>>();
/** What teammates last did to one item, as far as this window knows. */
export const changesTo = (item: { appId: string; key: string; scope: Pick<CollabScope, "key"> }): ActivityEntry[] => entriesOf(activityOf(item.scope)).filter((e) => e.app === item.appId && e.key === item.key);

/** Read what the room holds since it was last read; the whole of it the first time and after a failure. One read at a time. */
export function loadActivity(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key), have = rooms.peek().get(scope.key), since = have?.status === "ready" ? have.head : 0;
  // Also when a read from before the person left and came back is under way: its answer needs a room to go to.
  if (under ? !have : !have?.slots.size && have?.status !== "ready") put(scope, { status: "loading" });
  if (under) return under;
  const lost = () => startedOver(since, rooms.peek().get(scope.key));
  const read = (async () => {
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "activity", since);
      const cur = rooms.peek().get(scope.key);
      again = lost();
      if (again || !doc || !cur) return;
      // The Portal answers with the whole room also when it has started over: what was known then is older, whatever its numbers say.
      const anew = doc.whole && doc.head < cur.head, from = anew || !since ? new Map<string, ActivitySlot>() : cur.slots;
      const head = anew ? doc.head : Math.max(cur.head, doc.head);
      put(scope, { status: "ready", head, slots: patchEntries(from, doc, parseSlot) });
      // Never been here, on this computer: from now on there is a "since".
      if (scope.self && untracked(() => marks.value[placeOf(scope)]) === undefined) setMark(scope, head);
    } catch (e) {
      again = lost();
      if (again || !rooms.peek().has(scope.key)) return;
      // No longer this person's to see. Anything else is a Portal that did not answer: what is known stays.
      const closed = e instanceof HostError && (e.status === 403 || e.status === 404);
      put(scope, { status: "failed", ...(closed ? { slots: new Map() } : {}) });
    } finally { reads.delete(scope.key); if (again) await loadActivity(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}
/** Something changed that a read under way may have missed: read once more after it. */
const readAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => loadActivity(scope)) ?? loadActivity(scope);

// ---------------------------------------------------------------- what to show

/** Every change that counts, by whoever made it, as far as this window knows. */
export const liveChangesIn = (scope: Pick<CollabScope, "key">): ActivityEntry[] => entriesOf(activityOf(scope));
/** Up to where the person has seen the room, as of now. The sheet holds on to the one it was opened with. */
export const seenIn = (scope: CollabScope): number => markIn(marks.value[placeOf(scope)], activityOf(scope)?.head ?? 0);
const isYours = (scope: CollabScope) => (id: string): boolean => yours(scope, id, indexOf(scope)?.entries.get(id));
export const changesIn = (scope: CollabScope, mark: number): ChangedItem[] => changedItems(entriesOf(activityOf(scope)), scope.self?.id, mark, isYours(scope));
/** A teammate changed something here, at any time the room still tells of. */
export const changedByOthers = (scope: CollabScope): boolean => entriesOf(activityOf(scope)).some((e) => e.by.id !== scope.self?.id);

/** The list was looked at while it held the room up to `head`. One read before a lost connection never moves a mark back. */
export function lookedAt(scope: CollabScope, head: number, live: boolean): void {
  const was = (storedMarks() ?? marks.peek())[placeOf(scope)] ?? 0;
  if (was !== head && (live || head > was)) setMark(scope, head);
}

/** The home page's one line for the workspace or project on screen: what came of what the person handed over before they were away, else what teammates changed. `shown`: what the page has already. */
export function activityNews(shown: (appId: string, key: string) => boolean): string | null {
  if (awayNews.value) return awayNews.value;
  const scope = activeTeamScope.value, room = scope && activityOf(scope);
  return scope?.self && room ? newsLine(entriesOf(room), scope.self.id, seenIn(scope), (e) => shown(e.app, e.key), isYours(scope)) : null;
}

// ---------------------------------------------------------------- telling the team

const session = `activity-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
/** A change waits this long for the ones that come with it. */
export const SETTLE_MS = 2000;
/** One item is written at most this often from one window. */
export const EVERY_MS = 60_000;
/** Different items one app has told of in `APP_MS`: more than a person does, and a fifth of what the room keeps, so an app that never
 *  stops cannot push out what the team did. Another app is not held up by it. */
const APP_ITEMS = 40;
const APP_MS = 10 * 60_000;
/** Tries while the Portal is out of reach, one every `EVERY_MS`. After that the change is old news. */
const TRIES = 10;
const CONFLICTS = 3;

/** `since`: the room's seq when it was done, as far as known. Its owner taking the item back after that ends it. */
interface Due { item: DoneItem; did: string[]; since: number; tries: number; timer: ReturnType<typeof setTimeout> }
const due = new Map<string, Due>();
const wrote = new Map<string, number>();
/** The items each app told of lately. */
const told = new Map<string, { app: string; at: number }>();
function tooMany(ref: string, app: string): boolean {
  const now = Date.now();
  for (const [r, t] of told) if (now - t.at >= APP_MS) told.delete(r);
  return !told.has(ref) && [...told.values()].filter((t) => t.app === app).length >= APP_ITEMS;
}

/** Not for someone who may only look, nor for someone who keeps what they have open to themselves: an entry says who and what. */
const may = (scope: CollabScope): boolean => scope.kind !== "personal" && scope.capabilities.canWrite && !!scope.self && showOpen.peek() === true;

function tell(item: DoneItem, words?: string): void {
  const clean = parseSharedItem(item);
  if (!clean || !may(item.scope)) return;
  const ref = sharedRef(item.scope.key, item.appId, item.key), id = discussionEntryId(item.appId, item.key), room = rooms.peek().get(item.scope.key);
  const taken = takenAt(room?.slots, id), waits = due.get(ref);
  // Taken back and shared again: what was done before that is not told with it.
  if (waits && taken > waits.since) hush(ref);
  const had = due.get(ref), since = !room || room.status === "loading" || owing.has(sharedRef(item.scope.key, "", id)) ? Infinity : Math.max(room.head, taken);
  if (!had && tooMany(ref, item.appId)) return;
  told.set(ref, { app: item.appId, at: Date.now() });
  if (had) { had.item = { ...item, ...clean }; if (words) had.did = addDid(had.did, [words]); return; }
  wait(ref, { item: { ...item, ...clean }, did: words ? [words] : [], since, tries: 0 });
}
function hush(ref: string): void { clearTimeout(due.get(ref)?.timer); due.delete(ref); }

function wait(ref: string, d: Omit<Due, "timer">): void {
  const now = Date.now();
  for (const [r, at] of wrote) if (now - at >= EVERY_MS) wrote.delete(r);
  const ms = Math.max(SETTLE_MS, (wrote.get(ref) ?? -Infinity) + EVERY_MS - now);
  due.set(ref, { ...d, timer: setTimeout(() => void send(ref), ms) });
}

async function send(ref: string): Promise<void> {
  const d = due.get(ref);
  if (!d) return;
  due.delete(ref);
  if (!may(d.item.scope)) return;
  // The older lines about it are still being taken out: this one is not to go with them.
  if (owing.has(sharedRef(d.item.scope.key, "", discussionEntryId(d.item.appId, d.item.key)))) { wait(ref, d); return; }
  wrote.set(ref, Date.now());
  try {
    if (!untracked(() => reachable(d.item.scope))) throw new Error("out of reach");
    await write(d);
  } catch (e) {
    // Refused is refused. Out of reach: again in a while, with what was done since.
    if ((e instanceof HostError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) || d.tries + 1 >= TRIES) return;
    const since = due.get(ref);
    if (since) { since.did = addDid(d.did, since.did); since.tries = d.tries + 1; } else wait(ref, { ...d, tries: d.tries + 1 });
  }
}

async function write({ item, did, since: from }: Due): Promise<void> {
  const { scope } = item, by = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
  const id = activityId(item.appId, item.key, by.id);
  for (let i = 0; i < CONFLICTS; i++) {
    if (i || rooms.peek().get(scope.key)?.status !== "ready") await readAgain(scope);
    const room = rooms.peek().get(scope.key);
    if (room?.status !== "ready") throw new Error("out of reach");
    if (takenAt(room.slots, discussionEntryId(item.appId, item.key)) > from) return;
    const was = room.slots.get(id);
    const next = nextEntry(was?.entry, { app: item.appId, view: item.viewId, key: item.key, title: item.title, by, did }, Date.now());
    const go = () => writeCoreRoom(scope, "activity", session, [{ op: "set", id, value: activityValue(next), ifSeq: was?.seq ?? 0 }]);
    // No place left in the room: make it short first, or nobody's changes would be told of again.
    const r = await go().catch(async (e) => { if (!(e instanceof HostError && e.status === 413) || !(await thin(scope))) throw e; return go(); });
    const done = r?.applied[0];
    if (done) {
      const now = rooms.peek().get(scope.key);
      // Its head stays: a change between ours and the last one read has still to arrive.
      if (now && (now.slots.get(id)?.seq ?? 0) < done.seq) put(scope, { slots: new Map(now.slots).set(id, { id, seq: done.seq, entry: { ...next, seq: done.seq } }) });
      await thin(scope);
      return;
    }
    // Only another window of this person writes the same entry: read it, and put this on top.
    if (r?.rejected[0]?.code !== "conflict") return;
  }
}

/** Whoever writes keeps the room short. What another window took out first is out. True when something went. */
async function thin(scope: CollabScope): Promise<boolean> {
  const ops = thinned(rooms.peek().get(scope.key)?.slots.values() ?? []);
  if (!ops.length) return false;
  const r = await writeCoreRoom(scope, "activity", session, ops).catch(() => null);
  const now = rooms.peek().get(scope.key);
  if (!r?.applied.length || !now) return !!r?.applied.length;
  const slots = new Map(now.slots);
  for (const a of r.applied) slots.delete(ops[a.i]?.id ?? "");
  put(scope, { slots });
  return true;
}

// ---------------------------------------------------------------- an item its owner took back

/**
 * Everyone's lines about the item with this id leave the room (state/takenBack.ts), and a mark stays, so that a change a teammate's
 * window has yet to tell of is not told any more. Where the team had read of the item, the person's own line says that they stopped
 * sharing something, and not what.
 */
export async function dropLines(scope: CollabScope, id: string, item?: GoneItem): Promise<void> {
  const ref = item && sharedRef(scope.key, item.appId, item.key);
  let told = false;
  for (let i = 0; i <= CONFLICTS; i++) {
    if (!untracked(() => reachable(scope))) throw new Error("out of reach");
    if (i || rooms.peek().get(scope.key)?.status !== "ready") await readAgain(scope);
    const room = rooms.peek().get(scope.key);
    if (room?.status !== "ready") throw new Error("out of reach");
    const { ops, more } = takenOps(room.slots, id);
    told ||= ops.length > 1;
    const go = () => writeCoreRoom(scope, "activity", session, ops);
    const r = await go().catch(async (e) => { if (!(e instanceof HostError && e.status === 413) || !(await thin(scope))) throw e; return go(); });
    const now = rooms.peek().get(scope.key);
    if (now && r?.applied.length) {
      const slots = new Map(now.slots);
      for (const a of r.applied) {
        const op = ops[a.i];
        if (!op || (slots.get(op.id)?.seq ?? 0) > a.seq) continue;
        if (op.op === "del") slots.delete(op.id); else slots.set(id, { id, seq: a.seq, entry: null, taken: true });
      }
      put(scope, { slots });
    }
    if (!r || (!r.rejected.length && !more)) { if (told && item && !(ref && due.has(ref))) tell({ ...item, title: stoppedTitle(item.appId) }, DID_STOPPED); return; }
    // Written over meanwhile: read what is there now, and take that out too.
  }
  throw new Error("still changing");
}
const stoppedTitle = (appId: string): string => `Something from ${untracked(() => appById.value.get(appId)?.manifest.name) || appWords(appId)}`;

// ---------------------------------------------------------------- wiring

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function onEvent(ev: MiniEvent): void {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    for (const a of rooms.peek().values()) if (ev.type === "events.lagged" || !ev.account || ev.account === a.scope.account) void readAgain(a.scope);
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/activity`) return;
  for (const a of rooms.peek().values()) {
    if (!eventIn(ev, a.scope)) continue;
    const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null, doc = parseCoreDoc(ev.data);
    // A large change comes without its content, and one we have no start for cannot be put in its place: read them.
    if (!ops || a.status !== "ready" || missedOps(a.head, doc, ops.length)) { void readAgain(a.scope); continue; }
    put(a.scope, { head: Math.max(a.head, doc.head), slots: patchEntries(a.slots, doc, parseSlot) });
  }
}

let wired = false;
/** Once per window: what changed in the workspace on screen, live, and what this person does, told. */
export function wireActivity(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  didTaps.add(tell);
  goneTaps.add((item) => {
    if (!item.under) { hush(sharedRef(item.scope.key, item.appId, item.key)); return; }
    for (const [ref, d] of due) if (d.item.scope.key === item.scope.key && d.item.appId === item.appId && d.item.key.startsWith(item.key)) hush(ref);
  });
  try { window.addEventListener("storage", (e) => { if (e.key === MARKS_KEY) marks.value = storedMarks() ?? {}; }); } catch { /* no window */ }
  effect(() => {
    const want = new Map<string, CollabScope>();
    for (const s of [activeTeamScope.value, activitySheet.value]) if (s) want.set(s.key, s);
    untracked(() => {
      if ([...rooms.peek().keys()].some((k) => !want.has(k))) rooms.value = new Map([...rooms.peek()].filter(([k]) => want.has(k)));
      for (const [k, s] of want) if (!rooms.peek().has(k)) void loadActivity(s);
    });
  });
  // What the person handed over in a place they are no longer in goes from this computer.
  effect(() => { const accounts = contexts.value?.accounts; if (accounts) untracked(() => forgetAway(accounts)); });
  // Back in reach: what may have changed since is read again.
  let away = new Set<string>();
  effect(() => {
    const now = new Set([...rooms.value.values()].filter((a) => !reachable(a.scope)).map((a) => a.scope.key));
    untracked(() => { for (const k of away) { const a = !now.has(k) && rooms.peek().get(k); if (a) void readAgain(a.scope); } });
    away = now;
  });
  // One sheet at the window's edge at a time, and none for a workspace the person has left.
  effect(() => { if (activitySheet.value) untracked(() => { closeDiscussions(); closeShelf(); }); });
  effect(() => { if (discussionSheet.value || shelfSheet.value) untracked(closeActivity); });
  effect(() => { const key = activeTeamScope.value?.key, s = activitySheet.peek(); if (s && s.key !== key) untracked(closeActivity); });
}

/** For tests: a window that has just opened, with what is stored on this computer. */
export function resetActivityForTests(): void {
  for (const d of due.values()) clearTimeout(d.timer);
  due.clear(); wrote.clear(); told.clear(); reads.clear(); rooms.value = new Map(); marks.value = storedMarks() ?? {}; activitySheet.value = null;
}
