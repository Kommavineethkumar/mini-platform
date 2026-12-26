// The Coding set in Settings > Advanced > Labs (ui/shell/src/state/labSets.ts), as the Editor sees it: which of the Editor's switches
// belong to it, whether any is on, and the way there. Turning them on stays with the person, on that page.
import { mini } from "@mini/sdk";
import { labSwitchOn } from "../labSwitch";

export const CODING_SWITCHES: readonly string[] = ["labsRun", "labsRunErrors", "labsSeeValue", "labsGitChanges", "labsCommit", "labsCodeLeftOff", "labsBranchWork"];
export const codingOn = (): boolean => CODING_SWITCHES.some((k) => labSwitchOn(k));
export const openCodingSet = (): void => { mini.ui.openView({ app: "core", view: "settings", params: { section: "labs", row: "labs-set-coding" } }); };
