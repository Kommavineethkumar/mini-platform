// The bots Voice can talk to and the one it is pinned to, read again each time Voice comes back into sight, so a bot made
// or renamed meanwhile (in Agent, the Portal or Recipes) shows up without reopening Voice.
import { useEffect, useState } from "preact/hooks";
import type { Platform } from "../controller";
import type { BotTarget } from "../core/handoff";

export interface Bots {
  bots: BotTarget[];
  target: string;
  setTarget(id: string): void;
}

/** `shown` adds a wake-up of its own (the shell showing a parked view); it returns its unsubscribe. */
export function useBots(platform: Pick<Platform, "bots" | "target">, shown?: (fn: () => void) => () => void): Bots {
  const [bots, setBots] = useState<BotTarget[]>([]);
  const [target, setTarget] = useState("");
  useEffect(() => {
    let live = true;
    let latest = 0;
    const refresh = () => {
      const mine = ++latest;
      void Promise.all([platform.bots?.().catch(() => []) ?? [], platform.target?.().catch(() => "") ?? ""]).then(([rows, id]) => {
        if (!live || mine !== latest) return; // an older look that answered late
        setBots(rows);
        setTarget(rows.some((b) => b.id === id) ? id : "");
      });
    };
    const onVisible = () => { if (document.visibilityState !== "hidden") refresh(); };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    const offShown = shown?.(refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      offShown?.();
    };
  }, [platform]);
  return { bots, target, setTarget };
}
