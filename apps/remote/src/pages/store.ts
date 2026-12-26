// Where a person's pages are kept: the app's own storage in Mini, which Remote's worker reads for a paired phone.
import { PAGES_KEY, pagesToStore, readPages, type Change, type PagesDoc } from "./model";

export interface PagesStore {
  load(): Promise<PagesDoc>;
  /** Makes a change on top of what is stored now, and answers what is stored then. Rejects, with nothing changed, when it cannot. */
  change(fn: Change): Promise<PagesDoc>;
}

type Kv = { kv: { get<T = unknown>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> } };

export function pagesStore(mini: Kv): PagesStore {
  // One change after another: two quick ones both stay.
  let turn: Promise<unknown> = Promise.resolve();
  return {
    async load() { return readPages(await mini.kv.get(PAGES_KEY)); },
    change(fn) {
      const run = turn.then(async () => {
        const raw = await mini.kv.get(PAGES_KEY), next = fn(readPages(raw));
        await mini.kv.set(PAGES_KEY, pagesToStore(raw, next));
        return next;
      });
      turn = run.catch(() => {});
      return run;
    },
  };
}

