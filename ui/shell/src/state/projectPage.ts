// The way to a project's own page, in the Portal app: Home, the workspace menu and "Here now" lead there while a project is in front.
import { computed } from "@preact/signals";
import { PORTAL_APP } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { appById, openView } from "./store";

/** The project in front, when the app that has its page is here. */
export const projectHere = computed<{ id: string; name: string } | null>(() => {
  const scope = activeTeamScope.value;
  if (scope?.kind !== "project" || !scope.projectId || !appById.value.get(PORTAL_APP)?.enabled) return null;
  return { id: scope.projectId.slice(scope.projectId.lastIndexOf("/") + 1), name: scope.label.project ?? "This project" };
});
export function openProjectPage(): void {
  const p = projectHere.peek();
  if (p) openView({ appId: PORTAL_APP, params: { section: "projects", project: p.id } });
}
