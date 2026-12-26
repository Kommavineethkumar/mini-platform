// The row about projects in a sidebar row's menu (labs.projects). Apart from Projects.tsx, which draws rows itself, so that rows.tsx
// can use it without the two importing each other.
import { labProjects } from "../../state/labSignals";
import { byId, canHold, heldBy, type Project, type ProjectItem } from "../../state/projects";
import { shareOf } from "../../state/projectShare";
import { canShare, openShare, shareBodies, teamShares } from "../../state/projectShareStore";
import { currentProject, inProject, projectPick, projects, projectsLocked, removeRow } from "../../state/projectsStore";
import type { SbEntry } from "../../state/sidebarModel";

/** The project a row's menu is about: the one it was opened in, else the one the sidebar shows. */
const about = (id?: string) => (id ? byId(projects.value, id) ?? null : currentProject.value);

/** "Take out of Trip" for a row of that project, else "Add to project…". Null with the lab off, or for a row no project can hold. */
export function projectMenuFor(rows: readonly SbEntry[], at: { x: number; y: number; project?: string }): { words: string; run: () => void } | null {
  if (!labProjects.value || projectsLocked.value || !rows.some(canHold)) return null;
  const cur = about(at.project), one = rows.length === 1 ? rows[0] : undefined;
  if (cur && one && inProject(cur, one)) return { words: `Take out of ${cur.name}`, run: () => removeRow(cur.id, one) };
  return { words: "Add to project…", run: () => { projectPick.value = { rows, x: at.x, y: at.y }; } };
}

/** "Share with the team…" for a thing of a project, or null where it can't be shared. */
export function shareMenuFor(p: Project, i: ProjectItem): { words: string; run: () => void } | null {
  if (!canShare(p, i)) return null;
  return { words: p.team && shareOf(i, teamShares.value.list, shareBodies.value) ? "Shared with the team…" : "Share with the team…", run: () => openShare(p, i) };
}
/** The same for a row of the project the menu is about. */
export function shareRowMenu(e: SbEntry, project?: string): { words: string; run: () => void } | null {
  const p = labProjects.value ? about(project) : null;
  const i = p && heldBy(p, [e]).find((h) => h.live)?.item;
  return p && i ? shareMenuFor(p, i) : null;
}
