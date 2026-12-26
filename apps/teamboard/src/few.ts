// A few things at a time. In a file of its own, because the worker uses it too and may not pull in what draws a page.

/** Runs `one` over `all`, at most `width` at a time, until `live` says to stop. */
export async function few<T>(all: readonly T[], width: number, live: () => boolean, one: (x: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, all.length) }, async () => { while (live() && next < all.length) await one(all[next++] as T); }));
}
