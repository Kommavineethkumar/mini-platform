// The team shelf, the shell's side (docs/design/collaboration-framework.md, "Team shelf"): the few items a workspace or project is
// working from, kept live from the core room `shelf`, and what a person does with it: keep, take off, add a line, move, open. The
// rules are in teamShelfLogic.ts, the sheet in frame/TeamShelf.tsx.
//
// A change is written before it shows: what a person sees here is what the team sees. When it does not go through they are told so,
// and nothing is sent later behind their back.
import { computed, effect, signal, untracked } from "@preact/signals";
import { collabScopeKey, type CollabScope, type ContextsTree, type MiniEvent } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { DID_SHELF } from "@mini/types/teamActivity";
import { RULE_VIA } from "@mini/types/teamRules";
import { HostError, explain } from "../api/client";
import { announce } from "./announce";
import { parseCoreDoc, readCoreRoom, roomClosed, writeCoreRoom, type CoreOp } from "./coreRooms";
import { activeTeamScope, closeDiscussions, discussionSheet, eventIn, openItemOf } from "./itemDiscussions";
import { afterRead, missedOps, patchEntries, startedOver } from "./itemDiscussionsLogic";
import { CORE } from "./layout";
import { PREVIEW } from "./packPreview";
import { selfWindowId } from "./runtimeBus";
import { didTaps, type DoneItem, itemDid, itemMoment, sharedRef, sharedViews, type SharedView, onShowIn } from "./sharedItems";
import { appById, connection, contexts, eventTaps, toast } from "./store";
import { SHELF_MAX, cleanNote, firstPos, moved, parseShelfEntry, retitled, shelfOrder, shelfValue, type ShelfEntry } from "./teamShelfLogic";

// ---------------------------------------------------------------- the sheet

/** Whose shelf the sheet shows; null when it is closed. */
export const shelfSheet = signal<CollabScope | null>(null);
export const closeShelf = (): void => { shelfSheet.value = null; };
export function openShelf(scope: CollabScope | null = activeTeamScope.peek()): void { if (scope) shelfSheet.value = scope; }

// ---------------------------------------------------------------- the last one seen, on this computer

const LAST_KEY = "mini.shelf.last.v1";
/** Workspaces and projects whose shelf is remembered. */
const LAST_MAX = 12;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
type Last = Record<string, { account: string; entries: { id: string; value: unknown; seq: number }[] }>;
function readLast(): Last {
  try { const v: unknown = JSON.parse(ls?.getItem(LAST_KEY) ?? "{}"); return v && typeof v === "object" && !Array.isArray(v) ? (v as Last) : {}; } catch { return {}; }
}
function writeLast(next: Last): void {
  if (PREVIEW) return;
  try { if (Object.keys(next).length) ls?.setItem(LAST_KEY, JSON.stringify(next)); else ls?.removeItem(LAST_KEY); } catch { /* shown for this session only */ }
}
const lastKey = (s: CollabScope): string => `${s.self?.id ?? ""}|${s.key}`;
function remember(s: CollabScope, entries: ReadonlyMap<string, ShelfEntry> | null): void {
  const { [lastKey(s)]: _old, ...rest } = readLast();
  if (!entries?.size || !s.account) { writeLast(rest); return; }
  const kept = shelfOrder(entries.values()).slice(0, SHELF_MAX).map((e) => ({ id: e.id, value: shelfValue(e), seq: e.seq }));
  writeLast(Object.fromEntries([...Object.entries(rest), [lastKey(s), { account: s.account, entries: kept }] as const].slice(-LAST_MAX)));
}
/** Read like any entry: what is stored on this computer came from teammates too. */
function lastSeen(s: CollabScope): ReadonlyMap<string, ShelfEntry> {
  const was = readLast()[lastKey(s)]?.entries;
  return new Map((Array.isArray(was) ? was : []).map((e) => (e && typeof e === "object" ? parseShelfEntry(e) : null)).filter((e) => e !== null).map((e) => [e.id, e]));
}
/**
 * An account that is no longer on this computer leaves nothing of its team's here, and nor does a workspace or project the person is
 * no longer in. Which those are is known only while the account is online.
 */
function forgetGone(accounts: ContextsTree["accounts"]): void {
  const here = new Map(accounts.filter((a) => a.status !== "signed_out").map((a) => [a.id, a]));
  const inside = (l: Last[string] | undefined, key: string): boolean => {
    const a = here.get(l?.account ?? "");
    if (a?.status !== "online") return !!a;
    return a.orgs.some((o) => o.workspaces.some((w) => {
      const ids = { account: a.id, orgId: o.id, workspaceId: w.id };
      return key.endsWith(`|${collabScopeKey("workspace", ids)}`) || w.projects.some((p) => key.endsWith(`|${collabScopeKey("project", { ...ids, projectId: p.id })}`));
    }));
  };
  const was = readLast(), kept = Object.entries(was).filter(([key, l]) => inside(l, key));
  if (kept.length !== Object.keys(was).length) writeLast(Object.fromEntries(kept));
}

// ---------------------------------------------------------------- the shelf, live

export interface Shelf {
  scope: CollabScope;
  /** The room's seq this holds. */
  head: number;
  /** `failed`: the Portal did not answer; `entries` is what was known before. */
  status: "loading" | "ready" | "failed";
  entries: ReadonlyMap<string, ShelfEntry>;
}
const shelves = signal<ReadonlyMap<string, Shelf>>(new Map());
export const shelfOf = (scope: Pick<CollabScope, "key">): Shelf | undefined => shelves.value.get(scope.key);

function put(scope: CollabScope, change: Partial<Shelf>): void {
  const cur = shelves.peek().get(scope.key);
  if (!cur && !change.status) return;
  const next = { ...(cur ?? { head: 0, status: "loading" as const, entries: new Map() }), scope, ...change };
  shelves.value = new Map(shelves.peek()).set(scope.key, next);
  if (next.status === "ready" && next.entries !== cur?.entries) remember(scope, next.entries);
}

const reads = new Map<string, Promise<void>>();
/** Read what the shelf holds since it was last read; the whole of it the first time and after a failure. One read at a time. */
export function loadShelf(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key), have = shelves.peek().get(scope.key), whole = have?.status !== "ready";
  // Also when a read from before the person left and came back is under way: its answer needs a shelf to go to.
  if (!have) put(scope, { status: "loading", entries: lastSeen(scope) });
  if (under) return under;
  if (have && whole && !have.entries.size) put(scope, { status: "loading" });
  const since = whole ? 0 : have.head, lost = () => startedOver(since, shelves.peek().get(scope.key));
  const read = (async () => {
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "shelf", since);
      const cur = shelves.peek().get(scope.key);
      again = lost();
      if (again || !doc || !cur) return;
      // What was known from before a failure or from this computer is older than any whole read, whatever its numbers say.
      put(scope, { status: "ready", ...afterRead(whole ? { head: 0, entries: new Map() } : cur, since, doc, parseShelfEntry) });
    } catch (e) {
      const cur = shelves.peek().get(scope.key);
      again = lost();
      if (again || !cur) return;
      // No longer this person's to see. Anything else is a Portal that did not answer: what is known stays.
      const closed = roomClosed(e);
      if (closed) remember(scope, null);
      put(scope, { status: "failed", ...(closed ? { entries: new Map() } : {}) });
    } finally { reads.delete(scope.key); if (again) await loadShelf(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}
/** Something changed that a read under way may have missed: read once more after it. */
const readAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => loadShelf(scope)) ?? loadShelf(scope);

/** Whether the Portal of this scope can be asked, as far as this window knows. */
export const reachable = (scope: Pick<CollabScope, "account">): boolean =>
  connection.value === "online" && !["offline", "signed_out"].includes(contexts.value?.accounts.find((a) => a.id === scope.account)?.status ?? "");
/** Shown from memory: a teammate may have changed it since. */
export const shelfIsOld = (scope: CollabScope): boolean => shelfOf(scope)?.status === "failed" || !reachable(scope);

// ---------------------------------------------------------------- changing it

const session = `shelf-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
const TRIES = 4;
/** Something to tell the person as it is. */
class Told extends Error {}

/** Why a change did not go through. */
export function whyNot(e: unknown): string {
  if (e instanceof Told) return e.message;
  if (e instanceof HostError) {
    if (e.status === 403) return "You can look at this shelf but not change it.";
    if (e.status === 413) return "The team shelf is full. Take something off first.";
    if (e.code !== "upstream_error") return explain(e);
  }
  return "Mini cannot reach your team right now. Try again when you are connected.";
}

/**
 * Write what `plan` makes of the shelf as it is now, each entry only as the one that was seen (`ifSeq`). When a teammate changed
 * it first, nothing of theirs is written over: the shelf is read again and the plan made anew.
 */
async function change(scope: CollabScope, plan: (now: ReadonlyMap<string, ShelfEntry>) => { set?: ShelfEntry[]; del?: ShelfEntry }): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    if (shelves.peek().get(scope.key)?.status !== "ready") {
      await loadShelf(scope);
      if (shelves.peek().get(scope.key)?.status !== "ready") throw new Told("Mini cannot reach your team right now. Try again when you are connected.");
    }
    const now = shelves.peek().get(scope.key)?.entries ?? new Map<string, ShelfEntry>();
    const { set = [], del } = plan(now);
    const ops: CoreOp[] = [...set.map((e) => ({ op: "set" as const, id: e.id, value: shelfValue(e), ifSeq: now.get(e.id)?.seq ?? 0 })), ...(del ? [{ op: "del" as const, id: del.id, ifSeq: del.seq }] : [])];
    if (!ops.length) return;
    const r = await writeCoreRoom(scope, "shelf", session, ops);
    if (r?.applied.length) {
      const cur = shelves.peek().get(scope.key), entries = new Map(cur?.entries);
      for (const a of r.applied) {
        const e = set[a.i];
        // Its own event was quicker, and maybe a teammate's after it.
        if (a.seq <= (cur?.head ?? 0)) continue;
        if (!e) entries.delete(ops[a.i]?.id ?? ""); else if ((entries.get(e.id)?.seq ?? 0) < a.seq) entries.set(e.id, { ...e, seq: a.seq });
      }
      // Its head stays: a change between ours and the last one read has still to arrive.
      put(scope, { entries });
    }
    if (r && !r.rejected.length) return;
    await readAgain(scope);
    // Part of it stands (only a move that writes several can): what is there now is shown, and trying again would move twice.
    if (r?.applied.length) return;
    if (r?.rejected.some((x) => x.code !== "conflict")) break;
  }
  throw new Told("Someone else was changing the shelf at the same time. Try again.");
}

const itemId = (v: Pick<SharedView, "appId" | "key">): string => discussionEntryId(v.appId, v.key);
const refused = (what: string, e: unknown): void => { toast(`${what} ${whyNot(e)}`, { icon: "warn" }); };

/** An item's entry, when the team keeps it. */
export const keptEntry = (v: Pick<SharedView, "scope" | "appId" | "key">): ShelfEntry | undefined => shelfOf(v.scope)?.entries.get(itemId(v));

/** Put an item on the shelf, in front. */
export async function keepForTeam(v: Pick<SharedView, "scope" | "appId" | "viewId" | "key" | "title" | "discussion">): Promise<boolean> {
  const id = itemId(v), at = Date.now(), by = { id: v.scope.self?.id ?? "", name: v.scope.self?.name || "A teammate" };
  let there = false;
  try {
    await change(v.scope, (now) => {
      there = now.has(id);
      if (there) return {};
      if (now.size >= SHELF_MAX) throw new Told(`The team shelf holds ${SHELF_MAX} things. Take something off first.`);
      return { set: [{ id, app: v.appId, view: v.viewId, key: v.key, title: v.title, by, at, pos: firstPos(shelfOrder(now.values())), seq: 0 }] };
    });
  } catch (e) { refused("Not kept.", e); return false; }
  if (!there) { itemDid(v, DID_SHELF); itemMoment(v, { m: "kept" }); }
  toast(there ? "It is on the team shelf already" : `${v.title} is on the team shelf`, shelfSheet.peek() ? {} : { action: "Show shelf", onAction: () => openShelf(v.scope) });
  return true;
}

/** As above without a word to the person, for something larger that says it itself (starterMake.ts, teamRulesRun.ts). "there" when the team
 *  had it already, and null when it is not there after. */
export async function keepQuietly(scope: CollabScope, item: { appId: string; viewId?: string; key: string; title: string; /** What kept it for the person: a rule of the team's. */ via?: string }): Promise<"put" | "there" | null> {
  const id = itemId(item), by = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
  let there = false;
  try {
    await change(scope, (now) => {
      there = now.has(id);
      if (there) return {};
      if (now.size >= SHELF_MAX) throw new Told("The team shelf is full.");
      return { set: [{ id, app: item.appId, view: item.viewId, key: item.key, title: item.title, by, ...(item.via ? { via: item.via } : {}), at: Date.now(), pos: firstPos(shelfOrder(now.values())), seq: 0 }] };
    });
    return there ? "there" : "put";
  } catch { return null; }
}
/** Take off what `keepQuietly` put on. With `via`, only while it is as that put it for this person: false when a teammate has kept it anew or
 *  written a line on it since. Thrown when Mini could not reach the team. */
export async function dropQuietly(scope: CollabScope, item: { appId: string; key: string; via?: string }): Promise<boolean> {
  let mine = true;
  await change(scope, (now) => { const del = now.get(itemId(item)); mine = !del || !item.via || (del.by.id === scope.self?.id && del.via === item.via && !del.note); return del && mine ? { del } : {}; });
  return mine;
}

/** Its owner took the item back (state/takenBack.ts): nobody can open it from the shelf any more. Thrown when it does not go through. */
export async function offShelf(scope: CollabScope, id: string): Promise<void> {
  let was: ShelfEntry | undefined;
  await change(scope, (now) => { was = now.get(id) ?? was; const del = now.get(id); return del ? { del } : {}; });
  if (was) backed.set(sharedRef(scope.key, was.app, was.key), { was, at: Date.now() });
}
/** What went off with its owner's item. Shared again within a minute, which is Undo in its app, it stands where it was. */
const backed = new Map<string, { was: ShelfEntry; at: number }>();
const UNDO_MS = 60_000;
function sharedAgain(item: DoneItem): void {
  const ref = sharedRef(item.scope.key, item.appId, item.key), b = backed.get(ref);
  if (b && backed.delete(ref) && Date.now() - b.at < UNDO_MS) void putBack(item.scope, { ...b.was, title: item.title });
}

/** Take an item off, with Undo, which puts back what was there: its line, its place, and who kept it. */
export async function takeOffShelf(scope: CollabScope, id: string): Promise<boolean> {
  let was: ShelfEntry | undefined;
  try { await change(scope, (now) => { was = now.get(id) ?? was; const del = now.get(id); return del ? { del } : {}; }); }
  catch (e) { refused("Still on the shelf.", e); return false; }
  const gone = was;
  if (gone) toast(`${gone.title} is off the team shelf`, { action: "Undo", undo: true, onAction: () => { void putBack(scope, gone); } });
  return true;
}
async function putBack(scope: CollabScope, e: ShelfEntry): Promise<void> {
  try { await change(scope, (now) => (now.has(e.id) ? {} : { set: [e] })); announce(`${e.title} is on the team shelf again.`); }
  catch (err) { refused("Not put back.", err); }
}

/** Why a line was not saved, and the teammate's newer line it says, which the person has then seen. */
export interface NoteRefused { why: string; newer?: { note?: string } }
/** Change the line under an item, from the one the person saw (`was`). Null when done. A newer line is never written over unseen. */
export async function setShelfNote(scope: CollabScope, id: string, text: string, was: string | undefined): Promise<NoteRefused | null> {
  const note = cleanNote(text);
  let newer: NoteRefused["newer"];
  try {
    await change(scope, (now) => {
      const e = now.get(id);
      if (!e) throw new Told("A teammate has taken this off the shelf.");
      if (e.note === note) return {};
      if (e.note !== was) newer = { note: e.note };
      if (newer) throw new Told(e.note ? `A teammate changed this line to “${e.note}”. Save again to use yours.` : "A teammate has cleared this line. Save again to use yours.");
      const { note: _old, ...rest } = e;
      return { set: [{ ...rest, title: shownTitle(scope, e), ...(note ? { note } : {}) }] };
    });
    return null;
  } catch (e) { return { why: whyNot(e), ...(newer ? { newer } : {}) }; }
}

/** The item was renamed (state/titleFollow.ts): its new title, if the shelf still says `from`. Quiet, and thrown when it does not go through. */
export const retitleOnShelf = (v: Pick<SharedView, "scope" | "appId" | "key" | "title">, from: string): Promise<void> =>
  change(v.scope, (now) => ({ set: retitled(now.get(itemId(v)), from, v.title) }));

/** Move an item one step up (-1) or down (1). */
export async function moveOnShelf(scope: CollabScope, id: string, step: -1 | 1): Promise<void> {
  try { await change(scope, (now) => ({ set: moved(shelfOrder(now.values()), id, step) })); }
  catch (e) { refused("Not moved.", e); return; }
  const order = shelfOrder(shelves.peek().get(scope.key)?.entries.values() ?? []);
  const at = order.findIndex((e) => e.id === id);
  if (at >= 0) announce(`Now ${at + 1} of ${order.length}.`);
}

// ---------------------------------------------------------------- what to show, here and on other pages

/** An item's name as it is known now: what its view says, else what the shelf has. */
function shownTitle(scope: Pick<CollabScope, "key">, e: ShelfEntry): string {
  for (const v of sharedViews.value.values()) if (v.scope.key === scope.key && v.appId === e.app && v.key === e.key) return v.title;
  return e.title;
}

export interface ShelfRow {
  id: string;
  /** The item's own key in its app, to tell whether another list has it too. */
  key: string;
  title: string;
  appId: string;
  /** The app's name, when it is here. */
  app?: string;
  note?: string;
  /** Who kept it: "you", or a teammate's name, and the agent that did it for them: "Asha via Claude". */
  by: string;
  at: number;
  /** Why it cannot be opened here, as a sentence; absent when it can. */
  blocked?: string;
  /** Opens the item, or says why it cannot. False when it did not open. */
  open: () => boolean;
}

/** Why an item of this app cannot be opened here, as a sentence; undefined when it can. */
export const blockedWords = (app: { enabled: boolean; manifest: { name: string } } | undefined): string | undefined =>
  !app ? "Its app is not installed here." : app.enabled !== true ? `${app.manifest.name} is turned off here.` : undefined;

/** Until the shelf was asked for, what this computer saw last, so that a page drawn at the start has it from its first paint. */
export function rowsOf(scope: CollabScope): ShelfRow[] {
  return shelfOrder((shelfOf(scope)?.entries ?? lastSeen(scope)).values()).map((e) => {
    const app = appById.value.get(e.app), title = shownTitle(scope, e);
    const blocked = blockedWords(app);
    return {
      id: e.id, key: e.key, title, appId: e.app, ...(app ? { app: app.manifest.name } : {}), ...(e.note ? { note: e.note } : {}),
      by: `${e.by.id === scope.self?.id ? "you" : e.by.name}${e.via === RULE_VIA ? " via a team rule" : e.via ? ` via ${e.via}` : ""}`, at: e.at, ...(blocked ? { blocked } : {}),
      open: () => {
        if (!blocked && openItemOf({ appId: e.app, key: e.key, viewId: e.view }, scope)) return true;
        toast(`${title} cannot be opened. ${blocked ?? "Its app did not open it."}`, { icon: "warn" });
        return false;
      },
    };
  });
}
/** The workspace or project in words: "Design". */
export const placeName = (s: Pick<CollabScope, "kind" | "label">): string => (s.kind === "project" ? s.label.project : undefined) ?? s.label.workspace;
/** The shelf of the workspace or project on screen, in order, for any page that shows it. Empty in a personal workspace. */
export const shelfRows = computed<readonly ShelfRow[]>(() => (activeTeamScope.value ? rowsOf(activeTeamScope.value).slice(0, SHELF_MAX) : []));

// ---------------------------------------------------------------- wiring

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function onEvent(ev: MiniEvent): void {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    for (const s of shelves.peek().values()) if (ev.type === "events.lagged" || !ev.account || ev.account === s.scope.account) void readAgain(s.scope);
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/shelf`) return;
  for (const s of shelves.peek().values()) {
    if (!eventIn(ev, s.scope)) continue;
    const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null;
    const doc = parseCoreDoc(ev.data);
    // A large change comes without its content, and one we have no start for cannot be put in its place: read them.
    if (!ops || s.status !== "ready" || missedOps(s.head, doc, ops.length)) { void readAgain(s.scope); continue; }
    put(s.scope, { head: Math.max(s.head, doc.head), entries: patchEntries(s.entries, doc, parseShelfEntry) });
  }
}

let wired = false;
/** Once per window: the shelf of the workspace on screen and of every item on show, live. */
export function wireShelf(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  didTaps.add(sharedAgain);
  effect(() => {
    const want = new Map<string, CollabScope>();
    for (const s of [activeTeamScope.value, shelfSheet.value, ...[...sharedViews.value.values()].map((v) => v.scope)]) if (s) want.set(s.key, s);
    untracked(() => {
      if ([...shelves.peek().keys()].some((k) => !want.has(k))) shelves.value = new Map([...shelves.peek()].filter(([k]) => want.has(k)));
      for (const [k, s] of want) if (!shelves.peek().has(k)) void loadShelf(s);
    });
  });
  // Back in reach: what could not be read, or may have changed since, is read again.
  let away = new Set<string>();
  effect(() => {
    const now = new Set([...shelves.value.values()].filter((s) => !reachable(s.scope)).map((s) => s.scope.key));
    untracked(() => { for (const k of away) { const s = !now.has(k) && shelves.peek().get(k); if (s) void readAgain(s.scope); } });
    away = now;
  });
  effect(() => { const accounts = contexts.value?.accounts; if (accounts) forgetGone(accounts); });
  // One sheet at the window's edge at a time, and none for a workspace the person has left.
  effect(() => { if (shelfSheet.value) untracked(closeDiscussions); });
  effect(() => { if (discussionSheet.value) untracked(closeShelf); });
  effect(() => { const s = shelfSheet.peek(), key = activeTeamScope.value?.key; if (s && s.key !== key && !untracked(() => onShowIn(s.key))) untracked(closeShelf); });
}

/** For tests: forget everything this window holds. */
export function resetShelfForTests(): void { shelves.value = new Map(); reads.clear(); backed.clear(); shelfSheet.value = null; }
