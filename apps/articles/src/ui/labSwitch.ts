// This app's own Labs switches (manifest `settings`, shown in Settings › Labs): off until the person turns one on, and followed while the
// app is open, so a flip shows without a reload.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";

/** What the shell sent, or nothing before the handshake (the SDK throws then). */
const current = (): Record<string, unknown> | undefined => { try { return mini.settings; } catch { return undefined; } };
const on = (key: string, settings = current()): boolean => settings?.[key] === true;

export function useLabSwitch(key: string): boolean {
  const [is, setIs] = useState(() => on(key));
  useEffect(() => {
    const off = mini.on("settings", (settings) => setIs(on(key, settings as Record<string, unknown>)));
    setIs(on(key)); // a flip between the first draw and now
    return off;
  }, [key]);
  return is;
}
