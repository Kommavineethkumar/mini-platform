// Headless actions: the agent, the CLI and external agents read and change the shared board through these.
// They reach the portal with the `portal.api` capability (the worker has no network of its own), as the
// signed-in person, so the portal's permissions apply: guests can read but not change, and so on.
import { defineWorker } from "@mini/sdk/worker";
import type { Actor, WorkerCtx } from "@mini/sdk/worker";
import { tellRoutines } from "@mini/sdk/routineEvents";
import { eventsOf } from "./tellRoutines";
import { assigneeUserId, bare, boardDoneColumn, dayString, findField, inOrganisation, matchesFieldFilter, resolveAssignee, resolveColumn, serverAssignee, slimTask, visibleFields } from "./core";
import type { BoardData, Comment, Ctx, FieldDef, Person, SlimTask, Task } from "./core";
import { WORK_ROOM, linksByTask } from "./linkedWork";
import { APP_ID, NoBoardError, boardApi, workspaceProjects } from "./portal";
import { portfolioApi } from "./portfolio-model";
import { readPortfolioSchedule, type PortfolioScheduleInput, type PortfolioScheduleView } from "./portfolio-schedule";
import { boardWithDigest } from "./digest";
import { EVERYWHERE_LAB, PLAN_LAB, boardLab } from "./labs";
import { blockedFacts } from "./triage";
import { firstDate, keepMark, readMark, readPattern, setMark, REPEAT_HELP } from "./repeat";
import { makeNext, takeBack } from "./repeatNext";
import type { NextCtx } from "./repeatNext";
import { carry, listToday, mayPick, picksOn, parseKept, readCarry, todayKey, writeKept } from "./todayPicks";
import type { ListedToday } from "./todayPicks";
import { dueSoonWidget, labelChoices, myOpenWidget, todayWidget, notInOrganisation, personalUnreadable } from "./widgets";
import type { Chosen, TaskWidget } from "./widgets";
import { tasksScreen } from "./launcherScreen";
import { isDay } from "./plan";
import { boardReport, type BoardReport } from "./report";
import { keepWork, madeAsked, privateLinks, roomEntries, sharedLinks, tasksOfWork, workAsked, workGiven, type LinkStore, type WorkTasks } from "./workTasks";
import { allLinks, changePrivate, privateKey, readPrivate } from "./privateWork";
import type { LauncherAnswer, WidgetChoice } from "@mini/types";
import { isMiniAppId } from "@mini/types/appNames";
import type { BoardApi, PortalClient } from "./portal";
import { PERSONAL_ME, drivePersonalWork, isUntouchedStarter, noSwap, personalApi, personalBoard, personalBoardMeta, personalKey, savedBoard } from "./personal";

/** `teamboard.personal.work.v1`'s time limit (its manifest `timeoutMs`): one run must end, and be reported, inside it. */
export const PERSONAL_ACTION_TIMEOUT_MS = 600_000;
import { ORIGINS, sentBy } from "./origins";
import { type OneTask, oneTask } from "./oneTask";
import type { KvStore, PersonalRun, RunPersonal, StopPersonal } from "./personal";
import { type ExportOut, type FileIn, type ImportOut, type PreviewOut, exportOut, previewImport, runImport, undoImport } from "./bringActions";
import { dayStamp, fileTitle } from "@mini/bring/text";

export type Actions = {
  "teamboard.tasks.list.v1": {
    input: { assignee?: string; column?: string; label?: string; query?: string; limit?: number; fields?: Record<string, unknown> };
    output: { board: { workspace: string | null; project: string | null; columns: { id: string; name: string }[]; doneColumn?: string; readOnly?: true; finishOnBoard?: true }; tasks: SlimTask[] };
  };
  "teamboard.task.get.v1": { input: { id: string }; output: OneTask };
  "teamboard.report.v1": { input: { days?: number; project?: string; assignee?: string } | undefined; output: BoardReport };
  "teamboard.work.tasks.v1": { input: { from?: string; back: Record<string, unknown>; tasks?: string[] }; output: WorkTasks };
  "teamboard.portfolio.schedule.v1": { input: PortfolioScheduleInput; output: PortfolioScheduleView };
  "teamboard.fields.list.v1": {
    input: Record<string, never>;
    output: { columns: { id: string; name: string }[]; fields: FieldInfo[]; cardFields: string[]; template: string | null };
  };
  "teamboard.task.create.v1": {
    input: { title: string; notes?: string; column?: string; assignee?: string; due?: string; repeat?: string; labels?: string[]; fields?: Record<string, unknown>; project?: string; work?: { from: string; title: string; back: Record<string, unknown> } };
    output: { task: SlimTask; /** Only with `work`: whether the task keeps its link to the item. */ linked?: boolean; /** On a personal board: how to take the task away again (CONTRACT "Undo from the bar"). */ undo?: { action: string; input: { id: string; expectedUpdatedAt: number }; title: string } };
  };
  "teamboard.projects.list.v1": { input: Record<string, never>; output: { projects: { id: string; name: string }[] } };
  "teamboard.project.people.v1": { input: { project?: string }; output: { people: { id: string; name: string; email?: string }[] } };
  "teamboard.task.update.v1": {
    input: { id: string; title?: string; notes?: string; column?: string; assignee?: string | null; due?: string | null; repeat?: string | null; labels?: string[]; fields?: Record<string, unknown>; project?: string };
    /** `next`: the task that follows one that repeats and was finished now; `note`: what happened to it, in words. */
    output: { task: SlimTask; next?: SlimTask; note?: string };
  };
  "teamboard.task.comment.v1": { input: { id: string; body: string }; output: { comment: Comment } };
  "teamboard.task.delete.v1": { input: { id: string; expectedUpdatedAt?: number }; output: { deleted: boolean } };
  "teamboard.personal.work.v1": { input: Record<string, never>; output: { ran: number; open: number } };
  "teamboard.widget.due.v1": { input: ({ days?: number; limit?: number } & Chosen) | undefined; output: TaskWidget };
  "teamboard.widget.mine.v1": { input: ({ limit?: number } & Chosen) | undefined; output: TaskWidget };
  "teamboard.widget.boards.v1": { input: Chosen | undefined; output: { choices: WidgetChoice[] } };
  "teamboard.widget.labels.v1": { input: Chosen | undefined; output: { choices: WidgetChoice[] } };
  "teamboard.widget.today.v1": { input: Record<string, never> | undefined; output: TaskWidget };
  "teamboard.today.list.v1": { input: Record<string, never> | undefined; output: { day: string; tasks: ListedToday[] } };
  "teamboard.today.pick.v1": { input: { day: string; add?: string[]; remove?: string[] }; output: { day: string; added: string[]; removed: string[] } };
  "teamboard.import.preview.v1": { input: FileIn; output: PreviewOut };
  "teamboard.import.v1": { input: FileIn & { milestone?: boolean }; output: ImportOut };
  "teamboard.import.undo.v1": { input: { id: string }; output: { removed: number; kept: number; message: string } };
  "teamboard.export.v1": { input: { project?: string } | undefined; output: ExportOut };
  "teamboard.launcher.tasks.v1": { input: { query?: string; mine?: boolean; filter?: string } | undefined; output: LauncherAnswer };
};

/** A field as the fields action describes it: names and option labels, which is what `fields` accepts. */
export interface FieldInfo { id: string; name: string; type: string; required: boolean; description?: string; options?: { id: string; label: string }[]; min?: number; max?: number }

export function fieldInfo(d: FieldDef): FieldInfo {
  const out: FieldInfo = { id: d.id, name: d.name, type: d.type, required: !!d.required };
  if (d.description) out.description = d.description;
  if (d.options?.length) out.options = d.options.map((o) => ({ id: o.id, label: o.label }));
  if (d.min !== undefined) out.min = d.min;
  if (d.max !== undefined) out.max = d.max;
  return out;
}

/**
 * `fields` as an agent wrote them -> the portal's `fields` keyed by id. Unknown names say which fields exist; people and
 * agents are resolved here ("me", a first name, "agent:<name>"); the portal checks every value against its type.
 */
export function fieldsInput(defs: FieldDef[], input: unknown, people: Person[], meId: string): Record<string, unknown> | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object" || Array.isArray(input)) throw new Error('"fields" must be an object like {"Priority": "High"}.');
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    const def = findField(visibleFields(defs), key);
    if (!def) throw new Error(`This board has no field "${key}". Fields: ${visibleFields(defs).map((d) => d.name).join(", ") || "none (an admin can add some in the board settings)"}.`);
    let v = raw;
    if (def.type === "person" && typeof raw === "string" && raw.trim()) {
      const id = assigneeUserId(resolveAssignee(raw, people, meId));
      if (!id) throw new Error(`${def.name} needs a person on this board, not "${raw}".`);
      v = id;
    } else if (def.type === "agent" && typeof raw === "string") {
      v = raw.trim().replace(/^agent:/i, "").trim() || null;
    }
    out[def.id] = v;
  }
  return out;
}

/** The `portal.api` capability as a PortalClient: non-2xx answers become errors with the portal's code and words. */
export function capClient(ctx: Pick<WorkerCtx, "cap" | "context">): PortalClient {
  return {
    async request(method, path, body) {
      const r = await ctx.cap<{ status: number; body: any }>("portal.api", "request", { account: ctx.context.account, method, path: path.replace(/^\/+/, ""), body });
      if (r.status >= 200 && r.status < 300) return r.body;
      const err = r.body?.error;
      const code = err?.code ?? (r.status === 403 ? "forbidden" : r.status === 404 ? "not_found" : r.status === 401 ? "unauthenticated" : r.status === 400 ? "invalid_input" : "upstream_error");
      throw Object.assign(new Error(String(err?.message ?? `The portal answered ${r.status}.`)), { code });
    },
  };
}

/**
 * Which agent or app is acting, for the "by <agent>" note on tasks and comments. People get no note. A title or notes written
 * with a note are not the person's own words: a bot of theirs given that task waits for them to start it.
 */
export function viaOf(actor: Actor): string | undefined {
  // the portal takes at most 60 characters, without control characters
  const short = (s: string) => [...s.replace(/\p{Cc}/gu, " ").trim()].slice(0, 60).join("").trim() || "An agent";
  // An agent picks its own name, so one that calls itself by the id of a Mini app must not be shown as that app.
  if (actor.kind === "external") return isMiniAppId(actor.name || actor.agentId || "") ? "An agent" : short(actor.name || actor.agentId || "");
  if (actor.kind === "agent") return "Mini agent";
  if (actor.kind === "app") return short(actor.appId || "An app");
  return undefined;
}

/**
 * The app writing, by the id this host knows it by (`actor.kind === "app"`), so a bot's owner can let that app's tasks start on
 * their own (the portal's `viaApp`). Never for an agent or an external agent: their names are their own say.
 */
export function viaAppOf(actor: Actor): string | undefined {
  return actor.kind === "app" && /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/.test(actor.appId ?? "") && (actor.appId ?? "").length <= 100 ? actor.appId : undefined;
}

/** Who writes through an action, on a personal board: its owner (`me`) when they invoke it themselves, else the app or agent. */
export function writerOf(actor: Actor): string {
  if (actor.kind === "user" || actor.kind === "system") return "me";
  if (actor.kind === "app") return `app:${actor.appId || "unknown"}`;
  if (actor.kind === "external") return `external:${(actor.name || actor.agentId || "unknown").slice(0, 80)}`;
  return "agent";
}

/** `storage.kv` as the personal board's store. */
export function workerStore(ctx: Pick<WorkerCtx, "cap">): KvStore {
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  return {
    get: async (key) => (await ctx.cap<{ value?: any }>("storage.kv", "get", { key }))?.value ?? null,
    set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
    delete: async (key) => { await ctx.cap("storage.kv", "delete", { key }); },
    // an older host without the swap: `unsupported`, and the board writes one value at a time as before; any other error is real
    compareExchange: async (key, expected, replacement) => {
      let r: { swapped?: unknown } | undefined;
      try { r = await ctx.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement) }); }
      catch (e) { throw noSwap(e) ? Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported", cause: e }) : e; }
      if (typeof r?.swapped !== "boolean") throw Object.assign(new Error("This host cannot swap storage atomically."), { code: "unsupported" });
      return r.swapped;
    },
    swapMany: async (key, expected, entries, deleteKeys) =>
      (await ctx.cap<{ swapped?: unknown }>("storage.kv", "compareExchangeMany", { checks: { [key]: wrap(expected) }, entries, deleteKeys }))?.swapped === true,
  };
}

/**
 * A personal board's task, run by the Agent on this device (`agent.bot.work.v1 {op: "personal"}`) from the worker, headless,
 * as Team board: never "started" (only the owner's Start in the sheet says that), so the Agent's gate decides alone.
 */
export const workerRun = (ctx: Pick<WorkerCtx, "invoke">): RunPersonal => async (botId, t, o = {}) => {
  const r = await ctx.invoke<PersonalRun & { runId?: string }>("agent.bot.work.v1", { op: "personal", botId, task: { id: t.id, title: t.title, notes: t.notes, writers: t.writtenBy ?? [], ...(t.assignedVia ? { assignedVia: t.assignedVia } : {}) }, ...(o.budgetMs !== undefined ? { budgetMs: Math.floor(o.budgetMs) } : {}), ...(o.driver ? { driver: o.driver } : {}), ...(o.sentAt !== undefined ? { sentAt: o.sentAt } : {}) });
  if (!r || !["done", "failed", "waiting_owner"].includes(r.state)) throw new Error("The Agent did not say how the task went.");
  return r;
};

/** The stop for a run this driver started whose claim it lost (or whose time ran out): the Agent ends that run at once. */
export const workerStop = (ctx: Pick<WorkerCtx, "invoke">): StopPersonal => async (botId, taskId, driver) => {
  await ctx.invoke("agent.bot.work.v1", { op: "personal_stop", botId, taskId, driver });
};

/** Outside an organisation (a local workspace) there is no portal: the board is the personal one on this device. */
export const isPersonal = (ctx: Pick<WorkerCtx, "context">): boolean => !inOrganisation(ctx.context as Ctx);

/** Tell Recipes what changed. Waited for (the host drops what a worker leaves behind), and never the change's failure. */
const tell = async (ctx: WorkerCtx, events: ReturnType<typeof eventsOf>): Promise<void> => {
  for (const [event, payload] of events) await tellRoutines(ctx, "dev.mini.teamboard", event, payload);
};

/** The personal board's store. With My tasks everywhere (Labs) on, a saved board's digest is right before the action answers. */
const boardStore = (ctx: WorkerCtx): KvStore => (boardLab(ctx.settings, EVERYWHERE_LAB)
  ? boardWithDigest(workerStore(ctx), (op, args) => ctx.cap("storage.person", op, args), ctx.context.workspace) : workerStore(ctx));

const need = (ctx: WorkerCtx): BoardApi => (isPersonal(ctx) ? personalApi(boardStore(ctx), ctx.context as Ctx, Date.now, writerOf(ctx.actor)) : boardApi(capClient(ctx), ctx.context as Ctx));

/** The board of a project the caller names (an id from `teamboard.projects.list.v1`); the current board when none is named. Only organisations have projects. */
function needIn(ctx: WorkerCtx, project: unknown): BoardApi {
  if (project === undefined) return need(ctx);
  if (typeof project !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(project.trim())) throw new Error('"project" must be a project id from teamboard.projects.list.v1.');
  const id = project.trim();
  if (isPersonal(ctx)) throw new Error("A personal board has no projects: leave project out.");
  return boardApi(capClient(ctx), { ...(ctx.context as Ctx), project: id });
}

/**
 * The board for an action that says it only reads: a personal board nobody opened yet is `null` (reading it the usual way makes
 * the first one), and one that cannot be read is an error, never replaced.
 */
async function readOnly(ctx: WorkerCtx, project: unknown): Promise<BoardApi | null> {
  if (!isPersonal(ctx) || project !== undefined) return needIn(ctx, project);
  const store = workerStore(ctx);
  if (!(await store.get(personalKey(ctx.context.workspace)))) return null;
  const refuse = async () => { throw new Error("Your board can't be read right now. Open Board, then try again."); };
  return personalApi({ get: store.get, set: refuse }, ctx.context as Ctx);
}

/** Where linked work is kept: the board's room on the portal, or the same room on this device (the SDK's `personalDriver`). */
const PERSONAL_ROOM = `collab/v1/p/${WORK_ROOM}`, PERSONAL_WORK = `${PERSONAL_ROOM}/e/`;
async function workRoom(ctx: WorkerCtx): Promise<(readonly [string, unknown])[]> {
  if (isPersonal(ctx)) {
    const r = await ctx.cap<{ entries?: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: PERSONAL_WORK, limit: 2000 });
    return (r?.entries ?? []).map((e) => [e.key.slice(PERSONAL_WORK.length), e.value] as const);
  }
  const r = await capClient(ctx).request<{ entries?: Record<string, unknown> }>("GET", workRoomPath(ctx.context as Ctx));
  return Object.entries(r?.entries ?? {});
}
function workRoomPath(ctx: Ctx): string {
  const [org, project] = [ctx.org, ctx.project].map((id) => encodeURIComponent(bare(id)));
  return `/orgs/${org}/collab/${project ? `project/${project}` : `workspace/${encodeURIComponent(bare(ctx.workspace))}`}/${APP_ID}/${WORK_ROOM}`;
}

/** An import by action changes this device's board only: on a shared one, a person adds them in Board and watches it go. */
function importBoard(ctx: WorkerCtx) {
  if (!isPersonal(ctx)) throw Object.assign(new Error("On a team’s board, import tasks in Board itself: open More, then Import tasks."), { code: "forbidden" });
  return { store: boardStore(ctx), ws: ctx.context.workspace ?? "" };
}

/**
 * The same room, for keeping one more link in it. On the portal it is one write of the room's own, so a board that is open hears of it
 * as of a teammate's. On this device it is one entry in the form `personalDriver` stores; the room's counter is worked out from its
 * entries when it is opened, so nothing else is touched, and a board that is open looks again (useBoardWork.ts).
 */
function linkStore(ctx: WorkerCtx, project: string | undefined): LinkStore {
  if (isPersonal(ctx)) return {
    rows: () => workRoom(ctx),
    async put(key, value, rows) {
      const store = workerStore(ctx), head = Number(((await store.get(`${PERSONAL_ROOM}/meta`)) as { head?: unknown } | null)?.head);
      const seq = rows.reduce((n, [, r]) => Math.max(n, Number((r as { seq?: unknown } | null)?.seq) || 0), Number.isFinite(head) ? head : 0) + 1;
      await store.set(PERSONAL_WORK + key, { value, seq, by: "me", at: Date.now() });
    },
  };
  const at: WorkerCtx = project === undefined ? ctx : { ...ctx, context: { ...ctx.context, project } };
  return {
    rows: () => workRoom(at),
    async put(key, value) {
      const r = await capClient(ctx).request<{ applied?: unknown[] }>("POST", `${workRoomPath(at.context as Ctx)}/ops`, { ops: [{ op: "set", id: key, value, ifSeq: 0 }] });
      if (r?.applied?.length !== 1) throw new Error("The link was not taken.");
    },
  };
}

/** Per-action memoized lookup for the caller's own portal user id, fetched at most once when "me" is referenced. */
function makeMe(ctx: WorkerCtx): (assignee: unknown) => Promise<string> {
  let cached: Promise<string> | null = null;
  return (assignee: unknown) => {
    if (typeof assignee !== "string" || !/^(me|myself)$/i.test(assignee.trim())) return Promise.resolve("");
    if (isPersonal(ctx)) return Promise.resolve(PERSONAL_ME.id);
    cached ??= capClient(ctx).request<{ user: { id: string } }>("GET", "/me").then((r) => r.user.id);
    return cached;
  };
}

function requireText(v: unknown, what: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new Error(`"${what}" is required.`);
  if (v.trim().length > max) throw new Error(`"${what}" is too long (up to ${max} characters).`);
  return v.trim();
}

function requireId(v: unknown): string {
  if (typeof v !== "string" || !/^tsk_[a-z0-9]+$/i.test(v.trim())) throw new Error('"id" must be a task id from teamboard.tasks.list.v1.');
  return v.trim();
}

function labelsOf(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error('"labels" must be a list of strings.');
  return v as string[];
}

/** The days a due date may be said in words, from today; anything else is a date the board checks. */
const DUE_WORDS: Record<string, number> = { today: 0, tomorrow: 1, "in a week": 7 };

function dueOf(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v as undefined | null;
  if (typeof v !== "string") throw new Error('"due" must be a date like 2026-12-01.');
  const days = DUE_WORDS[v.trim().toLowerCase()];
  if (days === undefined) return v.trim() === "" ? null : v.trim();
  const now = new Date();
  return dayString(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

/** How a task repeats, as an action was told: undefined leaves it as it is, null stops it. A week or a month goes by `due`, else today. */
function patternOf(v: unknown, due: string | null | undefined) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw Object.assign(new Error(REPEAT_HELP), { code: "invalid_input" });
  return readPattern(v, isDay(due) ? due : dayString(new Date()));
}

/**
 * What follows for a task that repeats once it was put in `column`: the next one is made when it was finished, and taken away when
 * it came out of Done again. Also on a second try after a lost answer, when it was there already: it is done once.
 */
async function followed(ctx: WorkerCtx, api: BoardApi, data: BoardData, task: Task, column: string, from: string | undefined, by: { via?: string; viaApp?: string }): Promise<{ task: Task; next?: Task; note?: string }> {
  const done = boardDoneColumn(data.board), mark = readMark(task.notes);
  if (!mark || (mark.on ? column !== done || task.column !== done : task.column === done)) return { task };
  const c: NextCtx = { data, meId: isPersonal(ctx) ? PERSONAL_ME.id : "", today: dayString(new Date()), milestones: task.milestoneId ? await api.milestones().catch(() => []) : [], ...(by.via ? { by } : {}) };
  if (!mark.on) {
    const [room, own] = await Promise.all([workRoom(ctx).catch(() => []), workerStore(ctx).get(privateKey(ctx.context as Ctx)).catch(() => null)]);
    const links = allLinks(linksByTask(roomEntries(room)), readPrivate(own));
    const back = await takeBack(api, task, { ...c, linked: (id) => !!links.get(id)?.length });
    if (back.kind === "none" || (back.kind === "stays" && from !== done)) return { task };
    return { task: back.task, note: back.kind === "back" ? "The next one was taken away." : back.text };
  }
  const next = await makeNext(api, task, c);
  if (next.kind === "none") return { task };
  if (next.kind === "failed") return { task: next.finished, note: `The next one was not made: ${next.text}` };
  ctx.log("made the next task", next.made?.id ?? "");
  return { task: next.finished, ...(next.made ? { next: next.made } : {}), note: `The next one is due ${next.due}.${next.needs ? ` ${next.needs}` : ""}` };
}

type WidgetInput = Chosen | undefined;
/** What was chosen, as text the board can be asked with: anything else counts as nothing chosen. */
function chosenIn(input: WidgetInput): Chosen {
  const read = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);
  const project = read(input?.project, 80), label = read(input?.label, 100);
  return { ...(project ? { project } : {}), ...(label ? { label } : {}) };
}

/**
 * Run a widget on the context's board, or on the board of the project that was chosen for it; outside an organisation it says so instead
 * of failing. A chosen project that is not one of this workspace's (deleted, or the person is in another workspace) is not an error: the
 * widget shows the board it shows by itself and says which choice is gone.
 */
async function widget(ctx: WorkerCtx, title: string, assignee: string | undefined, input: WidgetInput, draw: (d: BoardData, c: Chosen) => TaskWidget | Promise<TaskWidget>): Promise<TaskWidget> {
  const c = chosenIn(input), query = assignee ? { assignee } : {};
  let gone = false;
  if (c.project !== undefined) {
    if (isPersonal(ctx)) gone = true;
    else {
      const id = c.project;
      try {
        const d = await needIn(ctx, id).board(query);
        if (!d.board.workspace || bare(d.board.workspace.id) === bare(ctx.context.workspace)) return await draw(d, c);
        gone = true;
      } catch (e) {
        // Only when the workspace's own list says so; a portal that does not answer is a failure like any other.
        const known = await workspaceProjects(capClient(ctx), ctx.context as Ctx).catch(() => null);
        if (!known || known.some((p) => p.id === id)) throw e;
        gone = true;
      }
    }
  }
  const { project: _gone, ...here } = c;
  let api;
  try { api = need(ctx); } catch (e) { if (e instanceof NoBoardError) return notInOrganisation(title); throw e; }
  try { const w = await draw(await api.board(query), here); return gone ? { ...w, chosen: { ...w.chosen, gone: "project" } } : w; }
  catch (e) {
    if (e instanceof NoBoardError) return notInOrganisation(title);
    // a personal board that cannot be read (storage not granted) is not worth a broken widget
    if (isPersonal(ctx)) { ctx.log("personal board not readable", String((e as Error)?.message ?? e)); return personalUnreadable(title); }
    throw e;
  }
}

/**
 * What the person picked for today (Labs: Plan today), read from this device and joined with the board. Off, or with nothing
 * picked, the board is not asked at all.
 */
async function todays(ctx: WorkerCtx): Promise<{ day: string; tasks: ListedToday[] }> {
  const day = dayString(new Date());
  if (!boardLab(ctx.settings, PLAN_LAB)) return { day, tasks: [] };
  const raw = await workerStore(ctx).get(todayKey(ctx.context as Ctx));
  if (!picksOn(parseKept(raw, day), day).length) return { day, tasks: [] };
  return { day, tasks: listToday(raw, day, await need(ctx).board()) };
}

export default defineWorker<Actions>({
  "teamboard.widget.due.v1"(input, ctx) {
    return widget(ctx, "Due soon", undefined, input, async (d, c) => {
      const now = Date.now(), ask = { days: input?.days, limit: input?.limit, ...c };
      // Whose tasks may be ticked: asked for only when somebody is on one. Without an answer theirs have no tick box, no more.
      const named = !isPersonal(ctx) && d.can.write && dueSoonWidget(d, ask, now).items?.some((i) => !i.action);
      const meId = named ? await makeMe(ctx)("me").catch(() => "") : PERSONAL_ME.id;
      return dueSoonWidget(d, ask, now, meId);
    });
  },

  "teamboard.widget.mine.v1"(input, ctx) {
    // a personal board is read whole: a task added there names nobody, and is this person's all the same (`mineOf`)
    return widget(ctx, "My open tasks", isPersonal(ctx) ? undefined : "me", input, (d, c) => myOpenWidget(d, { limit: input?.limit, ...c }));
  },

  /** What "Choose what it shows…" offers for the two widgets above: the projects of this workspace. A personal board has none. */
  async "teamboard.widget.boards.v1"(_input, ctx) {
    if (isPersonal(ctx)) return { choices: [] };
    const here = bare((ctx.context as Ctx).project);
    return { choices: (await workspaceProjects(capClient(ctx), ctx.context as Ctx)).filter((p) => p.id !== here).slice(0, 100).map((p) => ({ value: p.id, label: p.name })) };
  },

  /** And the labels on the open tasks of the board that is chosen, or of this one. */
  async "teamboard.widget.labels.v1"(input, ctx) {
    const c = chosenIn(input);
    const api = await readOnly(ctx, isPersonal(ctx) ? undefined : c.project);
    return { choices: api ? labelChoices(await api.board(), c.label) : [] };
  },

  async "teamboard.widget.today.v1"(_input, ctx) {
    const on = boardLab(ctx.settings, PLAN_LAB);
    try { return todayWidget(await todays(ctx), on); }
    catch (e) {
      if (e instanceof NoBoardError) return notInOrganisation("Today's tasks");
      if (isPersonal(ctx)) { ctx.log("today's tasks not readable", String((e as Error)?.message ?? e)); return personalUnreadable("Today's tasks"); }
      throw e;
    }
  },

  "teamboard.today.list.v1"(_input, ctx) {
    return todays(ctx);
  },

  /** What the person carries over from the Dashboard's evening card. Who asks is settled before anything is read; the board itself is not touched. */
  async "teamboard.today.pick.v1"(input, ctx) {
    mayPick(ctx.actor, ctx.task);
    const today = dayString(new Date()), ask = readCarry(input, today);
    if (!boardLab(ctx.settings, PLAN_LAB)) throw Object.assign(new Error("Plan today is off. Turn it on in Settings › Labs."), { code: "conflict" });
    let was = new Set<string>();
    const kept = await writeKept(workerStore(ctx), todayKey(ctx.context as Ctx), today, (k) => { was = new Set(picksOn(k, ask.day).map((p) => p.id)); return carry(k, ask); });
    const now = new Set(picksOn(kept, ask.day).map((p) => p.id));
    return { day: ask.day, added: ask.add.filter((id) => now.has(id) && !was.has(id)), removed: ask.remove.filter((id) => was.has(id) && !now.has(id)) };
  },

  /** "Search tasks" and "My open tasks" in Mini's launcher. Both sorts of board filter by `q` themselves. */
  async "teamboard.launcher.tasks.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    const mine = input?.mine === true;
    return tasksScreen(await need(ctx).board({ ...(query ? { q: query } : {}), ...(mine && !isPersonal(ctx) ? { assignee: "me" } : {}) }), { query, mine, personal: isPersonal(ctx), ...(typeof input?.filter === "string" ? { filter: input.filter } : {}) });
  },

  async "teamboard.tasks.list.v1"(input, ctx) {
    const api = need(ctx);
    const raw = typeof input?.assignee === "string" ? input.assignee.trim() : "";
    const direct = serverAssignee(raw);
    const filter = { label: input?.label, q: input?.query };
    let data = await api.board({ ...filter, assignee: direct });
    if (raw && direct === undefined) {
      // a person's name or email: find who that is on this board, then ask the portal for their tasks
      const who = resolveAssignee(raw, data.people, "");
      if (typeof who === "string" && assigneeUserId(who)) data = await api.board({ ...filter, assignee: who });
    }
    const col = resolveColumn(data.board.columns, input?.column);
    const limit = Math.max(1, Math.min(Number(input?.limit) || 200, 500));
    const want = input?.fields;
    if (want !== undefined && (typeof want !== "object" || want === null || Array.isArray(want))) throw new Error('"fields" must be an object like {"Priority": "High"}.');
    const defs = data.board.fields ?? [];
    const done = boardDoneColumn(data.board);
    const tasks = data.tasks
      .filter((t: Task) => !col || t.column === col)
      .filter((t: Task) => !want || matchesFieldFilter(visibleFields(defs), t.fields, want, data.people))
      .slice(0, limit)
      .map((t: Task) => ({ ...slimTask(t, data.board.columns, 600, defs, data.people), ...(isUntouchedStarter(t) ? {} : { createdAt: t.createdAt }), ...blockedFacts(t, done) }));
    const doneColumn = data.board.reviewWorkflow?.doneColumn;
    // The Portal lets only a person finish a task (`via_cannot_finish`): an app or agent that asks is told, so it offers no "done".
    const finishOnBoard = data.can.write && !!data.board.workspace && !!viaOf(ctx.actor);
    return { board: { workspace: data.board.workspace?.name ?? null, project: data.board.project?.name ?? null, columns: data.board.columns,
      ...(doneColumn ? { doneColumn } : {}), ...(data.can.write ? {} : { readOnly: true as const }), ...(finishOnBoard ? { finishOnBoard } : {}) }, tasks };
  },

  /** One task in full, for a recipe run on it. Only a task of the board that is open here, as the list shows it. */
  async "teamboard.task.get.v1"(input, ctx) {
    const id = requireId(input?.id);
    const data = await (await readOnly(ctx, undefined))?.board() ?? null;
    return oneTask(id, data, dayString(new Date()), data ? boardDoneColumn(data.board) : undefined);
  },

  /** The state of the board in data and in words (report.ts). Only reads: it never makes the first personal board. */
  async "teamboard.report.v1"(input, ctx) {
    const api = await readOnly(ctx, input?.project || undefined);
    const who = typeof input?.assignee === "string" ? input.assignee.trim() : "";
    // A personal board has one person, and its tasks seldom name them: all of them are theirs.
    const mine = isPersonal(ctx) && serverAssignee(who) === "me";
    const direct = mine ? undefined : serverAssignee(who);
    let data = api ? await api.board({ assignee: direct }) : null;
    if (api && data && who && !mine && direct === undefined) {
      const found = assigneeUserId(resolveAssignee(who, data.people, ""));
      if (found) data = await api.board({ assignee: `user:${found}` });
    }
    // One person's report does not repeat their name, and a personal board has only one person.
    return boardReport(data, input, Date.now(), !isPersonal(ctx) && (!who || direct === "bots" || direct === "mybots"));
  },

  /** The tasks an item is linked to (workTasks.ts). Only reads, as the person: their board, its room, or their own links on this device. */
  async "teamboard.work.tasks.v1"(input, ctx) {
    const work = workAsked(input, ctx);
    const links = "app" in work ? privateLinks(readPrivate(await workerStore(ctx).get(privateKey(ctx.context as Ctx)))) : sharedLinks(roomEntries(await workRoom(ctx)));
    // On a personal board also the tasks made of it through "Send to…", which this device remembers beside them (origins.ts).
    const sent = isPersonal(ctx) ? sentBy(await workerStore(ctx).get(ORIGINS).catch(() => null), work) : [];
    return tasksOfWork(work, links, async () => (await (await readOnly(ctx, undefined))?.board()) ?? null, [...sent, ...madeAsked(input)]);
  },

  async "teamboard.portfolio.schedule.v1"(input, ctx) {
    if (ctx.actor.kind !== "app" || ctx.actor.appId !== "dev.mini.schedule" || ctx.task || isPersonal(ctx) || !bare(ctx.context.org)) {
      throw Object.assign(new Error("This read is available only to Schedule in a connected team workspace."), { code: "forbidden" });
    }
    return readPortfolioSchedule(portfolioApi(capClient(ctx), ctx.context), input);
  },

  async "teamboard.fields.list.v1"(_input, ctx) {
    const data = await need(ctx).board();
    return { columns: data.board.columns, fields: visibleFields(data.board.fields).map(fieldInfo), cardFields: data.board.cardFields ?? [], template: data.board.template ?? null };
  },

  async "teamboard.projects.list.v1"(_input, ctx) {
    if (isPersonal(ctx)) return { projects: [] };
    return { projects: await workspaceProjects(capClient(ctx), ctx.context as Ctx) };
  },

  async "teamboard.project.people.v1"(input, ctx) {
    const data = await needIn(ctx, input?.project).board();
    return { people: data.people.map((p: Person) => ({ id: p.id, name: p.name, ...(p.email ? { email: p.email } : {}) })) };
  },

  async "teamboard.task.create.v1"(input, ctx) {
    const api = needIn(ctx, input?.project);
    const title = requireText(input?.title, "title", 200);
    const work = workGiven(input?.work, ctx.actor.kind === "app" ? ctx.actor.appId ?? "" : undefined);
    const needsBoard = input?.column !== undefined || input?.assignee !== undefined || input?.fields !== undefined;
    const data = needsBoard ? await api.board() : null;
    const me = makeMe(ctx);
    const column = data ? resolveColumn(data.board.columns, input.column) : undefined;
    const assignee = data ? resolveAssignee(input.assignee, data.people, await me(input.assignee)) : undefined;
    const fields = data ? fieldsInput(data.board.fields ?? [], input.fields, data.people, input.fields !== undefined ? await me("me") : "") : undefined;
    const day = dueOf(input.due) ?? undefined;
    const repeat = patternOf(input.repeat, day);
    const notes = typeof input.notes === "string" ? input.notes : undefined;
    const task = await api.createTask({
      title,
      notes: repeat ? setMark(notes ?? "", { on: true, rule: repeat }) : notes,
      column,
      assignee: assignee ?? undefined,
      due: day ?? (repeat ? firstDate(repeat, dayString(new Date())) : undefined),
      labels: labelsOf(input.labels),
      fields,
      via: viaOf(ctx.actor),
      ...(viaAppOf(ctx.actor) ? { viaApp: viaAppOf(ctx.actor) } : {}),
    });
    ctx.log("created task", task.id);
    // Before anything that can fail: the task is made, and it should not be left without its way back.
    const linked = work && await keepWork(linkStore(ctx, input.project?.trim()), task.id, work, Date.now());
    await tell(ctx, eventsOf(null, task, undefined));
    const after = data ?? (await api.board());
    return { task: slimTask(task, after.board.columns, 600, after.board.fields ?? [], after.people), ...(linked === undefined ? {} : { linked }),
      ...(isPersonal(ctx) ? { undo: { action: "teamboard.task.delete.v1", input: { id: task.id, expectedUpdatedAt: task.updatedAt }, title: "Delete the task" } } : {}) };
  },

  async "teamboard.task.update.v1"(input, ctx) {
    const api = needIn(ctx, input?.project);
    const id = requireId(input?.id);
    const data = await api.board();
    const me = makeMe(ctx);
    const column = resolveColumn(data.board.columns, input.column);
    const assignee = resolveAssignee(input.assignee, data.people, await me(input.assignee));
    const fields = fieldsInput(data.board.fields ?? [], input.fields, data.people, input.fields ? await me("me") : "");
    const before = data.tasks.find((t) => t.id === id);
    const due = dueOf(input.due), day = due === undefined ? before?.due : due;
    const repeat = patternOf(input.repeat, day);
    if (input.notes !== undefined && typeof input.notes !== "string") throw new Error('"notes" must be a string.');
    // New notes say nothing about repeating: the task goes on as it did. `repeat` is how to change that.
    let notes = input.notes === undefined ? undefined : before ? keepMark(before.notes, input.notes) : input.notes;
    if (repeat !== undefined) {
      if (!before) throw Object.assign(new Error("That task is not on this board."), { code: "not_found" });
      const next = setMark(notes ?? before.notes, repeat && { on: true, rule: repeat });
      if (next !== before.notes) notes = next;
    }
    const patch = {
      title: input.title === undefined ? undefined : requireText(input.title, "title", 200),
      notes,
      column,
      assignee,
      due: repeat && !day ? firstDate(repeat, dayString(new Date())) : due,
      labels: labelsOf(input.labels),
      fields,
    };
    const same = repeat !== undefined && Object.values(patch).every((v) => v === undefined);
    if (same && before) return { task: slimTask(before, data.board.columns, 600, data.board.fields ?? [], data.people) };
    if (Object.values(patch).every((v) => v === undefined)) throw new Error("Nothing to change: pass title, notes, column, assignee, due, repeat, labels or fields.");
    const was = before && { ...before };
    const via = viaOf(ctx.actor);
    const viaApp = viaAppOf(ctx.actor);
    // The line about repeating is not written over one that changed since it was read.
    const base = before && notes !== undefined && (repeat !== undefined || readMark(before.notes)) ? { base: before } : {};
    const task = await api.updateTask(id, { ...patch, ...base, ...(column && data.board.reviewWorkflow ? { workflowRevision: data.board.reviewWorkflow.revision } : {}), ...(via ? { via } : {}), ...(via && viaApp ? { viaApp } : {}) });
    ctx.log("updated task", id);
    // The next one of a task that repeats comes first: what Recipes does with the news can take its time.
    // What is linked to it is kept with the board it is on.
    const project = input.project?.trim(), at: WorkerCtx = project ? { ...ctx, context: { ...ctx.context, project } } : ctx;
    const out = column ? await followed(at, api, data, task, column, was?.column, { ...(via ? { via } : {}), ...(via && viaApp ? { viaApp } : {}) }) : { task };
    if (was) await tell(ctx, eventsOf(was, task, data.board));
    const slim = (t: Task) => slimTask(t, data.board.columns, 600, data.board.fields ?? [], data.people);
    return { task: slim(out.task), ...(out.next ? { next: slim(out.next) } : {}), ...(out.note ? { note: out.note } : {}) };
  },

  async "teamboard.task.comment.v1"(input, ctx) {
    const api = need(ctx);
    const id = requireId(input?.id);
    const body = requireText(input?.body, "body", 4000);
    const comment = await api.addComment(id, body, viaOf(ctx.actor));
    ctx.log("commented on task", id);
    return { comment };
  },

  /**
   * The personal board's queue, driven headless (docs/design/company-and-federation.md § 2, "Running with the window closed"):
   * the host wakes it when the board changes, when it starts and every few minutes, with no window open. Claims are
   * compare-and-set in this app's storage, renewed while a run goes on, taken back once stale; the view drives the same way.
   */
  async "teamboard.personal.work.v1"(_input, ctx) {
    if (!isPersonal(ctx)) return { ran: 0, open: 0 };
    const store = boardStore(ctx);
    // a workspace whose board was never opened has no work (and is not given a board by looking)
    if (!(await store.get(personalKey(ctx.context.workspace)))) return { ran: 0, open: 0 };
    const board = personalBoard(store, ctx.context as Ctx);
    // one task a call, its run stopped before this action's own time limit: the host calls again while one ran
    const ran = await drivePersonalWork(board, workerRun(ctx), { host: `tbw_${(ctx.context.workspace ?? "").replace(/[^\w]/g, "").slice(-12)}_${Date.now().toString(36)}`, max: 1, deadline: Date.now() + PERSONAL_ACTION_TIMEOUT_MS, stop: workerStop(ctx) });
    if (ran) ctx.log("ran personal board bot work", ran);
    // bot work still under way or queued here (another driver's claim, one deferred): the host looks again on its sweep
    const open = (await board.api.board()).tasks.filter((t) => t.work && ["queued", "claimed", "running"].includes(t.work.state)).length;
    return { ran, open };
  },

  async "teamboard.task.delete.v1"(input, ctx) {
    const id = requireId(input?.id);
    // shared boards keep their deletes in the Team board view, where the portal records them in the audit log
    if (!isPersonal(ctx)) throw Object.assign(new Error("Only tasks on your personal board can be deleted this way. Delete team board tasks from the Board view."), { code: "forbidden" });
    // An undo's guard: a task that was worked on since stays.
    if (input.expectedUpdatedAt !== undefined && (await need(ctx).board()).tasks.find((t) => t.id === id)?.updatedAt !== input.expectedUpdatedAt) throw Object.assign(new Error("That task changed since, so it was left as it is."), { code: "conflict" });
    await need(ctx).deleteTask(id);
    // What only this person had linked to it goes too. Left behind it is never shown, and tidied up later.
    await changePrivate(workerStore(ctx), privateKey(ctx.context as Ctx), (links) => (links.some((l) => l.task === id) ? links.filter((l) => l.task !== id) : links)).catch(() => {});
    ctx.log("deleted personal task", id);
    return { deleted: true };
  },

  /** What importing a file would do. Only reads: it never makes the first personal board. */
  async "teamboard.import.preview.v1"(input, ctx) {
    const { store, ws } = importBoard(ctx);
    return previewImport((await savedBoard(store, ws)) ?? { v: 1, seq: 0, createdAt: 0, tasks: [], comments: [] }, ws, input);
  },

  async "teamboard.import.v1"(input, ctx) {
    const { store, ws } = importBoard(ctx), done = await runImport(personalBoard(store, ctx.context as Ctx).change, ws, input);
    ctx.log("imported tasks", done.added);
    return done;
  },

  async "teamboard.import.undo.v1"(input, ctx) {
    const { store } = importBoard(ctx), done = await undoImport(personalBoard(store, ctx.context as Ctx).change, input?.id);
    ctx.log("took back imported tasks", done.removed);
    return done;
  },

  async "teamboard.export.v1"(input, ctx) {
    const api = await readOnly(ctx, input?.project || undefined);
    const empty: BoardData = { board: personalBoardMeta(ctx.context.workspace ?? ""), tasks: [], people: [], can: { write: true, delete: true, columns: false } };
    const [data, milestones] = api ? await Promise.all([api.board(), api.milestones().catch(() => [])]) : [empty, []];
    return exportOut(data, milestones, (name) => `${fileTitle(name, "Board")} ${dayStamp()}.csv`);
  },
});
