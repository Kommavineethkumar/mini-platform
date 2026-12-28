// A record of a made app and the task on the Board that was made of it say the same (docs/design/made-app-links.md). Mini's window does
// this for what its own person did, as that person: a task moved on the Board sets the record's status, a status set in the app moves the
// task, and `<key>.links`, beside the app's own tables, says to everyone which task it is and how it stands. Whoever did it has the right
// to do both, or the other side stays as it is. Loaded with the first thing that may be about a record (recordLinksOpen.ts).
//
// One task goes with a record. It can be linked to more of them on the Board, and those only show it: the first is the one, until it is
// deleted or the record is taken off it. Two records made one (sdk/js/src/joinedRecords.ts) go with the task of either.
//
// Never in a circle: each side is changed only while the two do not agree (`agree`), and this window's own change then finds them agreeing.
//
// A side that nobody touched changes nothing. A phone, an agent or an older Mini sets one of the two and leaves the other as it was, so
// they can differ for a while. A new date on that record, or new words on that task, is no reason to undo what a teammate said there.
import type { CollabScope, MiniEvent } from "@mini/types";
import { type CoreEntry, parseCoreDoc } from "@mini/types/coreRoom";
import { agree, approvalEntry, columnFor, keptLink, linkEntryOf, linksRoom, readRecordTask, recordKeyOf, type RecordAt, type RecordTask, type StatusValue, statusFieldOf, statusFor, taskEntry } from "@mini/types/recordLinks";
import { RULE_VIA } from "@mini/types/teamRules";
import { joinedFrom } from "@mini/sdk/joinedRecords";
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
const columnOf = (task: TaskNow): string => task.columnName || (task.done ? "Done" : "On the Board");
const isStatus = (v: unknown): v is StatusValue => typeof v === "string" || typeof v === "boolean";
/** The task that everyone is told goes with this record. */
const linkNow = async (scope: CollabScope, r: { table: SharedTable; on: RecordAt }): Promise<RecordTask | null> =>
  readRecordTask((await entriesOf(scope, r.table.appId, linksRoom(r.table.team))).find((e) => e.id === taskEntry(r.on))?.value);
/** A project's task is named after the record and says nobody's name: the records are the whole workspace's, and the project may not be. */
async function linkFor(scope: CollabScope, task: TaskNow, t: SharedTable, value: unknown, says: unknown): Promise<RecordTask> {
  const base = { task: task.id, column: columnOf(task), done: task.done, ...(isStatus(says) ? { says } : {}) };
  if (scope.kind === "project") return { ...base, title: recordName(t, value), ...(scope.projectId ? { project: bareId(scope.projectId) } : {}) };
  const who = await whoHas(scope, task);
  return { ...base, title: task.title, ...(who ? { who } : {}) };
}

/** A record as the team has it now: itself, or the one it was made one with, and by which keys the Board may know that one. */
interface Now { table: SharedTable; on: RecordAt; record: Awaited<ReturnType<typeof readRecord>>; keys: readonly string[] }
const keysOf = (table: string, id: string, value: unknown): string[] => [id, ...joinedFrom(value)].map((one) => recordKeyOf({ table, id: one }));
async function nowOf(scope: CollabScope, app: string, key: string): Promise<Now | null> {
  const at = await recordAt(app, key);
  if (!at) return null;
  const record = await readRecord(scope, at.table, at.on.id), on = { table: at.on.table, id: record?.id ?? at.on.id };
  return { table: at.table, on, record, keys: keysOf(on.table, on.id, record?.value) };
}

/** Another task goes with this record, and still has it. In a project this person is not in, that is taken on trust. */
async function goesWithAnother(scope: CollabScope, r: Now, w: MadeWork): Promise<boolean> {
  const link = await linkNow(scope, r);
  if (!link || link.task === w.task) return false;
  const board = boardWith(scope, link);
  if (link.project && board === scope) return true;
  // What the Board keeps of a deleted task may outlive it for a while.
  return (await tasksWith(board, w.app, r.keys)).some((x) => x.task === link.task) && (await taskAt(board, link.task).catch(() => undefined)) !== null;
}
/** What a board keeps of the tasks that have this record. */
const tasksWith = async (board: CollabScope, app: string, keys: readonly string[]): Promise<MadeWork[]> => (await worksOn(board)).filter((x) => x.app === app && keys.includes(x.key));
const worksOn = async (board: CollabScope): Promise<MadeWork[]> => (await entriesOf(board, BOARD, WORK)).flatMap((e) => madeWork(e) ?? []);
/** The task, or null when it is deleted. */
const taskAt = (board: CollabScope, id: string) => readTask(board.account ?? "", id).catch((e) => { if (e instanceof HostError && e.status === 404) return null; throw e; });
/** The task of a record is gone from it: the next one on that board that has the record goes with it now. */
async function nextTask(board: CollabScope, w: Pick<MadeWork, "task" | "app" | "key">): Promise<void> {
  const scope = recordScope(board), r = scope && (await nowOf(scope, w.app, w.key));
  if (r) for (const x of await tasksWith(board, w.app, r.keys)) if (x.task !== w.task && (await follow(board, x)) !== "gone") return;
}

// ---------------------------------------------------------------- from the Board to the record

/** What this person did to the task: put it in a column, or changed something else of it. */
type Did = "moved" | "changed";
/** Answers "gone" for a task that is deleted: nothing goes with it any more. */
async function follow(board: CollabScope, w: MadeWork, did?: Did, doer: Doer = {}): Promise<"gone" | undefined> {
  const scope = recordScope(board), at = scope && (await nowOf(scope, w.app, w.key));
  if (!scope || !at || await goesWithAnother(scope, at, w)) return;
  const task = await taskAt(board, w.task);
  if (!task) { await keepTask(scope, at.table, at.on, null, w.task); return "gone"; }
  const record = at.record;
  if (!record) { await keepTask(scope, at.table, at.on, null, w.task); return; }
  const link = await linkNow(scope, at), was = link?.task === w.task ? link : null, tell = async (says: unknown) => keepTask(scope, at.table, at.on, await linkFor(board, task, at.table, record.value, says));
  const field = statusFieldOf(at.table.fields), value = field && record.value[field.name];
  // Other words on a task do not move it. It may have been moved before where no Mini saw to the record, which then still says what it said.
  const moved = did === "moved" || (did === "changed" && (!was || (was.column !== columnOf(task) && (was.says === undefined || was.says === value))));
  if (!moved || !field) { await tell(was?.says); return; }
  const cols = await boardOf(board), same = agree(field, cols, value, task.column), next = same ? null : statusFor(field, cols, task.column);
  await tell(same ? value : (next ?? was?.says));
  // Refused, the record stays as it is and so does the task: that is how the two stand now.
  const r = next === null ? null : await setRecord(scope, w.app, recordKeyOf(at.on), { [field.name]: next }, undefined, doer);
  if (!r || r.ok) return;
  await tell(value);
  // Something has to be done first, and only the record says what: its task goes back to where the record stands.
  if (!r.steps) return;
  await moveTo(board, w, doer);
  if (!doer.rule) toast(`${r.why} Tick what is done in ${at.table.app}.`, { icon: "warn", private: true });
}

/** What this person did to tasks, until it has come to rest: a drag over a board says so more than once. */
const soon = new Map<string, { at: ReturnType<typeof setTimeout>; did?: Did | undefined }>();
const settle = { ms: 400 };
/** For the tests. */
export const linksSettle = settle;
const quietly = (work: Promise<unknown>): void => { work.catch((e) => console.warn("[mini] a record and its task could not be brought together", e)); };

/** A change can put a task in another column along with the rest, and one that is dragged up or down stays in its own. */
function didOf(e: Record<string, unknown>): Did | undefined {
  const { from, to } = isObj(e.detail) ? e.detail : {}, other = typeof from === "string" && typeof to === "string" ? from !== to : e.action === "task.moved";
  return other ? "moved" : e.action === "task.assigned" ? undefined : "changed";
}

export function taskHeard(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>, id = str(e.targetId), key = JSON.stringify([e.account, id]), before = soon.get(key), now = didOf(e);
  clearTimeout(before?.at);
  const did = before?.did === "moved" ? "moved" : (now ?? before?.did);
  soon.set(key, { did, at: setTimeout(() => {
    soon.delete(key);
    quietly((async () => {
      const board = teamOfRow({ account: str(e.account), org: str(e.orgId), note: { workspaceId: str(e.workspaceId), projectId: str(e.projectId) || null } as never });
      if (!board?.self) return;
      const mine = (await worksOn(board)).filter((w) => w.task === id);
      // Moved by a team's rule, its record is changed by one too, and starts no other.
      const doer = { rule: isObj(e.detail) && e.detail.via === RULE_VIA };
      for (const w of mine) if ((await follow(board, w, did, doer)) === "gone") await nextTask(board, w);
    })());
  }, settle.ms) });
}

/** A thing was added to a task on this person's Board, or taken off one. */
async function workHeard(ev: MiniEvent, had: Promise<CoreEntry[]> | null): Promise<void> {
  const doc = parseCoreDoc(ev.data), at = isObj(ev.scope) ? ev.scope : {};
  const added = doc.entries.flatMap((e) => madeWork(e) ?? []), before = doc.gone.length && had ? (await had).filter((e) => doc.gone.includes(e.id)).flatMap((e) => madeWork(e) ?? []) : [];
  if (!added.length && !before.length) return;
  const board = teamOfRow({ account: str(ev.account), org: str(ev.orgId), note: { workspaceId: str(at.workspaceId), projectId: str(at.projectId) || null } as never }), scope = recordScope(board);
  if (!board || !scope) return;
  for (const w of before) { const r = await nowOf(scope, w.app, w.key); if (!r) continue; await keepTask(scope, r.table, r.on, null, w.task); await nextTask(board, w); }
  for (const w of added) await together(board, w);
}
/** A record that is further than a new task: the task starts where the record is, and nothing in the app changes. */
async function together(board: CollabScope, w: MadeWork, doer: Doer = {}): Promise<void> {
  const scope = recordScope(board), r = scope && (await nowOf(scope, w.app, w.key));
  if (!scope || !r?.record || await goesWithAnother(scope, r, w)) return;
  if ((await follow(board, w)) !== "gone") await moveTo(board, w, doer);
}

// ---------------------------------------------------------------- from the record to the Board

/** The task goes to the column that says what the record says, unless it says so already. */
async function moveTo(board: CollabScope, w: Pick<MadeWork, "task" | "app" | "key">, doer: Doer = {}): Promise<void> {
  const scope = recordScope(board), at = scope && (await nowOf(scope, w.app, w.key)), field = at && statusFieldOf(at.table.fields);
  if (!scope || !at || !field) return;
  const record = at.record, [task, cols] = await Promise.all([readTask(board.account ?? "", w.task).catch(() => null), boardOf(board)]);
  if (!record || !task) return;
  if (agree(field, cols, record.value[field.name], task.column)) {
    const link = await linkNow(scope, at), says = record.value[field.name];
    if (link?.task === w.task && link.says !== says && isStatus(says)) await keepTask(scope, at.table, at.on, { ...link, says });
    return;
  }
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
  if (now) await keepTask(scope, at.table, at.on, await linkFor(board, now, at.table, record.value, record.value[field.name]));
}

/** This person's app saved records it shares. */
async function recordsHeard(ev: MiniEvent, app: string, team: string, name: string): Promise<void> {
  const doc = parseCoreDoc(ev.data), at = isObj(ev.scope) ? ev.scope : {};
  if (at.kind !== "workspace") return;
  const table = (await sharedTables()).find((t) => t.appId === app && t.team === team && t.table === name);
  const scope = table && teamOfRow({ account: str(ev.account), org: str(ev.orgId), note: { workspaceId: str(at.workspaceId), projectId: null } as never });
  if (!table || !scope?.self) return;
  const links = await entriesOf(scope, app, linksRoom(team)), task = (id: string) => readRecordTask(links.find((e) => e.id === taskEntry({ table: name, id }))?.value);
  const doer = { rule: isObj(ev.data) && byRule(ev.data.session) }, field = statusFieldOf(table.fields);
  /** The boards may be out of reach, which says nothing of the records. */
  const works = async (board: CollabScope): Promise<MadeWork[]> => (await worksOn(board).catch(() => [])).filter((w) => w.app === app);
  /** What has this task: the record it went with was made one with another, or is itself again. */
  const again = async (link: RecordTask) => {
    const board = boardWith(scope, link);
    if (!link.project || board !== scope) for (const w of await works(board)) if (w.task === link.task) await together(board, w, doer);
  };
  for (const e of doc.entries) {
    const link = task(e.id), keys = keysOf(name, e.id, e.value), key = recordKeyOf({ table: name, id: e.id });
    if (!link) { for (const w of await works(scope)) if (keys.includes(w.key)) await together(scope, w, doer); continue; }
    const board = boardWith(scope, link), has = link.project && board === scope ? [] : (await works(board)).filter((w) => w.task === link.task);
    if (has.length && !has.some((w) => keys.includes(w.key))) {
      await keepTask(scope, table, { table: name, id: e.id }, null, link.task);
      await again(link);
      await nextTask(board, { task: link.task, app, key });
      continue;
    }
    // Something else of it was changed: the task is where the team has it.
    if (!(field && link.says !== undefined && isObj(e.value) && e.value[field.name] === link.says)) await moveTo(board, { task: link.task, app, key }, doer);
  }
  // The task stays: it is the team's work, and says itself that what it was made of is gone.
  for (const id of doc.gone) { const link = task(id); if (link) { await keepTask(scope, table, { table: name, id }, null); await again(link); } }
  // Nobody is asked about a record that is gone, and nothing says how that stood. One that was made one with another is not gone: what
  // was asked of it stays its own, and is read with that one (`asOne`), so when it is taken back each record has its own again.
  const asked = doc.gone.flatMap((id) => links.find((e) => e.id === approvalEntry({ table: name, id })) ?? []);
  for (const e of [...asked]) if (await readRecord(scope, table, linkEntryOf(e.id)?.id ?? "")) asked.splice(asked.indexOf(e), 1);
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
  const scope = recordScope(view.scope), at = scope && (await nowOf(scope, view.appId, view.key));
  if (!scope?.capabilities.canWrite || !at) return;
  const link = await linkNow(scope, at);
  if (!link) return;
  const board = boardWith(scope, link);
  // In a project this person is not in: whoever is sees to it.
  if (link.project && board === scope) return;
  const w: MadeWork = { task: link.task, app: view.appId, key: recordKeyOf(at.on), on: at.on };
  const off = !(await tasksWith(board, w.app, at.keys)).some((x) => x.task === link.task);
  if (off) await keepTask(scope, at.table, at.on, null, link.task);
  if (off || (await follow(board, w)) === "gone") await nextTask(board, w);
}
