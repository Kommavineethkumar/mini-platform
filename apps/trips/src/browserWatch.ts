// The Browser's page watcher, as Trips uses it. The Browser opens the pages, reads them and keeps to its own limits; Trips only says which
// page, how often, and until when, and asks what was found.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { PageChange, PageState } from "./pages";

/** What the Browser is told of a page: nothing about the trip, the people on it or the booking's code. */
export interface Watch { key: string; url: string; /** What it is called where the Browser lists it. */ name: string; /** Minutes. */ every: number; until: number }
export interface Look { state: PageState; checked?: number; changes: PageChange[] }
export interface Watcher {
  /** Starts a watch, or changes the one with this key. */
  set(w: Watch): Promise<void>;
  /** Ends one. No news when there is none. */
  drop(key: string): Promise<void>;
  /** What was found, by key. One that the person ended in the Browser is not in the answer. */
  read(keys: readonly string[]): Promise<ReadonlyMap<string, Look>>;
}

/** Null while this Mini's Browser has no watcher: then no page can be linked. */
export const watcherOf = (_ctx: WorkerCtx): Watcher | null => null;
