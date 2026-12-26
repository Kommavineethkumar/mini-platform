// Reads back the text this app writes for a check-in (`markdown()` in core.ts): "## Completed", "## Up next", "## Blockers",
// with "None" for an empty part. One with answers to the project's own questions begins with "# Check-in", and after the blockers
// each question is a heading of its own. A body in any other shape is not a check-in from this form and reads as null.
import { bare, WITH_ANSWERS, type Update } from "./core";

/** One thing a person wrote: its first line, and any indented lines that belong to it. */
export interface Entry { text: string; more: string[]; lines: string[] }
export interface CheckinParts { done: Entry[]; next: Entry[]; blockers: Entry[] }

const HEADS = ["## Completed", "## Up next", "## Blockers"] as const;
const BULLET = /^\s*(?:[-*•+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/;
/** Words people write in a box to say it is empty. */
const NOTHING = new Set(["none", "nothing", "no", "nil", "na", "n a", "no blockers", "none right now", "nothing right now", "none at the moment"]);

/** Whether a line only says that there is nothing to list. */
export const saysNothing = (line: string): boolean => NOTHING.has(sameWords(line));

/** A line without its bullet, number or checkbox. */
export const bareLine = (line: string): string => line.replace(BULLET, "").trim();

/** What this app adds after a task's name when it writes the line: a date that has passed, or what the task waits on. */
const NOTE = /\s*\((?:was due|waiting on) [^()]*(?:\([^()]*\)[^()]*)*\)\s*$/i;
/** A line's own words, without that note. */
export const withoutNote = (line: string): string => line.replace(NOTE, "").trimEnd() || line;

/** The words of a line, for telling whether two lines say the same thing: no bullet, case, punctuation or added note. */
export function sameWords(line: string): string {
  const text = withoutNote(bareLine(line)).normalize("NFKC").toLowerCase();
  return text.replace(/\p{P}+/gu, " ").replace(/\s+/g, " ").trim() || text;
}

/** Whether a text already has a line with these words. */
export const hasLine = (text: string, line: string): boolean => { const words = sameWords(line); return text.split("\n").some(l => l.trim() && sameWords(l) === words); };

/** `all`: lines that only say that there is nothing count too: "Nothing" is an answer. */
function entries(part: string[], all = false): Entry[] {
  const out: Entry[] = [], seen = new Set<string>();
  let last: Entry | undefined;
  for (const raw of part) {
    const line = raw.trimEnd();
    if (!line.trim()) { last = undefined; continue; }
    if (/^\s/.test(line) && last) { last.more.push(bareLine(line)); last.lines.push(line); continue; }
    const text = bareLine(line), words = sameWords(line);
    if (!text || /^[-*•+]$/.test(text) || (!all && NOTHING.has(words)) || seen.has(words)) { last = undefined; continue; }
    seen.add(words);
    last = { text, more: [], lines: [line.trim()] };
    out.push(last);
  }
  return out;
}

/** The things a box lists while it is being written, each once. */
export const entryLines = (written: string): string[] => entries(written.split("\n")).map(e => e.text);

/** One answer: the question as it was asked, the answer as it was written, and the things it lists. */
export interface AnswerPart { asked: string; lines: string[]; entries: Entry[] }
const HEADING = /^## (?=\S)/;
/** Takes back what `markdown()` put before a person's own line that reads like a heading. */
const plain = (line: string): string => line.replace(/^\\(?=\\*#{1,6}(?:\s|$))/, "");

/** The parts of a check-in with answers, or null when it is not one. The usual three come first and in order, so a question may read like one of them. */
function withAnswers(lines: string[]): { parts: Record<keyof CheckinParts, string[]>; answers: AnswerPart[] } | null {
  if (lines[0]?.trimEnd() !== WITH_ANSWERS) return null;
  const at = lines.flatMap((l, i) => (HEADING.test(l) ? [i] : [])), [first = -1] = at;
  if (HEADS.some((h, i) => lines[at[i] ?? -1]?.trimEnd() !== h) || lines.slice(1, first).some(l => l.trim())) return null;
  const [done = [], next = [], blockers = [], ...rest] = at.map((from, i) => lines.slice(from + 1, at[i + 1]).map(plain));
  const answers = rest.flatMap((part, i): AnswerPart[] => {
    const own = part.join("\n").replace(/^(?:[^\S\n]*\n)+/, "").trimEnd();
    return own ? [{ asked: (lines[at[i + HEADS.length] ?? 0] ?? "").slice(3).trim(), lines: own.split("\n"), entries: entries(own.split("\n"), true) }] : [];
  });
  return { parts: { done, next, blockers }, answers };
}
const linesOf = (body: string): string[] => body.replace(/\r\n?/g, "\n").trim().split("\n");
/** The answers in a check-in, in their order; none in one without, or in a body of another shape. */
export const answersIn = (body: string): AnswerPart[] => withAnswers(linesOf(body))?.answers ?? [];

/** The lines under each heading, as they were written, or null when the body is in another shape (or its headings are repeated, so the parts are not certain). */
export function writtenParts(body: string): Record<keyof CheckinParts, string[]> | null {
  const lines = linesOf(body), more = withAnswers(lines);
  if (more) return more.parts;
  const at = HEADS.map(h => lines.flatMap((l, i) => (l.trimEnd() === h ? [i] : [])));
  const [done, next, blockers] = at.map(found => (found.length === 1 ? found[0] : undefined));
  if (done !== 0 || next === undefined || blockers === undefined || next < done || blockers < next) return null;
  return { done: lines.slice(done + 1, next), next: lines.slice(next + 1, blockers), blockers: lines.slice(blockers + 1) };
}

/** The three parts of a check-in as the things listed in them, each once, or null when the body is in another shape. */
export function parseCheckin(body: string): CheckinParts | null {
  const parts = writtenParts(body);
  return parts && { done: entries(parts.done), next: entries(parts.next), blockers: entries(parts.blockers) };
}

/** Who wrote an update, by the id the portal gives (null when it gives none, so a name is never taken for a person). */
export function authorId(u: Update): string | null {
  const id = (u.author as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? bare(id) || null : null;
}

/** A post Portal confirmed for this author: the receipt keeps only their name, so the id it was checked against is put back. */
export function signedBy(u: Update, author: string | undefined): Update {
  if (!author || authorId(u)) return u;
  const signed = { name: u.author?.name ?? "", id: author };
  return u.author ? { ...u, author: signed } : u;
}

/** How the title of a week's summary begins (weekSummary.ts). */
export const SUMMARY_TITLE = "Summary of the check-ins, ";
/** A post that is put together from others (a weekly check, a release snapshot, a week's summary): nobody checked in with it, so nobody is counted as having. */
export const isAutomatic = (u: Update): boolean => /^Weekly check \d{4}-W\d{2}:/.test(u.title ?? "") || !!u.title?.startsWith(SUMMARY_TITLE) || u.body.startsWith("Release snapshot captured.");

/** Newest first, whatever order the list arrived in. */
export const newestFirst = (feed: readonly Update[]): Update[] => [...feed].sort((a, b) => b.createdAt - a.createdAt);

/** How many updates the list holds at most: what the portal sends for a project, and what this app keeps on the device. */
const FEED_CAP = { shared: 50, local: 200 } as const;
/** Whether older updates than these may exist that this list does not hold. */
export const isCapped = (feed: readonly Update[], shared: boolean): boolean => feed.length >= FEED_CAP[shared ? "shared" : "local"];
