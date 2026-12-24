// Hand-off between surfaces: the Spotter (or anything else) asks a surface to show something; the surface reads the request
// when it mounts, or at once when it is already on screen.
import { useEffect, useRef } from "preact/hooks";

export type NavRequest =
  | { surface: "notebook"; pageId: string; /** Make an empty page with this id. */ fresh?: boolean; /** A teammate's link asked for it: say so when it is not there. */ linked?: boolean }
  | { surface: "examples"; name: string }
  | { surface: "tools"; /** A view of the person's own, or the key of a shared one. */ toolId: string }
  | { surface: "code"; path: string; line?: number }
  | { surface: "play" };

type Surface = NavRequest["surface"];
const pending = new Map<Surface, NavRequest>();
const listeners = new Map<Surface, Set<() => void>>();

export function requestNav(req: NavRequest): void {
  pending.set(req.surface, req);
  for (const cb of listeners.get(req.surface) ?? []) cb();
}

function take<S extends Surface>(surface: S): Extract<NavRequest, { surface: S }> | undefined {
  const req = pending.get(surface);
  pending.delete(surface);
  return req as Extract<NavRequest, { surface: S }> | undefined;
}

/** Calls `handler` with the pending request for `surface` on mount and with every later one. */
export function useNav<S extends Surface>(surface: S, handler: (req: Extract<NavRequest, { surface: S }>) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const run = () => { const req = take(surface); if (req) latest.current(req); };
    const set = listeners.get(surface) ?? new Set();
    listeners.set(surface, set);
    set.add(run);
    run();
    return () => { set.delete(run); };
  }, [surface]);
}
