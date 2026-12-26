// An app's settings form in the Library leaves out the keys that are labs: each of those already has its switch in
// Settings › Labs (state/labs.ts), so a lab is shown once. Only the form's rows are filtered; saving still sends every
// setting, so a lab's value is never dropped by a save from the Library.
import * as MINI from "@mini/types/appIds";
import type { SettingDef } from "@mini/types";
import { LABS, type Lab } from "../../state/labs";
import { RUN_COST_KEYS } from "../settings/runCostsModel";
import { TAB_KEYS } from "../settings/tabsModel";

/** True when `key` in `appId`'s settings is the switch of a lab registered in state/labs.ts. */
export function isAppLabKey(appId: string, key: string, labs: readonly Lab[] = LABS): boolean {
  return labs.some((l) => l.switch.kind === "app" && l.switch.app === appId && (l.switch.key === key || !!l.was?.includes(key)));
}

/**
 * Settings another page of Settings already owns, so the app's own page leaves them out: the Browser's tab rows are Settings › Tabs,
 * and what an Agent run may cost is Settings › Agent › Models.
 * A setting shows in one place, and Settings search finds it there.
 */
const OWNED_ELSEWHERE: Readonly<Record<string, ReadonlySet<string>>> = {
  [MINI.browser]: new Set<string>(TAB_KEYS), [MINI.agent]: new Set<string>(RUN_COST_KEYS),
};

/** Rows an app's page keeps behind "More options": the ones nobody needs on a first visit. */
const FOLDED: Readonly<Record<string, ReadonlySet<string>>> = {
  [MINI.browser]: new Set(["blockThirdPartyCookies", "linkSafety", "askBeforeEngineSwitch", "pdfLinks", "updatesSummary", "updatesSummaryAt", "updatesQuiet", "updatesQuietFrom", "updatesQuietTo", "updatesOnPhone",
    // On for everyone since they came out of Labs: here for whoever wants one off.
    "labsMarkup", "labsCollect", "labsDownloads", "labsGathered", "labsFrameRefused",
    // Its switch is on the Browser's Watched pages.
    "labsLookAgain"]),
  [MINI.agent]: new Set([
    "memoryNeverHosts", "memoryMaxSavesPerRun", "memoryEpisodeDays", "memoryKeptDays", "memoryFactDays",
    "memoryFading", "memoryDreamModel", "memoryOnePagerTokens", "memoryDigestWeeklyDays",
  ]),
  [MINI.builder]: new Set(["labsCarry"]),
  [MINI.recipes]: new Set(["labsRecipeFile"]),
};

export const isFoldedKey = (appId: string, key: string): boolean => FOLDED[appId]?.has(key) ?? false;

/** The settings an app's Library form lists: all of them but its lab switches and the rows another page of Settings owns. */
export function libraryFormDefs<T extends Pick<SettingDef, "key">>(appId: string, defs: readonly T[], labs: readonly Lab[] = LABS): T[] {
  return defs.filter((d) => !isAppLabKey(appId, d.key, labs) && !OWNED_ELSEWHERE[appId]?.has(d.key));
}
