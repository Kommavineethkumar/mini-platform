import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** How far from the end still counts as reading the newest line. */
const NEAR_PX = 48;

/**
 * Keeps the newest line of the chat in view, unless the person has scrolled up to read: then the chat stays where it is, and
 * `below` says that something came in under it. Something new in `always` goes to the end either way.
 */
export function useNewestLine(always: readonly unknown[], news: readonly unknown[]) {
  const logRef = useRef<HTMLDivElement>(null);
  const follows = useRef(true);
  const [below, setBelow] = useState(false);
  const toNewest = useCallback(() => {
    follows.current = true;
    setBelow(false);
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, []);
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const read = () => {
      // A narrow window hides the chat behind the app: a hidden log has no place to read.
      if (log.clientHeight === 0) return;
      follows.current = log.scrollHeight - log.scrollTop - log.clientHeight <= NEAR_PX;
      if (follows.current) setBelow(false);
    };
    log.addEventListener("scroll", read);
    // The box under it grew, the window changed, or the chat came back on screen: the end is somewhere else now.
    const sized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => { if (follows.current) log.scrollTop = log.scrollHeight; });
    sized?.observe(log);
    return () => { log.removeEventListener("scroll", read); sized?.disconnect(); };
  }, []);
  // Before paint, and before the chat's list motion measures where its rows stand (Thread.tsx). This one runs first, so what has to be seen settles whether the chat follows before the news is looked at. Something that
  // is over (an answered question, a change that is done) is news, not a reason to move.
  const had = useRef<readonly unknown[]>([]);
  useLayoutEffect(() => {
    if (always.some((v, i) => v && v !== had.current[i])) toNewest();
    had.current = always;
  }, always);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (follows.current || first.current) toNewest();
    else setBelow(true);
    first.current = false;
  }, news);
  return { logRef, below, toNewest };
}
