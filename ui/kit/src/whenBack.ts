// Something that could not reach Mini (the connection dropped, Mini was restarting) is done by itself once Mini answers again,
// so that a person's words do not wait on the page for one more letter or a press, and go with the page if it closes.
//
// It asks quietly first, with a read that changes nothing. What is on screen stays as it is while Mini is away, and nothing is
// said twice. Only then is the work done.

export const WHEN_BACK_FIRST_MS = 2_000, WHEN_BACK_MOST_MS = 30_000;

/** Whether `error` says Mini was not reached. `timeout` is among them: the work may have been done after all, so it must be safe to do twice. */
export function notReached(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === "network_error" || code === "not_ready" || code === "timeout";
}

/**
 * Calls `done` when `ask` succeeds, and again later as long as it is not stopped (what is done may fail again). `heard` tells of the
 * connection coming back (`mini.onResync`), so the wait between two questions is not sat out. Returns the stop function.
 */
export function whenBack(ask: () => unknown, done: () => void, heard?: (cb: () => void) => (() => void) | undefined): () => void {
  let live = true, asking = false, wait = WHEN_BACK_FIRST_MS;
  let timer: ReturnType<typeof setTimeout>;
  const again = async () => {
    if (!live || asking) return;
    asking = true;
    clearTimeout(timer);
    let back = false;
    try { await ask(); back = true; } catch { /* not yet */ }
    asking = false;
    if (live && back) done();
    if (!live) return;
    timer = setTimeout(again, wait);
    wait = Math.min(wait * 2, WHEN_BACK_MOST_MS);
  };
  timer = setTimeout(again, wait);
  const off = heard?.(() => { wait = WHEN_BACK_FIRST_MS; void again(); });
  return () => { live = false; clearTimeout(timer); off?.(); };
}
