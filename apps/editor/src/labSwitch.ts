// App-level binding of `@mini/kit`'s shared settings-backed lab switch helper.
import { labSwitchOn as kitLabSwitchOn, useSettingsLabSwitch } from "@mini/kit";
import { mini } from "@mini/sdk";

const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };
export const labSwitchOn = (key: string, settings: Record<string, unknown> | undefined = current()): boolean => kitLabSwitchOn(key, settings);
export const useLabSwitch = (key: string): boolean => useSettingsLabSwitch(mini, key);
