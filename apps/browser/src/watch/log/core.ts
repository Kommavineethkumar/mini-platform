// "Keep a log": what a watched page said at each check, as rows of a table or lines of a note the person chose. What a log is, which
// checks are worth a row, and how a row is written. Pure; log.ts keeps and sends the rows. docs/design/page-watch.md, "A log".
import { clean, cut, hostName } from "../core/page";
import { goesOn } from "../core/rule";
import { priceWords } from "../core/shop";
import type { Check, Watch } from "../core/types";

/** Where the rows go. A table is a CSV file of the workspace, by its path; a note goes by its id, and `heading` is the log's own part of a note that was there before. */
export type LogPlace = { kind: "table"; path: string } | { kind: "note"; id: string; title: string; heading?: string };
/** changes: a row when what the page says is different. every: a row at each check that could read the page. */
export type LogWhen = "changes" | "every";
/** What the person chose. Only a press of theirs writes it. */
export interface PageLog {
  v: 1;
  to: LogPlace;
  when: LogWhen;
  since: number;
  /** All times of one log are in the time zone it began in, so a journey or a clock that changes never puts its rows out of order. */
  zone: string;
}
export interface LogRow { at: number; value: string }
/** Why rows wait, in a sentence. `wait`: nothing to choose, Mini tries again by itself. */
export interface LogProblem { words: string; wait: boolean; since: number; told?: true }
/** What the watcher keeps of a log. Only the worker writes it. */
export interface LogState {
  v: 1;
  /** What the last row said. */
  value?: string;
  /** Rows on their way: a row leaves this list only once the app that keeps the table or the note said that it has it. */
  waiting: LogRow[];
  written: number;
  lastAt?: number;
  /** Rows that found the list full, since the problem began. */
  missed?: number;
  problem?: LogProblem;
}

export const COLUMNS = ["Time", "Value", "Page"] as const;
/** Rows kept while they cannot be written: three weeks of a check every hour. */
export const WAITING_MAX = 500;
/** Rows sent in one go. */
export const BATCH = 100;
export const VALUE_MAX = 500;
/** A page, or the part of one that is watched, with no more lines than this is a value of its own: a rate, a place in a ranking. */
const VALUE_LINES = 3;

export const emptyState = (): LogState => ({ v: 1, waiting: [], written: 0 });

/** What a check comes to in a row, or null when it says nothing for a log. `lines`: what the watch remembers of the page now. */
export function rowValue(watch: Pick<Watch, "rule">, check: Check, lines: readonly string[] | undefined, when: LogWhen): string | null {
  if (check.result === "failed" || check.result === "again") return null;
  // A short page is its own value, also when it is a bare figure, which is no "change" by itself for the watch.
  if (lines && isValue(lines) && watch.rule.kind !== "posts") return tidy(lines.join(" · "));
  const { rule } = watch, matched = check.result === "match";
  // The answer itself: the page's line it stands on, or that there is none.
  if (rule.kind === "answer") return !matched && when === "changes" && check.result !== "first" ? null : check.result === "unsure" ? "Not sure" : tidy(check.quote ?? "Not on the page");
  // A price or stock: each one it had, so the log is the price over time.
  if (rule.kind === "price" || rule.kind === "stock") return tidy([check.price && priceWords(check.price), check.out && "Sold out"].filter(Boolean).join(" · ") || (check.result === "unsure" ? "Not sure" : "In stock"));
  if (goesOn(rule)) {
    if (!matched) return when === "every" && check.result !== "first" ? "No change" : null;
    // Of details that stand beside each other, an empty one was not there.
    const added = check.added?.filter(Boolean), gone = check.gone?.filter(Boolean);
    return added?.length ? tidy(added.join(" · ")) : gone?.length ? tidy(`Gone: ${gone.join(" · ")}`) : tidy(check.quote ?? "Changed");
  }
  if (!matched && when === "changes") return null;
  if (check.result === "unsure") return "Not sure";
  const holds = matched || check.result === "true";
  return holds ? tidy(check.quote ?? "Yes") : "Not yet";
}
const tidy = (s: string): string => cut(clean(s), VALUE_MAX);

/**
 * The state after a check: with a row for it, when it is worth one. The same object when nothing is different. `news`: it happened just
 * now, so it is a row also when the last one said the same ("On sale", and again a week later).
 */
export function withCheck(s: LogState, when: LogWhen, at: number, value: string | null, news = false): LogState {
  if (value === null || (when === "changes" && value === s.value && !news)) return s;
  if (s.waiting.length >= WAITING_MAX) return { ...s, value, missed: (s.missed ?? 0) + 1 };
  return { ...s, value, waiting: [...s.waiting, { at, value }] };
}
const sameRow = (a: LogRow, b: LogRow): boolean => a.at === b.at && a.value === b.value;
/** The rows that were sent are written, and what stood in the way is over. */
export function wrote(s: LogState, sent: readonly LogRow[]): LogState {
  const { problem: _p, missed: _m, ...rest } = s, last = sent[sent.length - 1];
  return { ...rest, waiting: s.waiting.filter((r) => !sent.some((x) => sameRow(x, r))), written: s.written + sent.length, ...(last ? { lastAt: last.at } : {}) };
}
export function held(s: LogState, words: string, wait: boolean, now: number): LogState {
  const same = s.problem?.words === words;
  return { ...s, problem: { words, wait, since: same && s.problem ? s.problem.since : now, ...(same && s.problem?.told ? { told: true as const } : {}) } };
}

/** Whether the page is its own value: then only another value is worth a row of a log of changes. */
export const isValue = (lines: readonly string[] | undefined): boolean => !!lines?.length && lines.length <= VALUE_LINES && lines.join(" ").length <= VALUE_MAX;

// ------------------------------------------------------------------ how it is written

const two = (n: string | undefined): string => (n ?? "").padStart(2, "0");
/** "2026-12-24 16:58": sorts by itself, and Tables, Excel and Numbers read it as a date in every language. */
export function stamp(at: number, zone: string): string {
  let parts: Intl.DateTimeFormatPart[];
  const how = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
  try { parts = new Intl.DateTimeFormat("en-GB", { ...how, timeZone: zone }).formatToParts(at); } catch { parts = new Intl.DateTimeFormat("en-GB", { ...how, timeZone: "UTC" }).formatToParts(at); }
  const of = (type: string): string | undefined => parts.find((p) => p.type === type)?.value;
  return `${of("year")}-${two(of("month"))}-${two(of("day"))} ${two(of("hour"))}:${two(of("minute"))}`;
}
export const zoneNow = (): string => { try { return new Intl.DateTimeFormat("en-GB").resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };

/** The cells of a row, in the order of COLUMNS. Tables makes plain text of what a spreadsheet would run. */
export const cellsOf = (r: LogRow, zone: string, url: string): string[] => [stamp(r.at, zone), r.value, url];
/**
 * A page's words as plain text of a note: no link, tag, code or bold of theirs. Notes has no mark that takes the meaning from the next
 * one (a backslash would be shown), so what begins one is parted or left out.
 */
export const plainWords = (s: string): string => s.replace(/`/g, "'").replace(/\*{2,}|~~+|__+/g, "").replace(/\[(?=\[)|\](?=\()/g, "$& ").replace(/#(?=[\p{L}\p{N}_])/gu, "# ").replace(/\b(https?:)(?=\/\/)/gi, "$1 ");
export const lineOf = (r: LogRow, zone: string): string => `- ${stamp(r.at, zone)}: ${plainWords(r.value)}`;

/** What the log is called: the page's name, as plain words that fit a file, a title and a heading. */
export const logName = (w: Pick<Watch, "title" | "url">): string => cut(clean((w.title || hostName(w.url)).replace(/[\\`*_[\]<>|~#$]/g, " ")), 80) || hostName(w.url);
/** The start of a new note for a log: its name, and the page it is about. */
export const noteStart = (w: Pick<Watch, "title" | "url">): string => `# ${logName(w)}\n\nFrom <${w.url}>`;

// ------------------------------------------------------------------ what is said about it

export const placeName = (to: LogPlace): string => (to.kind === "table" ? to.path.slice(to.path.lastIndexOf("/") + 1) : to.title || "Untitled note");
const rowsWord = (n: number, to: LogPlace): string => `${n.toLocaleString("en-US")} ${to.kind === "table" ? (n === 1 ? "row" : "rows") : n === 1 ? "line" : "lines"}`;
/** "Rates.csv, 12 rows, the last on 2026-12-24 16:58". */
export function logWords(log: PageLog, s: LogState): string {
  const n = s.written;
  return n ? `${placeName(log.to)}, ${rowsWord(n, log.to)}, the last on ${stamp(s.lastAt ?? log.since, log.zone)}` : `${placeName(log.to)}, nothing written yet`;
}
/** What stands in the way, and what became of the rows. "" when all is well. */
export function heldWords(log: PageLog, s: LogState): string {
  if (!s.problem) return "";
  const n = s.waiting.length, kept = n ? ` ${rowsWord(n, log.to)} ${n === 1 ? "waits" : "wait"}, and nothing is lost.` : "";
  return s.missed ? `${s.problem.words} ${rowsWord(n, log.to)} wait, the most Mini keeps, so ${rowsWord(s.missed, log.to)} after them ${s.missed === 1 ? "was" : "were"} left out.` : `${s.problem.words}${kept}`;
}
