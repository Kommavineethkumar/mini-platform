// "Lay out on a board" and "Open its board" (labs.projects; docs/design/projects.md, "On a board"), from a project's menu and the palette. On
// that press, and only then, Canvas is handed the names and addresses of what is in the project, and makes a board of the person's own with
// them. The project remembers the board. One that was deleted in Canvas is made again on the next press.
import { BOARD_LAY, parseBoardId } from "@mini/types/projectBoard";
import { announce } from "../../state/announce";
import { labProjects } from "../../state/labSignals";
import { boardThings, CANVAS_APP, layOf } from "../../state/projectBoard";
import { byId, type Project } from "../../state/projects";
import { keepBoard, onlyYou, projects, projectsLocked } from "../../state/projectsStore";
import { appName, entries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { appById } from "../../state/store";
import { handToView, sidebarCommand } from "./commands";

/** Offered while only the person is looking, with Canvas here, and with something in the project beside its board. */
export const canLayOut = (p: Project): boolean =>
  labProjects.value && !projectsLocked.value && onlyYou.value && !!appById.value.get(CANVAS_APP)?.enabled && boardThings(p, entries.value, appName).length > 0;

/** Projects a board is being made for now: a second press waits for the first. */
const making = new Set<string>();

export async function openProjectBoard(id: string): Promise<void> {
  const now = () => { const p = byId(projects.peek(), id); return p && canLayOut(p) ? p : null; };
  const p = now();
  if (!p || making.has(p.id)) return;
  making.add(p.id);
  try {
    if (p.board) {
      const answer = await sidebarCommand({ appId: CANVAS_APP, id: p.board, kind: "item", title: p.name } as SbEntry, "activate") as { opened?: unknown } | null;
      // Only Canvas's own word that it has no such board makes another one.
      if (answer?.opened !== false) return;
    }
    // Asked again when Canvas is ready: the person may have started presenting, or changed the project, while it opened.
    const board = parseBoardId(await handToView(CANVAS_APP, BOARD_LAY, () => { const q = now(); return q && layOf(q, entries.peek(), appName); }));
    if (board && keepBoard(id, board)) announce(`${p.name} is on a board`);
  } finally { making.delete(p.id); }
}
