// Repeating work that only matters while the window can be seen: a clock for "5 min ago", a presence prune, a periodic
// refresh. A leaf module.

/** The part of `document` the timer needs: absent (no DOM) means always visible. */
export type VisibilityDoc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/**
 * `setInterval(fn, ms)` that stops while the window is hidden. When it is shown again, `fn` runs at once if a period has
 * passed since its last run, and otherwise when that period is up; from there it repeats every `ms` as before. While the
 * window stays visible this is the same as `setInterval`. Returns a stop function.
 */
export function visibleInterval(fn: () => void, ms: number, doc: VisibilityDoc | undefined = typeof document === "undefined" ? undefined : document): () => void {
  let last = Date.now();
  let cancel: (() => void) | null = null;
  const run = () => { last = Date.now(); fn(); };
  const repeat = () => { const t = setInterval(run, ms); cancel = () => clearInterval(t); };
  const sync = () => {
    if (doc?.visibilityState === "hidden") { cancel?.(); cancel = null; return; }
    if (cancel) return;
    const wait = last + ms - Date.now();
    if (wait <= 0) { run(); repeat(); return; }
    const t = setTimeout(() => { run(); repeat(); }, wait);
    cancel = () => clearTimeout(t);
  };
  doc?.addEventListener("visibilitychange", sync);
  sync();
  return () => { cancel?.(); cancel = null; doc?.removeEventListener("visibilitychange", sync); };
}
