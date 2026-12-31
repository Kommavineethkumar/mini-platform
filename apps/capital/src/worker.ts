import { isDay } from "@mini/sdk/days";
import { definitionDigest } from "@mini/sdk/runs";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { categories, parseBackup, weeklyAnalytics, type Row } from "./core";
import { dayOf } from "./todayGlanceModel";
import { nextHourWidget, offersBacklog, weekWidget } from "./widgets";
import { projectChoices, projectWidget } from "./projectWidget";
import { readReview } from "./review/reviewModel";
import { endTimerOf, focusTimer } from "./work/focusBlock";
import { homeWeek } from "@mini/types/region";
import { addPart, count, lastImport, LISTS, none, undoImport, type Store } from "./backupImport";
import { isPeriod, lookFacts } from "./months/monthsModel";
import { isDate } from "./review/reviewModel";
import { usualActions } from "./usual/act";
import { deleteReview, listReviews, lookBack, restoreReview, type ReviewStore, saveReview } from "./review/reviewWorker";
import { IMPORTANCE } from "./planweek/planWeekModel";
import { addProject, deleteProject, listProjects, projectPatch, type ProjectStore, putIn, readOne, restoreProject, updateProject } from "./projects/projectWorker";
import { firstWeekday } from "./weekPlan";
import { spentPatch, workPatch } from "./work/workModel";
import { asExpected, CHANGED_SINCE, putBack, restorable, shown, undoChanged, undoDeleted, undoMade, undoTask } from "./undo";

type Input = Record<string, unknown>;
type Action = { input: Input; output: unknown };
type Actions = Record<keyof ReturnType<typeof usualActions> | "capital.hour.plan.v1" | "capital.hour.update.v1" | "capital.hour.close.v1" | "capital.hour.done.v1" | "capital.hour.reopen.v1" | "capital.hour.list.v1" | "capital.hour.delete.v1" | "capital.hour.restore.v1" | "capital.backlog.add.v1" | "capital.backlog.list.v1" | "capital.backlog.complete.v1" | "capital.backlog.update.v1" | "capital.backlog.delete.v1" | "capital.backlog.restore.v1" | "capital.task.queue.v1" | "capital.task.list.v1" | "capital.task.update.v1" | "capital.analytics.weekly.v1" | "capital.widget.next.v1" | "capital.widget.project.v1" | "capital.widget.projects.v1" | "capital.widget.weekly.v1" | "capital.backup.export.v1" | "capital.backup.import.v1" | "capital.backup.last.v1" | "capital.backup.undo.v1" | "capital.promote.teamboard.v1" | "capital.review.week.v1" | "capital.review.list.v1" | "capital.review.save.v1" | "capital.review.restore.v1" | "capital.review.delete.v1" | "capital.months.look.v1" | "capital.project.list.v1" | "capital.project.read.v1" | "capital.project.add.v1" | "capital.project.update.v1" | "capital.project.put.v1" | "capital.project.delete.v1" | "capital.project.restore.v1", Action>;
type Collection = "hours" | "backlog" | "tasks" | "reviews" | "usualdays" | "repeats" | "projects";
const key = (collection: Collection, id: string) => `capital.${collection}.${id}`;
function guard(input: Input, ctx: WorkerCtx) {
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
}
function required(input: Input, field: string): string {
  const value = input[field];
  if (typeof value !== "string" || !value.trim()) throw Object.assign(new Error(`${field} is required`), { code: "invalid_input" });
  return value.trim();
}
function oneOf(input: Input, field: string, values: readonly string[]): string {
  const value = required(input, field);
  if (!values.includes(value)) throw Object.assign(new Error(`${field} must be one of ${values.join(", ")}`), { code: "invalid_input" });
  return value;
}
/** The most hours one `hour.list` answers with: more than two years of full working days. */
const HOURS_MAX = 5000;
const modes = ["human", "agent", "oversight"];
const energies = ["Low", "Medium", "High"];
async function kv<T>(ctx: WorkerCtx, op: "get" | "set" | "delete", args: Input, workspace?: unknown): Promise<T> {
  if (workspace === undefined) return ctx.cap<T>("storage.kv", op, args);
  try {
    return await ctx.cap<T>("storage.kv", `${op}Guarded`, {...args, expectedWorkspace: workspace});
  } catch (error) {
    if (!(error instanceof Error) || !new RegExp(`Unknown capability op storage\\.kv/${op}Guarded`, "i").test(error.message)) throw error;
    guard({expectedWorkspace: workspace}, ctx);
    return ctx.cap<T>("storage.kv", op, args);
  }
}
async function get(ctx: WorkerCtx, c: Collection, id: string, workspace?: unknown): Promise<Row | null> {
  const row = (await kv<{value?: unknown}>(ctx, "get", {key: key(c, id)}, workspace))?.value ?? null;
  // Never written over, and never taken for one that is not there: what could not be read is left as it is.
  if (row !== null && !isRow(row)) throw Object.assign(new Error("That record could not be read. Nothing was changed, and what was kept is still there. An update of Capital, or a backup, may bring it back."), { code: "conflict" });
  return row;
}
/** What has this place, for an import: a record that cannot be read has it too, so nothing is put over it. */
async function inPlace(ctx: WorkerCtx, c: Collection, id: string, workspace?: unknown): Promise<Row | null> {
  const row = (await kv<{value?: unknown}>(ctx, "get", {key: key(c, id)}, workspace))?.value ?? null;
  return row === null || isRow(row) ? row : { id };
}
async function set(ctx: WorkerCtx, c: Collection, row: Row, workspace?: unknown) {
  await kv(ctx, "set", {key: key(c, row.id), value: row}, workspace);
}
/** The most rows one `getPrefix` returns, and the most keys one `getMany` takes (crates/mini-caps/src/kv.rs). */
const PREFIX_ROWS = 2000, MANY_KEYS = 500;
/** Every record of a collection, however many there are: a full page means more may follow, and those are read by key. */
async function all(ctx: WorkerCtx, c: Collection): Promise<Row[]> {
  const prefix = key(c, ""), found = new Map<string, Row | null | undefined>();
  try {
    // Without a `limit` the host answers with the first 500 only.
    const res = await ctx.cap<{ entries?: Array<{ key: string; value?: Row }> }>("storage.kv", "getPrefix", { prefix, limit: PREFIX_ROWS });
    if (res && Array.isArray(res.entries)) {
      for (const e of res.entries) if (e) found.set(e.key, e.value);
      if (res.entries.length < PREFIX_ROWS) return present(found.values());
    }
  } catch {
    // Fall back to list + get when the host/mock does not support getPrefix.
  }
  const result = await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix });
  const rest = (result?.keys ?? []).filter(k => !found.has(k));
  if (found.size) {
    for (let i = 0; i < rest.length; i += MANY_KEYS) {
      const values = (await ctx.cap<{ values?: Record<string, Row> }>("storage.kv", "getMany", { keys: rest.slice(i, i + MANY_KEYS) }))?.values ?? {};
      for (const k of Object.keys(values)) found.set(k, values[k]);
    }
    return present(found.values());
  }
  return present(await Promise.all(rest.map(async k => (await kv<{ value?: unknown }>(ctx, "get", { key: k }))?.value)));
}
/** Storage as the import of a backup uses it (backupImport.ts), held to the workspace it was started in. */
function backupStore(c: WorkerCtx, workspace: unknown): Store {
  return {
    read: async k => (await kv<{ value?: unknown }>(c, "get", { key: k }, workspace))?.value ?? undefined,
    write: async (k, value) => { await kv(c, "set", { key: k, value }, workspace); },
    drop: async k => { await kv(c, "delete", { key: k }, workspace); },
    row: (list, id) => inPlace(c, list, id, workspace),
    keep: (list, row) => set(c, list, row, workspace),
    remove: async (list, id) => { await kv(c, "delete", { key: key(list, id) }, workspace); },
  };
}
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as Row).id === "string";
/**
 * An hour planned from a card (`once`). Its id is made of what was pressed, so two presses at the same moment write one record; and it
 * is there already when the same is planned within the hour, as a card drawn a minute later starts a minute later.
 */
function plannedOnce(date: string, startTime: string, intention: string): { id: string; same: (h: Row) => boolean } {
  const minute = (t: unknown) => { const [h, m] = String(t).split(":").map(Number); return (h ?? NaN) * 60 + (m ?? NaN); }, id = `once-${date}-${startTime.replace(":", "")}-${definitionDigest(intention)}`;
  return { id, same: (h) => h.id === id || (h.date === date && h.status === "planned" && h.intention === intention && Math.abs(minute(h.startTime) - minute(startTime)) < 60) };
}
/** One that cannot be read is left out, so it never hides the rest. */
const present = (rows: Iterable<unknown>): Row[] => [...rows].filter(isRow);
function newId(): string { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
function now() { return new Date().toISOString(); }
/** A new `updatedAt`, always later than the one it replaces, so a way back that names the record as a change left it is exact. */
function stamp(prev?: unknown): string {
  const t = Date.now(), before = typeof prev === "string" ? Date.parse(prev) : NaN;
  // A clock that was set back a long way is not followed for ever.
  return new Date(before >= t && before - t < 60_000 ? before + 1 : t).toISOString();
}
/** Would `restore` take this record back? One from an old backup may lack what it checks, and then no Undo is offered for it. */
function canReturn(kind: "hour" | "item", row: Row): boolean {
  try { restorable(kind, row, {categories, modes, energies}); return true; } catch { return false; }
}
const changedBack = (kind: "hour" | "item", before: Row, after: Row, workspace: unknown) => (canReturn(kind, before) ? undoChanged(kind, before, after, workspace) : null);
/** Asked by an assistant. The same asked for twice is there once then; a person who adds it twice gets two. */
const assists = (c: WorkerCtx): boolean => !!c.task || c.actor?.kind === "agent" || c.actor?.kind === "external";
/** What is there with all of the same in it. */
const thereAs = (rows: readonly Row[], values: Input): Row | undefined => rows.find((row) => Object.entries(values).every(([k, v]) => row[k] === v));
/** Storage as the weekly reviews use it (review/reviewWorker.ts), held to the workspace the call was made for. */
function reviewStore(input: Input, c: WorkerCtx): ReviewStore {
  guard(input, c);
  const workspace = input.expectedWorkspace;
  return {
    all: () => all(c, "reviews"), hours: () => all(c, "hours"),
    get: id => get(c, "reviews", id, workspace), set: row => set(c, "reviews", row, workspace),
    drop: async id => { await kv(c, "delete", { key: key("reviews", id) }, workspace); },
    stamp, workspace: here(input, c), own: !assists(c), week: homeWeek(), now: new Date(),
  };
}
/** Storage as projects use it (projects/projectWorker.ts), held to the workspace the call was made for. */
function projectStore(input: Input, c: WorkerCtx): ProjectStore {
  guard(input, c);
  const workspace = input.expectedWorkspace;
  return {
    all: list => all(c, list), get: (list, id) => get(c, list, id, workspace), set: (list, row) => set(c, list, row, workspace),
    drop: async id => { await kv(c, "delete", { key: key("projects", id) }, workspace); },
    newId, stamp, now: new Date(), firstDay: firstWeekday(), workspace: here(input, c), own: !assists(c),
  };
}
async function projectRows(c: WorkerCtx) { const [projects, hours, backlog] = await Promise.all([all(c,"projects"), all(c,"hours"), all(c,"backlog")]); return { projects, hours, backlog }; }
/** The workspace a way back is bound to: the one the change was made in. */
const here = (input: Input, ctx: WorkerCtx) => input.expectedWorkspace ?? ctx.context.workspace;
async function insert(ctx: WorkerCtx, c: Collection, input: Input, values: Input, id = newId()) {
  guard(input, ctx);
  const row = { ...values, id, createdAt: now(), updatedAt: now() };
  await set(ctx, c, row, input.expectedWorkspace);
  return row;
}
async function change(ctx: WorkerCtx, c: Collection, input: Input, patch: Input) {
  guard(input, ctx);
  const id = required(input, "id");
  const row = await get(ctx, c, id, input.expectedWorkspace);
  if (!row) throw Object.assign(new Error("Record not found"), { code: "not_found" });
  const next = { ...shown(row), ...patch, id, updatedAt: stamp(row.updatedAt) };
  await set(ctx, c, next, input.expectedWorkspace);
  return { before: row, next };
}
async function update(ctx: WorkerCtx, c: Collection, input: Input, patch: Input) {
  return (await change(ctx, c, input, patch)).next;
}
async function remove(ctx: WorkerCtx, collection: Collection, input: Input) {
  guard(input, ctx);
  const id = required(input, "id");
  const row = await get(ctx, collection, id, input.expectedWorkspace);
  if (!row) {
    // A way back that finds the record already gone changed nothing, and says so.
    if (input.expectedUpdatedAt !== undefined) return { deleted: false };
    throw Object.assign(new Error("Record not found"), { code: "not_found" });
  }
  if (!asExpected(input.expectedUpdatedAt, row)) throw Object.assign(new Error(CHANGED_SINCE), { code: "conflict" });
  await kv(ctx, "delete", {key: key(collection, id)}, input.expectedWorkspace);
  const kind = collection === "hours" ? "hour" : "item";
  const undo = canReturn(kind, row) ? undoDeleted(kind, row, here(input, ctx)) : null;
  return undo ? { deleted: true, undo } : { deleted: true };
}
/**
 * Put a record back (the way back from a change or a delete). With `expectedUpdatedAt` the record must still be as the
 * change left it and is replaced by the one given; without, nothing may have its place, and one already there is left
 * as it is (`restored: false`).
 */
async function restore(ctx: WorkerCtx, collection: "hours" | "backlog", input: Input) {
  guard(input, ctx);
  const kind = collection === "hours" ? "hour" : "item";
  const given = restorable(kind, input[kind], {categories, modes, energies});
  const cur = await get(ctx, collection, given.id, input.expectedWorkspace);
  if (input.expectedUpdatedAt === undefined) {
    if (cur) return { [kind]: cur, restored: false };
  } else {
    if (!cur) throw Object.assign(new Error("That is gone now, so nothing was put back."), { code: "not_found" });
    if (!asExpected(input.expectedUpdatedAt, cur)) throw Object.assign(new Error(CHANGED_SINCE), { code: "conflict" });
  }
  const next = { ...putBack(given, stamp(cur?.updatedAt ?? given.updatedAt)), id: given.id };
  await set(ctx, collection, next, input.expectedWorkspace);
  const undo = cur ? changedBack(kind, cur, next, here(input, ctx)) : undoMade(kind, next, here(input, ctx));
  return undo ? { [kind]: shown(next), restored: true, undo } : { [kind]: shown(next), restored: true };
}
/** An answer with its way back, when there is one. */
const withUndo = <T extends Input>(answer: T, undo: ReturnType<typeof undoMade>) => (undo ? { ...answer, undo } : answer);
function day(input: Input): string { return typeof input.date === "string" ? input.date : dayOf(new Date()); }
async function stats(ctx: WorkerCtx, input: Input) { return weeklyAnalytics(await all(ctx, "hours"), day(input)); }
function checkWhen(date: string, startTime: string) {
  if (!isDay(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) throw Object.assign(new Error("Give the day as YYYY-MM-DD and the start as HH:MM on a 24-hour clock, such as 2026-03-14 and 09:00."), { code: "invalid_input" });
}
/** How much an item matters and the day it is wanted by. An empty one takes it away again. */
function wantedPatch(i: Input): Input {
  if (i.due !== undefined && i.due !== "" && !isDate(i.due)) throw Object.assign(new Error("Give due as a day that exists, as YYYY-MM-DD."), { code: "invalid_input" });
  return { ...(i.importance === undefined ? {} : { importance: i.importance === "" ? "" : oneOf(i, "importance", IMPORTANCE) }), ...(i.due === undefined ? {} : { due: i.due }) };
}
/** The backlog item an hour is for, so that the item knows how much of it is planned. */
async function fromItem(i: Input, c: WorkerCtx): Promise<Input> {
  if (i.item === undefined) return {};
  const item = await get(c, "backlog", required(i, "item"), i.expectedWorkspace);
  if (!item) throw Object.assign(new Error("That item is not on the backlog. capital.backlog.list.v1 has the ids."), { code: "not_found" });
  return { backlogId: item.id };
}
/** Usual days and repeating hours (usual/act.ts), over the same storage. */
const usual = usualActions({
  all, get, set, guard, newId, stamp, assists,
  drop: async (c, list, id, ws) => { await kv(c, "delete", { key: key(list, id) }, ws); },
  read: async (c, k, ws) => (await kv<{ value?: unknown }>(c, "get", { key: k }, ws))?.value ?? null,
  write: async (c, k, value, ws) => { await kv(c, "set", { key: k, value }, ws); },
  forget: async (c, k, ws) => { await kv(c, "delete", { key: k }, ws); },
});
export default defineWorker<Actions>({
  ...usual,
  async "capital.hour.plan.v1"(i, c) {
    const date = required(i, "date"), startTime = required(i, "startTime");
    checkWhen(date, startTime);
    const intention = required(i, "intention"), once = i.once === true ? plannedOnce(date, startTime, intention) : undefined;
    // Pressed twice on one card, or on two that show the same: the hour is there, and there is nothing of this press to take back.
    const there = once && (await all(c, "hours")).find(once.same);
    if (there) return {hour: there, undo: null};
    const values = {date, startTime, intention, category: oneOf(i, "category", categories), workMode: oneOf(i, "workMode", modes), expectedOutput: typeof i.expectedOutput === "string" ? i.expectedOutput : "", status: "planned", ...await projectPatch(i, {all: list => all(c, list)}), ...await fromItem(i, c)};
    const already = assists(c) ? thereAs(await all(c, "hours"), values) : undefined;
    if (already) return {hour: already, already: true, undo: null};
    const hour = await insert(c, "hours", i, values, once?.id);
    return withUndo({hour}, undoMade("hour", hour, here(i, c)));
  },
  /** Rename a planned hour, or move it. What is left out stays. An hour that is done keeps what was recorded. */
  async "capital.hour.update.v1"(i, c) {
    guard(i, c);
    const row = await get(c, "hours", required(i, "id"), i.expectedWorkspace);
    if (!row) throw Object.assign(new Error("Record not found"), { code: "not_found" });
    if (row.status === "completed") throw Object.assign(new Error("That hour is done, so it was left as it is."), { code: "conflict" });
    const patch: Input = {};
    if (i.intention !== undefined) patch.intention = required(i, "intention");
    if (i.category !== undefined) patch.category = oneOf(i, "category", categories);
    if (i.workMode !== undefined) patch.workMode = oneOf(i, "workMode", modes);
    if (i.expectedOutput !== undefined) { if (typeof i.expectedOutput !== "string") throw Object.assign(new Error("Invalid expectedOutput"), { code: "invalid_input" }); patch.expectedOutput = i.expectedOutput; }
    if (i.date !== undefined) { patch.date = required(i, "date"); checkWhen(String(patch.date), "00:00"); }
    if (i.startTime !== undefined) { patch.startTime = required(i, "startTime"); checkWhen("2000-01-01", String(patch.startTime)); }
    Object.assign(patch, workPatch(i), await projectPatch(i, {all: list => all(c, list)}));
    if (!Object.keys(patch).length) throw Object.assign(new Error("Say what to change about the hour."), { code: "invalid_input" });
    const {before, next} = await change(c, "hours", i, patch);
    return withUndo({hour: next}, changedBack("hour", before, next, here(i, c)));
  },
  /** Words that are not given stay as they are: the notes taken while the hour was worked on are not in every close-out. */
  async "capital.hour.close.v1"(i, c) {
    for (const field of ["score", "focus"]) if (!Number.isInteger(i[field]) || Number(i[field]) < 1 || Number(i[field]) > 5) throw Object.assign(new Error(`Invalid ${field}`), { code: "invalid_input" });
    if (!Number.isInteger(i.interruptions) || Number(i.interruptions) < 0) throw Object.assign(new Error("Invalid interruptions"), { code: "invalid_input" });
    guard(i, c);
    const row = await get(c, "hours", required(i, "id"), i.expectedWorkspace), said = (field: string): string => { const v = i[field] ?? row?.[field]; return typeof v === "string" ? v : ""; };
    const {before, next} = await change(c, "hours", i, {actualActivity: required(i, "actualActivity"), output: said("output"), score: i.score, focus: i.focus, energy: oneOf(i, "energy", energies), interruptions: i.interruptions, notes: said("notes"), followUp: said("followUp"), ...spentPatch(i.spentMinutes), status: "completed"});
    await endTimerOf(c, next.id);
    return withUndo({hour: next}, changedBack("hour", before, next, here(i, c)));
  },
  /** Tick an hour off without the close-out form: what was planned is what was done, and no ratings are made up. */
  async "capital.hour.done.v1"(i, c) {
    const row = await get(c, "hours", required(i, "id"), i.expectedWorkspace);
    if (row?.status === "completed") return {hour: row, undo: null};
    // Worked on with the time of Focus: that time ends with the hour, and what it came to is kept.
    const spentMinutes = row ? await endTimerOf(c, row.id) : null;
    const {before, next} = await change(c, "hours", i, {actualActivity: row?.intention ?? "", output: "", ...(spentMinutes === null ? {} : {spentMinutes}), tickedOff: true, status: "completed"});
    return withUndo({hour: next}, undoChanged("hour", before, next, here(i, c)));
  },
  /** Takes a tick back. An hour closed out in the form keeps what was written there, so it is not reopened. */
  async "capital.hour.reopen.v1"(i, c) {
    guard(i, c);
    const row = await get(c, "hours", required(i, "id"), i.expectedWorkspace);
    if (!row) throw Object.assign(new Error("Record not found"), { code: "not_found" });
    if (row.status !== "completed") return {hour: row};
    if (row.tickedOff !== true) throw Object.assign(new Error("That hour was closed out in Capital, so it was left as it is."), { code: "conflict" });
    const {actualActivity: _activity, output: _output, spentMinutes: _spent, tickedOff: _ticked, ...planned} = shown(row);
    const hour = {...planned, id: row.id, status: "planned", updatedAt: stamp(row.updatedAt)};
    await set(c, "hours", hour, i.expectedWorkspace);
    return withUndo({hour}, changedBack("hour", row, hour, here(i, c)));
  },
  async "capital.hour.list.v1"(i, c) { for (const field of ["date", "to"]) if (i[field] !== undefined && i[field] !== null && !isDate(i[field])) throw Object.assign(new Error(`${field} must be a day that exists, as YYYY-MM-DD, such as 2026-03-14.`), { code: "invalid_input" }); let hours = await all(c, "hours"); if (typeof i.date === "string") hours = hours.filter(h => h.date === i.date); if (isDate(i.to)) { const to = i.to; hours = hours.filter(h => String(h.date ?? "") <= to); } hours.sort((a,b) => `${b.date ?? ""} ${b.startTime ?? ""}`.localeCompare(`${a.date ?? ""} ${a.startTime ?? ""}`)); return {hours: hours.slice(0, typeof i.limit === "number" ? Math.max(1, Math.min(HOURS_MAX, i.limit)) : 200).map(shown)}; },
  async "capital.hour.delete.v1"(i,c) { return remove(c,"hours",i); },
  async "capital.hour.restore.v1"(i,c) { return restore(c,"hours",i); },
  async "capital.backlog.add.v1"(i,c) { const minutes = Number(i.minutes); if (!Number.isInteger(minutes) || minutes < 1) throw Object.assign(new Error("Invalid minutes"), { code: "invalid_input" }); const values = {title: required(i,"title"), category: oneOf(i,"category",categories), energy: oneOf(i,"energy",energies), minutes, expectedOutput: typeof i.expectedOutput === "string" ? i.expectedOutput : "", status:"open", ...wantedPatch(i), ...await projectPatch(i, {all: list => all(c, list)})}, already = assists(c) ? thereAs(await all(c,"backlog"), values) : undefined; if (already) return {item: already, already: true, undo: null}; const item = await insert(c,"backlog",i,values); return withUndo({item}, undoMade("item", item, here(i,c))); },
  async "capital.backlog.list.v1"(_i,c) { return {backlog: (await all(c,"backlog")).map(shown)}; },
  async "capital.backlog.complete.v1"(i,c) { const {before, next} = await change(c,"backlog",i,{status:"completed"}); return withUndo({item: next}, changedBack("item", before, next, here(i,c))); },
  async "capital.backlog.delete.v1"(i,c) { return remove(c,"backlog",i); },
  async "capital.backlog.restore.v1"(i,c) { return restore(c,"backlog",i); },
  async "capital.backlog.update.v1"(i,c) {
    const patch: Input = {};
    if (i.title !== undefined) patch.title = required(i,"title");
    if (i.category !== undefined) patch.category = oneOf(i,"category",categories);
    if (i.energy !== undefined) patch.energy = oneOf(i,"energy",energies);
    if (i.status !== undefined) patch.status = oneOf(i,"status",["open","completed"]);
    if (i.expectedOutput !== undefined) { if (typeof i.expectedOutput !== "string") throw Object.assign(new Error("Invalid expectedOutput"), { code: "invalid_input" }); patch.expectedOutput = i.expectedOutput; }
    if (i.minutes !== undefined) { if (!Number.isInteger(i.minutes) || Number(i.minutes) < 1) throw Object.assign(new Error("Invalid minutes"), { code: "invalid_input" }); patch.minutes = i.minutes; }
    Object.assign(patch, wantedPatch(i), await projectPatch(i, {all: list => all(c, list)}));
    const {before, next} = await change(c,"backlog",i,patch);
    return withUndo({item: next}, changedBack("item", before, next, here(i,c)));
  },
  async "capital.task.queue.v1"(i,c) { return {task: await insert(c,"tasks",i,{title: required(i,"title"), instructions: typeof i.instructions === "string" ? i.instructions : "", status:"inbox"})}; },
  async "capital.task.list.v1"(_i,c) { return {tasks: await all(c,"tasks")}; },
  /** Where a task for the Agent stands, and what it says. What is left out stays. */
  async "capital.task.update.v1"(i,c) {
    const patch: Input = {};
    if (i.title !== undefined) patch.title = required(i,"title");
    if (i.instructions !== undefined) { if (typeof i.instructions !== "string") throw Object.assign(new Error("Invalid instructions"), { code: "invalid_input" }); patch.instructions = i.instructions; }
    if (i.status !== undefined) patch.status = oneOf(i,"status",["inbox","queued","running","completed","cancelled","needs_input"]);
    if (typeof i.statusMessage === "string") patch.statusMessage = i.statusMessage;
    if (!Object.keys(patch).length) throw Object.assign(new Error("Say what to change about the task: status, title or instructions."), { code: "invalid_input" });
    guard(i,c);
    if (i.expectedUpdatedAt !== undefined) { const row = await get(c,"tasks",required(i,"id"),i.expectedWorkspace); if (row && row.updatedAt !== i.expectedUpdatedAt) throw Object.assign(new Error(CHANGED_SINCE), { code: "conflict" }); }
    const {before, next} = await change(c,"tasks",i,patch);
    return withUndo({task: next}, undoTask(before, next, Object.keys(patch), here(i,c)));
  },
  async "capital.analytics.weekly.v1"(i,c) { return stats(c,i); },
  async "capital.widget.next.v1"(_i,c) { const [hours, timer] = await Promise.all([all(c,"hours"), focusTimer(c)]), at = Date.now(); return nextHourWidget(hours, offersBacklog(hours, at, timer) ? await all(c,"backlog") : [], at, timer); },
  async "capital.widget.weekly.v1"(_i,c) {
    const [hours, kept] = await Promise.all([all(c,"hours"), all(c,"reviews")]), week = homeWeek();
    return weekWidget(hours, Date.now(), { reviews: kept.flatMap(r => readReview(r) ?? []), declined: kept.filter(r => r.declined === true).map(r => r.id), firstDay: week.first, off: week.off });
  },
  async "capital.widget.project.v1"(i,c) { return projectWidget(await projectRows(c), typeof i?.project === "string" ? i.project : "", Date.now(), firstWeekday()); },
  /** What "Choose what it shows…" offers for that widget. */
  async "capital.widget.projects.v1"(_i,c) { return projectChoices(await projectRows(c), Date.now(), firstWeekday()); },
  async "capital.backup.export.v1"(_i, c) {
    const [meta, hours, backlog, tasks, reviews, usualdays, repeats, projects] = await Promise.all([
      c.cap<{ value?: Input }>("storage.kv", "get", { key: "capital.backup.metadata" }),
      all(c, "hours"),
      all(c, "backlog"),
      all(c, "tasks"),
      all(c, "reviews"),
      all(c, "usualdays"),
      all(c, "repeats"),
      all(c, "projects"),
    ]);
    return { ...(meta?.value ?? {}), version: 1, exportedAt: now(), hours: hours.map(shown), backlog: backlog.map(shown), tasks, reviews, ...(usualdays.length ? { usualdays: usualdays.map(shown) } : {}), ...(repeats.length ? { repeats: repeats.map(shown) } : {}), projects };
  },
  async "capital.backup.import.v1"(i,c) { guard(i,c); const backup = parseBackup(i.backup);
    // The person's own import: it can be taken back. A call without it (an agent, a recipe) works as it always has.
    if (i.batch !== undefined) return addPart(backupStore(c, i.expectedWorkspace), backup, { batch: required(i, "batch").slice(0, 100), name: typeof i.name === "string" ? i.name : "", now: Date.now(), workspace: i.expectedWorkspace });
    const {hours: _hours, backlog: _backlog, tasks: _tasks, reviews: _reviews, usualdays: _usualdays, repeats: _repeats, projects: _projects, ...metadata} = backup; await kv(c, "set", {key:"capital.backup.metadata", value:metadata}, i.expectedWorkspace); const imported = none(), skipped = none(); for (const collection of LISTS) for (const row of backup[collection] ?? []) { if (!await inPlace(c,collection,row.id,i.expectedWorkspace)) { await set(c,collection,row,i.expectedWorkspace); count(imported, collection); } else { count(skipped, collection); } } return {imported, skipped}; },
  async "capital.backup.last.v1"(i,c) { guard(i,c); return { last: await lastImport(backupStore(c, i.expectedWorkspace)) }; },
  async "capital.backup.undo.v1"(i,c) { guard(i,c); return undoImport(backupStore(c, i.expectedWorkspace), required(i, "id")); },
  async "capital.months.look.v1"(i,c) {
    if (!isPeriod(i.period)) throw Object.assign(new Error("Give a month as YYYY-MM, such as 2026-03, or a year as YYYY."), { code: "invalid_input" });
    return lookFacts(await all(c, "hours"), i.period, dayOf(new Date()), i.category === undefined ? "" : oneOf(i, "category", categories));
  },
  async "capital.review.week.v1"(i,c) { return lookBack(i, reviewStore(i, c)); },
  async "capital.review.list.v1"(i,c) { return listReviews(i, reviewStore(i, c)); },
  async "capital.review.save.v1"(i,c) { return saveReview(i, reviewStore(i, c)); },
  async "capital.review.restore.v1"(i,c) { return restoreReview(i, reviewStore(i, c)); },
  async "capital.review.delete.v1"(i,c) { return deleteReview(i, reviewStore(i, c)); },
  async "capital.project.list.v1"(i,c) { return listProjects(i, projectStore(i, c)); },
  async "capital.project.read.v1"(i,c) { return readOne(i, projectStore(i, c)); },
  async "capital.project.add.v1"(i,c) { return addProject(i, projectStore(i, c)); },
  async "capital.project.update.v1"(i,c) { return updateProject(i, projectStore(i, c)); },
  async "capital.project.put.v1"(i,c) { return putIn(i, projectStore(i, c)); },
  async "capital.project.delete.v1"(i,c) { return deleteProject(i, projectStore(i, c)); },
  async "capital.project.restore.v1"(i,c) { return restoreProject(i, projectStore(i, c)); },
  async "capital.promote.teamboard.v1"(i,c) {
    guard(i,c);
    const title = required(i,"title");
    if (i.notes !== undefined && typeof i.notes !== "string") throw Object.assign(new Error("Invalid notes"), { code: "invalid_input" });
    if (i.assignee !== undefined && typeof i.assignee !== "string") throw Object.assign(new Error("Invalid assignee"), { code: "invalid_input" });
    // `invoke` answers with the task, and throws when the person or a rule said no or nobody has decided yet; through the capability those come back as plain values.
    return c.invoke("teamboard.task.create.v1", {title, ...(typeof i.notes === "string" ? {notes:i.notes} : {}), ...(typeof i.assignee === "string" ? {assignee:i.assignee} : {})});
  },
});
