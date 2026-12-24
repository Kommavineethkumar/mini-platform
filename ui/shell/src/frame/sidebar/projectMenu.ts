// The row about projects in a sidebar row's menu (labs.projects). Apart from Projects.tsx, which draws rows itself, so that rows.tsx
// can use it without the two importing each other.
import { labProjects } from "../../state/labSignals";
import { canHold, heldBy, isPrivateTab, type Project, type ProjectItem } from "../../state/projects";
import { shareOf } from "../../state/projectShare";
import { canShare, openShare, shareBodies, teamShares } from "../../state/projectShareStore";
import { currentProject, inProject, onlyYou, projectPick, projectsLocked, removeRow } from "../../state/projectsStore";
import { entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";

/** "Take out of Trip" for a row of the project the sidebar shows, else "Add to project…". Null with the lab off, or for a row no project can hold. */
export function projectMenuFor(rows: readonly SbEntry[], at: { x: number; y: number }): { words: string; run: () => void } | null {
  if (!labProjects.value || projectsLocked.value || !rows.some(canHold)) return null;
  const cur = currentProject.value, one = rows.length === 1 ? rows[0] : undefined;
  if (cur && one && inProject(cur, one)) return { words: `Take out of ${cur.name}`, run: () => removeRow(cur.id, one) };
  return { words: "Add to project…", run: () => { projectPick.value = { rows, x: at.x, y: at.y }; } };
}

/** The same for the page in front, in the More of the Browser's bar while Mini's own top band is that bar (BrowserBand.tsx). Never a private or an agent's tab. */
export function projectMenuForPage(appId: string, tabId: string | null | undefined, at: { x: number; y: number }): { words: string; run: () => void } | null {
  const row = labProjects.value && onlyYou.value && tabId ? entries.value.find((e) => e.appId === appId && e.id === tabId && e.kind === "tab") : undefined;
  return row && !isPrivateTab(row) && !row.state?.agent ? projectMenuFor([row], at) : null;
}

/** "Share with the team…" for a thing of a project, or null where it can't be shared. */
export function shareMenuFor(p: Project, i: ProjectItem): { words: string; run: () => void } | null {
  if (!canShare(p, i)) return null;
  return { words: p.team && shareOf(i, teamShares.value.list, shareBodies.value) ? "Shared with the team…" : "Share with the team…", run: () => openShare(p, i) };
}
/** The same for a row of the project the sidebar shows. */
export function shareRowMenu(e: SbEntry): { words: string; run: () => void } | null {
  const p = labProjects.value ? currentProject.value : null;
  const i = p && heldBy(p, [e]).find((h) => h.live)?.item;
  return p && i ? shareMenuFor(p, i) : null;
}
