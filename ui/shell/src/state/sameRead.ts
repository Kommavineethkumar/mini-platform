// Several parts of Home ask the Portal for the same thing at the same moment: who is in the place, and the room that holds its first
// steps, hellos and the rest (docs/design/project-starters.md). Those that ask while one is under way, or right after, share it. What this
// window writes and what the Portal says has changed both end the sharing, so nobody is given an answer from before a change.
const under = new Map<string, Promise<unknown>>();
/** Long enough for the cards of one Home to come up, far too short to notice. */
export const shared = { afterMs: 250 };

/** The read of `key` that is under way or just came in, or a new one. The answer is one object for all who asked: do not change it. */
export function sameRead<T>(key: string, read: () => Promise<T>): Promise<T> {
  const now = under.get(key);
  if (now) return now as Promise<T>;
  const mine = read(), gone = () => { if (under.get(key) === mine) under.delete(key); };
  under.set(key, mine);
  mine.then(() => { if (shared.afterMs) setTimeout(gone, shared.afterMs); else gone(); }, gone);
  return mine;
}
/** Something was written: a read from before it is nobody's any more. */
export const readAnew = (): void => under.clear();
