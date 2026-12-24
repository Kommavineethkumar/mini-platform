// This app's own Labs switches (manifest `settings`, shown in Settings › Labs): off until the person turns one on, and followed
// while the app is open, so a flip shows without a reload.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the shell sent, or nothing before the handshake (the SDK throws then). */
const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };

/** Whether the switch `key` is on: only a real `true` counts. */
export const labSwitchOn = (key: string, settings: Record<string, unknown> | undefined = current()): boolean => settings?.[key] === true;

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
