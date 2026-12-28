// "Give a task…" on a teammate's sheet: the boards both people are on and may work on, what to ask the Portal about the rest,
// and whether a task whose answer was lost is there after all. Pure: sections/GiveTask.tsx reads, draws and sends. The Portal
// checks again who may add a task and who may be given one; what is worked out here only decides what is worth offering.
import { TITLE_MAX } from "@mini/briefs";
import { rolesAt, type Me } from "@mini/briefs/answer";
import { mayWriteTasks } from "./answerHere";
import type { BoardAt } from "./fromMessage";
import { userOf } from "./personWork";
import { placesOf, type NamedPlace } from "./teamItems";
import type { MeWorkspace, OrgTask, Person, ScopeMember } from "./types";
import { bare } from "./util";

export interface GiveDraft { title: string; /** `workspace:<id>` or `project:<id>`; empty until one is picked. */ board: string; due: string }
export const EMPTY_GIVE: GiveDraft = { title: "", board: "", due: "" };
/** The most projects whose members are read for one form. */
export const ASK_MAX = 24;

/** The reader, with the workspaces and projects as the session lists them. */
export type Giver = Omit<Me, "workspaces"> & { workspaces: readonly MeWorkspace[] };
export interface Boards {
  /** Both are on these: the directory says so. */
  both: NamedPlace[];
  /** Projects of a workspace the teammate is not known to work in. They may be in the project alone, which only its members say. */
  ask: NamedPlace[];
}

const at = ({ place }: NamedPlace) => (place.kind === "project" ? { workspace: place.workspaceId, project: place.id } : { workspace: place.id, project: null });

/** The teammate is a member there who may work on its board. `inProject` is their own role in the project, when it is known. */
function worksOn(person: Person, one: NamedPlace, inProject = ""): boolean {
  const { workspace, project } = at(one);
  const team = one.shared ? "" : person.teams?.find((t) => bare(t.workspaceId) === workspace)?.role ?? "";
  if (!team && !inProject) return false;
  return mayWriteTasks({ role: person.role ?? "", workspaces: [{ id: workspace, role: team, projects: project ? [{ id: project, role: inProject }] : [] }] }, workspace, project);
}

/**
 * Where the reader could give this person a task. Both have to be members: an admin who only sees a board is not on it. A guest,
 * and someone the directory gave no role for, is given nothing.
 */
export function boardsFor(me: Giver, person: Person): Boards {
  const out: Boards = { both: [], ask: [] };
  if (me.role === "guest" || !person.role || person.role === "guest") return out;
  for (const one of placesOf(me.workspaces)) {
    const { workspace, project } = at(one), mine = rolesAt(me, workspace, project);
    if (!(mine?.workspace || mine?.project) || !mayWriteTasks(me, workspace, project)) continue;
    if (worksOn(person, one)) out.both.push(one);
    else if (project) out.ask.push(one);
  }
  return out;
}

/** The teammate is among a project's own members, with a role that may work there. */
export function worksIn(person: Person, one: NamedPlace, members: readonly ScopeMember[]): boolean {
  const role = members.find((m) => bare(m.userId) === bare(person.userId))?.role;
  return !!role && worksOn(person, one, role);
}

export interface Front { workspace?: string | undefined; project?: string | undefined }
/** The project or workspace in front, then the rest of that workspace, then the others in the order they have. */
export function frontFirst(list: readonly NamedPlace[], front: Front): NamedPlace[] {
  const ws = bare(front.workspace ?? ""), project = bare(front.project ?? "");
  const rank = (one: NamedPlace) => {
    const here = at(one);
    return (here.project ?? "") === project && (project || here.workspace === ws) ? 0 : here.workspace === ws ? 1 : 2;
  };
  return [...list].sort((a, b) => rank(a) - rank(b));
}

/** As a choice of place is kept: `project:<id>` (`boardAt` in fromMessage.ts reads it back). */
export const boardValue = ({ place }: NamedPlace): string => `${place.kind}:${place.id}`;

/** Why it cannot be given yet, or null. */
export function giveProblem(title: string): string | null {
  if (!title.trim()) return "Give it a name.";
  return Array.from(title.trim()).length > TITLE_MAX.task ? `A title is at most ${TITLE_MAX.task} characters.` : null;
}

const line = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** The task a try made though its answer never came: the reader's own, for this person, on that board, and not there before. */
export function arrived(tasks: readonly OrgTask[], before: ReadonlySet<string>, title: string, board: BoardAt, meId: string, theirId: string): OrgTask | undefined {
  return tasks.find((t) => !!t.id && !before.has(t.id) && line(t.title) === line(title) && userOf(t.assignee) === bare(theirId)
    && userOf(t.assignedBy) === bare(meId) && bare(t.workspaceId) === board.workspace && bare(t.projectId ?? "") === (board.project ?? ""));
}
