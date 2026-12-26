// Handing work over, the part the dialog needs (handWork.ts has the rules): reading what somebody has in a place, moving it to a
// teammate, telling them, and the way back. Each thing moves where it is kept: a task on the board, and only from the person it was
// with; a discussion as "Hand to a teammate" does it, with a line in it; a topic in the list of who to ask.
//
// Many things are moved at once and some of them may have changed a moment ago. What moved is moved, what stayed is named, and the
// teammate is told of what they really have.
import type { CollabScope } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { HostError, api } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { isTold, mayTake } from "./firstDay";
import { peopleOf } from "./firstDayStore";
import { NotKept, whyNotKept, type Kept } from "./firstStepsStore";
import { goneWith, overId, overValue, parseOver, stayedWords, type HandedTalk, type Over, type Piece, type Stayed, type Who } from "./handWork";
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

export interface Work { board: OnBoard; /** Null when they could not be read: the rest can still be handed over. */ talks: DiscussionEntry[] | null; ask: AskList | null; /** Who can take it: people here who may change things. */ people: Who[]; /** People whose work is here and who are not. The name is empty when nobody here knows it any more. */ gone: (Who & { n: number })[] }
/** The most people who left that are looked up by name. */
const GONE_MAX = 8;
const readBoard = async (scope: CollabScope): Promise<OnBoard> => parseBoard(await api.portal<unknown>(account(scope), "GET", `${placePath(scope)}/board`));

/** Who has open work here and is not in the place any more. Nobody when not everybody here could be read. */
async function leftWith(scope: CollabScope, board: OnBoard, ask: AskList | null, here: readonly Member[], all: { people: Member[]; whole: boolean }): Promise<(Who & { n: number })[]> {
  const known = new Set([scope.self?.id ?? "", ...here.map((m) => m.userId), ...all.people.map((m) => m.userId)]);
  const left = all.whole ? goneWith({ board, topics: ask?.topics ?? [] }, known).slice(0, GONE_MAX) : [];
  const gone = await Promise.all(left.map(async (g): Promise<(Who & { n: number })[]> => {
    const topic = ask?.topics.find((t) => t.who.id === g.id)?.who.name;
    try {
      const m = (await orgMember(scope, g.id)).member;
      // Someone who runs the organisation is in every place of it without being named there.
      if (m?.role === "owner" || m?.role === "admin") return [];
      return [{ ...g, name: typeof m?.name === "string" && m.name.trim() ? m.name : topic ?? "" }];
    } catch (e) {
      if (e instanceof HostError && e.status === 404) return [{ ...g, name: topic ?? "" }];
      return [];
    }
  }));
  return gone.flat();
}
/** The same for Home, which has nothing else of this read, and only when this person is one of those who are told. */
export async function readLeft(scope: CollabScope): Promise<(Who & { n: number })[]> {
  const me = scope.self?.id ?? "", [board, ask, here, all] = await Promise.all([readBoard(scope), readAsk(scope), peopleOf(scope, me), askable(scope)]);
  const gone = await leftWith(scope, board, ask, here, all);
  if (!gone.length) return [];
  const it = (await api.portal<Record<string, { leadUserId?: unknown; createdBy?: unknown } | undefined>>(account(scope), "GET", placePath(scope)))[scope.kind], str = (v: unknown) => (typeof v === "string" ? v : null);
  return isTold(here, me, { lead: str(it?.leadUserId), createdBy: str(it?.createdBy) }) ? gone : [];
}

export async function readWork(scope: CollabScope): Promise<Work> {
  const me = scope.self?.id ?? "";
  const [board, ask, here, all] = await Promise.all([readBoard(scope), readAsk(scope), peopleOf(scope, me), askable(scope), loadIndex(scope)]);
  const gone = await leftWith(scope, board, ask, here, all);
  const index = indexOf(scope), can = (m: Member) => m.userId !== me && mayTake(m) && !!m.name.trim();
  return {
    board, ask, talks: index?.status === "ready" ? [...index.entries.values()] : null, gone,
    people: here.filter(can).map((m) => ({ id: m.userId, name: m.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ------------------------------------------------------------------ handing over

export interface Gave {
  from: Who; to: Who; stayed: Stayed[];
  tasks: { id: string; title: string; updatedAt: number }[];
  talks: { item: DiscussedItem; entry: DiscussionEntry }[];
  topics: { titles: string[]; kept: Kept } | null;
  /** What the teammate reads on Home; null when that could not be written, or it is this person. */
  told: { id: string; seq: number; was: Over | null } | null;
}
/** Tasks moved side by side: a board of a hundred is not asked for all at once. */
const AT_ONCE = 4;
const whyStayed = (e: unknown): Stayed["why"] => (e instanceof HostError ? (e.status === 409 ? "moved" : e.status === 404 ? "gone" : e.status >= 400 && e.status < 500 ? "refused" : "lost") : "lost");

/** Move the pieces. Throws `NotKept` with the reason when nothing at all moved. `step`: how many were dealt with so far. */
export async function handWork(scope: CollabScope, from: Who, to: Who, pieces: readonly Piece[], words: string, step: (n: number) => void = () => {}): Promise<Gave> {
  const gave: Gave = { from, to, stayed: [], tasks: [], talks: [], topics: null, told: null }, me = scope.self;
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

  if (!gave.tasks.length && !gave.talks.length && !gave.topics) throw ["moved", "gone"].includes(whyStayed(last)) ? new NotKept(stayedWords(gave.stayed)) : whyNotKept(last, scope);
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
  const now = {
    words, ...(gave.from.id === me.id || !gave.from.name ? {} : { of: gave.from.name }), tasks: gave.tasks, topics: topics.filter((t) => gave.topics?.titles.includes(t.topic)).map((t) => ({ id: t.id, title: t.topic })),
    talks: gave.talks.map(({ item }): HandedTalk => ({ app: item.appId, key: item.key, title: item.title, ...(item.viewId ? { view: item.viewId } : {}) })),
  };
  for (let left = 1; left >= 0; left--) {
    const e = (await readCoreRoom(scope, "starters"))?.entries.find((x) => x.id === id), was = e ? parseOver(e) : null;
    const mine = (await writeCoreRoom(scope, "starters", session, [{ op: "set", id, value: overValue(now, me.name || "A teammate", was), ifSeq: e?.seq ?? 0 }]))?.applied[0];
    if (mine) return { id, seq: mine.seq, was };
  }
  return null;
}

/**
 * Take back what nobody has touched since. The lines in the discussions stay: they were said. For somebody who left there is no way
 * back, as the board takes nobody who is not here.
 */
export const canTakeBack = (scope: CollabScope, g: Gave): boolean => g.from.id === scope.self?.id;
export async function undoHand(scope: CollabScope, g: Gave): Promise<void> {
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
  if (g.told) {
    const { id, seq, was } = g.told, op: CoreOp = was ? { op: "set", id, value: was.value, ifSeq: seq } : { op: "del", id, ifSeq: seq };
    await writeCoreRoom(scope, "starters", session, [op]).catch(() => null);
  }
  if (!left.length) { toast("It is all yours again"); return; }
  toast(lost ? `Mini could not take everything back. Still with ${g.to.name}: ${short(left)}.` : `Yours again, except ${short(left)}: someone has changed ${left.length === 1 ? "it" : "them"} since.`, { ttl: 10_000, ...(lost ? { icon: "warn" } : {}) });
}
const short = (l: readonly string[]): string => (l.length < 3 ? l.map((t) => `“${t}”`).join(" and ") : `“${l[0]}” and ${l.length - 1} more`);
