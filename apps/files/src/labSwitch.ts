// This app's own Labs switches (manifest `settings`, shown in Settings › Labs): off until the person turns one on, and followed
// while the app is open, so a flip shows without a reload.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the shell sent, or nothing before the handshake (the SDK throws then). */
const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };

/** Switches that came out of Labs and are on for everyone: only the person's own `false` turns one off, so whoever had it off keeps it off. */
const ON_FOR_ALL: ReadonlySet<string> = new Set(["labsTidy"]);

/** Whether the switch `key` is on: only a real `true` counts, but for the ones that came out of Labs. */
export const labSwitchOn = (key: string, settings: Record<string, unknown> | undefined = current()): boolean => ON_FOR_ALL.has(key) ? settings?.[key] !== false : settings?.[key] === true;

/** The switch `key`, followed. It is read again as it subscribes, so a flip between the first render and the first effect is not missed. */
export function useLabSwitch(key: string): boolean {
  const [on, setOn] = useState(() => labSwitchOn(key));
  useEffect(() => {
    const off = mini.on("settings", (settings) => setOn(labSwitchOn(key, settings as Record<string, unknown>)));
    setOn(labSwitchOn(key));
    return off;
  }, [key]);
  return on;
}
