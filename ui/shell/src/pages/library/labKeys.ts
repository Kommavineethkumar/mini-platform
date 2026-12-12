// An app's settings form in the Library leaves out the keys that are labs: each of those already has its switch in
// Settings › Labs (state/labs.ts), so a lab is shown once. Only the form's rows are filtered; saving still sends every
// setting, so a lab's value is never dropped by a save from the Library.
import type { SettingDef } from "@mini/types";
import { LABS, type Lab } from "../../state/labs";

/** True when `key` in `appId`'s settings is the switch of a lab registered in state/labs.ts. */
export function isAppLabKey(appId: string, key: string, labs: readonly Lab[] = LABS): boolean {
  return labs.some((l) => l.switch.kind === "app" && l.switch.app === appId && l.switch.key === key);
}

/** The settings an app's Library form lists: all of them but its lab switches. */
export function libraryFormDefs<T extends Pick<SettingDef, "key">>(appId: string, defs: readonly T[], labs: readonly Lab[] = LABS): T[] {
  return defs.filter((d) => !isAppLabKey(appId, d.key, labs));
}
