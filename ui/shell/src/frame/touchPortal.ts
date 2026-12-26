// What it can touch in the Portal app (Labs: `labs.touch`, design hub portal.html#touch: "The same map shows on install,
// update, Builder, Portal approvals and App settings"; "Who it's for: ... approvers, who read the same map on a listing").
// The switch is a core setting the Portal app cannot read, so the shell tells every Portal frame whether it is on: a
// `labs.touch {on}` command when the lab changes, and to a new Portal document once it is ready while the lab is on (the
// same path as Pre-mended's word, premendedPortal.ts). The Portal then draws a listing's access as the map. It only shows:
// nothing an approver, the Agent or the Portal may do changes, and nothing is granted.
// Builder hears the same word (the hub's "Builder (what you will ask)"): its install review is then drawn as the map the
// person who installs the app will read. Builder only shows it; its permission toggles stay where they were.
import { labTouch } from "../state/labSignals";
import { wireLabBroadcast } from "./labBroadcast";
import { PORTAL_APP } from "./premendedPortal";

/** Builder's app id (the same as state/builderHook.ts, kept here so this file does not pull in the store). */
export const BUILDER_APP = "dev.mini.builder";
/** The apps told whether the lab is on: the Portal (listings) and Builder (what you will ask). */
const TOLD: ReadonlySet<string> = new Set([PORTAL_APP, BUILDER_APP]);

/** The command the Portal and Builder listen for (apps/portal/src/touch.ts, apps/builder/src/core/touch.ts). */
export const TOUCH_COMMAND = "labs.touch";

let wired = false;
/** Keep the Portal's and Builder's frames told whether What it can touch is on. Idempotent. */
export function wireTouchPortal(): void {
  if (wired) return;
  wired = true;
  wireLabBroadcast(labTouch, TOUCH_COMMAND, (id) => TOLD.has(id));
}
