// The deduped list of the apps installed here, from the live `apps` signal (what the Library's "Installed" tab and the All-apps launcher show).
import type { ContextsTree } from "@mini/types";
import { dedupeApps, type AppEntry } from "./appList";
import { apps } from "./store";

/** One entry per app id (`entry.app` is the install that runs here, `entry.installs` the scope badges). Reads `apps`, so call it while rendering. */
export const dedupedApps = (tree?: ContextsTree): AppEntry[] => dedupeApps(apps.value, tree);
