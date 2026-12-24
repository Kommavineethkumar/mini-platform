// The row about projects in a sidebar row's menu (labs.projects). Apart from Projects.tsx, which draws rows itself, so that rows.tsx
// can use it without the two importing each other.
import { labProjects } from "../../state/labSignals";
import { canHold } from "../../state/projects";
import { currentProject, inProject, projectPick, projectsLocked, removeRow } from "../../state/projectsStore";
import type { SbEntry } from "../../state/sidebarModel";

/** "Take out of Trip" for a row of the project the sidebar shows, else "Add to project…". Null with the lab off, or for a row no project can hold. */
export function projectMenuFor(rows: readonly SbEntry[], at: { x: number; y: number }): { words: string; run: () => void } | null {
  if (!labProjects.value || projectsLocked.value || !rows.some(canHold)) return null;
  const cur = currentProject.value, one = rows.length === 1 ? rows[0] : undefined;
  if (cur && one && inProject(cur, one)) return { words: `Take out of ${cur.name}`, run: () => removeRow(cur.id, one) };
  return { words: "Add to project…", run: () => { projectPick.value = { rows, x: at.x, y: at.y }; } };
}
