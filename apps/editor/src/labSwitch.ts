// This app's own Labs switches (manifest `settings`, shown in Settings › Labs): off until the person turns one on, and followed
// while the app is open, so a flip shows without a reload.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the shell sent, or nothing before the handshake (the SDK throws then). */
const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };

/** Whether the switch `key` is on: only a real `true` counts. */
export const labSwitchOn = (key: string, settings: Record<string, unknown> | undefined = current()): boolean => settings?.[key] === true;

/** `key`'s own value when the person set it, else what the switch it comes with (`from`) gives it: the shell reads it the same way (`comesWith` in labs.ts). */
const labValue = (key: string, from: string | undefined, settings: Record<string, unknown> | undefined): boolean =>
  (from && typeof settings?.[key] !== "boolean" ? labSwitchOn(from, settings) : labSwitchOn(key, settings));

/** The switch `key`, followed. It is read again as it subscribes, so a flip between the first render and the first effect is not missed. */
export function useLabSwitch(key: string, from?: string): boolean {
  const [on, setOn] = useState(() => labValue(key, from, current()));
  useEffect(() => {
    const off = mini.on("settings", (settings) => setOn(labValue(key, from, settings as Record<string, unknown>)));
    setOn(labValue(key, from, current()));
    return off;
  }, [key, from]);
  return on;
}
