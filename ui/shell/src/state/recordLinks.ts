// A record of a made app and the task on the Board that was made of it say the same (docs/design/made-app-links.md). Mini's window does
// this for what its own person did, as that person: a task moved on the Board sets the record's status, a status set in the app moves the
// task, and `<key>.links`, beside the app's own tables, says to everyone which task it is and how it stands. Whoever did it has the right
// to do both, or the other side stays as it is. Loaded with the first thing that may be about a record (recordLinksOpen.ts).
//
// One task goes with a record. It can be linked to more of them on the Board, and those only show it: the first is the one, until it is
// deleted or the record is taken off it.
//
// Never in a circle: each side is changed only while the two do not agree (`agree`), and this window's own change then finds them agreeing.
import type { CollabScope, MiniEvent } from "@mini/types";
import { type CoreEntry, parseCoreDoc } from "@mini/types/coreRoom";
import { agree, approvalEntry, columnFor, keptLink, linksRoom, readRecordTask, recordKeyOf, type RecordAt, type RecordTask, statusFieldOf, statusFor, taskEntry } from "@mini/types/recordLinks";
import { RULE_VIA } from "@mini/types/teamRules";
import { recordName } from "@mini/sdk/madeRecords";
import { api, HostError } from "../api/client";
import { readTeamRoom, writeTeamRoom } from "./coreRooms";
import { bareId, eventIn, teamOfRow } from "./itemDiscussions";
import { membersIn } from "./firstDayStore";
import { byRule, type Doer, type MadeWork, madeWork, recordAt, recordScope, readRecord, setRecord, type SharedTable, sharedTables, WORK_ROOM } from "./madeRecords";
import { placeOf } from "./ruleDraft";
import type { SharedView } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import { toast } from "./store";
import { readTask } from "./teamRulesRun";

const BOARD = STARTER_APPS.task.id, WORK = WORK_ROOM;
const session = `links-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

// ---------------------------------------------------------------- rooms, read once until something in them changes

const rooms = new Map<string, { scope: CollabScope; app: string; room: string; entries: Promise<CoreEntry[]> }>();
function entriesOf(scope: CollabScope, app: string, room: string): Promise<CoreEntry[]> {
  const key = JSON.stringify([scope.key, app, room]), have = rooms.get(key);
  if (have) return have.entries;
  const now = { scope, app, room, entries: readTeamRoom(scope, app, room) };
  rooms.set(key, now);
  now.entries.catch(() => { if (rooms.get(key) === now) rooms.delete(key); });
  return now.entries;
}
/** Something was written in a room, or may have been. What was in it is answered, for what a removal took out. */
function forget(ev: MiniEvent): Promise<CoreEntry[]> | null {
  let had: Promise<CoreEntry[]> | null = null;
  for (const [key, r] of rooms) {
    if (ev.type !== "portal.collab.ops") rooms.delete(key);
    else if (isObj(ev.target) && ev.target.id === `${r.app}/${r.room}` && eventIn(ev, r.scope)) { had = r.entries; rooms.delete(key); }
  }
  return had;
}

// ---------------------------------------------------------------- the entry everyone reads

async function keepTask(scope: CollabScope, t: SharedTable, on: RecordAt, link: RecordTask | null, only?: string): Promise<void> {
  const room = linksRoom(t.team), id = taskEntry(on), now = (await entriesOf(scope, t.appId, room)).find((e) => e.id === id), was = readRecordTask(now?.value);
  // Another task may have taken its place meanwhile: that one stays.
  if (link ? JSON.stringify(was) === JSON.stringify(readRecordTask(keptLink(link))) : !now || (only !== undefined && was?.task !== only)) return;
  rooms.delete(JSON.stringify([scope.key, t.appId, room]));
  await writeTeamRoom(scope, t.appId, room, session, [link ? { op: "set", id, value: keptLink(link), ifSeq: now?.seq ?? 0 } : { op: "del", id, ifSeq: now?.seq ?? 0 }]);
}
/** The columns of a board, and which of them is for what is finished. */
async function boardOf(scope: CollabScope) {
  const p = placeOf(await api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/board?assignee=me`));
  return { columns: p.columns, done: p.done ?? "" };
}
type TaskNow = NonNullable<Awaited<ReturnType<typeof readTask>>>;
async function whoHas(scope: CollabScope, task: TaskNow): Promise<string> {
  if (task.words) return task.words;
  if (!task.assignee) return "";
  if (task.assignee === scope.self?.id) return scope.self.name;
  return (await membersIn(scope, placePath(scope)).catch(() => [])).find((m) => m.userId === task.assignee)?.name ?? "";
}
/** A project's task is named after the record and says nobody's name: the records are the whole workspace's, and the project may not be. */
async function linkFor(scope: CollabScope, task: TaskNow, t: SharedTable, value: unknown): Promise<RecordTask> {
  const base = { task: task.id, column: task.columnName || (task.done ? "Done" : "On the Board"), done: task.done };
  if (scope.kind === "project") return { ...base, title: recordName(t, value), ...(scope.projectId ? { project: bareId(scope.projectId) } : {}) };
  const who = await whoHas(scope, task);
  return { ...base, title: task.title, ...(who ? { who } : {}) };
}

/** Another task goes with this record, and still has it. In a project this person is not in, that is taken on trust. */
async function goesWithAnother(scope: CollabScope, r: { table: SharedTable; on: RecordAt }, w: MadeWork): Promise<boolean> {
  const link = readRecordTask((await entriesOf(scope, r.table.appId, linksRoom(r.table.team))).find((e) => e.id === taskEntry(r.on))?.value);
  if (!link || link.task === w.task) return false;
  const board = boardWith(scope, link);
  if (link.project && board === scope) return true;
  // What the Board keeps of a deleted task may outlive it for a while.
  return (await tasksWith(board, w)).some((x) => x.task === link.task) && (await taskAt(board, link.task).catch(() => undefined)) !== null;
}
/** What a board keeps of the tasks that have this record. */
const tasksWith = async (board: CollabScope, w: Pick<MadeWork, "app" | "key">): Promise<MadeWork[]> =>
  (await entriesOf(board, BOARD, WORK)).flatMap((e) => { const x = madeWork(e); return x && x.app === w.app && x.key === w.key ? [x] : []; });
/** The task, or null when it is deleted. */
const taskAt = (board: CollabScope, id: string) => readTask(board.account ?? "", id).catch((e) => { if (e instanceof HostError && e.status === 404) return null; throw e; });
/** The task of a record is gone from it: the next one on that board that has the record goes with it now. */
async function nextTask(board: CollabScope, w: MadeWork): Promise<void> {
  for (const x of await tasksWith(board, w)) if (x.task !== w.task && (await follow(board, x, false)) !== "gone") return;
}

// ---------------------------------------------------------------- from the Board to the record

/** Answers "gone" for a task that is deleted: nothing goes with it any more. */
async function follow(board: CollabScope, w: MadeWork, moved: boolean, doer: Doer = {}): Promise<"gone" | undefined> {
  const scope = recordScope(board), at = await recordAt(w.app, w.key);
  if (!scope || !at || await goesWithAnother(scope, at, w)) return;
  const task = await taskAt(board, w.task);
  if (!task) { await keepTask(scope, at.table, at.on, null, w.task); return "gone"; }
  const record = await readRecord(scope, at.table, w.on.id);
  if (!record) { await keepTask(scope, at.table, at.on, null, w.task); return; }
  await keepTask(scope, at.table, at.on, await linkFor(board, task, at.table, record.value));
  const field = statusFieldOf(at.table.fields);
  if (!moved || !field) return;
  const cols = await boardOf(board), value = record.value[field.name];
  if (agree(field, cols, value, task.column)) return;
  const next = statusFor(field, cols, task.column);
  if (next === null) return;
  const r = await setRecord(scope, w.app, w.key, { [field.name]: next }, undefined, doer);
  // Something has to be done first, and only on the record is it said what was: its task goes back to where the record stands.
  if (r.ok || !r.steps) return;
  await moveTo(board, w, doer);
  if (!doer.rule) toast(`${r.why} Tick what is done in ${at.table.app}.`, { icon: "warn", private: true });
}

/** What this person did to tasks, until it has come to rest: a drag over a board says so more than once. */
const soon = new Map<string, ReturnType<typeof setTimeout>>();
const settle = { ms: 400 };
/** For the tests. */
export const linksSettle = settle;
const quietly = (work: Promise<unknown>): void => { work.catch((e) => console.warn("[mini] a record and its task could not be brought together", e)); };

export function taskHeard(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>, id = str(e.targetId), key = JSON.stringify([e.account, id]);
  clearTimeout(soon.get(key));
  soon.set(key, setTimeout(() => {
    soon.delete(key);
    quietly((async () => {
      const board = teamOfRow({ account: str(e.account), org: str(e.orgId), note: { workspaceId: str(e.workspaceId), projectId: str(e.projectId) || null } as never });
      if (!board?.self) return;
      const mine = (await entriesOf(board, BOARD, WORK)).flatMap((x) => { const w = madeWork(x); return w?.task === id ? [w] : []; });
      // Moved by a team's rule, its record is changed by one too, and starts no other.
      const doer = { rule: isObj(e.detail) && e.detail.via === RULE_VIA };
      for (const w of mine) if ((await follow(board, w, e.action !== "task.assigned", doer)) === "gone") await nextTask(board, w);
    })());
  }, settle.ms));
}

/** A thing was added to a task on this person's Board, or taken off one. */
async function workHeard(ev: MiniEvent, had: Promise<CoreEntry[]> | null): Promise<void> {
  const doc = parseCoreDoc(ev.data), at = isObj(ev.scope) ? ev.scope : {};
  const added = doc.entries.flatMap((e) => madeWork(e) ?? []), before = doc.gone.length && had ? (await had).filter((e) => doc.gone.includes(e.id)).flatMap((e) => madeWork(e) ?? []) : [];
  if (!added.length && !before.length) return;
  const board = teamOfRow({ account: str(ev.account), org: str(ev.orgId), note: { workspaceId: str(at.workspaceId), projectId: str(at.projectId) || null } as never }), scope = recordScope(board);
  if (!board || !scope) return;
  for (const w of before) { const r = await recordAt(w.app, w.key); if (!r) continue; await keepTask(scope, r.table, r.on, null, w.task); await nextTask(board, w); }
  // A record that is further than a new task: the task starts where the record is, and nothing in the app changes.
  for (const w of added) { const r = await recordAt(w.app, w.key); if (!r || await goesWithAnother(scope, r, w)) continue; await follow(board, w, false); await moveTo(board, w); }
}

// ---------------------------------------------------------------- from the record to the Board

/** The task goes to the column that says what the record says, unless it says so already. */
async function moveTo(board: CollabScope, w: Pick<MadeWork, "task" | "app" | "key">, doer: Doer = {}): Promise<void> {
  const scope = recordScope(board), at = await recordAt(w.app, w.key), field = at && statusFieldOf(at.table.fields);
  if (!scope || !at || !field) return;
  const [record, task, cols] = await Promise.all([readRecord(scope, at.table, at.on.id), readTask(board.account ?? "", w.task).catch(() => null), boardOf(board)]);
  if (!record || !task || agree(field, cols, record.value[field.name], task.column)) return;
  const column = columnFor(field, cols, record.value[field.name]);
  if (!column || column === task.column) return;
  try { await api.portal(board.account ?? "", "PATCH", `tasks/${encodeURIComponent(task.id)}`, { column, base: { column: task.column }, ...(doer.rule ? { via: RULE_VIA } : {}) }); }
  catch (e) {
    // Moved by somebody else in the same moment: their Mini brings the record along.
    if (e instanceof HostError && e.code === "conflict") return;
    toast(`Its task on the Board stays in ${task.columnName || "its column"}: ${e instanceof HostError && e.status < 500 ? e.message : "Mini could not reach your team."}`, { icon: "warn" });
    return;
  }
  const now = await readTask(board.account ?? "", task.id).catch(() => null);
  if (now) await keepTask(scope, at.table, at.on, await linkFor(board, now, at.table, record.value));
}

/** This person's app saved records it shares. */
async function recordsHeard(ev: MiniEvent, app: string, team: string, name: string): Promise<void> {
  const doc = parseCoreDoc(ev.data), at = isObj(ev.scope) ? ev.scope : {};
  if (at.kind !== "workspace") return;
  const table = (await sharedTables()).find((t) => t.appId === app && t.team === team && t.table === name);
  const scope = table && teamOfRow({ account: str(ev.account), org: str(ev.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never });
  if (!table || !scope?.self) return;
  const links = await entriesOf(scope, app, linksRoom(team)), task = (id: string) => readRecordTask(links.find((e) => e.id === taskEntry({ table: name, id }))?.value);
  const doer = { rule: isObj(ev.data) && byRule(ev.data.session) };
  for (const e of doc.entries) {
    const link = task(e.id);
    if (link) await moveTo(boardWith(scope, link), { task: link.task, app, key: recordKeyOf({ table: name, id: e.id }) }, doer);
  }
  // The task stays: it is the team's work, and says itself that what it was made of is gone.
  for (const id of doc.gone) if (task(id)) await keepTask(scope, table, { table: name, id }, null);
  // Nobody is asked about a record that is gone, and nothing says how that stood.
  const asked = doc.gone.flatMap((id) => links.find((e) => e.id === approvalEntry({ table: name, id })) ?? []);
  if (asked.length) await writeTeamRoom(scope, app, linksRoom(team), session, asked.map((e) => ({ op: "del", id: e.id, ifSeq: e.seq })));
}
const boardWith = (scope: CollabScope, link: RecordTask): CollabScope =>
  (link.project && teamOfRow({ account: scope.account ?? "", org: scope.orgId ?? "", note: { workspaceId: scope.workspaceId, projectId: link.project } as never })) || scope;

export function opsHeard(ev: MiniEvent): void {
  const had = forget(ev), target = isObj(ev.target) ? str(ev.target.id) : "";
  if (ev.mine !== true) return;
  if (target === `${BOARD}/${WORK}`) { quietly(workHeard(ev, had)); return; }
  const m = /^(.+)\/([a-z0-9]{2,16})\.t-([a-z][a-z0-9_]{0,39})$/.exec(target);
  if (m?.[1] && m[2] && m[3]) quietly(recordsHeard(ev, m[1], m[2], m[3]));
}
/** The feed was away: what is kept here may be old. */
export const missed = (ev: MiniEvent): void => { forget(ev); };

// ---------------------------------------------------------------- what nobody's Mini saw to

/** A linked record is on show: its task may have been moved or deleted by an agent, a phone or an older Mini. Only what is said of the task changes. */
export async function recordShown(view: Pick<SharedView, "scope" | "appId" | "key">): Promise<void> {
  const scope = recordScope(view.scope), at = scope && (await recordAt(view.appId, view.key));
  if (!scope?.capabilities.canWrite || !at) return;
  const link = readRecordTask((await entriesOf(scope, view.appId, linksRoom(at.table.team))).find((e) => e.id === taskEntry(at.on))?.value);
  if (!link) return;
  const board = boardWith(scope, link);
  // In a project this person is not in: whoever is sees to it.
  if (link.project && board === scope) return;
  const w: MadeWork = { task: link.task, app: view.appId, key: view.key, on: at.on };
  const off = !(await tasksWith(board, w)).some((x) => x.task === link.task);
  if (off) await keepTask(scope, at.table, at.on, null, link.task);
  if (off || (await follow(board, w, false)) === "gone") await nextTask(board, w);
}
