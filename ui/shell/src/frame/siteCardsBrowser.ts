// Live cards for websites (Labs: `labs.sitecards`, off; docs/design/live-cards.md). The Browser reads an open page for the card of
// its tab only while this lab is on. The switch is a core setting the Browser cannot read, so the shell tells every Browser frame: a
// `labs.sitecards {on}` command when the lab changes, and to a new Browser document once it is ready while the lab is on (the same
// path as Closed tabs in the sidebar, closedTabsBrowser.ts). A Browser that never hears it reads no page and answers no card.
// Builder hears it too: it offers "Live card" among the things to make only while the lab is on (apps/builder/src/core/liveCard.ts).
import * as MINI from "@mini/types/appIds";
import { labSiteCards } from "../state/labSignals";
import { wireLabBroadcast } from "./labBroadcast";
import { BROWSER_APP } from "./premendedPortal";

/** The command the Browser listens for (apps/browser/src/siteCards.ts). */
export const SITE_CARDS_COMMAND = "labs.sitecards";

let wired = false;
/** Keep the Browser's frames told whether tabs may have live cards. Idempotent. */
export function wireSiteCardsBrowser(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labSiteCards, SITE_CARDS_COMMAND, (id) => id === BROWSER_APP || id === MINI.builder);
}
