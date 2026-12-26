// Settings-backed lab switches for Files; delegates subscription and state to @mini/kit/src/labSwitch.
import { labSwitchOn as isLabOn, useSettingsLabSwitch } from "@mini/kit/src/labSwitch";
import { mini } from "@mini/sdk";

const current = (): Record<string, unknown> | undefined => {
  try {
    return mini.settings;
  } catch {
    return undefined;
  }
};

/** Switches that came out of Labs and are on for everyone: only the person's own `false` turns one off, so whoever had it off keeps it off. */
const ON_FOR_ALL: ReadonlySet<string> = new Set(["labsTidy"]);

/** Whether the switch `key` is on: only a real `true` counts, but for the ones that came out of Labs. */
export const labSwitchOn = (key: string, settings: Record<string, unknown> | undefined = current()): boolean =>
  isLabOn(key, settings, ON_FOR_ALL.has(key));

/** The switch `key`, followed. It is read again as it subscribes, so a flip between the first render and the first effect is not missed. */
export const useLabSwitch = (key: string): boolean => useSettingsLabSwitch(mini, key, ON_FOR_ALL.has(key));
