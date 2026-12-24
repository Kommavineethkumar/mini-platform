// Opens what a reminder is about, from its notice or its row on the Reminders page.
import type { ReminderAbout } from "@mini/types/reminderAbout";
import { openUrl } from "./openUrl";
import { activeWorkspaceId, appById, openView, toast } from "./store";

export function openAbout(a: ReminderAbout): boolean {
  if (a.workspace && a.workspace !== activeWorkspaceId.peek()) { toast("That is kept in another workspace. Go there to open it.", { icon: "info" }); return false; }
  if (a.url) return openUrl(a.url, a.app);
  if (!appById.peek().get(a.app)?.enabled) { toast("The app that shows it is not here any more.", { icon: "warn" }); return false; }
  return !!openView({ appId: a.app, ...(a.view ? { viewId: a.view } : {}), params: a.params });
}
