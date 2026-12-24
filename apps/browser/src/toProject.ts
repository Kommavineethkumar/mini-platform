// "Add to project…" in the Browser (Labs: Projects; docs/design/projects.md, "From inside an app"). The rules are in core/toProject.ts, the row
// in ui/ToProject.tsx. Mini asks which project in its own picker, and the Browser is not told.
//
// And "Keep pages I open here": while Mini says that the project the person is in keeps them, the Browser names each tab the person opens in
// this view themselves (`personOpened`), by its id alone. A link another app sent, an agent's, a check's or a shared session's tab is not
// named, and neither is a private one. Which page then goes in, and when, is Mini's to say (ui/shell/src/state/projectKeep.ts).
import { addToProject, createLabSwitch } from "@mini/kit";
import { KEEP_LAB, OPENED_SAID } from "@mini/types/projectPick";
import { leftWords, namedPages, type PageToAdd } from "./core/toProject";
import { linkTabOf, type ProjectTab } from "./core/projectTabs";
import { mini } from "./mini";
import { rememberIfAdded } from "./projectTabs";
import { postShell } from "./shell";

/** Ask Mini to put these pages in a project. Call it while the menu is still drawn: the picker takes its place. */
export function addPages(pages: readonly PageToAdd[]): void {
  const { named, left } = namedPages(pages);
  if (!named.length) return;
  // A page from a project profile opens there again, never in another one: kept only if it does go in a project.
  const now = Date.now();
  rememberIfAdded(named.flatMap((n): ProjectTab[] => { const r = n.profile ? linkTabOf(n.url, n.item.title, n.profile, now) : null; return r ? [r] : []; }));
  const problem = addToProject(named.map((n) => n.item));
  if (problem) mini.ui.toast(problem);
  else if (left) mini.ui.toast(leftWords(left, pages.length));
}

const keeps = createLabSwitch(KEEP_LAB);
/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export const watchProjectKeep = keeps.watch;
/** For tests. */
export const setProjectKeeps = keeps.set;

/** The person opened this tab themselves, here. */
export function personOpened(tab: { id: string; private?: boolean; agent?: boolean }): void {
  if (keeps.isOn() && !tab.private && !tab.agent) postShell({ type: OPENED_SAID, id: tab.id });
}
