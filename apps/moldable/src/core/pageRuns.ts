// How a shared page ran for someone: what of a run may go to the team, and reading back what teammates sent. Counts, and the first
// line of each error; never a result, a printed line or where a file is on the person's computer. One entry for each person and page,
// beside the pins in their room (teamPins.ts). What is read was written by someone else's device: it is checked and bounded again, and
// whose it is is the room's word. Nothing here runs anything. Pure.
import { coverLines } from "@mini/kit/src/secretCover";
import type { Snippet } from "./notebook";
import { pageAnswers } from "./questions";
import { calledBy, cleanLine, entryBytes, PARTS_MOST } from "./teamPages";
import { sourceMark } from "./teamViews";

/** A script that stopped. `n`: which snippet of the page it was then, counted from 1. */
export interface Stopped { part: string; n: number; error: string }
export interface PageRun {
  /** Which version of the page's scripts ran (`pageMark`). */
  mark: string;
  /** Tells the answers it ran with from others (`pageAnswers`). Absent for a page without questions. */
  given?: string;
  scripts: number;
  /** The first ones that stopped, in the page's order. `stopped`: how many did in all. */
  failed: Stopped[]; stopped: number;
  examples: number; passed: number;
}
export interface RunEntry extends PageRun { v: 1; /** What the person was called then. */ by: string }
export interface TeamRun extends PageRun { key: string; page: string; at: number; by: string; mine: boolean; /** Kept on this device until there is a connection. */ waiting: boolean }

export const FAILED_MOST = 8;
export const RUN_MOST = 16 * 1024;
const ERROR = 200, EXAMPLES_MOST = 9999;
/** How much of an error is looked at, and how much of it is searched for secrets. */
const READ = 2000;

const KEY = /^ran\/([^/\s]{1,80})\/(w_[A-Za-z0-9_-]{1,62})$/;
const PART = /^[A-Za-z0-9_-]{1,64}$/;
export const runKey = (person: string, page: string): string => `ran/${person}/${page}`;
export const isRunKey = (key: string): boolean => key.startsWith("ran/");

export const isCode = (s: Snippet): boolean => s.kind !== "text";
/** Tells two versions of a page's scripts apart. Its texts do not count: they do not run. */
export const pageMark = (snippets: readonly Snippet[]): string => sourceMark(JSON.stringify(snippets.filter(isCode).map((s) => [s.kind, s.source])));

/** It is how the page as it is now ran: the same scripts, with the same answers. */
export const isNow = (run: Pick<PageRun, "mark" | "given">, snippets: readonly Snippet[]): boolean =>
  run.mark === pageMark(snippets) && (run.given === undefined || run.given === pageAnswers(snippets));

// A web address, which stays, or words with slashes between them, a drive or `file://` before them. A folder's name may hold spaces but
// does not start or end with one, so two paths in one sentence stay two.
const PATH = /((?:https?|wss?):\/\/[^\s"'`<>]*)|(file:\/\/|(?<![\p{L}\p{N}])[a-z]:(?=[\\/]))?([^\\/\s"'`<>|*?:;,=()[\]{}]*)[\\/]+(?:[^\\/\s"'`<>|*?:](?:[^\\/\n"'`<>|*?:]*[^\\/\s"'`<>|*?:])?[\\/]+)*[^\\/\s"'`<>|*?:]*/giu;
/** Every path in a line cut to the name at its end. Words like "and/or" are no path: they neither start at a disk or a folder like `~` nor end in a file. */
export const cutPaths = (line: string): string => line.replace(PATH, (all, web?: string, disk?: string, head = "") => {
  const name = all.slice(disk?.length ?? 0).split(/[\\/]+/).filter(Boolean).pop();
  return web || !name || !(disk || !head || /^[.~]/.test(head) || /\.[a-z]\w*\W*$/i.test(name)) ? all : name;
});

const firstLine = (message: string): string => cleanLine(message.trimStart().split(/[\r\n\u2028\u2029]/, 1)[0] ?? "", READ * 2);
const cut = (s: string): string => { const t = cleanLine(s, ERROR + 1); return Array.from(t).length > ERROR ? `${cleanLine(t, ERROR - 1)}…` : t; };
/** An error as it goes: its first line, without the folders of this computer. */
export const errorLine = (message: string): string => cut(cutPaths(Array.from(firstLine(message)).slice(0, READ).join("")).trim());

/** What goes into the room for a run, all but the name. */
export const runEntry = (run: PageRun): Omit<RunEntry, "by"> => ({
  v: 1, mark: run.mark, ...(run.given === undefined ? {} : { given: run.given }), scripts: run.scripts, stopped: run.stopped, examples: run.examples, passed: run.passed,
  failed: run.failed.slice(0, FAILED_MOST).map((f) => ({ part: f.part, n: f.n, error: errorLine(f.error) })),
});

/** Which error looks like it holds a secret, in words for the screen, or null. Read as it was, further than it goes, and as it goes. */
export function secretInRun(run: PageRun): string | null {
  const at = run.failed.slice(0, FAILED_MOST).find((f) => coverLines([firstLine(f.error)]).concat(coverLines([errorLine(f.error)])).some((r) => r.length > 0));
  return at ? `The error of snippet ${at.n} looks like it holds a secret, so this cannot be shared.` : null;
}

const count = (n: unknown, most: number): number => (typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? Math.min(n, most) : 0);

/** Why the room must not take this entry, or null. */
export function runProblem(key: string, value: unknown): string | null {
  const e = value as Record<string, unknown> | null;
  if (!KEY.test(key) || !e || typeof e !== "object" || e.v !== 1 || typeof e.mark !== "string" || typeof e.by !== "string") return "not how a page ran";
  return Array.isArray(e.failed) && count(e.scripts, PARTS_MOST) > 0 && entryBytes(e) <= RUN_MOST ? null : "not how a page ran";
}

/** How pages ran, from a room's entries, newest first. One that stands under another person's name is left out. */
export function runsOf(entries: readonly { id: string; value: unknown; by: string; at: number; pending?: boolean }[], me: string | undefined): TeamRun[] {
  const out: TeamRun[] = [];
  for (const e of entries) {
    const [, owner, page] = KEY.exec(e.id) ?? [];
    if (!page || owner !== e.by || runProblem(e.id, e.value)) continue;
    const v = e.value as RunEntry, scripts = count(v.scripts, PARTS_MOST), examples = count(v.examples, EXAMPLES_MOST);
    const failed = (v.failed as unknown[]).slice(0, FAILED_MOST).flatMap((x) => {
      const f = x as Partial<Record<keyof Stopped, unknown>> | null, n = count(f?.n, PARTS_MOST);
      return f && n && typeof f.part === "string" && PART.test(f.part) ? [{ part: f.part, n, error: typeof f.error === "string" ? cut(f.error).trim() : "" }] : [];
    }).slice(0, scripts);
    out.push({
      key: e.id, page, mark: v.mark, ...(typeof v.given === "string" ? { given: v.given } : {}), scripts, failed, stopped: Math.max(failed.length, count(v.stopped, scripts)), examples, passed: count(v.passed, examples),
      at: e.at, by: calledBy(v.by), mine: e.by === me, waiting: !!e.pending,
    });
  }
  return out.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
}

// ---- in words
export const ranWell = (run: PageRun): boolean => !run.stopped && run.passed === run.examples;
const who = (r: { by: string; mine: boolean }): string => (r.mine ? "you" : r.by);
const withError = (words: string, error: string): string => (error ? `${words}: ${error}` : words);

/** "3 snippets ran, 1 of 2 examples passed". */
export function countsSaid(run: PageRun): string {
  const ran = run.stopped ? `${run.stopped} of ${run.scripts} snippets failed` : `${run.scripts} ${run.scripts === 1 ? "snippet" : "snippets"} ran`;
  return run.examples ? `${ran}, ${run.passed} of ${run.examples} ${run.examples === 1 ? "example" : "examples"} passed` : ran;
}

/** Which snippet of the page it is now, or which it was when it is not there any more. */
export const placeOf = (f: Stopped, snippets: readonly Snippet[]): number => snippets.findIndex((s) => s.id === f.part) + 1 || f.n;
export const failedSaid = (f: Stopped, snippets: readonly Snippet[]): string => withError(`Snippet ${placeOf(f, snippets)}`, f.error);

/** One person's run on one line: "Ran for Kim", "Snippet 3 failed for Sam: …". */
export function runSaid(run: PageRun & { by: string; mine: boolean }, snippets: readonly Snippet[]): string {
  const [first] = run.failed;
  if (run.stopped === 1 && first) return withError(`Snippet ${placeOf(first, snippets)} failed for ${who(run)}`, first.error);
  if (run.stopped) return `${run.stopped} ${run.stopped === 1 ? "snippet" : "snippets"} failed for ${who(run)}`;
  return ranWell(run) ? `Ran for ${who(run)}` : `${run.examples - run.passed} of ${run.examples} ${run.examples === 1 ? "example" : "examples"} failed for ${who(run)}`;
}

function names(runs: readonly TeamRun[]): string {
  const [a, b, ...rest] = runs.map(who);
  return !b ? a ?? "" : rest.length ? `${a}, ${b} and ${rest.length} ${rest.length === 1 ? "other" : "others"}` : `${a} and ${b}`;
}

/** The line for everyone: how the page runs as it is now, or how an older version did when nobody has said it of this one. */
export function summaryOf(runs: readonly TeamRun[], snippets: readonly Snippet[]): { title: string; /** The one run it is about. */ only?: TeamRun; older: boolean } {
  const now = runs.filter((r) => isNow(r, snippets)), about = now.length ? now : runs, [only] = about;
  if (about.length === 1 && only) return { title: runSaid(only, snippets), only, older: !now.length };
  const bad = about.filter((r) => !ranWell(r)), well = about.filter(ranWell);
  return { title: [...(bad.length ? [`Failed for ${names(bad)}`] : []), ...(well.length ? [`Ran for ${names(well)}`] : [])].join(". "), older: !now.length };
}
