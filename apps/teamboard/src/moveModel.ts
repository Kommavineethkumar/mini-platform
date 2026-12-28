// "Move or copy to another workspace" (docs/design/move-work.md), what a board is while it is on its way. Pure: moveSteps.ts has the
// storage and the portal.
//
// A personal board's tasks join the person's own board in the other workspace. In a team workspace a board is for everyone in it, so there
// it becomes a new project, made by the portal's own import in one go: all of it is there, or none.
import type { Context } from "@mini/types";
import { itemLink, itemLinkParts, parseItemLink, withoutItemLinks, type ItemLink } from "@mini/types/itemLink";
import { mineId, mineKey } from "@mini/types/linkedItem";
import type { MoveParcel } from "@mini/types/moveWork";
import { sha256Hex } from "@mini/sdk/sha256";
import { bytesOf } from "./boardParts";
import { BOARD_BYTES, BOARD_TASKS } from "./bringBoard";
import { guessKind } from "./bringStatus";
import { cutTo, fitLabels, lines, markOf, oneLine } from "./bringText";
import { bare, boardDoneColumn, type Board, type Column, type Comment, type Milestone, type Task } from "./core";
import { isUntouchedStarter, makeTask, PERSONAL_COLUMNS, taskId, upgradeAssignee, type PersonalDep, type PersonalState } from "./personal";
import { OWN_BOARD, TEAM_BOARD } from "./linkedTasks";
import { isDay } from "./plan";
import { APP_ID } from "./portal";

/** The parcel's `body`: the tasks themselves, or the project whose export `take` asks the portal for. */
export interface TasksBody { v: 1; is: "tasks"; tasks: Task[]; comments: Comment[]; milestones: Milestone[]; deps: PersonalDep[]; columns: Column[] }
export interface ProjectBody { v: 1; is: "project"; id: string; columns: Column[] }
export type BoardBody = TasksBody | ProjectBody;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const time = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(v);
const columnsOf = (v: unknown): Column[] => rows(v).filter((c) => isId(c.id)).map((c) => ({ id: String(c.id), name: text(c.name) })).slice(0, 60);

/** What was handed over, read again: only tasks, and only the parts of one that belong on a board. */
export function bodyOf(v: unknown): BoardBody | null {
  if (!isObj(v) || v.v !== 1) return null;
  if (v.is === "project") return isId(v.id) ? { v: 1, is: "project", id: v.id, columns: columnsOf(v.columns) } : null;
  if (v.is !== "tasks" || !Array.isArray(v.tasks)) return null;
  const tasks = rows(v.tasks).filter((t) => isId(t.id) && typeof t.title === "string" && isId(t.column)) as unknown as Task[];
  const has = new Set(tasks.map((t) => t.id));
  return {
    v: 1, is: "tasks", tasks, columns: columnsOf(v.columns),
    comments: rows(v.comments).filter((c) => isId(c.id) && has.has(String(c.taskId)) && typeof c.body === "string" && isObj(c.author)) as unknown as Comment[],
    milestones: rows(v.milestones).filter((m) => isId(m.id) && typeof m.title === "string") as unknown as Milestone[],
    deps: rows(v.deps).filter((d) => has.has(String(d.taskId)) && has.has(String(d.dependsOn))).map((d) => ({ taskId: String(d.taskId), dependsOn: String(d.dependsOn) })),
  };
}

/** A value as text with its keys in order: the same for the same value, whoever stored it, and what the portal counts a bundle's hash from. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(",")}]`;
  if (!isObj(v)) return JSON.stringify(v) ?? "null";
  return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}

type Tasks = Pick<TasksBody, "tasks" | "comments" | "milestones" | "deps">;
const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : 1);
/** Changes when any of it does. Not with a task's place in its column: another one put above it says nothing about it. */
export const stateOf = (b: Tasks): string => markOf(canonical([
  b.tasks.map(({ order: _o, blocked: _b, blockedBy: _w, ...t }) => t).sort(byId), [...b.comments].sort(byId), [...b.milestones].sort(byId), b.deps.map((d) => `${d.taskId}>${d.dependsOn}`).sort(),
]));

// ---------------------------------------------------------------- a personal board, here

/** What of the person's board goes: everything but the starting points nobody touched, which every new board has. */
export function ownBody(s: PersonalState): TasksBody {
  const tasks = s.tasks.map(upgradeAssignee).filter((t) => !isUntouchedStarter(t)), has = new Set(tasks.map((t) => t.id));
  return {
    v: 1, is: "tasks", tasks, columns: PERSONAL_COLUMNS, comments: s.comments.filter((c) => has.has(c.taskId)), milestones: s.milestones ?? [],
    deps: (s.deps ?? []).filter((d) => has.has(d.taskId) && has.has(d.dependsOn)),
  };
}
/** The board after its tasks left. What was not theirs to take, such as the starting points, stays. */
export function withoutThem(s: PersonalState, gone: TasksBody): PersonalState {
  const ids = new Set(gone.tasks.map((t) => t.id));
  return { v: 1, seq: s.seq, createdAt: s.createdAt, tasks: s.tasks.filter((t) => !ids.has(t.id)), comments: s.comments.filter((c) => !ids.has(c.taskId)) };
}
/** Puts back what a kept board has and the one of now has not. A task that is here is the newer one and stays as it is. */
export function putBack(s: PersonalState, kept: PersonalState): void {
  const add = <T extends { id: string }>(now: readonly T[] | undefined, old: readonly T[] | undefined): T[] => { const has = new Set((now ?? []).map((x) => x.id)); return [...(now ?? []), ...(old ?? []).filter((x) => !has.has(x.id))]; };
  const before = new Set(s.tasks.map((t) => t.id)), tied = new Set((s.deps ?? []).map((d) => `${d.taskId}>${d.dependsOn}`));
  s.tasks = add(s.tasks, kept.tasks);
  const all = new Set(s.tasks.map((t) => t.id));
  // The comments and the waits of a task that never left are its own: one deleted since does not come back with the rest.
  s.comments = add(s.comments, kept.comments.filter((c) => !before.has(c.taskId)));
  if (kept.milestones) s.milestones = add(s.milestones, kept.milestones);
  if (kept.deps) s.deps = [...(s.deps ?? []), ...kept.deps.filter((d) => all.has(d.taskId) && all.has(d.dependsOn) && !(before.has(d.taskId) && before.has(d.dependsOn)) && !tied.has(`${d.taskId}>${d.dependsOn}`))];
  if (kept.imports) s.imports = add(s.imports, kept.imports);
  s.seq = Math.max(s.seq, kept.seq);
}

// ---------------------------------------------------------------- links in what people wrote

/** `words`: nobody else there could follow a link back, so it becomes what it showed. `ids`: the moved tasks, and what each is called there. */
export interface Way { from: Context; words: boolean; ids: ReadonlyMap<string, string> }
const LINK = /\[([^\]\n]*)\]\((mini:\/\/[^)\s]+)\)/gi;
const isHere = (l: ItemLink): boolean => !l.workspace || l.workspace.startsWith("local:");
const moved = (l: ItemLink, ids: Way["ids"]): string | undefined => { const id = l.app === APP_ID && !l.workspace ? mineId(l.key) : null; return id ? ids.get(id) : undefined; };

/** A link that nobody there could follow, in words. */
const inWords = (l: ItemLink, raw: string): string => (l.app === APP_ID ? "a task in Board" : withoutItemLinks(raw));
/** A text as it reads there: a link to something of the first workspace still leads to it, and one to a task that came along leads to that. */
export function textThere(said: string, way: Way): string {
  if (!/mini:\/\//i.test(said)) return said;
  if (way.words) {
    // Only what is this person's own: a link that names a team's workspace is good for whoever is in it.
    const plain = said.replace(LINK, (whole, shown: string, url: string) => { const l = parseItemLink(url); return l && isHere(l) ? shown || inWords(l, url) : whole; });
    return itemLinkParts(plain).map((p) => ("link" in p ? (isHere(p.link) ? inWords(p.link, p.raw) : p.raw) : p.text)).join("");
  }
  return itemLinkParts(said).map((p) => {
    if (!("link" in p)) return p.text;
    const there = moved(p.link, way.ids);
    if (there) return itemLink({ ...p.link, key: mineKey(there) }, true) ?? p.raw;
    return p.link.workspace ? p.raw : itemLink({ ...p.link, workspace: way.from.workspace, project: way.from.project }, true) ?? p.raw;
  }).join("");
}
/** Links that still lead to something in this workspace afterwards. */
export function linksHere(texts: readonly string[], ids: ReadonlySet<string>): number {
  let n = 0;
  for (const t of texts) if (/mini:\/\//i.test(t)) for (const p of itemLinkParts(t)) if ("link" in p && isHere(p.link)) { const own = p.link.app === APP_ID ? mineId(p.link.key) : null; if (!own || !ids.has(own)) n++; }
  return n;
}

// ---------------------------------------------------------------- on the person's own board there

/** The mark of the tasks one move brought. */
export const byOf = (token: string): string => `mov_${token}`;
/** What one move brought to this board, as it is now. */
export function broughtBy(s: PersonalState, by: string): Tasks {
  const tasks = s.tasks.filter((t) => t.brought?.by === by), ids = new Set(tasks.map((t) => t.id));
  return { tasks, comments: s.comments.filter((c) => ids.has(c.taskId)), milestones: (s.milestones ?? []).filter((m) => m.brought === by), deps: (s.deps ?? []).filter((d) => ids.has(d.taskId) || ids.has(d.dependsOn)) };
}
export const tooFull = () => Object.assign(new Error("Your board there has no room for all of these tasks. Delete old finished ones there, or choose another workspace."), { code: "too_large" });

/**
 * The tasks join a board, all of them or none. Each keeps its id, so an old link finds it, unless that id is taken there: then it gets a
 * new one, and what names it follows. True when all kept theirs. A bot's work that was not over waits for the person's own Start.
 */
export function joinInto(s: PersonalState, ws: string, now: number, body: TasksBody, by: string, from: Context): boolean {
  const next = () => { s.seq += 1; return s.seq; }, same = { all: true };
  const names = (have: readonly { id: string }[], came: readonly { id: string }[], make: () => string) => {
    const taken = new Set(have.map((x) => x.id)), out = new Map<string, string>();
    for (const { id } of came) {
      let to = id;
      while (taken.has(to)) { same.all = false; to = make(); }
      taken.add(to); out.set(id, to);
    }
    return out;
  };
  const ids = names(s.tasks, body.tasks, () => taskId(now, next()));
  const marks = names(s.milestones ?? [], body.milestones, () => `ms_${now.toString(36)}${next().toString(36).padStart(3, "0")}`);
  const said = names(s.comments, body.comments, () => `tcm_${now.toString(36)}${next().toString(36).padStart(3, "0")}`);
  const way: Way = { from, words: false, ids }, ends = new Map<string, number>(), counts = new Map<string, number>();
  for (const t of s.tasks) ends.set(t.column, Math.max(ends.get(t.column) ?? 0, t.order + 1));
  for (const c of body.comments) counts.set(c.taskId, (counts.get(c.taskId) ?? 0) + 1);
  if (body.milestones.length) s.milestones = [...(s.milestones ?? []), ...body.milestones.map((m) => ({
    id: marks.get(m.id) ?? m.id, workspaceId: bare(ws), projectId: null, title: m.title, description: text(m.description), dueDate: m.dueDate ?? null,
    status: m.status === "closed" ? "closed" as const : "open" as const, createdAt: time(m.createdAt), updatedAt: time(m.updatedAt), brought: by,
  }))];
  for (const t of [...body.tasks].sort((a, b) => time(a.order) - time(b.order))) {
    const column = PERSONAL_COLUMNS.some((c) => c.id === t.column) ? t.column : columnFor(t.column, body.columns), order = ends.get(column) ?? 0, milestone = t.milestoneId ? marks.get(t.milestoneId) : undefined;
    ends.set(column, order + 1);
    const work = t.work ?? undefined, going = work && ["queued", "claimed", "running"].includes(work.state);
    s.tasks.push(makeTask(ws, ids.get(t.id) ?? t.id, now, {
      title: t.title, column, order, notes: textThere(text(t.notes), way), due: t.due ?? null, labels: Array.isArray(t.labels) ? t.labels.map(String) : [], fields: isObj(t.fields) ? t.fields : {},
      assignee: t.assignee ?? null, assigneeLabel: t.assigneeLabel ?? null, via: t.via ?? null, createdAt: time(t.createdAt), updatedAt: time(t.updatedAt), commentCount: counts.get(t.id) ?? 0,
      ...(milestone ? { milestoneId: milestone } : {}), ...(t.risk ? { risk: t.risk } : {}), ...(work ? { work: going ? { state: "waiting_owner", wait: "start" } : work } : {}),
      ...(Array.isArray(t.writtenBy) ? { writtenBy: t.writtenBy.map(String) } : {}), ...(t.assignedVia ? { assignedVia: t.assignedVia } : {}), brought: { by, key: `mini:${t.id}` },
    }));
  }
  if (body.comments.length) s.comments = [...s.comments, ...body.comments.map((c) => ({ ...c, id: said.get(c.id) ?? c.id, taskId: ids.get(c.taskId) ?? c.taskId, body: textThere(c.body, way) }))];
  if (body.deps.length) s.deps = [...(s.deps ?? []), ...body.deps.map((d) => ({ taskId: ids.get(d.taskId) ?? d.taskId, dependsOn: ids.get(d.dependsOn) ?? d.dependsOn }))];
  if (s.tasks.length > BOARD_TASKS || bytesOf(JSON.stringify(s)) > BOARD_BYTES) throw tooFull();
  return same.all;
}
/** The way back: exactly what that move brought goes. A milestone that another task counts towards by now stays. */
export function takeOut(s: PersonalState, by: string): void {
  const { tasks } = broughtBy(s, by), ids = new Set(tasks.map((t) => t.id));
  s.tasks = s.tasks.filter((t) => !ids.has(t.id));
  s.comments = s.comments.filter((c) => !ids.has(c.taskId));
  if (s.deps) s.deps = s.deps.filter((d) => !ids.has(d.taskId) && !ids.has(d.dependsOn));
  if (s.milestones) s.milestones = s.milestones.filter((m) => m.brought !== by || s.tasks.some((t) => t.milestoneId === m.id));
}

// ---------------------------------------------------------------- a new project there

/** The columns a new project has (crates/mini-portal/src/tasks.rs `default_columns`). The portal's import puts a task of any other in the first one. */
const NEW_COLUMNS = ["todo", "doing", "review", "done"];
/** What the portal takes on one board. */
export const PROJECT_TASKS = 2000;
/** Where a task goes in a new project: the column of the same meaning, so that what was done is still done. */
export function columnFor(id: string, columns: readonly Column[]): string {
  const at = columns.findIndex((c) => c.id === id), name = columns[at]?.name ?? "";
  if (at >= 0 && at === columns.length - 1) return "done";
  const kind = guessKind(name);
  if (kind === "done" || kind === "off") return "done";
  if (kind !== null) return NEW_COLUMNS.includes(id) && id !== "done" ? id : kind;
  return at <= 0 ? "todo" : NEW_COLUMNS.includes(id) ? id : "doing";
}
/** A board's columns with the one for finished tasks last, as `columnFor` reads them. */
export function columnsIn(board: Board): Column[] {
  const done = boardDoneColumn(board);
  return [...board.columns.filter((c) => c.id !== done), ...board.columns.filter((c) => c.id === done)];
}
/** The columns are the ones every new board has. */
export const plainColumns = (columns: readonly Column[]): boolean => columns.every((c) => NEW_COLUMNS.includes(c.id));

/** Half a character, which no text on the way to the portal may hold. */
const whole = (s: string): string => s.replace(/\p{Cs}/gu, "\ufffd");
const words = (s: string, most: number): string => cutTo(whole(oneLine(s)), most).trim();
export interface Bundle { manifest: Record<string, unknown>; payload: Record<string, unknown> }
const listed = (p: Record<string, unknown>, k: string): number => (Array.isArray(p[k]) ? (p[k] as unknown[]).length : 0);
/** The manifest says what is in the payload and its hash, as the portal counts both. `exportId` is the move's own, so asking twice makes one project. */
function sealed(payload: Record<string, unknown>, token: string, now: number, rest: Record<string, unknown>): Bundle {
  const counts = Object.fromEntries(["tasks", "milestones", "dependencies", "projectUpdates", "artifacts", "decisions"].map((k) => [k, listed(payload, k)]));
  return { manifest: { format: "mini.project-export", version: 2, createdAt: now, createdBy: "Board", source: {}, identities: [], excluded: [], unavailableLinks: 0, ...rest, exportId: `pex_${token}`, payloadSha256: sha256Hex(canonical(payload)), counts }, payload };
}

/** The bundle of a board that is no project: a personal one, or a workspace's own. */
export function bundleOf(body: TasksBody, way: Way, name: string, token: string, now: number): Bundle {
  const at = new Map(body.columns.map((c, i) => [c.id, i] as const)), marks = new Set(body.milestones.map((m) => m.id));
  const tasks = [...body.tasks].sort((a, b) => (at.get(a.column) ?? 0) - (at.get(b.column) ?? 0) || time(a.order) - time(b.order));
  return sealed({
    project: { name, description: "", status: "active", health: null, targetDate: null, leadUserId: null },
    milestones: body.milestones.map((m) => ({ id: m.id, title: words(m.title, 120) || "Milestone", description: words(text(m.description), 10_000), dueDate: isDay(m.dueDate) ? m.dueDate : null, status: m.status === "closed" ? "closed" : "open" })),
    tasks: tasks.map((t) => ({
      id: t.id, title: words(t.title, 200) || "Untitled", notes: cutTo(whole(lines(textThere(text(t.notes), way))), 10_000), columnId: columnFor(t.column, body.columns), due: isDay(t.due) ? t.due : null,
      labels: fitLabels((Array.isArray(t.labels) ? t.labels : []).map((l) => whole(String(l)))).labels, milestoneId: t.milestoneId && marks.has(t.milestoneId) ? t.milestoneId : null, risk: t.risk ?? "low", parentId: null, assigneeUserId: null,
    })),
    dependencies: body.deps.map((d) => [d.taskId, d.dependsOn]), projectUpdates: [], artifacts: [], decisions: [],
  }, token, now, {});
}

type Row = Record<string, unknown>;
/**
 * A project's own export, made ready for the other workspace: its tasks in columns that are there, its links stamped with where they lead,
 * and nobody given a task. Who has what is about who is in a place, and an import would tell each of them of every task.
 */
export function bundleFrom(raw: unknown, body: ProjectBody, way: Way, token: string, now: number): { bundle: Bundle; people: Record<string, string | null> } | null {
  const m = isObj(raw) && isObj(raw.manifest) ? raw.manifest : null, p = isObj(raw) && isObj(raw.payload) ? raw.payload : null;
  if (!m || !p || !isObj(p.project) || !Array.isArray(p.tasks)) return null;
  // A link is longer with its place in it. Words are never cut for that.
  const linked = (v: unknown, most: number) => { const said = text(v), to = textThere(said, way); return to.length <= most ? to : said; };
  const payload = {
    ...p, project: { ...p.project, leadUserId: null },
    tasks: rows(p.tasks).map((t): Row => ({ ...t, notes: linked(t.notes, 10_000), columnId: columnFor(text(t.columnId), body.columns), assigneeUserId: null })),
    projectUpdates: rows(p.projectUpdates).map((u): Row => ({ ...u, body: linked(u.body, 9_800) })),
  };
  // Who wrote and made a decision is part of it, and the portal takes none without them.
  const decided = new Set<string>();
  for (const d of rows(p.decisions)) {
    for (const v of rows(d.versions)) for (const who of [v.ownerUserId, v.createdByUserId, v.decidedByUserId]) if (typeof who === "string") decided.add(who);
    for (const r of rows(d.reviewed)) if (typeof r.createdByUserId === "string") decided.add(r.createdByUserId);
  }
  const people = Object.fromEntries(rows(m.identities).map((i) => text(i.sourceUserId)).map((id) => [id, decided.has(id) ? id : null]));
  const { exportId: _e, payloadSha256: _h, counts: _c, ...rest } = m;
  return { bundle: sealed(payload, token, now, rest), people };
}

/** The address the portal makes of a project's name (`slugify`), which no two in a workspace share. */
export const slugOf = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 49).replace(/-+$/, "").slice(0, 48).replace(/-+$/, "") || "x";
/** The name, or "Name 2" and so on where that one is taken. */
export function freeName(name: string, taken: readonly { name: string; slug?: string }[]): string {
  const have = new Set(taken.map((p) => p.slug ?? slugOf(p.name))), wanted = words(name, 120) || "Board";
  for (let n = 1; ; n++) {
    const next = n === 1 ? wanted : `${cutTo(wanted, 40).trim()} ${n}`;
    if (!have.has(slugOf(next))) return next;
  }
}

/** A project's board and milestones as they are now. Not with its status: a move changes that itself. */
export const projectMark = (d: { board: Pick<Board, "columns">; tasks: readonly Task[] }, milestones: readonly Milestone[], project: { name?: string; description?: string } | null): string => markOf(canonical([
  d.board.columns, d.tasks.map((t) => [t.id, t.updatedAt, t.commentCount, t.column, (t.blockedBy ?? []).map((b) => b.id).sort()].map((x) => (typeof x === "string" ? x : canonical(x))).join("|")).sort(),
  milestones.map((m) => `${m.id}|${m.updatedAt ?? 0}|${m.status}`).sort(), project?.name ?? "", project?.description ?? "",
]));

// ---------------------------------------------------------------- what the window says

const some = (n: number, one: string, more = `${one}s`): string[] => (n > 0 ? [n === 1 ? `1 ${one}` : `${n.toLocaleString("en")} ${more}`] : []);
const FOR_ALL = "A board in a team workspace is for everyone in it.";
const NEW_PROJECT = "It becomes a new project there.";
const TOO_MANY = `A team’s board holds ${PROJECT_TASKS.toLocaleString("en")} tasks, and this one has more.`;

/** A personal board's parcel, or a workspace's own board's (`team`). */
export function parcelOf(body: TasksBody, team: boolean): MoveParcel {
  const n = body.tasks.length, ids = new Set(body.tasks.map((t) => t.id)), given = body.tasks.filter((t) => t.assignee || t.assigneeLabel).length, valued = body.tasks.some((t) => Object.keys(t.fields ?? {}).length);
  const comments = team ? body.tasks.reduce((c, t) => c + (t.commentCount || 0), 0) : body.comments.length, tasks = some(n, "task").join("");
  const own = [...some(comments, "comment"), ...(valued ? [team ? "Its own fields" : "Priorities"] : []), ...(given ? ["Who has each task"] : [])];
  const busy = body.tasks.some((t) => t.work?.state === "claimed" || t.work?.state === "running");
  return {
    key: team ? TEAM_BOARD : OWN_BOARD, title: team ? "This workspace’s board" : "Your board", kind: "board", shared: team, mark: stateOf(body),
    goes: [`${tasks} with notes, checklists, dates and labels`, ...some(body.milestones.length, "milestone"), ...(body.deps.length ? ["What waits on what"] : [])],
    stays: [...(team ? own : []), "Linked work", "Covers", "Saved views"], ...(team ? {} : { mine: own }),
    linksHere: linksHere([...body.tasks.map((t) => text(t.notes)), ...(team ? [] : body.comments.map((c) => c.body))], ids), body,
    onlyTeam: FOR_ALL, becomes: { me: `Its ${tasks} ${n === 1 ? "joins" : "join"} your own board there.`, team: NEW_PROJECT }, away: "Moving takes these tasks off your board here.",
    ...(n > PROJECT_TASKS ? { notTeam: TOO_MANY } : {}),
    ...(team ? { copyOnly: "The workspace keeps its own board, so it can only be copied." } : busy ? { copyOnly: "A bot is working on one of its tasks, so it can only be copied now." } : {}),
  };
}

/** What `GET /projects/{id}/export` says, the part that is read here. */
export interface ExportPreview { counts?: Record<string, number>; excluded?: { what: string; count: number | null }[] }
/** A project's parcel. What does not travel is what the portal's own export says. */
export function projectParcel(d: { id: string; name: string; status?: string; /** Other workspaces that take part in it. */ alsoIn?: readonly string[]; columns: readonly Column[]; tasks: readonly Task[]; mark: string }, p: ExportPreview): MoveParcel {
  const count = (k: string) => Number(p.counts?.[k]) || 0, left = (start: string) => (p.excluded ?? []).reduce((n, e) => (e.what?.startsWith(start) ? n + (Number(e.count) || 0) : n), 0);
  const given = d.tasks.some((t) => t.assignee || t.assigneeLabel), body: ProjectBody = { v: 1, is: "project", id: d.id, columns: [...d.columns] };
  return {
    key: TEAM_BOARD, title: d.name, kind: "board", shared: true, mark: d.mark,
    goes: [`${some(count("tasks"), "task").join("") || "The empty board"}${count("tasks") ? " with notes, checklists, dates and labels" : ""}`, ...some(count("milestones"), "milestone"), ...(count("dependencies") ? ["What waits on what"] : []), ...some(count("projectUpdates"), "check-in"), ...some(count("decisions"), "decision")],
    stays: [
      given ? "Who is in it and who has each task" : "Who is in it", ...some(left("Task comments"), "comment"), ...(left("Custom field values") ? ["Its own fields"] : []), ...(left("Approval decisions") ? ["Approvals"] : []),
      ...some(left("Shared artifacts") + left("Revoked or expired") + left("Conversation snapshots") + left("Document reviews"), "shared page or review", "shared pages and reviews"),
      ...(plainColumns(d.columns) ? [] : ["Its own columns"]), "Linked work, covers, forms and saved views", "Notes, files and everything else in this project",
    ].slice(0, 8),
    linksHere: linksHere(d.tasks.map((t) => text(t.notes)), new Set()), body, onlyTeam: FOR_ALL, becomes: { team: NEW_PROJECT },
    away: "Moving archives this project for everyone in it, with all that stays. You can open it again under Archived projects in Portal.",
    ...(d.status === "archived" ? { copyOnly: "This project is archived already, so it can only be copied." }
      // Moving would take it from people whose workspace was never asked.
      : d.alsoIn?.length ? { copyOnly: `${d.alsoIn.length === 1 ? `${d.alsoIn[0]} takes` : "Other workspaces take"} part in this project, so it can only be copied.` } : {}),
    ...(d.tasks.length > PROJECT_TASKS ? { notTeam: TOO_MANY } : {}),
  };
}
