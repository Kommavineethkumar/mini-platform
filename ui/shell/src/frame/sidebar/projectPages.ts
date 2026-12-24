// The closed pages of a project, opened again as they were (labs.projects; docs/design/projects.md). The shell knows which they are and asks
// the Browser once, with a list: the Browser keeps each one's profile, group, place in the list and place on the page, opens them behind
// the one that was in front last, and offers to close them again (apps/browser/src/projectReopen.ts). The ask is a sidebar command, which only
// the shell can send, and not params of a view, which any app may open the Browser with.
import { openEvent } from "../../state/projectEventsStore";
import { heldBy, type Project, type ProjectItem, SCHEDULE_APP } from "../../state/projects";
import { openKept } from "../../state/projectsStore";
import type { SbEntry } from "../../state/sidebarModel";
import { activeContext, appById, focused, focusView, layout, openView, toast } from "../../state/store";
import { BROWSER_APP } from "../premendedPortal";
import { sidebarCommand } from "./commands";

/** The Browser's action (apps/browser/src/core/sidebar.ts `OPEN_PAGES_ACTION`). */
export const OPEN_PAGES_ACTION = "pages:open";
/** Pages one press opens. Each is a row, not a loaded page, so this only keeps the list of tabs readable. */
export const PAGES_AT_ONCE = 60;

const isPage = (i: ProjectItem) => i.kind === "tab" && i.appId === BROWSER_APP && !!i.url;
/** How many of the project's pages are open, and the ones that are not. */
export function pagesOf(p: Pick<Project, "items">, rows: readonly SbEntry[]): { open: number; closed: ProjectItem[] } {
  const held = heldBy(p, rows).filter((h) => isPage(h.item));
  return { open: held.filter((h) => h.live).length, closed: held.filter((h) => !h.live).map((h) => h.item) };
}

/** Show an app: the view of it on screen, else a new one. */
export function showApp(appId: string) {
  const here = layout.peek().items.find((i) => i.appId === appId && i.slot !== "sidebar-panel");
  if (here) focusView(here.id); else openView({ appId });
}

/** Open these pages as they were. `front` names the one to show; without it the Browser shows the one that was in front last. */
export async function openPages(pages: readonly ProjectItem[], front?: ProjectItem): Promise<void> {
  const some = pages.slice(0, PAGES_AT_ONCE), first = some[0];
  if (!first) return;
  if (!appById.peek().get(BROWSER_APP)?.enabled) { toast("Browser is not in this workspace now.", { icon: "warn" }); return; }
  // Named, so a switch of workspace on the way opens none of them in the other one.
  const workspace = activeContext.peek()?.workspace ?? "";
  if (focused.peek()?.appId !== BROWSER_APP) showApp(BROWSER_APP); // with two Browser panes, the one in use
  const ask = () => sidebarCommand({ appId: BROWSER_APP, id: first.id, kind: "tab", title: first.title }, "action", {
    action: OPEN_PAGES_ACTION, workspace, pages: some.map((i) => ({ id: i.id, url: i.url, title: i.title })), left: pages.length - some.length, ...(front ? { front: front.id } : {}),
  }) as Promise<{ done?: unknown } | null>;
  // A Browser that is still starting may not answer the first time. Asked twice, it opens nothing twice.
  const answer = (await ask()) ?? ((activeContext.peek()?.workspace ?? "") === workspace ? await ask() : null);
  if (answer?.done !== true && (activeContext.peek()?.workspace ?? "") === workspace) toast(some.length === 1 ? "Browser could not open that page. Try again." : "Browser could not open those pages. Try again.", { icon: "warn" });
}

/** Open a thing of the project that is not open: a page as it was, an event at its next time, anything else as its app does. */
export const openItem = (p: Project, i: ProjectItem): Promise<void> => (isPage(i) ? openPages([i], i) : i.appId === SCHEDULE_APP ? openEvent(p, i) : openKept(p.id, i, (e) => sidebarCommand(e, "activate")));
