// Sites that wait while you focus (Labs: `labs.siteswait`, off; docs/design/mini-vision/LABS-BUILT.md). Two apps share the work:
// Focus keeps the block and the list, the Browser draws the card in place of a page (apps/focus/src/waitingSites.ts,
// apps/browser/src/sitesWait.ts). The switch is Mini's own and not Focus's, because neither app can read the other's settings, and
// turning it off has to open every site at once also while Focus is closed.
//   * `labs.siteswait {on}` goes to the frames of both when the switch changes, and to a new document of theirs while it is on.
//   * `focus.changed` goes to the Browser's frames when Focus's timer line changes (its worker says one at every start, pause,
//     resume, change of length and end, also with Focus closed). It carries nothing: the Browser then asks Focus itself.
// Nothing is polled, and with the switch off nothing is sent.
import { effect } from "@preact/signals";
import { labSitesWait } from "../state/labSignals";
import { followCoreLab, FOCUS_APP } from "../state/labs";
import { islands } from "../state/store";
import { broadcast } from "./bridge";
import { wireLabBroadcast } from "./labBroadcast";
import { BROWSER_APP } from "./premendedPortal";

/** The command Focus and the Browser listen for. */
export const SITES_WAIT_COMMAND = "labs.siteswait";
/** The command that has the Browser ask Focus again. */
export const FOCUS_CHANGED_COMMAND = "focus.changed";

let wired = false;
/** Keep Focus's and the Browser's frames told. Idempotent. */
export function wireSitesWait(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labSitesWait, SITES_WAIT_COMMAND, (id) => id === BROWSER_APP || id === FOCUS_APP);
  let last = islands.peek()[FOCUS_APP];
  effect(() => {
    const line = islands.value[FOCUS_APP];
    if (line === last) return;
    // "Focus block complete" leaves the island by itself a little later: nothing changed in Focus then.
    const only = last?.kind === "done" && !line;
    last = line;
    if (!only && labSitesWait.peek()) broadcast({ type: "command", name: FOCUS_CHANGED_COMMAND, args: {} }, (c) => c.appId === BROWSER_APP);
  });
}

/** The same in a pop-out or a window of its own, which follows this one switch and not every lab. */
export function wireSitesWaitInWindow(): void {
  followCoreLab("siteswait");
  wireSitesWait();
}
