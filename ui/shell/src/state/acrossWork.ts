// "Your work across workspaces" on the home page (labs.acrossDay), the list under the line of hours: what waits on the person, their open
// tasks and the dated records of apps they made, from every workspace, one row each with the workspace it is in. Pure: acrossWorkStore.ts
// reads, frame/HomeAcrossWork.tsx draws.
//
// Answers are read field by field, and titles are cut to one line of plain text. A place that did not answer keeps what it last said, and
// says that it could not be read. A task and a notification that asks for it are one row.
import { parseDatesList } from "@mini/sdk/dates";
import type { Context, ContextsTree } from "@mini/types";
import { plainName } from "@mini/types/projectNames";
import { clock } from "./acrossDay";
import type { Got } from "./askApp";
import { resolveContext } from "./contextSwitch";
import { dueWords } from "./crossSources";
import { TEAMBOARD_APP, bare, isDay, placeText, whenText, type InboxItem, type InboxView } from "./inboxLogic";
import { orderedWorkspaces } from "./workspaceStepModel";

/** Rows before "Show 3 more", and at most. */
export const WORK_SHOWN = 6, WORK_MAX = 40;

// ---------------------------------------------------------------- what is read

/** A task as its place said it. `at`: when it last changed. */
export interface WorkTask { id: string; title: string; day: string | null; at: number; context: Context }
/** A dated record of an app the person made. */
export interface WorkRecord { id: string; title: string; day: string; time: string; detail: string; appId: string; appName: string; view: string; params: Record<string, unknown>; context: Context }

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const dayOr = (v: unknown): string | null => { const d = str(v).slice(0, 10); return isDay(d) ? d : null; };
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** `GET /orgs/{org}/tasks?assignee=me`: the person's open tasks on every board of the organisation they can read, also a project's. */
export function readOrgTasks(raw: unknown, account: string, org: string): Got<WorkTask[]> {
  const list = row(raw).tasks;
  if (!Array.isArray(list)) return "failed";
  return rows(list).flatMap((t): WorkTask[] => {
    const scope = row(t.scope), ws = bare(str(row(scope.workspace).id)), project = bare(str(row(scope.project).id)), id = str(t.id), title = plainName(t.title);
    if (!id || !title || !ws || t.done === true) return [];
    return [{ id, title, day: dayOr(t.due), at: num(t.updatedAt), context: { account, org: bare(org), workspace: `${account}/${ws}`, ...(project ? { project } : {}) } }];
  });
}

/**
 * `teamboard.tasks.list.v1` of a personal workspace. Done is what Board calls done: the reviewed board's own column, else the last one.
 * A task whose column is not known is left out: it may be done. So are the cards a new Board starts with: they show how it works, and nobody has them to do.
 */
export function readBoardTasks(out: unknown, context: Context): Got<WorkTask[]> {
  const o = row(out), board = row(o.board);
  if (!Array.isArray(o.tasks)) return "failed";
  const done = str(board.doneColumn) || str(rows(board.columns).at(-1)?.id);
  return rows(o.tasks).flatMap((t): WorkTask[] => {
    const id = str(t.id), title = plainName(t.title), column = str(t.columnId);
    return id && title && done && column && column !== done && t.starter !== true ? [{ id, title, day: dayOr(t.due), at: num(t.updatedAt), context }] : [];
  });
}

/** An app's `<ns>.dates.list.v1`: a date that is over is no work any more, and in a team's workspace only what the app says is the person's counts. */
export function readRecords(out: unknown, app: { id: string; name: string }, context: Context, today: string, team: boolean): Got<WorkRecord[]> {
  const list = parseDatesList(out);
  if (!list) return "failed";
  return list.dates.flatMap((d): WorkRecord[] => ((d.until ?? d.day) < today || (team && !d.yours) ? [] : [{
    id: d.id, title: plainName(d.title) || "Untitled", day: d.day < today ? today : d.day, time: d.time ?? "", detail: plainName(d.detail), appId: app.id, appName: plainName(app.name, 60) || "An app", view: d.open.view, params: row(d.open.params), context,
  }]));
}

/** What one place said, by what was asked of it; kept in memory only. */
export interface Said<T> { rows: readonly T[]; ok: boolean }
/** A new answer over the last one: what did not answer keeps what it said. */
export const say = <T,>(last: Said<T> | undefined, got: Got<T[]>): Said<T> =>
  got === "none" ? { rows: [], ok: true } : got === "failed" ? { rows: last?.rows ?? [], ok: false } : { rows: got, ok: true };

// ---------------------------------------------------------------- one list

export interface WorkPlace { /** Null for something of a whole organisation. */ context: Context | null; name: string; /** What its badge is drawn from. */ seed: string; /** Not of the workspace in front. */ elsewhere: boolean }
export interface WorkRow {
  key: string;
  kind: "ask" | "task" | "record";
  title: string;
  /** What somebody asks, before the title: "Ana wants you to look at". */
  lead: string;
  /** Who asks, for their face. */
  who: string;
  /** A made app's name. */
  from: string;
  place: WorkPlace;
  when: string;
  late: boolean;
  appId: string;
  /** What Board opens: a task, or an ask about one. */
  taskId?: string;
  ask?: InboxItem;
  record?: WorkRecord;
}
export interface WorkInput {
  tree: ContextsTree | null;
  active: Context | null | undefined;
  /** What waits on the person in each organisation, as the inbox words it. */
  asks: readonly InboxView[];
  tasks: readonly WorkTask[];
  records: readonly WorkRecord[];
  now: number;
  today: string;
}

/** The context as the person's own list has it, with its project; null when it is not one of theirs. */
export function placeIn(tree: ContextsTree | null, active: Context | null | undefined, want: Context): WorkPlace | null {
  const context = resolveContext(tree, want);
  if (!context || (want.project && !context.project)) return null;
  const ws = orderedWorkspaces(tree).find((w) => w.context.workspace === context.workspace && w.context.account === context.account);
  const project = context.project && tree?.accounts.flatMap((a) => (a.id === context.account ? a.orgs : [])).flatMap((o) => o.workspaces).find((w) => w.id === context.workspace)?.projects?.find((p) => bare(p.id) === bare(context.project));
  const name = plainName(ws?.label, 60) || "Workspace";
  return { context, name: project ? `${plainName(project.name, 60)} in ${name}` : name, seed: context.workspace, elsewhere: context.workspace !== active?.workspace };
}

function placeOfAsk(i: WorkInput, it: InboxItem): WorkPlace {
  const { workspaceId, projectId } = it.note, ws = bare(workspaceId);
  const own = ws ? placeIn(i.tree, i.active, { account: it.account, org: bare(it.org), workspace: `${it.account}/${ws}`, ...(projectId ? { project: bare(projectId) } : {}) }) : null;
  return own ?? { context: null, name: plainName(placeText(i.tree, it), 60) || "Your team", seed: `${it.account}/${bare(it.org)}`, elsewhere: it.account !== i.active?.account || bare(it.org) !== bare(i.active?.org) };
}

const taskOf = (it: InboxItem): string => ("taskId" in it.note && typeof it.note.taskId === "string" ? it.note.taskId : "");
const taskKey = (account: string | undefined, id: string): string => `${account ?? ""}|${id}`;
const byWhen = (a: { day: string | null; time?: string }, b: { day: string | null; time?: string }): number => {
  const x = `${a.day ?? "9999"} ${a.time || "99"}`, y = `${b.day ?? "9999"} ${b.time || "99"}`;
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * What waits on the person first, in the inbox's own order; then tasks and records by their day, the latest due first, and what has no day
 * last, the newest first. `more`: how many are left out.
 */
export function workRows(i: WorkInput): { rows: WorkRow[]; more: number } {
  const tasks = new Map(i.tasks.map((t) => [taskKey(t.context.account, t.id), t]));
  const asks = i.asks.map((v): WorkRow => {
    const id = taskOf(v.item), key = taskKey(v.item.account, id), day = v.due?.day ?? tasks.get(key)?.day ?? null;
    if (id) tasks.delete(key);
    return {
      key: `ask/${v.id}`, kind: "ask", title: plainName(v.title) || "Untitled", lead: plainName(`${v.by} ${v.what}`, 120), who: v.who, from: "", place: placeOfAsk(i, v.item), when: day ? dueWords(day, i.now) : whenText(v.item.note.createdAt, i.now),
      late: !!day && day < i.today, appId: id ? TEAMBOARD_APP : "", ...(id ? { taskId: id } : {}), ask: v.item,
    };
  });
  const dated = [
    ...[...tasks.values()].flatMap((t) => {
      const place = placeIn(i.tree, i.active, t.context);
      const shown: WorkRow | null = place && { key: `task/${taskKey(t.context.account ?? t.context.workspace, t.id)}`, kind: "task", title: t.title, lead: "", who: "", from: "", place, when: t.day ? dueWords(t.day, i.now) : "", late: !!t.day && t.day < i.today, appId: TEAMBOARD_APP, taskId: t.id };
      return shown ? [{ day: t.day, time: "", at: t.at, row: shown }] : [];
    }),
    ...i.records.flatMap((r) => {
      const place = placeIn(i.tree, i.active, r.context);
      const shown: WorkRow | null = place && { key: `record/${r.appId}/${r.context.workspace}/${r.id}`, kind: "record", title: r.title, lead: "", who: "", from: r.appName, place, when: recordWords(r, i.now), late: false, appId: r.appId, record: r };
      return shown ? [{ day: r.day as string | null, time: r.time, at: 0, row: shown }] : [];
    }),
  ].sort((a, b) => byWhen(a, b) || b.at - a.at || a.row.title.localeCompare(b.row.title));
  const all = [...asks, ...dated.map((d) => d.row)];
  return { rows: all.slice(0, WORK_MAX), more: Math.max(0, all.length - WORK_MAX) };
}

/** Only what is in another workspace is worth the space: the one in front has its own Board and inbox. */
export const workElsewhere = (rows: readonly WorkRow[]): boolean => rows.some((r) => r.place.elsewhere);

// ---------------------------------------------------------------- words

/** A record is on a day, it is not due: "Today", "Fri", "Jan 5". Its time is written as the hours above the list are. */
function recordWords(r: WorkRecord, now: number): string {
  const day = dueWords(r.day, now).replace(/^Due /, "");
  return `${day.slice(0, 1).toUpperCase()}${day.slice(1)}${r.time ? `, ${clock(Date.parse(`${r.day}T${r.time}`))}` : ""}`;
}
/** A row for a screen reader: everything on it, in one sentence each. */
export const rowWords = (r: WorkRow): string =>
  [`${r.lead ? `${r.lead} ` : ""}${r.title}`, r.kind === "task" ? "Task" : r.from, r.late ? `${r.when}, late` : r.when, r.place.name].filter(Boolean).join(". ");
export const moreWork = (n: number): string => (n === 1 ? "And 1 more, in its own workspace" : `And ${n} more, in their own workspaces`);
/** "Acme and Personal couldn't be read just now." */
export function unreadWords(names: readonly string[]): string {
  const all = [...new Set(names)], shown = all.slice(0, 2), rest = all.length - shown.length;
  if (!all.length) return "";
  return `Tasks and requests in ${rest ? `${shown.join(", ")} and ${rest} more` : shown.join(" and ")} couldn't be read just now.`;
}
