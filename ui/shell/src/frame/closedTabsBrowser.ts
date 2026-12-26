// Closed tabs in the sidebar (Labs: `labs.closedtabs`, off; flows TAB-33 and TAB-11; SHELL-IDEAS-BUILT.md). The Browser
// publishes today's closed tabs (titles and addresses) as `closed:` entries on the shell.sidebar channel, which a remote shell
// paired through the relay reads too, so it does so only while this lab is on. The switch is a core setting the Browser
// cannot read, so the shell tells every Browser frame whether it is on: a `labs.closedtabs {on}` command when the lab changes,
// and to a new Browser document once it is ready while the lab is on (the same path as Pre-mended's word, premendedPortal.ts).
// A Browser that never hears it publishes none (apps/browser/src/closedTabsLab.ts). The shell side hides closed rows itself
// too (state/sidebar.ts `closedRows`), so a Browser that has not caught up yet shows nothing either.
import { labClosedTabs } from "../state/labSignals";
import { wireLabBroadcast } from "./labBroadcast";
import { BROWSER_APP } from "./premendedPortal";

/** The command the Browser listens for (apps/browser/src/closedTabsLab.ts). */
export const CLOSED_TABS_COMMAND = "labs.closedtabs";

let wired = false;
/** Keep the Browser's frames told whether closed tabs may be published. Idempotent. */
export function wireClosedTabsBrowser(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labClosedTabs, CLOSED_TABS_COMMAND, (id) => id === BROWSER_APP);
}
