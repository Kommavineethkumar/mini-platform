/** Reads that go on behind an older answer that was already given, and how many such answers there were. */
const catchingUp = new Set<Promise<unknown>>();
let olderGiven = 0;
/** An older answer is given now, and `newer` reads the one that takes its place. */
export function gaveOlder(newer: Promise<unknown>): void {
  olderGiven++;
  const done = newer.then(() => { /* held now */ }, () => { /* the older one stays until the next live attempt */ });
  catchingUp.add(done);
  void done.then(() => catchingUp.delete(done));
}
/** How many older answers were given so far: a page that reads this before and after knows whether its own is one. */
export const olderAnswers = (): number => olderGiven;
/** Once the reads that go on behind older answers are done, also when one failed. */
export const caughtUp = async (): Promise<void> => { await Promise.allSettled([...catchingUp]); };
