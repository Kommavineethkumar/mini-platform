// "Tell me when this page changes": a routine of the built-in "Watch a web page" recipe that says what to look for in plain words
// (`Routine.watch`). The Browser reads the page and judges what changed (apps/browser/src/core/pageWatch.ts); this side has the
// words on screen, the schedules offered, what is remembered between checks, and why a check could not be made. Pure: shared by
// the worker (watchRun.ts) and the views.
import type { Routine, ScheduleForm } from "./core";

export const WATCH_RECIPE = "watch-page";
/** Each watched page is opened again and again, so there is a bound on how many. */
export const MAX_WATCHED = 20;

export type WatchLook = "any" | "appears" | "gone";
export interface PageWatch { title: string; look: WatchLook; words?: string }

/** What is remembered between checks, under `watch-state:<routine id>`. No page text but the one line that was told. */
export interface WatchState {
  /** The last check that could read the page. */
  at?: number;
  /** The words were on the page then. */
  present?: boolean;
  /** The last thing told, and when. */
  line?: string;
  foundAt?: number;
  /** Why the last checks could not be made, since when, and whether the person was told. */
  why?: string;
  failing?: number;
  fails?: number;
  toldFail?: true;
  /** It changed at every check, so checking stopped until the person says what to look for. */
  noisy?: true;
}

export const stateKey = (routineId: string): string => `watch-state:${routineId}`;
/** The id the Browser keeps this watch's page under. */
export const watchIdOf = (routineId: string): string => `w-${routineId}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80);

export function readState(raw: unknown): WatchState {
  const s = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined), str = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 300) : undefined);
  const out: WatchState = { at: num(s.at), line: str(s.line), foundAt: num(s.foundAt), why: str(s.why), failing: num(s.failing), fails: num(s.fails) };
  if (typeof s.present === "boolean") out.present = s.present;
  if (s.toldFail === true) out.toldFail = true;
  if (s.noisy === true) out.noisy = true;
  return out;
}

/** The watch part of a stored routine, checked. Undefined for every other routine. */
export function watchOf(r: Pick<Routine, "recipeId" | "watch"> | null | undefined): PageWatch | undefined {
  const w = r?.watch as Partial<PageWatch> | undefined;
  if (r?.recipeId !== WATCH_RECIPE || !w || typeof w !== "object" || (w.look !== "any" && w.look !== "appears" && w.look !== "gone")) return undefined;
  const words = typeof w.words === "string" ? cleanWords(w.words) : "";
  if (w.look !== "any" && !words) return undefined;
  return { title: typeof w.title === "string" ? w.title : "", look: w.look, ...(words && w.look !== "any" ? { words } : {}) };
}

export const cleanWords = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, 120);

/** What another app (the Browser's menu) hands over: a page to watch. Anything but a web page is nothing. */
export function pageFrom(raw: unknown): { url: string; title: string } | undefined {
  const p = raw && typeof raw === "object" ? raw as { url?: unknown; title?: unknown } : undefined;
  if (typeof p?.url !== "string" || p.url.length > 4000 || !/^https?:\/\/\S+$/i.test(p.url)) return undefined;
  return { url: p.url, title: typeof p.title === "string" ? cleanWords(p.title).slice(0, 80) : "" };
}

/**
 * Was the page handed over just now? A view that comes back (a reload, the next start of Mini) comes back with what it was opened
 * with, and the sheet should not open again for a press made long ago.
 */
export function justAsked(raw: unknown, now: number): boolean {
  const at = (raw as { at?: unknown } | null | undefined)?.at;
  return typeof at !== "number" || Math.abs(now - at) < 2 * 60_000;
}

/** The page's site, for the line under its title. */
export function siteName(url: string): string {
  try { return new URL(url).host.replace(/^www\./, ""); } catch { return url.slice(0, 60); }
}
export const watchTitle = (r: Pick<Routine, "label" | "inputs">): string => r.label || siteName(r.inputs?.url ?? "");

export function lookWords(w: PageWatch): string {
  return w.look === "any" ? "Any change" : w.look === "appears" ? `“${w.words}” appears` : `“${w.words}” goes away`;
}

// ---------------------------------------------------------------- how often

export type Often = "hour" | "hours" | "day";
export const EVERY_HOURS = 4;
export const OFTEN: { value: Often; label: string }[] = [{ value: "hour", label: "Every hour" }, { value: "hours", label: `Every ${EVERY_HOURS} hours` }, { value: "day", label: "Once a day" }];

export function scheduleFor(often: Often, at: string, timeZone?: string): ScheduleForm {
  if (often === "day") return { kind: "daily", at, ...(timeZone ? { timeZone } : {}) };
  return { kind: "hours", every: often === "hour" ? 1 : EVERY_HOURS };
}
export function oftenOf(f: ScheduleForm | undefined): Often | undefined {
  if (f?.kind === "daily") return "day";
  if (f?.kind !== "hours") return undefined;
  return Number(f.every) === 1 ? "hour" : Number(f.every) === EVERY_HOURS ? "hours" : undefined;
}

// ---------------------------------------------------------------- a check that could not be made

/** Said after "Not checked:" and "could not check this page:". */
export const WHY: Record<string, string> = {
  failed: "the page did not open",
  error: "the site answered with an error",
  empty: "the page was empty",
  moved: "its address now leads to another page",
  sign_in: "it asks visitors to sign in",
  check: "the site wants to see that a person is there",
  dialog: "the page showed a question that has to be answered first",
  slow: "the page took too long to open",
  other: "the page could not be read",
};
export const whyOf = (problem: string, status?: number): string => (problem === "error" && status ? `${WHY.error} (${status})` : WHY[problem] ?? WHY.other ?? "");

export type Missed =
  /** Nothing about the page: the check is left out, and the next one comes as planned. */
  | { kind: "left_out"; why: string }
  /** Try again in a moment, then count it as a failed check. */
  | { kind: "again"; why: string }
  | { kind: "failed"; why: string }
  /** It would only be refused again: stop checking until the person turns it on. */
  | { kind: "refused"; why: string };

/** What an error from the Browser (or Mini) means for a check, in words for a person. */
export function missedBy(code: string, message: string): Missed {
  if (/pressed Stop/i.test(message)) return { kind: "left_out", why: "you had just stopped the agent in the Browser" };
  if (/workspace (or project )?before running|workspace changed/i.test(message)) return { kind: "left_out", why: "another workspace or project was open" };
  if (/took over|paused the agent/i.test(message)) return { kind: "left_out", why: "you took over the tab it was read in" };
  if (code === "request_expired" || code === "pending") return { kind: "left_out", why: "nobody answered when Mini asked to open the page" };
  if (code === "request_denied" || code === "denied_by_rule" || code === "forbidden" || code === "capability_not_granted" || code === "capability_not_declared") return { kind: "refused", why: "Mini is not allowed to open this page" };
  if (code === "not_found" && /no installed app|not installed/i.test(message)) return { kind: "refused", why: "the Browser is not installed here" };
  // With no Browser open Mini starts one out of sight for the check, and the first call can come before it is ready to answer.
  if (code === "timeout" || /did not (start|answer)|closed before answering|does not handle/i.test(message)) return { kind: "again", why: WHY.slow ?? "" };
  return { kind: "failed", why: WHY.other ?? "" };
}

/** Told at the second failed check in a row, or the first of a page looked at once a day; once, until it works again. */
export const tellFailure = (s: WatchState, f: ScheduleForm): boolean => !s.toldFail && (s.fails ?? 0) >= (oftenOf(f) === "day" ? 1 : 2);
/** A page that could not be read for this long is not asked for any more. */
export const GIVE_UP_MS = 7 * 86_400_000;

/** The last check in a line: what a run in the history says, and the sheet after the first look. */
export function lookLine(w: PageWatch, verdict: string, o: { line?: string; present?: boolean }): string {
  if (o.line) return o.line;
  if (w.look === "any") return verdict === "first" ? "Read the page to compare it with from now on." : "No change.";
  if (verdict !== "first") return o.present ? `“${w.words}” is on the page.` : `“${w.words}” is not on the page.`;
  const there = o.present === true;
  if (w.look === "appears") return there ? `“${w.words}” is already on the page. Mini tells you if it goes away and comes back.` : `“${w.words}” is not on the page now. Mini tells you when it is.`;
  return there ? `“${w.words}” is on the page now. Mini tells you when it is gone.` : `“${w.words}” is not on the page now. Mini tells you if it appears and goes away again.`;
}
