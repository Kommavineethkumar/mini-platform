// "Try it first" for a routine that starts when something happens (docs/design/recipes-when.md, "Try it first"): what would
// have started it in the last seven days, or will in the next seven, told by the same rules as the host (crates/mini-host
// schedule/arrivals.rs) and the worker (whenFire.ts). Pure: what Files and Schedule answered goes in, words come out.
// ui/WhenTry.tsx asks and draws; seeing one through is the Preview's own engine (practice.ts), given that start's event.
import { type Recipe, eventChoice } from "./core";
import { DOWNLOAD_EVENT, PAGE_EVENT, eventWhen, knownEvent } from "./events";
import { type WatchedPage, type PageChange, pageFits } from "./pageChange";
import { type PageWords, tickedIn, wordsFor } from "./pageWords";
import { type EventFacts, type EventFile, FLOOD_MS, FLOOD_STARTS, type When, eventOf, fits, folderWords, shown } from "./when";
import { type Answering, type Happened, MAX_FILES, appFacts, contextOf, fileContext, fileFacts, meetingContext, meetingSlots, meetingsIn, oneFile, usesOneFile } from "./whenFire";

/** Whole days looked at, with today, so that a weekday names one of them. */
export const TRY_DAYS = 7;
/** How many starts the list shows before "Show all". */
export const TRY_FIRST = 6;
/** Starts in the seven days from which it is worth saying that this is often. */
export const OFTEN = 50;
/** As the host has it (arrivals.rs): a file has arrived when its size held for this long, and waits for others up to so long. */
const SETTLE_MS = 2_000;
const TOGETHER_MS = 10_000;
const HALF_WRITTEN = [".part", ".crdownload", ".download", ".tmp"];
const HINT_NAMES = 5;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const times = (n: number) => (n === 1 ? "once" : plural(n, "time"));

/** One start: what it was for, and all a run of it would be given. */
export interface TryStart {
  key: string;
  /** When it would have started, or will. */
  at: number;
  /** The file, the event: a name somebody else may have chosen, safe to draw. */
  name: string;
  /** How many files came with it. */
  more: number;
  /** One run for each of these files, one after the other; this is the first's. */
  runs: number;
  event: Happened;
  /** Where what is new on the page comes from here, when the routine uses it. */
  said?: string;
}

export interface TryDay { at: number; count: number }
export interface TryLook {
  /** Newest first for what was, soonest first for what is to come. */
  starts: TryStart[];
  /** In words: "In the last 7 days this would have started 4 times". */
  title: string;
  /** What this goes by, said plainly. Absent when nothing was found to go by. */
  how?: string;
  /** Something the person should know before they turn it on. */
  warn?: string;
  /** Why there is nothing, and what is there instead. */
  none?: { text: string; names?: string[] };
  /** The latest file that fits, when none is recent enough: something to see it through with. */
  older?: TryStart;
  days?: TryDay[];
  /** There is nothing to look back at, so the one start is made up. */
  madeUp?: true;
  /** The starts are pages the person watches, not times it started. */
  pages?: true;
}

const DAY_ONLY = (ms: number, add = 0): number => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime(); };

function byDay(starts: readonly TryStart[], first: number): TryDay[] {
  return Array.from({ length: TRY_DAYS }, (_, i) => {
    const at = DAY_ONLY(first, i), end = DAY_ONLY(first, i + 1);
    return { at, count: starts.filter((s) => s.at >= at && s.at < end).length };
  });
}

/** The first start that would be one too many in ten minutes, as the host and the worker count them, or undefined. */
export function floodAt(ats: readonly number[]): number | undefined {
  const t = [...ats].sort((a, b) => a - b);
  return t.find((at, i) => i >= FLOOD_STARTS && at - (t[i - FLOOD_STARTS] as number) < FLOOD_MS);
}

function warning(starts: readonly TryStart[], when: (ms: number) => string, past: boolean, narrow: string): string | undefined {
  const flood = floodAt(starts.map((s) => s.at));
  if (flood !== undefined) return `More than ${FLOOD_STARTS} starts in 10 minutes (${when(flood)}). Mini would ${past ? "have paused it there, until you turned" : "pause it there, until you turn"} it on again.`;
  if (starts.length >= OFTEN) return `That is often: about ${Math.round(starts.length / TRY_DAYS)} times a day. To start it less, fill in “${narrow}” under More options.`;
  return undefined;
}

// ---------------------------------------------------------------- a file arrives

interface Seen { name: string; path: string; size: number; at: number }

/** Would the host see this name at all? */
export const countsAsFile = (name: string): boolean => {
  const n = name.toLowerCase();
  return !!n && !n.startsWith(".") && !n.startsWith("~$") && !HALF_WRITTEN.some((end) => n.endsWith(end));
};

/** The files in a `files.list.v1` answer, newest first, or null when it is not one. */
export function filesIn(answer: unknown): Seen[] | null {
  const entries = (answer as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return null;
  return entries.flatMap((e: Record<string, unknown> | null): Seen[] =>
    e?.kind === "file" && typeof e.name === "string" && typeof e.path === "string" && countsAsFile(e.name)
      ? [{ name: e.name, path: e.path, size: typeof e.size === "number" ? e.size : 0, at: typeof e.mtime === "number" && Number.isFinite(e.mtime) ? e.mtime : 0 }] : [],
  ).sort((a, b) => b.at - a.at || (a.name < b.name ? -1 : 1));
}

/** Files that came together make one start: each settles for two seconds, and what is ready waits for the next at most ten. */
export function together<T extends { at: number }>(files: readonly T[]): T[][] {
  const out: T[][] = [];
  for (const f of [...files].sort((a, b) => a.at - b.at)) {
    const group = out[out.length - 1], first = group?.[0], last = group?.[group.length - 1];
    if (group && first && last && f.at - last.at <= SETTLE_MS && f.at - first.at <= TOGETHER_MS) group.push(f);
    else out.push([f]);
  }
  return out;
}

function fileStart(folder: string, group: readonly Seen[], each: boolean): TryStart {
  const files = [...group].sort((a, b) => (a.name < b.name ? -1 : 1)); // the host hands them over by name
  const at = Math.max(...files.map((f) => f.at));
  const all = fileFacts({ type: "file", folder: `\${workspace}${folder && `/${folder}`}`, files: files.map(({ name, path, size }): EventFile => ({ name, path, size })), count: files.length, at }, at) as EventFacts;
  const first = all.files?.[0] as EventFile, alone = each && files.length > 1;
  const facts = alone ? oneFile(all, first) : all;
  return { key: `${first.path}|${at}`, at, name: shown(first.name, "A file"), more: files.length - 1, runs: alone ? Math.min(files.length, MAX_FILES) : 1, event: { facts, context: fileContext(facts) } };
}

/** The last seven days of a folder. `when`: a moment in words, on the person's clock. */
export function lookAtFiles(w: Extract<When, { on: "file" }>, answer: unknown, eventInputs: Answering["eventInputs"], now: number, when: (ms: number) => string): TryLook | null {
  const all = filesIn(answer);
  if (!all) return null;
  const from = DAY_ONLY(now, 1 - TRY_DAYS), each = usesOneFile(eventInputs), place = folderWords(w.folder);
  const fit = all.filter((f) => fits(w.match, f.name));
  const starts = together(fit.filter((f) => f.at >= from && f.at <= now + 60_000)).map((g) => fileStart(w.folder, g, each)).reverse();
  const how = "Going by when each file was last changed. One that was only edited counts here too, and one moved away since does not.";
  if (starts.length) {
    const warn = warning(starts, when, true, "Only files named");
    return { starts, title: `In the last 7 days this would have started ${times(starts.length)}`, how, days: byDay(starts, from), ...(warn ? { warn } : {}) };
  }
  const title = "In the last 7 days this would not have started", latest = fit.find((f) => f.at > 0);
  const none = !all.length ? { text: `There are no files in ${place} yet.` }
    : !fit.length ? { text: `Nothing in ${place} fits “${w.match}”.`, names: all.slice(0, HINT_NAMES).map((f) => shown(f.name, "A file")) }
      : { text: `No file ${w.match ? "that fits " : ""}in ${place} has changed in these 7 days.` };
  return { starts, title, ...(fit.length ? { how } : {}), none, ...(latest ? { older: fileStart(w.folder, [latest], each) } : {}) };
}

// ---------------------------------------------------------------- an event on Schedule

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/** The days to ask Schedule for: today and the six after, and one more for what starts it before its day. */
export const askAhead = (now: number): { from: string; to: string; limit: number } => ({ from: dayOf(now), to: dayOf(DAY_ONLY(now, TRY_DAYS)), limit: 100 });

/** The next seven days of the person's Schedule, or null when it could not be read. `told`: what the routine has started for already. */
export function lookAhead(w: Extract<When, { on: "meeting" }>, answer: unknown, told: Readonly<Record<string, number>>, now: number, when: (ms: number) => string): TryLook | null {
  const all = meetingsIn(answer);
  if (!all) return null;
  const end = DAY_ONLY(now, TRY_DAYS);
  const starts = all.flatMap((m): TryStart[] => {
    const at = meetingSlots(w, [m], told, now)[0]; // its own minute, or the next one when that is past and it has not begun
    if (at === undefined || at >= end) return [];
    return [{ key: m.key, at, name: shown(m.title, "An event"), more: 0, runs: 1, event: meetingContext(m, at) }];
  }).sort((a, b) => a.at - b.at);
  const a = answer as { truncated?: unknown; incomplete?: unknown };
  const how = `Going by what is on your Schedule now.${a.truncated === true || a.incomplete === true ? " Schedule did not give every event, so there may be more." : ""}`;
  if (starts.length) {
    const warn = warning(starts, when, false, "Only events named");
    return { starts, title: `In the next 7 days this would start ${times(starts.length)}`, how, days: byDay(starts, DAY_ONLY(now)), ...(warn ? { warn } : {}) };
  }
  const coming = all.filter((m) => m.start > now && m.start < end);
  const names = [...new Set(coming.map((m) => shown(m.title, "An event")))].slice(0, HINT_NAMES);
  const none = !coming.length ? { text: "There are no events of yours on Schedule in these 7 days." }
    : w.match && !coming.some((m) => fits(w.match, m.title)) ? { text: `No event in these 7 days is named “${w.match}”.`, names }
      : { text: "It has nothing left to start for in these 7 days." };
  return { starts, title: "In the next 7 days this would not start", ...(coming.length ? { how } : {}), none };
}

// ---------------------------------------------------------------- nothing to look back at: one made up

/** A name the pattern takes: "example.pdf" for `*.pdf`. */
export function exampleName(match: string | undefined): string {
  const one = (match ?? "").split(",").map((p) => p.trim()).find(Boolean);
  if (!one) return "example.pdf";
  const name = /[*?]/.test(one) ? one.replace(/\*+/g, "example").replace(/\?/g, "1") : `${one} example.pdf`;
  return fits(match, name) ? name : "example.pdf";
}

const IDS: ReadonlySet<string> = new Set(["taskId", "eventId"]);
const EVENT_FIELD = /\{\{\s*event\.([a-zA-Z][a-zA-Z0-9_]*)/g;
/** What an app's event might carry, by the part's name. Any other part says that it is an example. */
const EXAMPLE: Readonly<Record<string, string | number>> = { title: "An example", url: "https://example.com/", minutes: 25, taskId: "example", eventId: "example" };
/** What a page that had no news yet might say. */
export const exampleWords = (now: number): Required<PageWords> => ({ news: "₹3,900 from 12 March", was: "₹4,300 from 12 March", price: "₹3,900", added: "₹3,900 from 12 March", removed: "₹4,300 from 12 March", lines: "• New: ₹3,900 from 12 March\n• Gone: ₹4,300 from 12 March", date: `${new Date(now).getFullYear() + 1}-03-12` });
/** What a run would be told of something nobody keeps a list of. Each part the recipe asks for is there, and says it is an example. */
export function madeUp(r: Answering, recipe: Pick<Recipe, "steps" | "prompt">, now: number): TryLook {
  const event = eventOf(r) ?? "", download = event === DOWNLOAD_EVENT;
  const parts = ["title", ...(knownEvent(event)?.things ?? []).map((t) => t.key), ...[...JSON.stringify([recipe.steps, recipe.prompt]).matchAll(EVENT_FIELD)].map((m) => m[1] as string)];
  const facts = appFacts(event, download ? { name: exampleName(r.when?.match), kind: "documents", site: "example.com" } : Object.fromEntries(parts.map((k) => [k, (event === PAGE_EVENT ? exampleWords(now)[k as keyof PageWords] : undefined) ?? EXAMPLE[k] ?? `Example ${k}`])), now);
  const looked = Object.values(r.eventInputs ?? {}).some((k) => IDS.has(k)) ? " A step that looks it up finds nothing." : "";
  return {
    starts: [{ key: "made-up", at: now, name: shown(download ? facts.name : facts.title, "An example"), more: 0, runs: 1, event: { facts, context: contextOf(event, facts, `app:${eventChoice(event).appId}`) } }],
    title: "Try it with an example", madeUp: true,
    how: `Recipes keeps no list of ${download ? "past downloads" : `the times ${eventWhen(event)}`}, so there is nothing to look back at. This example is made up.${looked}`,
  };
}

const changeOf = (p: WatchedPage): PageChange => ({ watchId: p.id, title: p.title, url: p.url, setBy: p.setBy });
/**
 * A change of a page the person watches: one of their own pages, as if it changed now, so that the recipe is seen with a real
 * address before anything depends on it. Null without a page to try it on; then it is made up, as for any other event.
 */
export function lookAtPages(r: Answering, pages: readonly WatchedPage[] | null, now: number): TryLook | null {
  const fit = (pages ?? []).filter((p) => pageFits(r, changeOf(p)));
  if (!fit.length) return null;
  const words = Object.keys(tickedIn(r.triggerOnEvent, r.eventInputs ?? {})).length > 0;
  const last = (p: WatchedPage): number => (p.changedAt !== undefined && p.changedAt <= now ? p.changedAt : 0);
  const starts = [...fit].sort((a, b) => last(b) - last(a)).map((p): TryStart => {
    // What it last said, as far as this routine may use it; a page that had no news yet says something made up.
    const payload = { ...changeOf(p), ...wordsFor(r, p.last ?? exampleWords(now)) }, at = last(p) || now;
    const facts = appFacts(PAGE_EVENT, payload, at);
    return { key: p.id, at, name: shown(p.title, "A page"), more: 0, runs: 1, ...(words ? { said: p.last ? "What is new is what the page said when it last changed." : "This page has not changed yet, so what is new on it is an example." } : {}), event: { facts, context: { event: PAGE_EVENT, payload, from: "app:dev.mini.browser" } } };
  });
  return { starts, title: "Try it with a page you watch", pages: true, how: "The recipe is shown the page as it is now. This only reads, and changes nothing." };
}

/** The line above one start seen through: which file of several this is. */
export const oneOf = (s: TryStart): string | undefined =>
  s.runs > 1 ? `${plural(s.more, "other file")} came with it, and each gets a run of its own. This is the first.` : s.more ? `One run for all ${s.more + 1} files.` : undefined;
