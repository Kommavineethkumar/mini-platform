// The Browser's watcher, as far as Trips uses it.
import type { Look, Watch, Watcher } from "../src/browserWatch";

export function fakeWatcher() {
  const watches = new Map<string, Watch>(), looks = new Map<string, Look>(), dropped: string[] = [];
  let sets = 0;
  const fake = {
    watches, dropped, get sets() { return sets; },
    /** Not there, in a Mini without one. */
    here: true,
    /** What the Browser says when it takes no watch. */
    refuses: null as Error | null,
    /** The Browser looked at a page. */
    looked(key: string, look: Partial<Look>): void { const was = looks.get(key); looks.set(key, { state: "ok", ...was, ...look, changes: [...(was?.changes ?? []), ...(look.changes ?? [])] }); },
    /** The person ended a watch in the Browser. */
    end(key: string): void { watches.delete(key); looks.delete(key); },
    watcher: {
      set: async (w) => { if (fake.refuses) throw fake.refuses; sets++; watches.set(w.key, w); if (!looks.has(w.key)) looks.set(w.key, { state: "waiting", changes: [] }); },
      drop: async (key) => { dropped.push(key); fake.end(key); },
      read: async (keys) => new Map([...looks].filter(([k]) => keys.includes(k))),
    } satisfies Watcher as Watcher,
  };
  return fake;
}
