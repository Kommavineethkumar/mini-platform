// The layouts used last on this device, newest first (LayoutGallery.tsx shows them on top). Only the ids of ours are kept.
import { useEffect, useRef, useState } from "preact/hooks";
import { pushRecent, readRecents } from "./commands";
import { starterById, type StarterId } from "./starters";

export const RECENT_LAYOUTS_KEY = "layouts.recent";
export const RECENT_LAYOUTS = 4;
interface Store { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> }

const known = (ids: readonly string[]): StarterId[] => ids.flatMap((id) => starterById(id)?.id ?? []);

export function useRecentLayouts(kv: Store | undefined): { recent: readonly StarterId[]; used(id: StarterId): void } {
  const [recent, setRecent] = useState<StarterId[]>([]), now = useRef(recent);
  now.current = recent;
  useEffect(() => {
    let here = true;
    // What was used before the list was read stays in front of it.
    kv?.get(RECENT_LAYOUTS_KEY).then((v) => { if (here) setRecent((mine) => known(readRecents([...mine, ...readRecents(v, RECENT_LAYOUTS)], RECENT_LAYOUTS))); }).catch(() => { /* none kept */ });
    return () => { here = false; };
  }, [kv]);
  return {
    recent,
    used: (id) => {
      const next = known(pushRecent(now.current, id, RECENT_LAYOUTS));
      setRecent(next);
      void kv?.set(RECENT_LAYOUTS_KEY, next).catch(() => { /* kept for this visit only */ });
    },
  };
}
