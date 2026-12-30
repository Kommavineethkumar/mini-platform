// Data another app shares, live (`shared.data`, docs/CONTRACT.md § 3.21, developer/shared-data.md). The person says yes once for each
// app and set. The host checks every row against the fields the offering app declared, and tells a watcher when the rows change.
//
//   const BILLS = sharedSet({ app: "dev.mini.bills", set: "upcoming", fields: { name: "text", date: "date", amount: "number" } });
//   const stop = mini.sharedData.watch(BILLS, (d) => show(d.rows), { onProblem: (says) => tell(says) });   // rows[0].amount: number | null
import type { MiniEvent, SharedFieldKind, SharedRecordDef } from "@mini/types";
import type { CapCaller } from "./caps";
import { againIn, unanswered } from "./watchAgain";

export type { SharedFieldKind } from "@mini/types";
interface Values { text: string; number: number; date: string; time: number; flag: boolean }
export type SharedFields = Record<string, SharedFieldKind>;
/** A value the offering app left out, or that is not of its kind, is null. */
export type SharedRow<F extends SharedFields> = { [K in keyof F]: Values[F[K]] | null } & { /** The record's own id, in a set that says what its rows are. */ _id?: string | null; /** The ids of records that were joined into this one. */ _was?: string[] };
export interface SharedSet<F extends SharedFields = SharedFields> { app: string; set: string; /** The fields this app uses, with their kinds. */ fields: F }
/** Names a set and the fields used of it, so that its rows have types. */
export const sharedSet = <const F extends SharedFields>(s: SharedSet<F>): SharedSet<F> => s;

export interface SharedDataAnswer<F extends SharedFields = SharedFields> {
  app: string; appName: string; set: string; title: string; rows: SharedRow<F>[];
  /** When it was read, and since when it has been the same (ms). */ at: number; changedAt: number;
}
export interface SharedDataListed { app: string; appName: string; set: string; title: string; description: string; fields: { id: string; name: string; kind: SharedFieldKind; /** It holds a record of another app of this kind: `<app>/<set>/<id>`. */ ref?: string }[]; /** What its rows are, when the app says. */ record?: SharedRecordDef; /** This app may read it. */ allowed: boolean }
/** `stopped`: the person took it back. `said_no`: they said no just now. `not_offered`: the app is not here or does not share it. */
export type SharedProblem = "stopped" | "said_no" | "not_offered" | "failed";

export interface SharedDataReader {
  /** What this app may read. */
  list(): Promise<SharedDataListed[]>;
  /** Which of the person's apps keep records of the `kinds` this app's `shared.data` names, also those it may not read yet. Asks nothing. */
  find(): Promise<SharedDataListed[]>;
  /** The rows now. The first time, the person is asked, so call it from a press. */
  read<F extends SharedFields>(set: SharedSet<F>): Promise<SharedDataAnswer<F>>;
  /**
   * The rows now and each time they change, while the view is on screen. Answers the function that ends it. `onProblem` hears why there
   * are none, in words for a person; after `stopped`, take the rows off the screen.
   */
  watch<F extends SharedFields>(set: SharedSet<F>, onRows: (answer: SharedDataAnswer<F>) => void, opts?: { onProblem?: (says: string, why: SharedProblem) => void }): () => void;
}

interface Raw { app: string; appName: string; set: string; title: string; fields: { id: string; kind: SharedFieldKind }[]; rows: Record<string, unknown>[]; at: number; changedAt: number }
interface Told { watchId?: string; changed?: boolean; ended?: boolean }
interface Seen { hidden(): boolean; onChange(cb: () => void): () => void }
const CAP = "shared.data";

/** The rows with only the fields asked for. A field the set does not have any more, or has as another kind, is said and not guessed. */
function typed<F extends SharedFields>(set: SharedSet<F>, a: Raw): SharedDataAnswer<F> {
  const have = new Map(a.fields.map((f) => [f.id, f.kind])), ids = Object.keys(set.fields);
  const off = ids.find((id) => have.get(id) !== set.fields[id]);
  if (off) throw Object.assign(new Error(`${a.appName} does not share “${off}” the way this app reads it. Updating both apps may help.`), { code: "invalid_input", detail: { reason: "fields" } });
  return { app: a.app, appName: a.appName, set: a.set, title: a.title, at: a.at, changedAt: a.changedAt, rows: a.rows.map((r) => ({ ...("_id" in r ? { _id: r._id } : {}), ...("_was" in r ? { _was: r._was } : {}), ...Object.fromEntries(ids.map((id) => [id, r[id] ?? null])) }) as SharedRow<F>) };
}
const why = (e: unknown): SharedProblem => {
  const reason = (e as { detail?: { reason?: unknown } } | null)?.detail?.reason, code = (e as { code?: unknown } | null)?.code;
  return ["not_offered", "app_missing", "app_off", "kind_gone", "changed"].includes(String(reason)) ? "not_offered" : reason === "said_no" || reason === "not_let" || reason === "not_allowed_yet" || code === "request_denied" ? "said_no" : "failed";
};
const words = (e: unknown): string => (e instanceof Error && e.message ? e.message : "The data could not be read.");

export function makeSharedData(c: CapCaller, events: (type: "app.event", cb: (e: MiniEvent) => void) => () => void, seen: Seen = page()): SharedDataReader {
  const read: SharedDataReader["read"] = async (set) => typed(set, await c.cap<Raw>(CAP, "read", { app: set.app, set: set.set }));
  return {
    async list() { return (await c.cap<{ sets?: SharedDataListed[] }>(CAP, "list", {})).sets ?? []; },
    async find() { return (await c.cap<{ sets?: SharedDataListed[] }>(CAP, "find", {})).sets ?? []; },
    read,
    watch(set, onRows, { onProblem } = {}) {
      let id: string | null = null, over = false, done = false, starting = false, turn = 0, tries = 0, timer: ReturnType<typeof setTimeout> | undefined;
      const problem = (says: string, w: SharedProblem) => { if (!over) onProblem?.(says, w); };
      const again = async () => {
        // The latest read wins: two changes close together must not leave the older rows on screen.
        const mine = ++turn;
        try { const a = await read(set); if (!over && !done && mine === turn) onRows(a); } catch (e) { if (mine === turn && !done) problem(words(e), why(e)); }
      };
      const off = events("app.event", (e) => {
        const d = (e.name === CAP ? e.data : null) as Told | null;
        if (!d || over || id === null || d.watchId !== id) return;
        if (d.ended) { id = null; done = true; clearTimeout(timer); problem("This is not shared with this app any more.", "stopped"); return; }
        void again();
      });
      const renew = (lease: number) => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          if (over || id === null) return;
          // Nobody looks: the watch is let go, and begins anew when the view shows again.
          if (seen.hidden()) { id = null; return; }
          try { renew((await c.cap<{ leaseMs: number }>(CAP, "watch", { watchId: id })).leaseMs); } catch { if (!over && !done) { id = null; void start(); } }
        }, lease / 2);
      };
      const start = async () => {
        if (over || done || id !== null || starting || seen.hidden()) return;
        starting = true;
        const mine = ++turn;
        try {
          const w = await c.cap<{ watchId: string; leaseMs: number; data?: Raw; problem?: { says: string } }>(CAP, "watch", { app: set.app, set: set.set });
          if (over) { void c.cap(CAP, "unwatch", { watchId: w.watchId }).catch(() => {}); return; }
          id = w.watchId;
          tries = 0;
          renew(w.leaseMs);
          if (mine !== turn) return;
          if (w.data) onRows(typed(set, w.data)); else if (w.problem) problem(w.problem.says, "failed");
        } catch (e) {
          if (!tries) problem(words(e), why(e));
          if (over || done || !unanswered(e)) return;
          clearTimeout(timer);
          timer = setTimeout(() => void start(), againIn(tries++));
        } finally { starting = false; }
      };
      const stopSeeing = seen.onChange(() => { if (!seen.hidden()) void start(); });
      void start();
      return () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        off();
        stopSeeing();
        if (id !== null) void c.cap(CAP, "unwatch", { watchId: id }).catch(() => {});
      };
    },
  };
}
function page(): Seen {
  const doc = typeof document === "undefined" ? null : document;
  return { hidden: () => doc?.visibilityState === "hidden", onChange: (cb) => { doc?.addEventListener("visibilitychange", cb); return () => doc?.removeEventListener("visibilitychange", cb); } };
}
