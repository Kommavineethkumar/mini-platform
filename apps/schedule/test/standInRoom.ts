/** Fills a test's stand-in for a shared calendar with what every real one has: a look at one event by its id, and word
 *  of a change made offline that was refused later. What the test gives itself stays. */
export async function standInRoom<R>(made: R | Promise<R>): Promise<R> {
  const room = await made;
  if (room && typeof room === "object") {
    const has = room as { get?: unknown; subscribe?: unknown };
    has.get ??= () => undefined;
    has.subscribe ??= () => () => {};
  }
  return room;
}
