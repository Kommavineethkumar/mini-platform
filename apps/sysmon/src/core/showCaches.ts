// "Free up 380 MB" on the System use widget: Diagnostics opens on its Disk card with the question about clearing the caches already
// asked. View params only; nothing is cleared until the person answers there.
export const SHOW_CACHES = { show: "caches" } as const;

/** A fresh object for each hand-off that asks for it (so asking again asks again), or null. */
export const cachesAskFrom = (params: unknown): object | null =>
  ((params as { show?: unknown } | null | undefined)?.show === SHOW_CACHES.show ? {} : null);
