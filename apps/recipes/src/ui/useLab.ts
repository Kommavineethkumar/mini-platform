// A Labs switch of this app, followed live: turning it on or off in Settings applies at once, with no reload.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { type RecipesLab, labOn } from "../labs";

const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };

export function useLab(key: RecipesLab): boolean {
  const [on, setOn] = useState(() => labOn(settingsNow(), key));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(labOn(v, key))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [key]);
  return on;
}
