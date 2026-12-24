// Open links together (Labs: `labs.openlinks`, off; docs/design/open-links.md). An app that holds links offers to open them all in the
// Browser as one tab group, and the group offers the way back. The switch is a core setting no app can read, so the shell tells each
// app that shares it whether it is on: a `labs.openlinks {on}` command when the lab changes, and to a new document of theirs once it
// is ready while the lab is on (labBroadcast.ts). They hear it through the kit's `openLinksLab` (ui/kit/src/openLinksLab.ts). An app
// that never hears it offers nothing.
import { labOpenLinks } from "../state/labSignals";
import { wireLabBroadcast } from "./labBroadcast";

/** The command the apps listen for (`OPEN_LINKS_COMMAND` in ui/kit/src/openLinksLab.ts). */
export const OPEN_LINKS_COMMAND = "labs.openlinks";

/** The Browser, which opens the group, and the apps that may offer their links. Another app that adds a button is added here. */
export const OPEN_LINKS_APPS: ReadonlySet<string> = new Set([
  "dev.mini.browser", "dev.mini.notes", "dev.mini.schedule", "dev.mini.tables", "dev.mini.teamboard", "dev.mini.canvas", "dev.mini.agent",
  "dev.mini.articles", "dev.mini.reader", "dev.mini.trips",
]);

let wired = false;
/** Keep those apps' frames told whether the lab is on. Idempotent. */
export function wireOpenLinksApps(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labOpenLinks, OPEN_LINKS_COMMAND, (id) => OPEN_LINKS_APPS.has(id));
}
