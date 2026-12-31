// The worker's side of projects: keep them, put hours and backlog items in them, and take each change back. worker.ts gives it storage.
// Every Undo is bound to what its change left, so it never writes over what came after it (`isStill`).
import { isStill, leftAs } from "@mini/sdk/undo";
import type { Row } from "../core";
import { asExpected, type CapitalUndo, UNDO_INPUT_MAX } from "../undo";
import { cleanName, COLORS, freeColor, GOAL_MAX, HOURS_MAX, isColor, isDate, isHours, isMark, isOpen, MARKS, NAME_MAX, type Project, projectFacts, projectIdOf, projectNamed, PROJECTS_MAX, PUT_MAX, readProject } from "./projectModel";

type Input = Record<string, unknown>;
export type Kind = "hours" | "backlog";
/** What a project needs of the worker, held to the workspace the call was made for. */
export interface ProjectStore {
  all(list: Kind | "projects"): Promise<Row[]>;
  get(list: Kind | "projects", id: string): Promise<Row | null>;
  set(list: Kind | "projects", row: Row): Promise<void>;
  drop(id: string): Promise<void>;
  newId(): string;
  /** A new `updatedAt`, later than the one it replaces. */ stamp(before?: unknown): string;
  now: Date; firstDay: number; workspace: unknown;
  /** The person's own press: its way back may be longer than what the bar and the Agent take. */ own: boolean;
}

const wrong = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });
const FIELDS = ["name", "color", "mark", "goal", "expectedHours", "due", "finishedAt"] as const;
const only = (row: Input | null, fields: readonly string[]): Input => Object.fromEntries(fields.map(f => [f, row?.[f] ?? null]));
const projectsOf = async (s: ProjectStore): Promise<Project[]> => (await s.all("projects")).flatMap(r => readProject(r) ?? []);

/** The project a call names, by its id or its name. */
export async function projectFor(said: unknown, s: Pick<ProjectStore, "all">): Promise<Project> {
  if (typeof said !== "string" || !said.trim()) throw wrong("Say which project, by its id or its name.");
  const found = projectNamed((await s.all("projects")).flatMap(r => readProject(r) ?? []), said);
  if (!found) throw wrong(`There is no project called “${cleanName(said).slice(0, 60)}”. capital.project.list.v1 lists them, and capital.project.add.v1 makes one.`, "not_found");
  return found;
}
/** What an hour or an item keeps of the project it was made with, or changed to. Nothing said changes nothing, and "" takes it out. */
export async function projectPatch(input: Input, s: Pick<ProjectStore, "all">): Promise<{ projectId?: string }> {
  if (input.project === undefined) return {};
  return input.project === "" ? { projectId: "" } : { projectId: (await projectFor(input.project, s)).id };
}

function way(s: ProjectStore, input: Input, title: string): CapitalUndo | null {
  const full = typeof s.workspace === "string" ? { ...input, expectedWorkspace: s.workspace } : input;
  return !s.own && new TextEncoder().encode(JSON.stringify(full)).length > UNDO_INPUT_MAX ? null : { action: "capital.project.restore.v1", input: full, title };
}
const withWay = <T extends Input>(answer: T, undo: CapitalUndo | null) => (undo ? { ...answer, undo } : answer);
/** A project as it is answered, without the sums. */
const told = (p: Project) => ({
  id: p.id, name: p.name, color: p.color, ...(p.mark ? { mark: p.mark } : {}), ...(p.goal ? { goal: p.goal } : {}), ...(p.expectedHours === null ? {} : { expectedHours: p.expectedHours }), ...(p.due ? { due: p.due } : {}),
  finished: !isOpen(p), ...(p.finishedAt ? { finishedAt: p.finishedAt } : {}), ...(typeof p.createdAt === "string" ? { createdAt: p.createdAt } : {}), ...(typeof p.updatedAt === "string" ? { updatedAt: p.updatedAt } : {}),
});
const hourTold = (h: Row) => ({ id: h.id, date: h.date, startTime: h.startTime, intention: h.intention });

export async function listProjects(_i: Input, s: ProjectStore) {
  const [projects, hours, backlog] = await Promise.all([projectsOf(s), s.all("hours"), s.all("backlog")]);
  return { projects: projects.sort((a, b) => Number(!isOpen(a)) - Number(!isOpen(b)) || a.name.localeCompare(b.name)).map(p => {
    const f = projectFacts(p.id, hours, backlog, s.now, s.firstDay);
    return { ...told(p), hoursClosed: f.closed.length, hoursPlanned: f.planned.length, openItems: f.items.length, ...(f.next ? { next: hourTold(f.next) } : {}) };
  }) };
}
export async function readOne(i: Input, s: ProjectStore) {
  const p = await projectFor(i.project, s), f = projectFacts(p.id, await s.all("hours"), await s.all("backlog"), s.now, s.firstDay);
  return {
    project: told(p), hoursClosed: f.closed.length, weeks: f.weeks.slice(-26).map(w => ({ from: w.from, closed: w.closed, planned: w.planned })),
    results: f.results.slice(0, 50).map(h => ({ ...hourTold(h), output: h.output })), closed: f.closed.slice(0, 100).map(h => ({ ...hourTold(h), ...(typeof h.score === "number" ? { score: h.score } : {}) })),
    planned: f.planned.slice(0, 100).map(hourTold), items: f.items.slice(0, 100).map(b => ({ id: b.id, title: b.title, minutes: b.minutes })),
  };
}

/** The fields a call gives, checked. */
function given(i: Input, s: ProjectStore, before: Project | null): Input {
  const patch: Input = {};
  if (i.name !== undefined) {
    patch.name = cleanName(i.name);
    if (!patch.name) throw wrong("Give the project a name.");
    if (String(patch.name).length > NAME_MAX) throw wrong(`A name can be at most ${NAME_MAX} letters.`);
  }
  if (i.color !== undefined) { if (!isColor(i.color)) throw wrong(`color must be one of ${COLORS.join(", ")}`); patch.color = i.color; }
  if (i.mark !== undefined) { if (i.mark !== "" && !isMark(i.mark)) throw wrong(`mark must be empty or one of ${MARKS.join(", ")}`); patch.mark = i.mark; }
  if (i.goal !== undefined) { if (typeof i.goal !== "string" || i.goal.length > GOAL_MAX) throw wrong(`goal must be text of at most ${GOAL_MAX} letters`); patch.goal = i.goal.trim(); }
  if (i.expectedHours !== undefined) { if (i.expectedHours !== 0 && i.expectedHours !== null && !isHours(i.expectedHours)) throw wrong(`The hours you expect must be a whole number up to ${HOURS_MAX.toLocaleString("en")}.`); patch.expectedHours = i.expectedHours || null; }
  if (i.due !== undefined) { if (i.due !== "" && !isDate(i.due)) throw wrong("Give the day as YYYY-MM-DD, such as 2026-03-14, or leave it empty."); patch.due = i.due; }
  if (i.finished !== undefined) {
    if (typeof i.finished !== "boolean") throw wrong("finished must be true or false");
    // One that is finished keeps the day it was finished on.
    patch.finishedAt = i.finished ? before?.finishedAt || s.stamp() : "";
  }
  return patch;
}
const taken = (projects: readonly Project[], name: unknown, but = "") => projects.find(p => p.id !== but && projectNamed([p], String(name)));

export async function addProject(i: Input, s: ProjectStore) {
  const projects = await projectsOf(s), patch = given(i, s, null);
  if (!patch.name) throw wrong("Give the project a name.");
  const there = taken(projects, patch.name);
  // The Agent that asks twice finds the one it made; a person is told.
  if (there && !s.own) return { project: told(there), already: true, undo: null };
  if (there) throw wrong(`You have a project called “${there.name}” already${isOpen(there) ? "" : ", among the finished ones"}.`, "conflict");
  if (projects.length >= PROJECTS_MAX) throw wrong(`Capital keeps up to ${PROJECTS_MAX} projects. Delete one you no longer need first.`, "conflict");
  const at = s.stamp(), row: Row = { color: freeColor(projects), mark: "", goal: "", expectedHours: null, due: "", finishedAt: "", ...patch, id: s.newId(), createdAt: at, updatedAt: at };
  await s.set("projects", row);
  return withWay({ project: told(readProject(row) as Project) }, way(s, { id: row.id, was: null, expected: leftAs(only(row, FIELDS)) }, `Take the project “${String(row.name)}” away again`));
}
export async function updateProject(i: Input, s: ProjectStore) {
  const p = await projectFor(i.project, s), row = await s.get("projects", p.id), patch = given(i, s, p), fields = Object.keys(patch);
  if (!row) throw wrong("That project is gone.", "not_found");
  if (!fields.length) throw wrong("Say what to change about the project.");
  if (patch.name !== undefined) { const there = taken(await projectsOf(s), patch.name, p.id); if (there) throw wrong(`You have a project called “${there.name}” already.`, "conflict"); }
  if (isStill(patch, only(row, fields))) return { project: told(p), undo: null };
  const next: Row = { ...row, ...patch, id: row.id, updatedAt: s.stamp(row.updatedAt) };
  await s.set("projects", next);
  return withWay({ project: told(readProject(next) as Project) }, way(s, { id: row.id, was: only(row, fields), expected: leftAs(only(next, fields)) }, `Put the project “${p.name}” back as it was`));
}
/** Its hours and items stay, and so does what they say of it: put back, the project has them again. */
export async function deleteProject(i: Input, s: ProjectStore) {
  const p = await projectFor(i.project, s), row = await s.get("projects", p.id);
  await s.drop(p.id);
  return withWay({ deleted: true }, way(s, { id: p.id, was: { ...only(row, FIELDS), createdAt: row?.createdAt ?? null } }, `Put the project “${p.name}” back`));
}

const idsOf = (v: unknown, name: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some(x => typeof x !== "string" || !x)) throw wrong(`${name} must be a list of ids`);
  return [...new Set(v as string[])];
};
/** Where a row was, the change stamp it had, and the one this change left. An Undo gives the first two back, so an earlier Undo still fits. */
type Was = [list: "h" | "b", id: string, project: string, at: string, left: string];
export async function putIn(i: Input, s: ProjectStore) {
  const hours = idsOf(i.hours, "hours"), items = idsOf(i.items, "items");
  if (!hours.length && !items.length) throw wrong("Say which hours or backlog items, by their ids.");
  if (hours.length + items.length > PUT_MAX) throw wrong(`At most ${PUT_MAX} at a time.`);
  const to = i.project === "" ? null : await projectFor(i.project, s), id = to?.id ?? "";
  // All of them are looked for before the first is changed, so a wrong id leaves nothing half done.
  const rows: { list: Kind; row: Row }[] = [];
  for (const [list, ids] of [["hours", hours], ["backlog", items]] as const) for (const one of ids) {
    const row = await s.get(list, one);
    if (!row) throw wrong(`There is no ${list === "hours" ? "hour" : "backlog item"} with the id ${one.slice(0, 60)}.`, "not_found");
    if (projectIdOf(row) !== id) rows.push({ list, row });
  }
  const was: Was[] = [];
  try {
    for (const { list, row } of rows) {
      const at = s.stamp(row.updatedAt);
      await s.set(list, { ...row, projectId: id, updatedAt: at });
      was.push([list === "hours" ? "h" : "b", row.id, projectIdOf(row), typeof row.updatedAt === "string" ? row.updatedAt : "", at]);
    }
  } catch (e) {
    // All of them or none: what went in has no Undo on the page, so it goes back here.
    if (was.length) await takeOut(was, id, s).catch(() => {});
    throw e;
  }
  const n = rows.length, what = n === 1 ? "it" : "them";
  return withWay({ moved: n, project: to ? told(to) : null }, n ? way(s, { rows: was, expected: { projectId: id } }, to ? `Take ${what} out of “${to.name}” again` : `Put ${what} back in the project`) : null);
}

/** The way back from every change above. What was changed again since is left as it is. */
export async function restoreProject(i: Input, s: ProjectStore) {
  if (i.rows !== undefined) return takeOut(i.rows, (i.expected as Input | undefined)?.projectId, s);
  if (typeof i.id !== "string" || !/^[A-Za-z0-9._-]{1,100}$/.test(i.id)) throw wrong("Invalid id");
  const row = await s.get("projects", i.id), was = i.was;
  if (was !== null && (typeof was !== "object" || Array.isArray(was))) throw wrong("Invalid was");
  if (i.expected === undefined ? row !== null : !row || typeof i.expected !== "object" || !isStill(i.expected, only(row, Object.keys(i.expected ?? {})))) throw wrong("That project was changed again since, so it was left as it is.", "conflict");
  if (was === null) { await s.drop(i.id); return { restored: true }; }
  const values = Object.fromEntries(Object.entries((was ?? {}) as Input).filter(([k]) => (FIELDS as readonly string[]).includes(k) || (k === "createdAt" && !row))), at = s.stamp(row?.updatedAt);
  const next: Row = { ...row, ...values, id: i.id, updatedAt: at }, project = readProject(next);
  if (!project) throw wrong("Invalid was");
  await s.set("projects", next);
  return { restored: true, project: told(project) };
}
async function takeOut(given: unknown, there: unknown, s: ProjectStore) {
  if (typeof there !== "string" || !Array.isArray(given) || !given.length || given.length > PUT_MAX || given.some(r => !Array.isArray(r) || r.length !== 5 || r.some(x => typeof x !== "string"))) throw wrong("Invalid rows");
  let back = 0;
  for (const [list, id, project, before, left] of given as Was[]) {
    const kind: Kind = list === "b" ? "backlog" : "hours", row = await s.get(kind, id);
    // One that went somewhere else since stays there. One that was closed or moved since keeps that, and only its project goes back.
    if (!row || projectIdOf(row) !== there) continue;
    const at = s.stamp(row.updatedAt);
    await s.set(kind, { ...row, projectId: project, updatedAt: at, ...(before && asExpected(left, row) ? { stands: { at, as: before } } : {}) });
    back++;
  }
  if (!back) throw wrong("Those are in another project now, so they were left as they are.", "conflict");
  return { restored: true, back };
}
