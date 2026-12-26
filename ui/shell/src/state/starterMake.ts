// Making what a starter set's plan says, and taking it back out (docs/design/project-starters.md). Loaded when the person presses the
// button. The items go where the apps keep them: tasks through the Portal, the rest as entries of each app's shared room, so every
// open app shows them at once and they are ordinary items from then on.
//
// All of it or none: when a part does not go through, what was made before it is taken out again. Taking out never touches an item
// somebody has changed since; what stays is named.
import type { CollabScope } from "@mini/types";
import { HostError, api, explain, req } from "../api/client";
import { readCoreRoom, teamRoomPath, writeCoreRoom } from "./coreRooms";
import { teamPlace } from "./homeTeamStore";
import { LIST_ID, doneId, listValue, parseDone, type Step } from "./firstSteps";
import { lookSteps, newStepId } from "./firstStepsStore";
import { openItemOf } from "./itemDiscussions";
import { STARTED_ID, placePath, readStarted, rememberMade, settle } from "./starters";
import { STARTER_APPS } from "./starterApps";
import type { PlanItem, PlanStep, PlanTopic, StarterSet } from "./starterSets";
import { canvasEntries, eventEntry, linkEntries, noteEntry, randomWord, type CanvasNow, type Entry, type Linkable, type Of } from "./starterValues";
import { dropQuietly, keepQuietly } from "./teamShelf";
import { ASK_ID, askValue, type Topic } from "./whoToAsk";
import { lookAsk, newTopicId } from "./whoToAskStore";

type RoomKind = "note" | "event" | "board" | "link";
const ROOMS: Record<RoomKind, { app: string; room: string }> = {
  note: { app: STARTER_APPS.note.id, room: "notes" },
  event: { app: STARTER_APPS.event.id, room: "schedule" },
  board: { app: STARTER_APPS.board.id, room: "canvas" },
  link: { app: STARTER_APPS.task.id, room: "board.work" },
};

interface MadeEntry { kind: RoomKind; id: string; seq: number; title: string; /** A link: its task, and which kind of thing it leads to. */ task?: string; to?: "note" | "board" }
interface MadeTask { id: string; title: string; updatedAt: number }
/** One of the two lists for the people of the place, with how many lines it has. */
interface MadeList { id: typeof LIST_ID | typeof ASK_ID; seq: number; n: number }
const LIST_NAME: Record<MadeList["id"], string> = { [LIST_ID]: "The list of first steps", [ASK_ID]: "The list of who to ask" };
/** What goes with the items: the first steps, and each topic with who was chosen for it. */
export interface Lists { steps: readonly PlanStep[]; topics: readonly (PlanTopic & { who: Topic["who"] })[] }
/** What was made, as it was made: enough to know later whether somebody has worked on it. */
export interface Made {
  v: 1; at: number; place: string; set: string; name: string; count: number;
  tasks: MadeTask[]; rooms: MadeEntry[];
  /** Not there in what was made before sets had them. */
  lists?: MadeList[];
  /** The first note, when the team shelf keeps it. */
  shelf?: string;
  started?: { seq: number; was: unknown };
}
/** Why it was not made, in words. */
export class NotMade extends Error {}

const session = `starters-${randomWord(12)}`;
/** The Portal takes 50 in one request. */
const BATCH = 50;
/** A teammate who started the place this recently is most likely doing the same thing right now. */
const JUST_NOW = 2 * 60_000;

type Op = { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number } | { op: "arr"; key: string; value: unknown };
interface Answer { applied: { i: number; seq: number }[]; rejected: { i: number; code: string }[] }
async function send(scope: CollabScope, kind: RoomKind, ops: Op[]): Promise<Answer> {
  const path = teamRoomPath(scope, ROOMS[kind].app, ROOMS[kind].room, "/ops"), out: Answer = { applied: [], rejected: [] };
  for (let from = 0; path && from < ops.length; from += BATCH) {
    const r = await req<Partial<Answer> | null>("POST", path, { session, ops: ops.slice(from, from + BATCH) });
    for (const a of r?.applied ?? []) out.applied.push({ ...a, i: a.i + from });
    for (const a of r?.rejected ?? []) out.rejected.push({ ...a, i: a.i + from });
  }
  return out;
}
interface Room { entries: Record<string, { value?: unknown; seq: number; tomb?: boolean }>; arrangement: Record<string, unknown> }
async function read(scope: CollabScope, kind: RoomKind): Promise<Room> {
  const path = teamRoomPath(scope, ROOMS[kind].app, ROOMS[kind].room);
  const r = path ? await req<Partial<Room> | null>("GET", path) : null;
  return { entries: r?.entries ?? {}, arrangement: r?.arrangement ?? {} };
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
interface TaskNow { id: string; updatedAt: number; commentCount?: number }
const tasksOf = async (scope: CollabScope): Promise<Map<string, TaskNow>> =>
  new Map(((await api.portal<{ tasks?: TaskNow[] }>(scope.account ?? "", "GET", `${placePath(scope)}/board`))?.tasks ?? []).map((t) => [t.id, t]));

// ---------------------------------------------------------------- making

/** Make the items of a plan. Returns what was made; throws `NotMade` with the reason when nothing was. */
export async function makeStarter(scope: CollabScope, set: Pick<StarterSet, "id" | "name">, name: string, items: readonly PlanItem[], lists: Lists = { steps: [], topics: [] }): Promise<Made> {
  const at = Date.now(), me = { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" };
  const made: Made = { v: 1, at, place: teamPlace() ?? "", set: set.id, name, count: items.length + lists.steps.length + lists.topics.length, tasks: [], rooms: [], lists: [] };
  const of = <K extends PlanItem["kind"]>(kind: K) => items.filter((p): p is Of<K> => p.kind === kind);
  const write = async (kind: RoomKind, entries: { entry: Entry; title: string; task?: string; to?: "note" | "board" }[], first: Op[] = []) => {
    if (!entries.length) return;
    const r = await send(scope, kind, [...first, ...entries.map(({ entry }) => ({ op: "set" as const, ...entry, ifSeq: 0 }))]);
    for (const a of r.applied) { const e = entries[a.i - first.length]; if (e) made.rooms.push({ kind, id: e.entry.id, seq: a.seq, title: e.title, ...(e.task ? { task: e.task } : {}), ...(e.to ? { to: e.to } : {}) }); }
    if (r.rejected.length) throw new NotMade("Your team's workspace did not take one of the items.");
  };
  try {
    // First say who is starting it, so two people who press at the same moment do not both fill the place.
    const was = await readStarted(scope);
    const taken = (by: string) => new NotMade(`${by} started this ${scope.kind === "project" ? "project" : "workspace"} a moment ago. Look at what is there first.`);
    if (was && was.by.id !== me.id && at - was.at < JUST_NOW) throw taken(was.by.name);
    const claim = await writeCoreRoom(scope, "starters", session, [{ op: "set", id: STARTED_ID, value: { v: 1, set: set.id, name: set.name, byName: me.name, at }, ifSeq: was?.seq ?? 0 }]);
    if (!claim?.applied.length) throw taken((await readStarted(scope))?.by.name ?? "A teammate");
    made.started = { seq: claim.applied[0].seq, was: was?.value ?? null };

    const notes = of("note").map((p, i) => ({ entry: noteEntry(p, at - i), title: p.title, plan: p.id }));
    await write("note", notes);
    const link: Linkable = notes.length ? { note: { id: notes[0].entry.id, title: notes[0].title } } : {};
    const [board] = of("board");
    if (board) {
      const plan = canvasEntries(board, (await read(scope, "board")) as CanvasNow);
      await write("board", plan.entries.map((entry) => ({ entry, title: board.title })), plan.marker ? [{ op: "arr", ...plan.marker }] : []);
      link.canvas = { frames: plan.frames, title: board.title };
    }
    await write("event", of("event").map((p) => ({ entry: eventEntry(p, me), title: p.title })));
    // One at a time: the board keeps them in the order they arrive.
    const tasks: { id: string; canvas?: true }[] = [];
    for (const p of of("task")) {
      const r = await api.portal<{ task: { id: string; updatedAt: number } }>(scope.account ?? "", "POST", `${placePath(scope)}/tasks`, { title: p.title, ...(p.due ? { due: p.due } : {}), ...(p.notes ? { notes: p.notes } : {}) });
      made.tasks.push({ id: r.task.id, title: p.title, updatedAt: r.task.updatedAt });
      tasks.push({ id: r.task.id, ...(p.canvas ? { canvas: true } : {}) });
    }
    await write("link", linkEntries(tasks, link, at).map((entry) => {
      const v = entry.value as { task: string; from: string; title: string };
      return { entry, title: v.title, task: v.task, to: v.from === "notes" ? "note" as const : "board" as const };
    }));
    await writeLists(scope, lists, notes, made);
  } catch (e) {
    const back = await takeBack(scope, made).catch(() => null), why = e instanceof NotMade ? e.message : whyNot(e);
    if (back && !back.left.length && !back.failed.length) throw new NotMade(made.started ? `${why} Nothing was added.` : why);
    // Something of it is still there: keep it, so the command bar can take it out.
    rememberMade(made);
    throw new NotMade(`${why} Some items were added and could not be taken out again. Use “Take out the first items” in the command bar when you are connected.`);
  }
  // The first note is where the work starts: on the shelf for everyone. A full shelf stops nothing.
  const first = made.rooms.find((r) => r.kind === "note");
  if (first && (await keepQuietly(scope, { appId: ROOMS.note.app, viewId: "main", key: first.id, title: first.title })) === "put") made.shelf = first.id;
  rememberMade(made);
  settle(made.place || null);
  return made;
}
/** The first steps and who to ask, where the place has none: a list somebody has written is never replaced. */
async function writeLists(scope: CollabScope, { steps, topics }: Lists, notes: readonly { entry: Entry; title: string; plan: string }[], made: Made): Promise<void> {
  const me = scope.self?.name || "A teammate";
  const list: Step[] = steps.map((s) => { const n = notes.find((x) => x.plan === s.note?.id); return { id: newStepId(), text: s.text, ...(n ? { item: { app: ROOMS.note.app, view: "main", key: n.entry.id, title: n.title } } : {}) }; });
  const asks: Topic[] = topics.map((t) => ({ id: newTopicId(), topic: t.topic, ...(t.covers ? { note: t.covers } : {}), who: t.who }));
  const all: { id: MadeList["id"]; n: number; value: unknown }[] = [
    ...(list.length ? [{ id: LIST_ID, n: list.length, value: listValue(list, me) } as const] : []), ...(asks.length ? [{ id: ASK_ID, n: asks.length, value: askValue(asks, me) } as const] : []),
  ];
  if (!all.length) return;
  const r = await writeCoreRoom(scope, "starters", session, all.map(({ id, value }) => ({ op: "set", id, value, ifSeq: 0 })));
  for (const a of r?.applied ?? []) if (all[a.i]) made.lists?.push({ id: all[a.i].id, n: all[a.i].n, seq: a.seq });
  if (made.lists?.length !== all.length) throw new NotMade("A teammate has just written who to ask or the first steps here. Look at them first.");
  void lookSteps(true); void lookAsk(true);
}
function whyNot(e: unknown): string {
  if (e instanceof HostError) {
    if (e.status === 403) return "You can look at this place but not add to it.";
    if (e.status === 413) return "One of the apps is full in this place.";
    if (e.code !== "upstream_error") return explain(e);
  }
  return "Mini lost the connection to your team.";
}

/** Open what to begin with: the first note. */
export function openFirst(made: Made): boolean {
  const note = made.rooms.find((r) => r.kind === "note");
  return !!note && openItemOf({ appId: ROOMS.note.app, key: note.id, viewId: "main" });
}

// ---------------------------------------------------------------- taking it back

export interface TakenBack { /** How many items are gone. */ taken: number; /** Names of what stays: somebody worked on it. */ left: string[]; /** Names of what could not be taken out now. */ failed: string[]; rest: Pick<Made, "tasks" | "rooms" | "lists"> }

/** Take out what nobody has changed since. Throws only when the team cannot be reached at all. */
export async function takeBack(scope: CollabScope, made: Made): Promise<TakenBack> {
  const out: TakenBack = { taken: 0, left: [], failed: [], rest: { tasks: [], rooms: [], lists: [] } };
  const kept = new Set<string>();
  // Look at everything before the first delete, so a team out of reach loses nothing.
  const kinds = [...new Set(made.rooms.map((r) => r.kind))];
  const rooms = new Map(await Promise.all(kinds.map(async (k) => [k, await read(scope, k)] as const)));
  const core = made.lists?.length ? (await readCoreRoom(scope, "starters"))?.entries ?? [] : [];
  const board = made.tasks.length ? await tasksOf(scope) : new Map<string, TaskNow>();
  const seqNow = (e: MadeEntry): number | null => { const now = rooms.get(e.kind)?.entries[e.id]; return now && now.tomb !== true ? now.seq : null; };
  const drop = async (kind: RoomKind, entries: MadeEntry[]): Promise<Set<string>> => {
    if (!entries.length) return new Set();
    try { const r = await send(scope, kind, entries.map((e) => ({ op: "del", id: e.id, ifSeq: e.seq }))); return new Set(r.applied.map((a) => entries[a.i].id)); }
    catch { return new Set(); }
  };

  for (const t of made.tasks) {
    const now = board.get(t.id);
    if (!now) continue;
    if (now.updatedAt !== t.updatedAt || (now.commentCount ?? 0) > 0) { out.left.push(t.title); kept.add(t.id); continue; }
    try { await api.portal(scope.account ?? "", "DELETE", `tasks/${encodeURIComponent(t.id)}`); out.taken++; }
    catch (e) { if (e instanceof HostError && e.status === 404) continue; out.failed.push(t.title); out.rest.tasks.push(t); kept.add(t.id); }
  }
  for (const kind of ["note", "event"] as const) {
    const mine = made.rooms.filter((r) => r.kind === kind && seqNow(r) !== null), same = mine.filter((r) => seqNow(r) === r.seq);
    const gone = await drop(kind, same);
    for (const r of mine) {
      if (gone.has(r.id)) { out.taken++; continue; }
      kept.add(r.id);
      if (same.includes(r)) { out.failed.push(r.title); out.rest.rooms.push(r); } else out.left.push(r.title);
    }
  }
  // The canvas goes as one: with a note moved, or something of a teammate's in a column, the whole layout stays.
  const shapes = made.rooms.filter((r) => r.kind === "board");
  if (shapes.length) {
    const ids = new Set(shapes.map((s) => s.id)), now = rooms.get("board")?.entries ?? {}, there = shapes.filter((s) => seqNow(s) !== null);
    const added = Object.entries(now).some(([id, e]) => !ids.has(id) && e.tomb !== true && isObj(e.value) && isObj(e.value.parent) && ids.has(String(e.value.parent.id)));
    if (there.length && (added || there.some((s) => seqNow(s) !== s.seq))) { out.left.push(shapes[0].title); kept.add("board"); }
    else if (there.length) {
      // What is inside goes before what holds it.
      const gone = await drop("board", [...there].reverse());
      if (gone.size === there.length) out.taken++;
      else { out.failed.push(shapes[0].title); out.rest.rooms.push(...there.filter((s) => !gone.has(s.id))); kept.add("board"); }
    }
  }
  // A link stays only between two things that both stay.
  const notesKept = made.rooms.some((r) => r.kind === "note" && kept.has(r.id));
  await drop("link", made.rooms.filter((r) => r.kind === "link" && seqNow(r) !== null && !(kept.has(r.task ?? "") && (r.to === "note" ? notesKept : kept.has("board")))));
  if (made.shelf && !kept.has(made.shelf)) await dropQuietly(scope, { appId: ROOMS.note.app, key: made.shelf }).catch(() => false);
  // Somebody who has ticked a step is walking the list, so it stays.
  const walked = core.some((e) => e.seq > (made.lists?.find((l) => l.id === LIST_ID)?.seq ?? 0) && e.id === doneId(e.by) && !!parseDone(e)?.done.length);
  for (const l of made.lists ?? []) {
    const now = core.find((e) => e.id === l.id);
    if (!now) continue;
    if (now.seq !== l.seq || (l.id === LIST_ID && walked)) { out.left.push(LIST_NAME[l.id]); continue; }
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "del", id: l.id, ifSeq: l.seq }]).catch(() => null);
    if (r?.applied.length) out.taken += l.n; else { out.failed.push(LIST_NAME[l.id]); out.rest.lists?.push(l); }
  }
  if (made.lists?.length) { void lookSteps(true); void lookAsk(true); }
  // The place counts as started for as long as something of it is there.
  const { started } = made;
  if (started && !out.left.length && !out.failed.length) {
    await writeCoreRoom(scope, "starters", session, [started.was === null ? { op: "del", id: STARTED_ID, ifSeq: started.seq } : { op: "set", id: STARTED_ID, value: started.was, ifSeq: started.seq }]).catch(() => null);
  }
  return out;
}

const names = (list: string[]): string => (list.length > 3 ? `${list.slice(0, 2).join(", ")} and ${list.length - 2} more` : list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "");
/** What came of taking it out, as one or two sentences. */
export function takenWords(r: Pick<TakenBack, "taken" | "left" | "failed">): string {
  const head = r.taken ? `${r.taken} ${r.taken === 1 ? "item" : "items"} taken out.` : "Nothing was taken out.";
  if (r.failed.length) return `${head} ${names(r.failed)} could not be, so ${r.failed.length > 1 ? "they are" : "it is"} still there.`;
  if (r.left.length) return `${head} ${names(r.left)} ${r.left.length > 1 ? "stay" : "stays"}, because someone has worked on ${r.left.length > 1 ? "them" : "it"}.`;
  return r.taken ? `${r.taken} ${r.taken === 1 ? "item" : "items"} taken out` : "Those items were gone already";
}
