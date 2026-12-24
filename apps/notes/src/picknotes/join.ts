// Pick several notes (Labs): many notes as one. Each note's title becomes a heading with its words under it. Pure, and nothing
// that was written is lost: a first line that is more than a title (a to-do, a quote, a very long line) stays in the words too.
import { extractWikiLinks, titleOf, titleSpan, type Note } from "../core";

export type Joined = Pick<Note, "id" | "text" | "createdAt">;
export type JoinOrder = "listed" | "oldest" | "title";

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^(\s{0,3})(#{1,6})(\s.*)?$/;

/** A note's title for a heading, and the rest of its words. */
export function splitTitle(text: string): { title: string; body: string } {
  const title = titleOf(text), at = titleSpan(text);
  if (!at) return { title, body: text.trim() };
  const start = text.lastIndexOf("\n", at.start - 1) + 1, found = text.indexOf("\n", at.end), end = found < 0 ? text.length : found;
  // The line goes up into the heading only when the heading says all of it: a plain first line, or one that was a heading. One that
  // begins a table or a block of code belongs to what is under it.
  const whole = !FENCE.test(text.slice(start, end)) && !title.includes("|") && text.slice(at.start, at.end) === title && !text.slice(at.end, end).trim() && /^\s*(?:#{1,6}\s+)?$/.test(text.slice(start, at.start));
  return { title, body: (whole ? text.slice(0, start) + text.slice(end) : text).replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd() };
}

/** The words as they stand under a heading: their own headings go below it, and a block of code left open is closed, so it does not take in the next note. */
export function underHeading(body: string): string {
  const lines = body.split("\n");
  let fence: string | null = null, top = 7;
  const headings: number[] = [];
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, ""), mark = line.match(FENCE);
    if (fence) { if (mark?.[1]?.[0] === fence[0] && (mark[1]?.length ?? 0) >= fence.length && !mark[2]?.trim()) fence = null; continue; }
    if (mark?.[1]) { fence = mark[1]; continue; }
    const level = line.match(HEADING)?.[2]?.length;
    if (level) { headings.push(i); top = Math.min(top, level); }
  }
  const down = Math.max(0, 3 - top);
  if (down) for (const i of headings) lines[i] = (lines[i] ?? "").replace(/#{1,6}/, (marks) => "#".repeat(Math.min(6, marks.length + down)));
  return lines.join("\n") + (fence ? `\n${fence}` : "");
}

/** The new note: its title, then each note under a heading of its own title, in this order. */
export function joinNotes(notes: readonly Pick<Joined, "text">[], title: string): string {
  const parts = notes.map((note) => { const { title: name, body } = splitTitle(note.text); return `## ${name}${body ? `\n\n${underHeading(body)}` : ""}`; });
  const head = title.replace(/\s+/g, " ").trim();
  return `${[...(head ? [`# ${head}`] : []), ...parts].join("\n\n")}\n`;
}

/** The title offered for the new note, by the note that stands first. */
export function suggestTitle(notes: readonly Pick<Joined, "text">[]): string {
  const first = notes[0] ? splitTitle(notes[0].text).title : "";
  return notes.length > 1 ? `${first} and ${notes.length - 1} more` : first;
}

const collator = typeof Intl !== "undefined" && Intl.Collator ? new Intl.Collator(undefined, { sensitivity: "base", numeric: true }) : null;
export function orderNotes<T extends Joined>(listed: readonly T[], order: JoinOrder): T[] {
  if (order === "listed") return [...listed];
  if (order === "oldest") return [...listed].sort((a, b) => a.createdAt - b.createdAt);
  const keyed = listed.map((note) => ({ note, title: titleOf(note.text) }));
  return keyed.sort((a, b) => (collator ? collator.compare(a.title, b.title) : a.title.localeCompare(b.title))).map((row) => row.note);
}

export function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list], [item] = next.splice(from, 1);
  if (item === undefined || to < 0 || to >= list.length) return [...list];
  next.splice(to, 0, item);
  return next;
}

/** Other notes that link to one of these by its title: their links open nothing once it is in Trash. */
export function linkedFrom(notes: readonly Joined[], all: readonly Pick<Note, "id" | "text">[]): number {
  const mine = new Set(notes.map((note) => note.id)), titles = new Set(notes.map((note) => titleOf(note.text).trim().toLowerCase()));
  return all.filter((note) => !mine.has(note.id) && note.text.includes("[[") && extractWikiLinks(note.text).some((link) => titles.has(link.toLowerCase()))).length;
}
