/** Coalesce invalidations while a tab reconciliation is in flight. */
export function liveTabs(run: () => Promise<void>, deadlines: () => (number | null | undefined)[]) {
  let pending = false, running = false, stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule(retry = false) {
    if (timer) clearTimeout(timer);
    const next = deadlines().filter((n): n is number => typeof n === "number" && n > 0).sort((a, b) => a - b)[0];
    if (!stopped && next !== undefined) timer = setTimeout(invalidate, Math.min(2_147_483_647, retry && next <= Date.now() ? 60_000 : Math.max(0, next - Date.now())));
  }
  function invalidate() {
    if (stopped) return;
    pending = true;
    if (running) return;
    running = true;
    queueMicrotask(async () => {
      while (pending && !stopped) {
        pending = false;
        try { await run(); } catch { /* fallback or another event will retry */ }
      }
      running = false;
      if (!stopped) schedule(true);
    });
  }
  return { invalidate, schedule, stop() { stopped = true; if (timer) clearTimeout(timer); } };
}
