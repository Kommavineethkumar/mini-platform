// The bots Voice can talk to and the one it is pinned to, read again each time Voice comes back into sight, so a bot made
// or renamed meanwhile (in Agent, the Portal or Recipes) shows up without reopening Voice.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Platform } from "../controller";
import type { BotTarget } from "../core/handoff";

export interface Bots {
  bots: BotTarget[];
  /** The bots' own pictures by bot id; they arrive after the list, which is drawn from its seeds meanwhile. */
  pictures: Record<string, string>;
  target: string;
  setTarget(id: string): void;
}

const REFRESH_COOLDOWN_MS = 300;

/** `shown` adds a wake-up of its own (the shell showing a parked view); it returns its unsubscribe. */
export function useBots(platform: Pick<Platform, "bots" | "target" | "botPictures">, shown?: (fn: () => void) => () => void): Bots {
  const [bots, setBots] = useState<BotTarget[]>([]);
  const [target, setTarget] = useState("");
  const [pictures, setPictures] = useState<Record<string, string>>({});
  const picturesRef = useRef<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    let latest = 0;
    let lastAt = -Infinity;
    const refresh = (force = false) => {
      const now = Date.now();
      if (!force && now - lastAt < REFRESH_COOLDOWN_MS) return;
      lastAt = now;
      const mine = ++latest;
      void Promise.all([platform.bots?.().catch(() => []) ?? [], platform.target?.().catch(() => "") ?? ""]).then(([rows, id]) => {
        if (!live || mine !== latest) return; // an older look that answered late
        setBots(rows);
        setTarget(rows.some((b) => b.id === id) ? id : "");
        // Pictures come after the list is shown; what was read stays unless the bot is gone or lost its picture.
        void (platform.botPictures?.(rows, picturesRef.current) ?? Promise.resolve(picturesRef.current)).catch(() => picturesRef.current).then((read) => {
          if (!live || mine !== latest) return;
          picturesRef.current = read;
          setPictures(read);
        });
      });
    };
    const onWake = () => refresh(false);
    const onVisible = () => { if (document.visibilityState !== "hidden") refresh(false); };
    refresh(true);
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onVisible);
    const offShown = shown?.(onWake);
    return () => {
      live = false;
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onVisible);
      offShown?.();
    };
  }, [platform]);
  return { bots, target, setTarget, pictures };
}
