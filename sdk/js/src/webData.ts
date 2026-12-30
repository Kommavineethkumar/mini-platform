// Rows from a website, without its page being open (`web.data`, docs/CONTRACT.md § 3.19, developer/website-data.md). The host fetches,
// checks and keeps them; a view asks for them, or watches them while it is on screen.
import type { MiniEvent } from "@mini/types";
import type { CapCaller } from "./caps";
import { againIn, unanswered } from "./watchAgain";

export type WebDataKind = "text" | "number" | "money" | "percent" | "date" | "link" | "flag";
export interface WebDataField { id: string; name: string; kind: WebDataKind; /** The money it is in, such as INR. */ unit?: string }
/** Numbers, money and per cents are numbers; a day is `YYYY-MM-DD` and a time has its offset; nothing is null. */
export type WebDataRow = Record<string, string | number | boolean | null>;
/** The id of data the person saved in the Browser, or the data's own description, which an app can carry to other people's Mini. */
export type WebDataSource = string | Record<string, unknown>;
export interface WebDataAnswer {
  id: string; name: string; site: string; /** The page a person opens to see it. */ page: string;
  fields: WebDataField[]; rows: WebDataRow[]; /** It is one thing, not a list: `rows` has one. */ one?: true;
  input: Record<string, string>;
  /** When the site said so, and since when it has said the same (ms). */
  at: number; changedAt: number;
  /** The site has more rows than Mini takes. */ more?: true;
  /** Minutes until it counts as old, and the least the site is left alone between two reads. */ every: number; least: number;
  /** The rows are older than they should be: why, in words for a person, and since when. Show it beside them. */
  stale?: { code: string; says: string; since: number };
  /** With `kept: "first"`: newer rows are on their way, and `watch` hears of them. */ renewing?: boolean;
}
export interface WebDataWants {
  /** A value for each of the source's inputs. */ input?: Record<string, string | number>;
  /** Minutes the rows may be old. */ maxAge?: number;
}
export interface WebDataListed { id: string; name: string; site: string; page: string; fields: WebDataField[]; inputs: { id: string; name: string; example: string; choices?: string[] }[]; one?: true; every: number; least: number; /** This app may read it. */ allowed: boolean }

export interface WebData {
  /** What this app may read. */
  list(): Promise<WebDataListed[]>;
  /** The rows. The person is asked once for each source. `kept: "first"` answers at once with what is there, however old. */
  read(source: WebDataSource, opts?: WebDataWants & { fresh?: boolean; kept?: "first" }): Promise<WebDataAnswer>;
  /** The data's own description, which an app can carry with it so that it works on another person's Mini. It holds no rows. */
  describe(source: string): Promise<Record<string, unknown>>;
  /**
   * The rows now, and again each time the site says something else, for as long as the view is on screen. One read serves every app
   * that watches the same. Answers the function that ends it. `onProblem` hears why there are no rows, in words for a person.
   */
  watch(source: WebDataSource, onRows: (answer: WebDataAnswer) => void, opts?: WebDataWants & { onProblem?: (says: string) => void }): () => void;
}
interface Told { watchId?: string; source?: string; changed?: boolean; ended?: boolean; problem?: string; stale?: boolean }
export type AppEventSource = (type: "app.event", cb: (e: MiniEvent) => void) => () => void;

const wordsOf = (e: unknown): string => (e instanceof Error && e.message ? e.message : "The data could not be read.");

export function makeWebData(c: CapCaller, events: AppEventSource, seen: { hidden(): boolean; onChange(cb: () => void): () => void } = page()): WebData {
  const read: WebData["read"] = (source, opts = {}) => c.cap<WebDataAnswer>("web.data", "read", { source, ...opts });
  return {
    async list() { return (await c.cap<{ sources?: WebDataListed[] }>("web.data", "list", {})).sources ?? []; },
    read,
    async describe(source) { return (await c.cap<{ recipe: Record<string, unknown> }>("web.data", "describe", { source })).recipe; },
    watch(source, onRows, { onProblem, ...wants } = {}) {
      let id: string | null = null, over = false, timer: ReturnType<typeof setTimeout> | undefined, starting = false, last = 0, tries = 0;
      const show = (a: WebDataAnswer) => { last = a.at; if (!over) onRows(a); };
      const off = events("app.event", (e) => {
        const d = (e.name === "web.data" ? e.data : null) as Told | null;
        if (!d || id === null || d.watchId !== id || over) return;
        if (d.ended) { id = null; onProblem?.("You took back this app’s access to the data."); return; }
        if (d.problem) onProblem?.(d.problem);
        // Read again also when only its age is new: "a minute ago" is news to whoever shows it.
        else read(source, { ...wants, kept: "first" }).then((a) => { if (d.changed || a.at !== last || a.stale) show(a); }, () => {});
      });
      const renew = (lease: number) => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          // Nobody looks: the watch is let go, and begins anew when the view shows again.
          if (over || id === null) return;
          if (seen.hidden()) { id = null; return; }
          try { renew((await c.cap<{ leaseMs: number }>("web.data", "watch", { watchId: id })).leaseMs); } catch { id = null; void start(); }
        }, lease / 2);
      };
      const start = async () => {
        if (over || id !== null || starting || seen.hidden()) return;
        starting = true;
        try {
          const w = await c.cap<{ watchId: string; leaseMs: number; data?: WebDataAnswer; problem?: { says: string } }>("web.data", "watch", { source, ...wants });
          if (over) { void c.cap("web.data", "unwatch", { watchId: w.watchId }).catch(() => {}); return; }
          id = w.watchId;
          tries = 0;
          renew(w.leaseMs);
          if (w.data) show(w.data); else if (w.problem) onProblem?.(w.problem.says);
        } catch (e) {
          if (over) return;
          if (!tries) onProblem?.(wordsOf(e));
          if (!unanswered(e)) return;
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
        if (id !== null) void c.cap("web.data", "unwatch", { watchId: id }).catch(() => {});
      };
    },
  };
}
/** Whether the view is on screen, as its document says. */
function page(): { hidden(): boolean; onChange(cb: () => void): () => void } {
  const doc = typeof document === "undefined" ? null : document;
  return { hidden: () => doc?.visibilityState === "hidden", onChange: (cb) => { doc?.addEventListener("visibilitychange", cb); return () => doc?.removeEventListener("visibilitychange", cb); } };
}
