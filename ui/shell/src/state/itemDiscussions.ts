// Item discussions, the shell's side (docs/design/collaboration-framework.md, "Discussions"): the index of a workspace's or
// project's discussions, kept live; what I have read, on this computer; what each item on show has (`sharedInfos`); and which
// discussion the sheet shows. The messages themselves are itemThread.ts, loaded with the sheet. The rules are in
// itemDiscussionsLogic.ts.
//
// Nothing here makes a channel: that takes a message somebody sends. The index changes with a message, a button somebody presses, or
// the new name of an item it has (state/titleFollow.ts).
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, Context, Message, MiniEvent } from "@mini/types";
import { LINES_MAX, NONE_OFF, offAfter, type Off } from "@mini/types/discussionTidy";
import { discussionEntryId, discussionTitle, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { recordOfKey } from "@mini/types/recordLinks";
import { SHARED_PARAM, type SharedInfo } from "@mini/types/sharedItem";
import { HostError, api } from "../api/client";
import { scopeFor } from "./collabScope";
import { resolveContext } from "./contextSwitch";
import { parseCoreDoc, readCoreRoom, roomClosed, writeCoreRoom, type CoreAnswer, type CoreOp } from "./coreRooms";
import {
  DECISIONS_MAX, applyChange, decisionsFull, entryValue, infoFor, keepInfos, markSeq, marksKey, missedOps, parseEntry, parseMarks, patchIndex, afterRead, startedOver, seqIn, unreadIn,
  type DiscussedItem, type DiscussionChange, type DiscussionEntry, type Marks,
} from "./itemDiscussionsLogic";
import type { SharedTo } from "@mini/types/sharedItem";
import { isMadeApp } from "./inboxAppsLogic";
import type { InboxItem, NoteWords } from "./inboxLogic";
import { resetYoursForTests, saidThere, setYours, tidyYours, wireYours, yours } from "./itemYours";
import { yoursRows } from "./itemYoursLogic";
import { CORE } from "./layout";
import { remindSheet } from "./recordDueOpen";
import { selfWindowId } from "./runtimeBus";
import { onShowIn, openShared, sharedAsked, sharedInfos, sharedRef, sharedViews, type SharedView } from "./sharedItems";
import { appById, contexts, eventTaps, openView } from "./store";

const enc = encodeURIComponent;
/** The Portal's own id: a workspace or project reaches the shell as `<account>/<id>` or `<org>:<id>`. */
export const bareId = (id: string | undefined): string => (id ? id.slice(Math.max(id.lastIndexOf(":"), id.lastIndexOf("/")) + 1) : "");
/** A path under the scope's organisation, for `api.portal`. */
export const orgPath = (scope: CollabScope, path: string): string => `orgs/${enc(scope.orgId ?? "")}/${path}`;

// ---------------------------------------------------------------- the sheet

export type DiscussionSheet =
  /** One item's discussion. `hand`: with "Hand to a teammate" open, `to`: for this person, if the team has them. `back`: it was opened from the list. `mention`: this person is put into the comment being written. `look`: with "Ask for a look" open. `answer`: at the look that was asked for. */
  | { mode: "item"; item: DiscussedItem; hand?: boolean; to?: SharedTo; note?: string; look?: boolean; answer?: boolean; back?: boolean; mention?: { id: string; name: string } }
  | { mode: "list"; scope: CollabScope };
export const discussionSheet = signal<DiscussionSheet | null>(null);
export const closeDiscussions = (): void => { discussionSheet.value = null; };

export function openDiscussion(v: Pick<SharedView, "appId" | "key" | "title" | "scope"> & { viewId?: string }, o: { hand?: boolean; to?: SharedTo; note?: string; look?: boolean; answer?: boolean; back?: boolean; mention?: { id: string; name: string } } = {}): void {
  discussionSheet.value = { mode: "item", item: { appId: v.appId, ...(v.viewId ? { viewId: v.viewId } : {}), key: v.key, title: v.title, scope: talkScope(v) }, ...o };
}

/**
 * Where an item is discussed: where it is. The records of an app made in Builder are the whole workspace's, also with the app open in
 * a project, so what is said and asked about one is too (docs/design/made-app-links.md).
 */
export function talkScope(v: Pick<SharedView, "scope" | "appId" | "key">): CollabScope {
  const { scope } = v, tree = contexts.value;
  if (scope.kind !== "project" || !tree || v.appId.startsWith("dev.mini.") || !recordOfKey(v.key) || !scope.account) return scope;
  const ws = scopeFor({ ...tree, active: { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId } }, "team");
  return ws?.kind === "workspace" ? ws : scope;
}

/** The team scope this window works in, or null in a personal workspace. */
export const activeTeamScope = computed<CollabScope | null>(() => {
  const s = scopeFor(contexts.value, "team");
  return s && s.kind !== "personal" ? s : null;
});
export function openDiscussionList(): void {
  const scope = activeTeamScope.peek();
  if (scope) discussionSheet.value = { mode: "list", scope };
}

// ---------------------------------------------------------------- read marks, on this computer
// The Portal keeps them too (`POST …/read`); this copy answers at once, offline, and for discussions I only looked at.

const MARKS_KEY = "mini.discussions.read.v1";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function storedMarks(): Record<string, Marks> { try { return parseMarks(JSON.parse(ls?.getItem(MARKS_KEY) ?? "{}")); } catch { return {}; } }
const marks = signal<Record<string, Marks>>(storedMarks());

/** I have read this conversation up to `seq`. */
export function markRead(scope: CollabScope, conversation: string, seq: number): void {
  if (!scope.self || !scope.account) return;
  // Another window may have moved a mark since: start from what is stored.
  const now = ls ? storedMarks() : marks.peek();
  const next = markSeq(now, marksKey(scope.account, scope.self.id), conversation, seq);
  marks.value = next;
  if (next !== now) try { ls?.setItem(MARKS_KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}
export const readSeq = (scope: Pick<CollabScope, "account" | "self">, conversation: string): number =>
  (scope.account && scope.self ? seqIn(marks.value[marksKey(scope.account, scope.self.id)], conversation) : 0);

// ---------------------------------------------------------------- the index

export interface DiscussionIndex {
  scope: CollabScope;
  /** The room's seq this holds. */
  head: number;
  status: "loading" | "ready" | "failed";
  entries: ReadonlyMap<string, DiscussionEntry>;
  /** The settled items whose line left to keep the index short. */
  off: Off;
}
const indexes = signal<ReadonlyMap<string, DiscussionIndex>>(new Map());
export const indexOf = (scope: Pick<CollabScope, "key">): DiscussionIndex | undefined => indexes.value.get(scope.key);
export const entryOf = (i: Pick<DiscussedItem, "scope" | "appId" | "key">): DiscussionEntry | undefined => indexOf(talkScope(i))?.entries.get(discussionEntryId(i.appId, i.key));
/** The item has a discussion whose line left the index: the seq of the newest message the line knew. */
export const offIndex = (i: Pick<DiscussedItem, "scope" | "appId" | "key">): number | undefined => indexOf(talkScope(i))?.off.items.get(discussionEntryId(i.appId, i.key));

function putIndex(scope: CollabScope, change: Partial<DiscussionIndex>): void {
  const cur = indexes.peek().get(scope.key) ?? { scope, head: 0, status: "loading" as const, entries: new Map(), off: NONE_OFF };
  indexes.value = new Map(indexes.peek()).set(scope.key, { ...cur, scope, ...change });
}

const reads = new Map<string, Promise<void>>();
/** Read what the index holds since it was last read; the whole room the first time. One read at a time per scope. */
export function loadIndex(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key), have = indexes.peek().get(scope.key), first = have?.status !== "ready";
  // Also when a read from before the person left and came back is under way: its answer needs an index to go to.
  if (under ? !have : first) putIndex(scope, { status: "loading" });
  if (under) return under;
  const since = first ? 0 : have.head, lost = () => startedOver(since, indexes.peek().get(scope.key));
  const read = (async () => {
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "items", since);
      const cur = indexes.peek().get(scope.key);
      again = lost();
      if (again || !doc || !cur) return;
      putIndex(scope, { status: "ready", ...afterRead(cur, since, doc, parseEntry), off: offAfter(cur.off, since, doc) });
      if (first && doc.entries.length) void learnMarks(scope);
      if (first) { const known = indexes.peek().get(scope.key)?.entries; if (known) tidyYours(scope, (id) => known.has(id)); }
    } catch (e) {
      again = lost();
      if (again) return;
      // Offline: what is known stays, and the next resync reads again. No longer this person's to see, or a Portal without the room: nothing.
      const cur = indexes.peek().get(scope.key), closed = roomClosed(e);
      if (cur && (first || closed)) putIndex(scope, { status: "failed", ...(closed ? { head: 0, entries: new Map(), off: NONE_OFF } : {}) });
    } finally { reads.delete(scope.key); if (again) await loadIndex(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}

/** Something changed that a read under way may have missed: read once more after it. */
const readAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => loadIndex(scope)) ?? loadIndex(scope);

/** What I read on another computer: the Portal's marks for the discussions I am in. */
async function learnMarks(scope: CollabScope): Promise<void> {
  if (!scope.account || !scope.self) return;
  try {
    const r = await api.portal<{ conversations?: { id?: unknown; title?: unknown; mine?: { address?: unknown; readSeq?: unknown }[] }[] }>(scope.account, "GET", orgPath(scope, "conversations?kind=channel"));
    const mine = `user:${scope.self.id}`;
    for (const c of Array.isArray(r.conversations) ? r.conversations : []) {
      const seq = Array.isArray(c.mine) ? c.mine.find((m) => m?.address === mine)?.readSeq : undefined;
      if (typeof c.id === "string" && parseDiscussionTitle(c.title) && Number.isSafeInteger(seq) && (seq as number) > 0) markRead(scope, c.id, seq as number);
    }
  } catch { /* what this computer knows is enough */ }
}

const session = `items-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
/** An entry of ours the Portal took. The index's head stays: a change between ours and the last one read has still to arrive. */
function putWritten(scope: CollabScope, e: DiscussionEntry, seq: number): void {
  const cur = indexes.peek().get(scope.key);
  if (cur && seq > cur.head && (cur.entries.get(e.id)?.seq ?? 0) < seq) putIndex(scope, { entries: new Map(cur.entries).set(e.id, { ...e, seq }) });
}
/**
 * The item was renamed: its new title in the index, if that still says `from`. One try: whoever changed the entry at the same
 * moment wrote the item's name as they saw it.
 */
export async function retitleDiscussion(v: Pick<SharedView, "scope" | "appId" | "key" | "title">, from: string): Promise<void> {
  const e = untracked(() => entryOf(v));
  if (!e || e.title !== from || v.title === from) return;
  const next = { ...e, title: v.title };
  const scope = untracked(() => talkScope(v)), r = await writeCoreRoom(scope, "items", session, [{ op: "set", id: e.id, value: entryValue(next), ifSeq: e.seq }]);
  if (r?.applied[0]) putWritten(scope, next, r.applied[0].seq);
}

/** What a discussion's item is called once its owner has taken it back (state/takenBack.ts). What people said stays theirs. */
export const NO_LONGER_SHARED = "Something no longer shared";
/** Take the item's name off its line in the index. Shared again, it gets its name back when it is opened (state/titleFollow.ts). */
export async function untitleDiscussion(scope: CollabScope, id: string): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    if (i || indexes.peek().get(scope.key)?.status !== "ready") await readAgain(scope);
    const index = indexes.peek().get(scope.key), e = index?.entries.get(id);
    if (index?.status !== "ready") throw new Error("out of reach");
    if (!e || e.title === NO_LONGER_SHARED) return;
    const next = { ...e, title: NO_LONGER_SHARED };
    const r = await writeCoreRoom(scope, "items", session, [{ op: "set", id, value: entryValue(next), ifSeq: e.seq }]);
    if (r?.applied[0]) putWritten(scope, next, r.applied[0].seq);
    if (!r?.rejected.length) return;
  }
  throw new Error("still changing");
}

const TRIES = 4;
/** The oldest settled lines leave the index (discussionsTidy.ts), if there are any. Whether some did. */
const tidy = (scope: CollabScope, full: boolean): Promise<boolean> => import("./discussionsTidy").then((m) => m.tidyIndex(scope, session, full)).catch(() => false);
/** Write one line. A room that is full first gives up what is settled, once. */
async function writeLine(scope: CollabScope, op: CoreOp): Promise<CoreAnswer | null> {
  const full = (e: unknown) => e instanceof HostError && e.status === 413;
  try { return await writeCoreRoom(scope, "items", session, [op]); } catch (e) { if (!full(e) || !(await tidy(scope, true))) throw full(e) ? cannotList(scope) : e; }
  try { return await writeCoreRoom(scope, "items", session, [op]); } catch (e) { throw full(e) ? cannotList(scope) : e; }
}
const cannotList = (s: CollabScope): Error => new Error(`This ${s.kind} cannot list more discussions. Finish and resolve some older ones first.`);

/**
 * Put a change on the item's entry. Someone else's change that came first is kept: this one is put on top of theirs and tried
 * again. Throws when the Portal cannot be reached or does not take it. `no` says why a change does not hold on top of theirs.
 */
export async function changeEntry(item: DiscussedItem, conversation: string, change: DiscussionChange, no?: (now: DiscussionEntry | null) => string | null): Promise<void> {
  const base = { app: item.appId, ...(item.viewId ? { view: item.viewId } : {}), key: item.key, title: item.title, conversation };
  let current: DiscussionEntry | null = untracked(() => entryOf(item)) ?? null;
  let ifSeq = current?.seq ?? 0;
  for (let i = 0; i < TRIES; i++) {
    const why = no?.(current);
    if (why) throw new Error(why);
    if (change.kind === "decide" && decisionsFull(current, change.decision.id, change.instead)) throw new Error(`This item has ${DECISIONS_MAX} decisions already. Replace one, or take one off first.`);
    const next = applyChange(current, base, change), value = entryValue(next);
    // Nobody's Mini reads an entry without a name, so writing one would hide the discussion.
    if (!next.title) throw new Error("Mini does not know this item's name yet. Open the item, then try again.");
    if (current && JSON.stringify(value) === JSON.stringify(entryValue(current))) return;
    const r = await writeLine(item.scope, { op: "set", id: next.id, value, ifSeq });
    const done = r?.applied[0];
    if (done) {
      putWritten(item.scope, next, done.seq);
      if (!ifSeq && (untracked(() => indexOf(item.scope))?.entries.size ?? 0) > LINES_MAX) void tidy(item.scope, false);
      return;
    }
    const now = r?.rejected[0]?.current as { value?: unknown; seq?: unknown; tomb?: unknown } | undefined;
    if (r?.rejected[0]?.code !== "conflict") break;
    // A line that left the index meanwhile is put back as it was known; one this Mini cannot read is written over, still only as
    // the one that was seen.
    const seq = typeof now?.seq === "number" ? now.seq : 0, gone = !now || now.tomb === true;
    current = gone ? current : parseEntry({ id: next.id, value: now.value, seq });
    ifSeq = gone ? 0 : seq;
  }
  throw new Error("Someone else was changing this at the same time. Try again.");
}

// ---------------------------------------------------------------- what is yours (itemYours.ts)

type Which = Pick<DiscussedItem, "scope" | "appId" | "key">;
const yoursId = (i: Which): string => discussionEntryId(i.appId, i.key);
/** Is this an item the person hears about: by choice, or because they wrote in it or it is with them? */
export const itemIsYours = (i: Which): boolean => yours(i.scope, yoursId(i), entryOf(i));
export const tellMe = (i: Which, on: boolean): void => setYours(i.scope, yoursId(i), on, untracked(() => entryOf(i)));
export const wroteIn = (i: Which): void => saidThere(i.scope, yoursId(i));
/** The discussions that are theirs in a workspace or project, and how many of them have comments they have not read. */
export const yoursIn = (scope: CollabScope): ReturnType<typeof yoursRows> =>
  yoursRows(indexOf(scope)?.entries.values() ?? [], (e) => yours(scope, e.id, e), (e) => unreadIn(e, readSeq(scope, e.conversation), scope.self?.id));

// ---------------------------------------------------------------- what each item on show has

const infos = computed<ReadonlyMap<string, SharedInfo>>(() => {
  const out = new Map<string, SharedInfo>();
  for (const v of sharedViews.value.values()) {
    // The app has its own place to talk about this item. Nothing on offer here: no button, count, menu row or hand-over.
    if (v.discussion === false) continue;
    const e = entryOf(v), { capabilities: { canWrite }, ...scope } = talkScope(v);
    out.set(sharedRef(v.scope.key, v.appId, v.key), {
      ...infoFor(e, canWrite || offIndex(v) !== undefined, e ? readSeq(scope, e.conversation) : 0, scope.self?.id),
      // Whoever may only look can still open the task a record has, choose when they hear that it is due, and hear what is new on it.
      ...(recordOfKey(v.key) ? { asks: [...(canWrite ? ["approve" as const] : []), "board" as const, ...(canWrite ? ["answer" as const] : []), "remind" as const, ...(isMadeApp(v.appId) ? ["follow" as const] : [])] } : {}),
    });
  }
  return out;
});

// ---------------------------------------------------------------- opening an item from its discussion

/**
 * Bring up the item itself, when its app is here. What names it came from a teammate, so it goes through `openShared`. `scope`:
 * where it is. A key means nothing in another workspace, so an item of one that is not in front opens there.
 */
export function openItemOf(item: Pick<DiscussedItem, "appId" | "key" | "viewId">, scope?: CollabScope): boolean {
  if (scope?.account && scope.workspaceId && scope.key !== activeTeamScope.peek()?.key) {
    const at = { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
    if (!appById.peek().has(item.appId)) return false;
    openShared(item.appId, item.key, item.viewId, at);
    return true;
  }
  return appById.peek().get(item.appId)?.enabled === true && openShared(item.appId, item.key, item.viewId) !== null;
}

/**
 * Open the item a discussion's channel is about, with the discussion beside it. False when the title does not lead to one (a
 * title with only a hash, for an item the index does not have): the caller shows the conversation in Portal instead.
 */
export async function openDiscussed(title: string, where: Context): Promise<boolean> {
  const ref = parseDiscussionTitle(title), tree = contexts.peek();
  const scope = tree ? scopeFor({ ...tree, active: where }, "team") : null;
  if (!ref || ref.appId === CORE || !scope || scope.kind === "personal") return false;
  if (!ref.key && untracked(() => indexOf(scope))?.status !== "ready") await loadIndex(scope);
  const entry = entryFor(untracked(() => indexOf(scope))?.entries ?? new Map(), title);
  const key = ref.key ?? entry?.key;
  if (!key) return false;
  const app = appById.peek().get(ref.appId);
  const view = app?.manifest.views.find((v) => v.id === entry?.view && v.unlisted !== true)?.id;
  const elsewhere = activeTeamScope.peek()?.key !== scope.key;
  // In this workspace, an app that is not here has nothing to open, and the discussion can still be read.
  if (elsewhere || app?.enabled) openView({ appId: ref.appId, ...(view ? { viewId: view } : {}), params: { [SHARED_PARAM]: key }, context: where });
  openDiscussion({ appId: ref.appId, ...(view ? { viewId: view } : {}), key, title: entry?.title ?? "", scope });
  return true;
}

/** The workspace or project an inbox row comes from, as this person is in it. Null for one they are not in any more, or that has no team. */
export function teamOfRow({ account, org, note }: Pick<InboxItem, "account" | "org" | "note">): CollabScope | null {
  const tree = contexts.peek(), at = bareId(note.workspaceId ?? "");
  const where = at ? resolveContext(tree, { account, org: bareId(org), workspace: `${account}/${at}`, ...(note.projectId ? { project: bareId(note.projectId) } : {}) }) : null;
  const scope = tree && where && (!note.projectId || where.project) ? scopeFor({ ...tree, active: where }, "team") : null;
  return scope?.kind === "personal" ? null : scope;
}

/** Who the item a mention in a discussion is about is with now: null when with nobody, undefined when that cannot be read here. */
export async function withNow(it: InboxItem): Promise<DiscussionEntry["with"] | null | undefined> {
  const scope = teamOfRow(it), { note } = it;
  if (!scope) return undefined;
  await loadIndex(scope);
  const index = untracked(() => indexOf(scope)), entry = index?.status === "ready" ? entryFor(index.entries, note.title ?? "") : undefined;
  return entry && (entry.with ?? null);
}

/** An entry by its channel's title: under its own id when the title has the key, else by looking. */
function entryFor(entries: ReadonlyMap<string, DiscussionEntry>, title: string): DiscussionEntry | undefined {
  const ref = parseDiscussionTitle(title);
  if (!ref) return undefined;
  return ref.key ? entries.get(discussionEntryId(ref.appId, ref.key)) : [...entries.values()].find((e) => discussionTitle(e.app, e.key) === title);
}

/** The item a mention in a discussion is about, where the index of its workspace has it. */
export function discussedIn({ account, org, note }: InboxItem): { scope: CollabScope; entry: DiscussionEntry } | undefined {
  if (typeof note.title !== "string" || !parseDiscussionTitle(note.title)) return undefined;
  for (const { scope: s, entries } of indexes.value.values()) {
    const here = s.kind === "project" ? bareId(note.projectId ?? "") === bareId(s.projectId) : !note.projectId;
    if (s.account !== account || bareId(s.orgId) !== bareId(org) || bareId(note.workspaceId ?? "") !== bareId(s.workspaceId) || !here) continue;
    const entry = entryFor(entries, note.title);
    return entry && { scope: s, entry };
  }
  return undefined;
}

/** The message and its notification are written by the Portal within moments of each other. */
const SAME_HAND_OVER_MS = 30_000;

/** The words the inbox uses for a mention in a discussion: the item's name where the index of its workspace has it. */
export const noteWords: NoteWords = {
  app: (id) => appById.value.get(id)?.manifest.name,
  item: (it) => discussedIn(it)?.entry.title,
  me: (account) => bareId(contexts.value?.accounts.find((a) => a.id === account)?.user.id) || undefined,
  // The index keeps the last hand-over: a notification of an earlier one, by hand or not, is not told as this one.
  via: (it) => {
    const w = discussedIn(it)?.entry.with;
    return w && Math.abs(w.at - it.note.createdAt) < SAME_HAND_OVER_MS ? w.via : undefined;
  },
};

/** A reply given from the inbox, put in the index so everyone's counts have it. Where the index is not here, the next person to open the discussion puts it right. */
export async function noteSaid(it: InboxItem, m: Pick<Message, "seq" | "at" | "conversation">): Promise<void> {
  const at = untracked(() => discussedIn(it));
  if (!at?.scope.self || at.entry.conversation !== m.conversation) return;
  const { scope, entry } = at;
  markRead(scope, m.conversation, m.seq);
  saidThere(scope, entry.id);
  await changeEntry({ appId: entry.app, ...(entry.view ? { viewId: entry.view } : {}), key: entry.key, title: entry.title, scope }, m.conversation,
    { kind: "said", seq: m.seq, at: m.at, by: { id: at.scope.self.id, name: at.scope.self.name || "A teammate" } }).catch(() => {});
}

/** An item's name as it is known now: what its view says, else what the index has. Empty when nobody said. */
export function titleOf(item: DiscussedItem): string {
  for (const v of sharedViews.value.values()) if (v.appId === item.appId && v.key === item.key && talkScope(v).key === item.scope.key) return v.title;
  return entryOf(item)?.title ?? item.title;
}

// ---------------------------------------------------------------- wiring

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Is a host event about this scope? Events carry the Portal's own ids. */
export function eventIn(ev: MiniEvent, scope: CollabScope): boolean {
  const at = isObj(ev.scope) ? ev.scope : {};
  return ev.account === scope.account && typeof ev.orgId === "string" && bareId(ev.orgId) === bareId(scope.orgId) && at.kind === scope.kind
    && (scope.kind === "project" ? bareId(String(at.projectId ?? "")) === bareId(scope.projectId) : bareId(String(at.workspaceId ?? "")) === bareId(scope.workspaceId));
}

function onEvent(ev: MiniEvent): void {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    for (const i of indexes.peek().values()) if (ev.type === "events.lagged" || !ev.account || ev.account === i.scope.account) void readAgain(i.scope);
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/items`) return;
  for (const i of indexes.peek().values()) {
    if (!eventIn(ev, i.scope)) continue;
    const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null;
    const doc = parseCoreDoc(ev.data);
    // A large change comes without its content, and one we have no start for cannot be put in its place: read them.
    if (!ops || i.status !== "ready" || missedOps(i.head, doc, ops.length)) { void readAgain(i.scope); continue; }
    putIndex(i.scope, { head: Math.max(i.head, doc.head), entries: patchIndex(i.entries, doc), off: offAfter(i.off, 0, doc) });
  }
}

let wired = false;
/** Once per window: the index for the workspace on screen and for every item on show, live. */
export function wireDiscussions(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  wireYours();
  try { window.addEventListener("storage", (e) => { if (e.key === MARKS_KEY) marks.value = storedMarks(); }); } catch { /* no window */ }
  effect(() => {
    const want = new Map<string, CollabScope>();
    if (activeTeamScope.value) want.set(activeTeamScope.value.key, activeTeamScope.value);
    for (const v of sharedViews.value.values()) for (const s of [v.scope, talkScope(v)]) want.set(s.key, s);
    const sheet = discussionSheet.value;
    if (sheet) { const s = sheet.mode === "item" ? sheet.item.scope : sheet.scope; want.set(s.key, s); }
    untracked(() => {
      if ([...indexes.peek().keys()].some((k) => !want.has(k))) indexes.value = new Map([...indexes.peek()].filter(([k]) => want.has(k)));
      for (const [k, s] of want) if (!indexes.peek().has(k)) void loadIndex(s);
    });
  });
  effect(() => { const next = infos.value; sharedInfos.value = keepInfos(sharedInfos.peek(), next); });
  effect(() => {
    const ask = sharedAsked.value;
    if (!ask || ask.act === "follow") return; // state/recordFollows.ts answers that
    untracked(() => {
      sharedAsked.value = null;
      if (ask.act === "board") { void import("./recordBoard").then((m) => m.recordToBoard(ask.view)); return; }
      if (ask.act === "remind") { remindSheet.value = { scope: ask.view.scope, app: ask.view.appId, key: ask.view.key }; return; }
      if ((ask.act === "answer" || ask.act === "approve") && !ask.view.appId.startsWith("dev.mini.") && recordOfKey(ask.view.key)) {
        // Of a record that was joined from others, one of those may be what was asked about. No answer in time: the record's own.
        const o = ask.act === "answer" ? { answer: true } : { look: true }, late = new Promise<string>((ok) => setTimeout(ok, 1500, ask.view.key));
        void Promise.race([import("./recordApproval").then((m) => m.askedAt(ask.view)), late]).catch(() => ask.view.key).then((key) => openDiscussion({ ...ask.view, key }, o));
        return;
      }
      openDiscussion(ask.view, ask.act === "handOver" ? { hand: true, ...(ask.to ? { to: ask.to } : {}), ...(ask.note ? { note: ask.note } : {}) } : ask.act === "approve" ? { look: true } : ask.act === "answer" ? { answer: true } : {});
    });
  });
  // A discussion of a workspace the person has left closes. Asked only when the workspace changes: one opened from the inbox is
  // for the workspace the window is about to show.
  let was = activeTeamScope.peek()?.key;
  effect(() => {
    const now = activeTeamScope.value?.key;
    if (now === was) return;
    was = now;
    untracked(() => {
      const sheet = discussionSheet.peek();
      const at = sheet && (sheet.mode === "item" ? sheet.item.scope.key : sheet.scope.key);
      if (at && at !== now && !onShowIn(at)) closeDiscussions();
    });
  });
}

/** For tests: forget everything this window holds. */
export function resetDiscussionsForTests(): void { indexes.value = new Map(); reads.clear(); marks.value = {}; discussionSheet.value = null; resetYoursForTests(); }
