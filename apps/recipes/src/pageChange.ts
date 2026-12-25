// A page the person watches in the Browser changed (`browser.page.changed`), as what starts a routine: which pages count, what
// of the message is kept, and what stops it from going round (docs/design/recipes-page-change.md). What the page said is pageWords.ts. The Browser looks at the
// pages and decides what is a change; nothing here opens or reads one. Pure.
import type { RunRecord } from "./core";
import { type PageWords, plainWords, readPageWords } from "./pageWords";
import { shown } from "./when";

/** One of the pages the person watches, as a routine keeps it: the Browser's id for the watch, and its name for the sentence. */
export interface WatchRef { id: string; title: string }
/** Who set the watch up (the Browser's `WatchOwner`). Only the person's own count for a routine that takes any page they watch. */
export type SetBy = "you" | "agent" | "app" | "other";
export interface PageChange { watchId: string; title: string; url: string; setBy: SetBy }

const ID = /^[a-zA-Z0-9][\w.:-]{0,79}$/;
const URL_MAX = 2000;
const SETTERS: ReadonlySet<string> = new Set<SetBy>(["you", "agent", "app"]);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A web address as it can be opened again, or "" : no other kind, none that carries a sign-in, and never half of one. */
function webAddress(v: unknown): string {
  if (typeof v !== "string" || v.length > URL_MAX) return "";
  try {
    const u = new URL(v.trim());
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && u.href.length <= URL_MAX ? u.href : "";
  } catch { return ""; }
}

/** Whoever it does not say is not the person. */
const setterOf = (v: unknown): SetBy => (typeof v === "string" && SETTERS.has(v) ? (v as SetBy) : "other");

/**
 * What is kept of the Browser's message for every routine: which watch, its name, its address and who set it up. What the page said
 * goes only to a routine it is ticked for (`wordsFor` in pageWords.ts), and anything else is dropped, whatever a later Browser sends.
 * Null when it does not say which page.
 */
export function readPageChange(raw: unknown): PageChange | null {
  if (!isObj(raw)) return null;
  const watchId = typeof raw.watchId === "string" && ID.test(raw.watchId) ? raw.watchId : "", url = webAddress(raw.url);
  if (!watchId || !url) return null;
  return { watchId, url, title: plainWords(shown(raw.title, "")) || new URL(url).hostname, setBy: setterOf(raw.setBy) };
}

/** The page a routine was told to wait for, checked; undefined for any page. */
export function readWatch(raw: unknown): WatchRef | undefined {
  if (!isObj(raw) || typeof raw.id !== "string" || !ID.test(raw.id)) return undefined;
  return { id: raw.id, title: shown(raw.title, "a page you watch") };
}

/**
 * Does this change count for this routine? With a page chosen, only that one, whoever set the watch up: the person chose it here.
 * With any page, only the ones the person watches themselves, so a watch that an agent or another app adds starts nothing by itself.
 */
export const pageFits = (r: { watch?: WatchRef }, c: PageChange): boolean => (r.watch ? r.watch.id === c.watchId : c.setBy === "you");

// ---------------------------------------------------------------- not round and round

/** One page may start a routine this often in a day; one more and Mini pauses it. */
export const PAGE_STARTS = 24;
export const DAY_MS = 24 * 60 * 60_000;
export const PAGE_FLOOD_REASON = `One page started it ${PAGE_STARTS} times in a day, so Mini paused it. The page may change all the time, or the recipe may be changing it.`;
export const PAGE_LIMIT = { max: PAGE_STARTS, within: DAY_MS, reason: PAGE_FLOOD_REASON };
/** A change that came while a run was going, or waited for the person's yes (a day at most), waits for its end, at most this long. */
export const HELD_MS = DAY_MS;

/** `event-next:<routineId>:<watchId>`: a change that came while a run was going. One for each page, the latest. */
export const HELD_KEY = "event-next:";
/** `event-own:<routineId>:<watchId>`: when a run of it last changed something on that very page. */
export const OWN_KEY = "event-own:";
export const pageKey = (prefix: string, routineId: string, watchId = ""): string => `${prefix}${routineId}:${watchId}`;

/** The same page, whatever part of it is on screen. */
export function samePage(a: string | undefined, b: string | undefined): boolean {
  const of = (v: string | undefined): string | undefined => {
    try { const u = new URL(v ?? ""); return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`; } catch { return undefined; }
  };
  const x = of(a);
  return x !== undefined && x === of(b);
}

/** Steps that do something to the page in front of them. To open, read or scroll one leaves it as it is. */
const ACTS = /^browser\.(click|type|fill|fill_form|press|select|prompt\.answer)\.v\d+$/;
/**
 * Did this run do something to the page that started it? The next change of that page is then the run's own doing, most likely,
 * and is left out once. What an agent part did is not in the steps: the limit for a day stops that.
 */
export function actedOn(steps: RunRecord["steps"], url: string): boolean {
  let at: string | undefined;
  for (const s of steps) {
    if (!s.action.startsWith("browser.") || s.status !== "ok") continue;
    const now = isObj(s.output) && typeof s.output.url === "string" ? s.output.url : undefined;
    if (ACTS.test(s.action) && (samePage(at, url) || samePage(now, url))) return true;
    at = now ?? at;
  }
  return false;
}

// ---------------------------------------------------------------- the pages there are to choose from

/** A page the person watches, for the list in the routine's sheet and for "Try it". */
export interface WatchedPage extends WatchRef { url: string; setBy: SetBy; /** When it last had news. */ changedAt?: number; /** What the Browser looks for, in a sentence. */ looksFor?: string; /** What it said when it last had news. */ last?: PageWords; /** The Browser stops after the first time. */ once?: true }

/** The pages in the Browser's answer, or null when it is not one. */
export function watchesIn(answer: unknown): WatchedPage[] | null {
  const rows = isObj(answer) && Array.isArray(answer.watches) ? answer.watches : null;
  return !rows ? null : rows.flatMap((w: unknown): WatchedPage[] => {
    const ref = readWatch(w), url = isObj(w) ? webAddress(w.url) : "";
    return ref && url ? [{ ...ref, title: shown(isObj(w) ? w.title : "", new URL(url).hostname), url, setBy: setterOf(isObj(w) ? w.setBy : undefined), ...(isObj(w) && typeof w.changedAt === "number" && Number.isFinite(w.changedAt) ? { changedAt: w.changedAt } : {}), ...(isObj(w) && typeof w.looksFor === "string" && w.looksFor.trim() ? { looksFor: shown(w.looksFor, "").slice(0, 200) } : {}), ...(isObj(w) && w.once === true ? { once: true as const } : {}), ...(isObj(w) && isObj(w.last) ? { last: readPageWords(w.last) } : {}) }] : [];
  });
}
