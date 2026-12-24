import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { labOn } from "./labs";

const now = (keys: readonly string[]): boolean[] => {
  try { return keys.map((k) => labOn(mini.settings, k)); } catch { return keys.map(() => false); /* not hosted yet */ }
};

/** Focus's Labs switches, read at the start and followed live. `keys` is a constant list. */
export function useLabs(keys: readonly string[]): boolean[] {
  const [on, setOn] = useState(() => now(keys));
  useEffect(() => {
    try { return mini.on("settings", (s) => setOn(keys.map((k) => labOn(s, k)))); } catch { return undefined; }
  }, []);
  return on;
}
