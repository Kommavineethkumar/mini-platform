// A workspace's Home (docs/design/portal-collaboration-and-pm.md, § 3.2): its projects in one line each, the open work of its own
// board, and what is kept or discussed in it and in its projects as one list. Each rule is the one a project's Home, the Projects
// card or the team's items already have. Pure: sections/WorkspaceHome.tsx and sections/TeamItems.tsx read, draw and open.
import { projectHome, type NextItem } from "./projectHome";
import { isClosed, sortRows, type ProjectRow } from "./projects";
import { projectFact, type Fact } from "./projectsWidget";
import { isWith, itemAt, type TeamItem } from "./teamItems";
import type { OrgTask } from "./types";
import { bare } from "./util";

/** The projects of this workspace that are going on; those the person is in come first, because only so many are asked what the team keeps in them. */
export const projectsIn = (rows: readonly ProjectRow[], workspaceId: string): ProjectRow[] =>
  rows.filter((r) => r.kind === "project" && r.workspaceId === bare(workspaceId) && !isClosed(r)).sort((a, b) => Number(b.member) - Number(a.member));

export interface ProjectHere { row: ProjectRow; fact: Fact }

/** Each with the one fact its line on the Projects card has, those that need attention first. `counted` false: the tasks could not be read. */
export function projectsHere(rows: readonly ProjectRow[], today: string, counted: boolean): ProjectHere[] {
  const rank = ({ fact }: ProjectHere) => (fact.tint === "danger" ? 0 : fact.tint ? 1 : 2);
  return sortRows([...rows]).map((row) => ({ row, fact: projectFact(row, today, counted || row.countsFrom === "server") })).sort((a, b) => rank(a) - rank(b));
}

/** "2 need attention", or nothing. */
export function attentionWords(rows: readonly ProjectHere[]): string {
  const n = rows.filter((r) => r.fact.tint).length;
  return n ? `${n} ${n === 1 ? "needs" : "need"} attention` : "";
}

const BOARD = "board";
/** What comes next on the workspace's own board, by the rules of a project's Home. Those are for one project, so the board stands in for one while they run. */
export function boardWork(tasks: readonly OrgTask[], workspaceId: string, meId: string, today: string): { next: NextItem[]; total: number; inReview: number } {
  const own = new Map(tasks.filter((t) => !t.projectId && bare(t.workspaceId) === bare(workspaceId)).map((t) => [t.id, t]));
  const home = projectHome({ projectId: BOARD, tasks: [...own.values()].map((t) => ({ ...t, projectId: BOARD })), snapshots: [], meId, today, manages: false });
  return { next: home.next.map((n) => ({ ...n, task: own.get(n.task.id) ?? n.task })), total: home.nextTotal, inReview: home.reviewTotal };
}

/** What is with this person anywhere here, then the workspace's own things in the order the team gave them, then its projects' with the newest first. */
export function ownFirst<T extends { item: TeamItem }>(rows: readonly T[], me: string, now: number): T[] {
  const newest = (list: T[]) => list.sort((a, b) => itemAt(b.item, now) - itemAt(a.item, now));
  const rest = rows.filter((r) => !isWith(r.item, me));
  return [...newest(rows.filter((r) => isWith(r.item, me))), ...rest.filter((r) => r.item.place.kind === "workspace"), ...newest(rest.filter((r) => r.item.place.kind === "project"))];
}
