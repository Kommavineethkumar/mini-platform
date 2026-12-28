// Opening something a team made in an app that is not on this computer yet: a new person has few of the apps their team works in. An
// app that comes with Mini is added first, as adding it by hand would; one a teammate made asks for its permissions, so it is added in
// the Library (teamMade.ts) and not here.
import type { Context } from "@mini/types";
import { bundledApps } from "./bundledApps";
import { CORE } from "./layout";
import { openShared } from "./sharedItems";
import { addApp } from "./startGoals";
import { appById, openView, refreshApps, toast } from "./store";

/** The app is here, or comes with Mini and is added when it is needed. */
export const canBring = (id: string): boolean => { const a = appById.value.get(id); return a ? a.enabled : bundledApps.value.has(id); };

/** Open an item in its app. `context`: where it is, when that is not the place in front; the window goes there first. */
export function bringItem(app: string, key: string, view?: string, context?: Context): boolean {
  const open = () => openShared(app, key, view, context) !== null || !!context;
  if (appById.peek().get(app)) return open();
  toast(`Adding ${bundledApps.peek().get(app)?.name ?? "the app"}…`, { icon: "download" });
  void (async () => {
    const why = await addApp(app);
    if (why) { toast(why, { icon: "warn", action: "Open the Library", onAction: () => openView({ appId: CORE, viewId: "library" }) }); return; }
    await refreshApps().catch(() => {});
    if (!open()) toast("Mini could not open it. Try again.", { icon: "warn" });
  })();
  return true;
}
