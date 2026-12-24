// The Browser's watcher, as far as Trips uses it.
import type { Look, Watch, Watcher } from "../src/browserWatch";

export function fakeWatcher() {
  const watches = new Map<string, Watch>(), looks = new Map<string, Look>(), dropped: string[] = [];
  let sets = 0;
  const fake = {
    /** The watches that were looked at right away. */
    first: [] as string[],
    watches, dropped, get sets() { return sets; },
    /** Not there, in a Mini without one. */
    here: true,
    /** What the Browser says when it takes no watch. */
    refuses: null as Error | null,
    /** When the person's quiet hours end, or null outside them. */
    quiet: null as number | null,
    /** The Browser looked at a page. */
    looked(key: string, look: Partial<Look>): void { const was = looks.get(key); looks.set(key, { state: "ok", ...was, ...look, changes: [...(was?.changes ?? []), ...(look.changes ?? [])] }); },
    /** The person ended a watch in the Browser. */
    end(key: string): void { watches.delete(key); looks.delete(key); },
    watcher: {
      set: async (w, now) => { if (fake.refuses) throw fake.refuses; sets++; if (now) fake.first.push(w.key); watches.set(w.key, w); if (!looks.has(w.key)) looks.set(w.key, { state: "waiting", changes: [] }); },
      drop: async (key) => { dropped.push(key); fake.end(key); },
      read: async (since) => new Map([...looks].flatMap(([k, l]) => { const after = since.get(k); return after === undefined ? [] : [[k, { ...l, changes: l.changes.filter((c) => c.at > after) }] as const]; })),
      quietUntil: async (): Promise<number | null> => fake.quiet,
    } satisfies Watcher as Watcher,
  };
  return fake;
}
