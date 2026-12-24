// The Browser's page watcher, as Trips uses it (docs/design/page-watch.md). The Browser opens the pages, reads them and keeps to its own
// limits; Trips only says which page, how often, and until when. One watch for each page, found by its `ref`.
//
// The watches are quiet: the Browser's own notice would quote the page, and Trips tells of a change in its own words, which name nothing
// (pageStore.ts). What a page says comes with the event that the Browser hands over when something changed. Trips never reads the Browser's
// list of watched pages or their results: those are the person's private content, and Mini would ask them each time.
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
  /**
   * How the watches stand, by key, with what changed after the moment given with it. One that was ended or paused in the Browser, or whose
   * last day there passed, is not in the answer. `event`: what the Browser hands over just now. A change it could not hand over has no lines.
   */
  read(since: ReadonlyMap<string, number>, event?: Found): Promise<ReadonlyMap<string, Look>>;
  /** When the person's quiet hours end, or null outside them. They are set in the Browser, for everything that watches a page. */
  quietUntil(): Promise<number | null>;
}

const CREATE = "browser.watch.create.v1", EDIT = "browser.watch.edit.v1", PAUSE = "browser.watch.pause.v1", REMOVE = "browser.watch.remove.v1", STATE = "browser.watch.state.v1", PLAN = "browser.watch.plan.v1";
/** The Browser's words for the details a booking hangs on, so a new time counts, which it leaves out of "any change". */
export const ASK = "when a time, gate or status changes";
/** Run by the Browser when it found something. */
export const HEARD = "trips.pages.keep.v1";
const DAY = 86_400_000, DAYS_MAX = 366, TITLE_MAX = 120;
/** The Browser hands a change over as soon as it has kept it. After this long it is not coming any more. */
const HAND_OVER = 2 * 60_000;

interface Held { id: string; status: "on" | "paused" | "done" | "ended"; lastAt?: number; lastOkAt?: number; matchedAt?: number; problem?: string; ref?: string }
/** A change on one page, as the Browser handed it over. */
export interface Found { key: string; url: string; change: PageChange }

const stateOf = (w: Held): PageState => (w.problem ? (w.problem === "sign_in" ? "signin" : "failed") : w.lastOkAt ? "ok" : "waiting");
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : "")) : []);
/** The lines of a change stand beside each other: what is gone and what is there instead. */
const linesOf = (added: string[], gone: string[], quote: string): Line[] =>
  added.length || gone.length ? Array.from({ length: Math.max(added.length, gone.length) }, (_, i) => ({ was: gone[i] ?? "", now: added[i] ?? "" })) : quote ? [{ was: "", now: quote }] : [];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
/** Reads the event of a run that the Browser started. Undefined when it is none. */
export function foundIn(event: unknown): Found | undefined {
  if (!isObj(event) || event.kind !== "match" || typeof event.at !== "number" || !Number.isFinite(event.at) || !isObj(event.watch)) return undefined;
  const { ref, url } = event.watch;
  return typeof ref === "string" && typeof url === "string" ? { key: ref, url, change: { at: event.at, lines: linesOf(texts(event.added), texts(event.gone), typeof event.quote === "string" ? event.quote : "") } } : undefined;
}

/** Null while this Mini's Browser is not here or has no watcher: then no page can be linked. */
export async function watcherOf(ctx: WorkerCtx): Promise<Watcher | null> {
  const there = await ctx.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {}).catch(() => null);
  if (!there?.actions?.some((a) => a.id === CREATE)) return null;
  const list = async (ref?: string): Promise<Held[]> => (await ctx.invoke<{ watches: Held[] }>(STATE, ref ? { ref } : {})).watches;
  return {
    async set(w, now = false) {
      const days = Math.min(DAYS_MAX, Math.max(1, Math.ceil((w.until - Date.now()) / DAY))), [had] = await list(w.key), its = { title: w.name.slice(0, TITLE_MAX), every: `${w.every}m`, days };
      if (!had) { await ctx.invoke(CREATE, { url: w.url, ask: ASK, ...its, once: false, tell: "quiet", ref: w.key, call: HEARD, check: now }); return; }
      await ctx.invoke(EDIT, { id: had.id, url: w.url, ...its });
      if (had.status === "paused") await ctx.invoke(PAUSE, { id: had.id, paused: false });
    },
    async drop(key) { for (const w of await list(key)) await ctx.invoke(REMOVE, { id: w.id }); },
    async read(since, event) {
      const out = new Map<string, Look>();
      for (const w of await list()) {
        const after = w.ref === undefined ? undefined : since.get(w.ref);
        if (w.ref === undefined || after === undefined || w.status !== "on") continue;
        const { matchedAt: at = 0 } = w, late = at > after && Date.now() - at > HAND_OVER;
        const changes: PageChange[] = event?.key === w.ref ? [event.change] : late ? [{ at, lines: [] }] : [];
        out.set(w.ref, { state: stateOf(w), changes, ...(w.lastAt ? { checked: w.lastAt } : {}) });
      }
      return out;
    },
    quietUntil: async () => (await ctx.invoke<{ quietUntil?: number | null }>(PLAN, { ask: ASK })).quietUntil ?? null,
  };
}
