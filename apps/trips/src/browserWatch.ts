// The Browser's page watcher, as Trips uses it (docs/design/page-watch.md). The Browser opens the pages, reads them and keeps to its own
// limits; Trips only says which page, how often, and until when, and asks what was found. One watch for each page, found by its `ref`.
//
// The watches are quiet: the Browser's own notice would quote the page, and Trips tells of a change in its own words, which name nothing
// (pageStore.ts). The Browser lets an app see only the watches it made, so nothing else of the person's comes this way.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Line, PageChange, PageState } from "./pages";

/** What the Browser is told of a page: nothing about the trip, the people on it or the booking's code. */
export interface Watch { key: string; url: string; /** What it is called where the Browser lists it. */ name: string; /** Minutes. */ every: number; until: number }
export interface Look { state: PageState; checked?: number; changes: PageChange[] }
export interface Watcher {
  /** Starts a watch, or changes the one with this key. `now`: the person waits for it, so a new one is looked at right away. */
  set(w: Watch, now?: boolean): Promise<void>;
  /** Ends one. No news when there is none. */
  drop(key: string): Promise<void>;
  /** What was found, by key: changes after the moment given with it. One that was ended or paused in the Browser, or whose last day there passed, is not in the answer. */
  read(since: ReadonlyMap<string, number>): Promise<ReadonlyMap<string, Look>>;
  /** When the person's quiet hours end, or null outside them. They are set in the Browser, for everything that watches a page. */
  quietUntil(): Promise<number | null>;
}

const CREATE = "browser.watch.create.v1", EDIT = "browser.watch.edit.v1", PAUSE = "browser.watch.pause.v1", REMOVE = "browser.watch.remove.v1", LIST = "browser.watch.list.v1", RESULTS = "browser.watch.results.v1";
/** The Browser's words for the details a booking hangs on, so a new time counts, which it leaves out of "any change". */
export const ASK = "when a time, gate or status changes";
/** Run by the Browser when it found something. */
export const HEARD = "trips.pages.keep.v1";
const DAY = 86_400_000, DAYS_MAX = 366, CHECKS = 40;

interface Held { id: string; url: string; title: string; every: number; status: "on" | "paused" | "done" | "ended"; lastAt?: number; lastOkAt?: number; lastMatch?: { at: number }; problem?: { code: string }; ref?: string }
interface Check { at: number; result: string; added?: string[]; gone?: string[]; quote?: string }

const stateOf = (w: Held): PageState => (w.problem ? (w.problem.code === "sign_in" ? "signin" : "failed") : w.lastOkAt ? "ok" : "waiting");
/** The lines of a check stand beside each other: what is gone and what is there instead. */
const linesOf = ({ added = [], gone = [], quote = "" }: Check): Line[] =>
  added.length || gone.length ? Array.from({ length: Math.max(added.length, gone.length) }, (_, i) => ({ was: gone[i] ?? "", now: added[i] ?? "" })) : quote ? [{ was: "", now: quote }] : [];

/** Null while this Mini's Browser is not here or has no watcher: then no page can be linked. */
export async function watcherOf(ctx: WorkerCtx): Promise<Watcher | null> {
  const there = await ctx.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
  if (!there?.actions?.some((a) => a.id === CREATE)) return null;
  const list = async (ref?: string): Promise<Held[]> => (await ctx.invoke<{ watches: Held[] }>(LIST, ref ? { ref } : {})).watches;
  return {
    async set(w, now = false) {
      const days = Math.min(DAYS_MAX, Math.max(1, Math.ceil((w.until - Date.now()) / DAY))), had = (await list(w.key)).find((x) => x.url === w.url), its = { title: w.name, every: w.every, days };
      if (!had) { await ctx.invoke(CREATE, { url: w.url, ask: ASK, ...its, once: false, tell: "quiet", ref: w.key, call: HEARD, check: now }); return; }
      await ctx.invoke(EDIT, { id: had.id, ...its });
      if (had.status === "paused") await ctx.invoke(PAUSE, { id: had.id, paused: false });
    },
    async drop(key) { for (const w of await list(key)) await ctx.invoke(REMOVE, { id: w.id }); },
    async read(since) {
      const out = new Map<string, Look>();
      for (const w of await list()) {
        const after = w.ref === undefined ? undefined : since.get(w.ref);
        if (w.ref === undefined || after === undefined || w.status !== "on") continue;
        const checks = (w.lastMatch?.at ?? 0) > after ? (await ctx.invoke<{ checks: Check[] }>(RESULTS, { id: w.id, limit: CHECKS })).checks : [];
        const changes = checks.filter((c) => c.result === "match" && c.at > after).map((c) => ({ at: c.at, lines: linesOf(c) }));
        out.set(w.ref, { state: stateOf(w), changes, ...(w.lastAt ? { checked: w.lastAt } : {}) });
      }
      return out;
    },
    // A Browser that knows no quiet hours does not answer with them.
    quietUntil: async () => (await ctx.invoke<{ quietUntil?: number | null }>(LIST, {})).quietUntil ?? null,
  };
}
