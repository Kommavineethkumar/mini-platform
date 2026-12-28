// Handing work over, the part the dialog needs (handWork.ts has the rules): reading what somebody has in a place, moving it to a
// teammate, telling them, and the way back. Each thing moves where it is kept: a task on the board, and only from the person it was
// with; a discussion as "Hand to a teammate" does it, with a line in it; a topic in the list of who to ask; a record of an app the team
// made in that app (handRecords.ts).
//
// Many things are moved at once and some of them may have changed a moment ago. What moved is moved, what stayed is named, and the
// teammate is told of what they really have.
import type { CollabScope } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { HostError, api } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { isTold } from "./firstDay";
import { peopleOf, whoCanTake } from "./firstDayStore";
import { NotKept, whyNotKept, type Kept } from "./firstStepsStore";
import { giveRecords, heldBy, readTables, tablesHere, takeRecordsBack, type GivenRecord } from "./handRecords";
import { namesThem, type HeldRecord, type TableRead } from "./handRecordsLogic";
import { goneWith, overId, overValue, parseOver, stayedWords, type HandedTalk, type NewOver, type Over, type Piece, type Stayed, type Who } from "./handWork";
import { bare } from "./inboxLogic";
import { changeEntry, entryOf, indexOf, loadIndex } from "./itemDiscussions";
import type { DiscussedItem, DiscussionEntry } from "./itemDiscussionsLogic";
import { handItem, newClientId } from "./itemThread";
import { parseBoard, type Member, type OnBoard } from "./newHere";
import { itemMoment } from "./sharedItems";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import { toast } from "./store";
import type { AskList, Topic } from "./whoToAsk";
import { askable, keepAsk, readAsk, undoAsk } from "./whoToAskStore";

const session = `over-${randomWord(12)}`;
const account = (scope: CollabScope): string => scope.account ?? "";
const orgMember = (scope: CollabScope, id: string) => api.portal<{ member?: { name?: unknown; role?: unknown; status?: unknown } }>(account(scope), "GET", `orgs/${encodeURIComponent(scope.orgId ?? "")}/members/${encodeURIComponent(bare(id))}`);

// ------------------------------------------------------------------ reading

export interface Work { board: OnBoard; /** Null when they could not be read: the rest can still be handed over. */ talks: DiscussionEntry[] | null; ask: AskList | null; /** Who can take it: people here who may change things. */ people: Taker[]; /** People whose work is here and who are not. The name is empty when nobody here knows it any more. */ gone: Gone[]; apps: Apps; /** Everybody known, by what they are called. */ names: Names }
/** `runs`: they run the workspace, so they may do everything in its apps. */
export interface Taker extends Who { runs?: boolean }
/** `names`: what a record may call them. */
export interface Gone extends Who { n: number; names: string[] }
/** The records of the apps the team made. `missed`: the apps that could not be read, by name; null when none could be asked. */
export interface Apps { read: TableRead[]; missed: string[] | null }
type Names = ReadonlyMap<string, readonly string[]>;
/** The most people who left that are looked up by name. */
const GONE_MAX = 8;
const readBoard = async (scope: CollabScope): Promise<OnBoard> => parseBoard(await api.portal<unknown>(account(scope), "GET", `${placePath(scope)}/board`));

/** What everybody is and was called: here, and in the apps the team made. */
function namesOf(scope: CollabScope, people: readonly Member[], tables: readonly { who: readonly Who[] }[]): Names {
  const out = new Map<string, string[]>(), add = (id: string, name: string) => { const l = out.get(id) ?? []; if (id && name.trim() && !l.includes(name)) out.set(id, [...l, name]); };
  if (scope.self) add(scope.self.id, scope.self.name);
  for (const m of people) add(m.userId, m.name);
  for (const t of tables) for (const w of t.who) add(w.id, w.name);
  return out;
}
/** Whether a name in a record is this person's: `mine` is what they are called. */
const isThem = (id: string, mine: readonly string[], names: Names) => namesThem(mine, [...names].flatMap(([x, l]) => (x === id ? [] : l)));
/** The records with somebody that this person may give away. */
export const recordsOf = (w: Pick<Work, "apps" | "names">, who: { id: string; names?: readonly string[] }, me: string): HeldRecord[] => heldBy(w.apps.read, isThem(who.id, who.names ?? w.names.get(who.id) ?? [], w.names), me);

const NO_APPS: Apps = { read: [], missed: [] };
/** `always`: read what the apps hold also when nobody left. Home does not ask for more than who used them. */
async function leftHere(scope: CollabScope, always: boolean) {
  const me = scope.self?.id ?? "";
  const [board, ask, here, all, tables] = await Promise.all([readBoard(scope), readAsk(scope), peopleOf(scope, me), askable(scope), tablesHere(scope).catch(() => null)]);
  const names = namesOf(scope, [...here, ...all.people], tables ?? []), known = new Set([me, ...here.map((m) => m.userId), ...all.people.map((m) => m.userId)]);
  const left = all.whole ? goneWith({ board, topics: ask?.topics ?? [] }, known) : [], users = all.whole ? [...names.keys()].filter((id) => !known.has(id)) : [];
  const apps: Apps = !tables ? { read: [], missed: null } : always || left.length || users.length ? await readTables(scope, tables) : NO_APPS;
  return { board, ask, here, names, apps, gone: await whoLeft(scope, ask, left, users, { apps, names }) };
}
/** Who has open work here and is not in the place any more, the one with the most first. */
async function whoLeft(scope: CollabScope, ask: AskList | null, onBoard: readonly { id: string; n: number }[], users: readonly string[], w: Pick<Work, "apps" | "names">): Promise<Gone[]> {
  const me = scope.self?.id ?? "", n = new Map(onBoard.map((g) => [g.id, g.n]));
  const some = [...new Set([...n.keys(), ...users])].map((id) => ({ id, n: (n.get(id) ?? 0) + recordsOf(w, { id }, me).length })).filter((g) => g.n > 0).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1)).slice(0, GONE_MAX);
  const gone = await Promise.all(some.map(async (g): Promise<Gone[]> => {
    const called = w.names.get(g.id) ?? [], known = ask?.topics.find((t) => t.who.id === g.id)?.who.name ?? called.at(-1) ?? "";
    const as = (name: string): Gone => { const names = [...new Set([...called, name].filter(Boolean))]; return { id: g.id, name, names, n: (n.get(g.id) ?? 0) + recordsOf(w, { id: g.id, names }, me).length }; };
    try {
      const m = (await orgMember(scope, g.id)).member;
      // Someone who runs the organisation is in every place of it without being named there.
      if (m?.role === "owner" || m?.role === "admin") return [];
      return [as(typeof m?.name === "string" && m.name.trim() ? m.name : known)];
    } catch (e) { return e instanceof HostError && e.status === 404 ? [as(known)] : []; }
  }));
  return gone.flat().filter((g) => g.n > 0);
}
/** The same for Home, which has nothing else of this read: for those who are told that somebody left, and of the records of an app for whoever manages it. */
export async function readLeft(scope: CollabScope): Promise<(Who & { n: number })[]> {
  const me = scope.self?.id ?? "", { here, gone, apps, names } = await leftHere(scope, false);
  if (!gone.length) return [];
  const it = (await api.portal<Record<string, { leadUserId?: unknown; createdBy?: unknown } | undefined>>(account(scope), "GET", placePath(scope)))[scope.kind], str = (v: unknown) => (typeof v === "string" ? v : null);
  if (isTold(here, me, { lead: str(it?.leadUserId), createdBy: str(it?.createdBy) })) return gone;
  const mine = { names, apps: { ...apps, read: apps.read.filter((t) => t.can === "manage") } };
  return gone.map((g) => ({ ...g, n: recordsOf(mine, g, me).length })).filter((g) => g.n > 0);
}
/** Who left with records of this app still theirs, for the window on who can do what in it. */
export async function readLeftIn(scope: CollabScope, app: string): Promise<(Who & { n: number })[]> {
  const me = scope.self?.id ?? "", { gone, apps, names } = await leftHere(scope, false), one = { names, apps: { ...apps, read: apps.read.filter((t) => t.of.kind.app === app) } };
  return gone.map((g) => ({ ...g, n: recordsOf(one, g, me).length })).filter((g) => g.n > 0);
}

export async function readWork(scope: CollabScope): Promise<Work> {
  const me = scope.self?.id ?? "", [{ board, ask, here, gone, apps, names }] = await Promise.all([leftHere(scope, true), loadIndex(scope)]);
  const index = indexOf(scope), runs = new Set(here.filter((m) => m.role === "admin").map((m) => m.userId));
  return {
    board, ask, talks: index?.status === "ready" ? [...index.entries.values()] : null, gone, apps, names,
    people: (await whoCanTake(scope, me, here)).map((p) => runs.has(p.id) ? { ...p, runs: true } : p),
  };
}

// ------------------------------------------------------------------ handing over

export interface Gave {
  from: Who; to: Who; stayed: Stayed[];
  tasks: { id: string; title: string; updatedAt: number }[];
  talks: { item: DiscussedItem; entry: DiscussionEntry }[];
  topics: { titles: string[]; kept: Kept } | null;
  records: GivenRecord[];
  /** What the teammate reads on Home; null when that could not be written, or it is this person. */
  told: { id: string; seq: number; was: Over | null; now: NewOver } | null;
}
/** Tasks moved side by side: a board of a hundred is not asked for all at once. */
const AT_ONCE = 4;
const whyStayed = (e: unknown): Stayed["why"] => (e instanceof HostError ? (e.status === 409 ? "moved" : e.status === 404 ? "gone" : e.status >= 400 && e.status < 500 ? "refused" : "lost") : "lost");

/** Move the pieces. Throws `NotKept` with the reason when nothing at all moved. `step`: how many were dealt with so far. */
export async function handWork(scope: CollabScope, from: Who & { names?: readonly string[] }, to: Who, pieces: readonly Piece[], words: string, step: (n: number) => void = () => {}, w?: Pick<Work, "names">): Promise<Gave> {
  const gave: Gave = { from, to, stayed: [], tasks: [], talks: [], topics: null, records: [], told: null }, me = scope.self;
  if (!me) throw new NotKept("Mini does not know who you are here. Sign in again, then try once more.");
  let n = 0, last: unknown;
  const stay = (title: string, e: unknown) => { last = e; gave.stayed.push({ title, why: whyStayed(e) }); };

  const tasks = pieces.flatMap((p) => (p.kind === "task" ? [p] : []));
  const next = tasks[Symbol.iterator]();
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, tasks.length) }, async () => {
    for (const t of next) {
      try {
        const r = await api.portal<{ task?: { updatedAt?: number } }>(account(scope), "PATCH", `tasks/${encodeURIComponent(t.id)}`, { assignee: `user:${to.id}`, base: { assignee: `user:${from.id}`, assigneeLabel: null } });
        gave.tasks.push({ id: t.id, title: t.title, updatedAt: r?.task?.updatedAt ?? 0 });
      } catch (e) { stay(t.title, e); }
      step(++n);
    }
  }));
  // The order they were shown in, not the one the answers came in.
  gave.tasks.sort((a, b) => tasks.findIndex((t) => t.id === a.id) - tasks.findIndex((t) => t.id === b.id));

  // The dialog may have stood open for a while: only what is still with them goes on, or a teammate would lose what they were just handed.
  if (pieces.some((p) => p.kind === "talk")) await loadIndex(scope);
  for (const p of pieces) {
    if (p.kind !== "talk") continue;
    const e = p.talk, item: DiscussedItem = { appId: e.app, key: e.key, title: e.title, scope, ...(e.view ? { viewId: e.view } : {}) };
    const now = entryOf(item);
    if (indexOf(scope)?.status === "ready" && (now?.with?.to.id !== from.id || now.resolved)) { gave.stayed.push({ title: e.title, why: "moved" }); step(++n); continue; }
    try { await handItem(item, to, newClientId()); gave.talks.push({ item, entry: e }); itemMoment(item, { m: "handed", to: { id: to.id, name: to.name } }); } catch (err) { stay(e.title, err); }
    step(++n);
  }

  const topics = pieces.flatMap((p) => (p.kind === "topic" ? [p.topic] : []));
  if (topics.length) {
    try {
      const moved = await moveTopics(scope, from, to, topics);
      gave.topics = moved.kept && { titles: moved.moved.map((t) => t.topic), kept: moved.kept };
      for (const t of topics) if (!moved.moved.some((m) => m.id === t.id)) gave.stayed.push({ title: t.topic, why: "moved" });
    } catch (e) { last = e; for (const t of topics) gave.stayed.push({ title: t.topic, why: "lost" }); }
    n += topics.length;
    step(n);
  }

  const records = pieces.flatMap((p) => (p.kind === "record" ? [p.record] : []));
  if (records.length) {
    const names = w?.names ?? new Map(), r = await giveRecords(scope, records, isThem(from.id, from.names ?? names.get(from.id) ?? [from.name], names), to.name, () => step(++n));
    gave.records = r.given;
    gave.stayed.push(...r.stayed);
  }

  if (!gave.tasks.length && !gave.talks.length && !gave.topics && !gave.records.length) throw !last || ["moved", "gone"].includes(whyStayed(last)) ? new NotKept(stayedWords(gave.stayed)) : whyNotKept(last, scope);
  if (to.id !== me.id) gave.told = await tell(scope, gave, topics, words).catch(() => null);
  return gave;
}

/** The topics that are still `from`'s, in their place in the list. Somebody else's change at the same moment is kept: once more over it. */
async function moveTopics(scope: CollabScope, from: Who, to: Who, topics: readonly Topic[]): Promise<{ moved: Topic[]; kept: Kept | null }> {
  for (let left = 2; ; left--) {
    const list = await readAsk(scope), ids = new Set(topics.map((t) => t.id)), moved = (list?.topics ?? []).filter((t) => ids.has(t.id) && t.who.id === from.id);
    if (!list || !moved.length) return { moved: [], kept: null };
    try { return { moved, kept: await keepAsk(scope, list.topics.map((t) => (moved.includes(t) ? { ...t, who: to } : t)), list) }; }
    catch (e) { if (left <= 0 || !(e instanceof NotKept)) throw e; }
  }
}

/** Leave the teammate what they have now and the note, with what they have not said "Got it" to. */
async function tell(scope: CollabScope, gave: Gave, topics: readonly Topic[], words: string): Promise<Gave["told"]> {
  const me = scope.self, id = overId(gave.to.id, me?.id ?? "");
  if (!me) return null;
  const n = new Map<string, number>();
  for (const { of } of gave.records) n.set(of.kind.app, (n.get(of.kind.app) ?? 0) + 1);
  const now: NewOver = {
    words, records: [...n].map(([app, k]) => ({ app, n: k })), ...(gave.from.id === me.id || !gave.from.name ? {} : { of: gave.from.name }), tasks: gave.tasks, topics: topics.filter((t) => gave.topics?.titles.includes(t.topic)).map((t) => ({ id: t.id, title: t.topic })),
    talks: gave.talks.map(({ item }): HandedTalk => ({ app: item.appId, key: item.key, title: item.title, ...(item.viewId ? { view: item.viewId } : {}) })),
  };
  for (let left = 1; left >= 0; left--) {
    const e = (await readCoreRoom(scope, "starters"))?.entries.find((x) => x.id === id), was = e ? parseOver(e) : null;
    const mine = (await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value: overValue(now, me.name || "A teammate", was), ifSeq: e?.seq ?? 0 }]))?.applied[0];
    if (mine) return { id, seq: mine.seq, was, now };
  }
  return null;
}

/**
 * Take back what nobody has touched since. The lines in the discussions stay: they were said. The board and the discussions take nobody
 * who is not here, so of what somebody who left had only the records of the team's apps can name them again.
 */
export const canTakeBack = (scope: CollabScope, g: Gave): "all" | "records" | null => (g.from.id === scope.self?.id ? "all" : g.records.length ? "records" : null);
async function undoRecords(scope: CollabScope, g: Gave): Promise<void> {
  const { left, lost } = await takeRecordsBack(scope, g.records), told = g.told, me = scope.self;
  if (told && me) {
    // What they have still stays on their card, with the note for it.
    const rest = { ...told.now, records: left.length ? told.now.records : [] }, has = !!(rest.tasks.length || rest.talks.length || rest.topics.length || left.length);
    const value = has ? overValue(rest, me.name || "A teammate", told.was) : told.was?.value;
    await writeCoreRoom(scope, "starters", session, [value ? { op: "set", id: told.id, value, ifSeq: told.seq } : { op: "del", id: told.id, ifSeq: told.seq }]).catch(() => null);
  }
  const them = g.from.name || "who had them", n = g.records.length - left.length;
  if (!left.length) { toast(`${n === 1 ? "The record names" : `The ${n} records name`} ${them} again`); return; }
  toast(lost ? `Mini could not put everything back. Still with ${g.to.name}: ${short(left)}.` : `Back as it was, except ${short(left)}: someone has changed ${left.length === 1 ? "it" : "them"} since.`, { ttl: 10_000, ...(lost ? { icon: "warn" } : {}) });
}
export async function undoHand(scope: CollabScope, g: Gave): Promise<void> {
  if (canTakeBack(scope, g) !== "all") return undoRecords(scope, g);
  const left: string[] = [];
  let lost = false;
  const next = g.tasks[Symbol.iterator]();
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, g.tasks.length) }, async () => {
    for (const t of next) {
      try { await api.portal(account(scope), "PATCH", `tasks/${encodeURIComponent(t.id)}`, { assignee: `user:${g.from.id}`, base: { assignee: `user:${g.to.id}`, assigneeLabel: null } }); }
      catch (e) { left.push(t.title); lost ||= whyStayed(e) === "lost"; }
    }
  }));
  for (const t of g.talks) {
    const now = indexOf(scope)?.entries.get(t.entry.id)?.with, was = t.entry.with;
    // Handed on by them since: that is theirs to say.
    let theirs = false;
    const no = (e: DiscussionEntry | null): string | null => { theirs = !!e?.with && e.with.to.id !== g.to.id; return theirs ? "Someone else has it now." : null; };
    if (now && now.to.id !== g.to.id) { left.push(t.item.title); continue; }
    try { await changeEntry(t.item, t.entry.conversation, was ? { kind: "hand", seq: 0, at: was.at, by: was.by, to: was.to, ...(was.via ? { via: was.via } : {}) } : { kind: "done" }, no); }
    catch { left.push(t.item.title); lost ||= !theirs; }
  }
  if (g.topics) await undoAsk(scope, g.topics.kept, true).then((ok) => { if (!ok) left.push(...(g.topics?.titles ?? [])); });
  if (g.records.length) await takeRecordsBack(scope, g.records).then((r) => { left.push(...r.left); lost ||= r.lost; });
  if (g.told) {
    const { id, seq, was } = g.told, op: CoreOp = was ? { op: "set", id, value: was.value, ifSeq: seq } : { op: "del", id, ifSeq: seq };
    await writeCoreRoom(scope, "starters", session, [op]).catch(() => null);
  }
  if (!left.length) { toast("It is all yours again"); return; }
  toast(lost ? `Mini could not take everything back. Still with ${g.to.name}: ${short(left)}.` : `Yours again, except ${short(left)}: someone has changed ${left.length === 1 ? "it" : "them"} since.`, { ttl: 10_000, ...(lost ? { icon: "warn" } : {}) });
}
const short = (l: readonly string[]): string => (l.length < 3 ? l.map((t) => `“${t}”`).join(" and ") : `“${l[0]}” and ${l.length - 1} more`);
