// Make an app from this (Labs: `labs.makeapp`, off; docs/design/cross-app-flow.md). The switch is a core setting no app can read, so
// the shell tells every app's frame: a `labs.makeapp {on}` command when it changes, and to a new document once it is ready while it is
// on. An app that hears it offers "Make an app from this…" in a thing's More menu (ui/kit/src/makeApp.ts); one that never does offers
// nothing. It is on only while Builder is installed and enabled, so no app offers what nothing would take. Builder is told too, and
// needs nothing else: what an app hands over goes through the intent `make.app` (IntentChooser.tsx), on the person's press.
import { computed } from "@preact/signals";
import { BUILDER_APP } from "../state/labs";
import { labMakeApp } from "../state/labSignals";
import { appById } from "../state/store";
import { wireLabBroadcast } from "./labBroadcast";

/** The command an app listens for (sdk/js/src/makeApp.ts `MAKE_APP_COMMAND`). */
export const MAKE_APP_COMMAND = "labs.makeapp";

/** The switch is on, and there is a Builder to take it. */
export const makeAppOffered = computed(() => labMakeApp.value && appById.value.get(BUILDER_APP)?.enabled === true);

let wired = false;
/** Keep every app told whether it may offer to make an app from what it shows. Idempotent. */
export function wireMakeApp(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(makeAppOffered, MAKE_APP_COMMAND, (id) => id.startsWith("dev.mini."));
}
