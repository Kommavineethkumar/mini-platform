// Something shared with Board as text (the `share.text` intent, or a press of "Send to…" in Mini's launcher) as a new task: the
// title from its first line, the rest as notes, and the way back to where it came from. Pure; everything in it is another app's words.
//
// A page it came from goes under the notes as a link. A note cannot be a link in a task's text, so it is linked work
// (linkedWork.ts): the worker has no room to keep links in, so it leaves the link waiting in Board's own storage on this device, and
// the board keeps it on the task the next time it is open. A chat or a file has no link of its own on a board.
import { WORK_TITLE_MAX, linkOf, readLink, type WorkLink } from "./linkedWork";

export const SHARED_TITLE_MAX = 200;
/** As many characters as Board writes into a task's notes anywhere else (steps.ts, listTasks.ts). */
export const SHARED_NOTES_MAX = 10_000;
const CUT = "\n\n(The rest was too long for a task.)";

export interface SharedTask { title: string; notes: string; /** The note it came from. */ note?: { id: string; title: string } }

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim() : "");
const oneLine = (v: unknown): string => text(v).replace(/\s+/g, " ").trim();
/** A line without the marks Markdown starts it with: "## Trip" and "- [ ] Trip" are called "Trip". */
const unmarked = (line: string): string => line.replace(/^\s*(?:#{1,6}(?:\s+|$)|>\s*|[-*+]\s+(?:\[[ xX]\]\s+)?)+/, "").replace(/\*\*(.+?)\*\*/g, "$1").replace(/\s+/g, " ").trim();
const clip = (s: string, max: number): string => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join("").trimEnd()}…` : s; };

/** The page the words are from, or null. A worker has no `URL`, so this reads the address as text: http(s), one word, nobody's name or password in it. */
const pageOf = (v: unknown): string | null => { const url = typeof v === "string" ? v.trim() : ""; return url.length <= 2048 && /^https?:\/\/[^\s/?#@<>"]+(?:[/?#][^\s<>"]*)?$/i.test(url) ? url : null; };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The task a share becomes, or null when it has no words in it. */
export function sharedTask(input: unknown): SharedTask | null {
  const d = rec(input), from = rec(d.source), noteId = rec(rec(d.back).params).noteId;
  // The way back Mini gives with what it sends (CONTRACT § 3.8, `back`), or the note's own place where an app says that.
  const note = typeof noteId === "string" && noteId ? noteId : from.kind === "note" && typeof from.id === "string" ? from.id : "";
  const body = text(d.text), named = oneLine(d.title);
  const lines = body.split("\n"), at = lines.findIndex((l) => unmarked(l));
  const first = unmarked(lines[at] ?? "");
  const whole = named || first;
  if (!whole) return null;
  const title = clip(whole, SHARED_TITLE_MAX);
  // The first line is not said twice, unless the title could not hold all of it.
  let notes = at >= 0 && first === whole && title === whole ? lines.slice(at + 1).join("\n").trim() : body;
  const url = pageOf(from.kind === "page" ? from.url : d.url), called = oneLine(from.kind === "page" ? from.title : d.sourceTitle);
  const page = url && !body.includes(url) ? (called && called !== title ? `${clip(called, 120)}: ${url}` : `From ${url}`) : "";
  const room = SHARED_NOTES_MAX - (page ? page.length + 2 : 0);
  if (notes.length > room) notes = `${notes.slice(0, room - CUT.length).trimEnd()}${CUT}`;
  return {
    title, notes: [notes, page].filter(Boolean).join("\n\n"),
    ...(note ? { note: { id: note, title: (from.kind === "note" && oneLine(from.title)) || named || title } } : {}),
  };
}

// ---------------------------------------------------------------- the link to a note, until the board is open

/** Board's own storage on this device, in the workspace the task was made in. */
export const WAITING_KEY = "links:waiting:v1";
const WAITING_MOST = 50;

export const noteLink = (task: string, note: { id: string; title: string }, at: number): WorkLink | null => {
  const link = linkOf(task, { from: "notes", title: clip(note.title, WORK_TITLE_MAX), back: { noteId: note.id } }, at);
  return link && readLink(link.key, link);
};
/** The links that wait, oldest first; anything else in there is left out. */
export const readWaiting = (v: unknown): WorkLink[] =>
  (Array.isArray(v) ? v : []).flatMap((x: unknown) => { const link = x && typeof x === "object" ? readLink(String((x as { key?: unknown }).key), x) : null; return link ? [link] : []; }).slice(-WAITING_MOST);
export const withWaiting = (v: unknown, link: WorkLink): WorkLink[] => [...readWaiting(v).filter((x) => x.key !== link.key), link].slice(-WAITING_MOST);
