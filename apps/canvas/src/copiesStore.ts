// The book of what boards became elsewhere (copies.ts), read and written on this device (Labs, `labsOutAndBack`). One write after
// another, each over what is stored then: two panes, or a note and a file kept in the same moment, must not each write the book they
// read before the other. Whoever shows the book is told of every change made here.
import type { Kv } from "@mini/sdk";
import { COPIES_KEY, readCopies, type BoardCopy, type CopiesBook } from "./copies";

const heard = new Set<() => void>();
/** Told after each change to the book in this pane. */
export const onCopies = (cb: () => void): (() => void) => { heard.add(cb); return () => { heard.delete(cb); }; };

export async function copiesIn(kv: Kv | undefined): Promise<BoardCopy[]> { return kv ? readCopies(await kv.get(COPIES_KEY)) : []; }

let writing: Promise<unknown> = Promise.resolve();
/** Changes the book; false when it could not be kept. */
export function changeCopies(kv: Kv | undefined, next: (copies: BoardCopy[]) => CopiesBook): Promise<boolean> {
  if (!kv) return Promise.resolve(false);
  const done = writing.then(async () => { await kv.set(COPIES_KEY, next(readCopies(await kv.get(COPIES_KEY)))); return true; }).catch(() => false);
  writing = done.then(() => { for (const cb of [...heard]) cb(); });
  return done;
}
