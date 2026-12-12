// Work that can wait until the window is quiet: background wiring that draws nothing on the first screen. A leaf module.

/** How long to hold off when the browser has no `requestIdleCallback` (WebKit): past the first paint and the first frame's load. */
export const IDLE_FALLBACK_MS = 150;
/** The longest an idle callback may be starved before it runs anyway. */
export const IDLE_TIMEOUT_MS = 2000;

/**
 * Run `fn` once the main thread is idle (or after a short delay where the browser cannot say). Returns a cancel function,
 * so an effect can return it: a component that unmounts first never runs the work.
 */
export function whenIdle(fn: () => void): () => void {
  let done = false;
  const run = () => { if (!done) { done = true; fn(); } };
  const w = globalThis as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => { done = true; w.cancelIdleCallback?.(id); };
  }
  const t = setTimeout(run, IDLE_FALLBACK_MS);
  return () => { done = true; clearTimeout(t); };
}
