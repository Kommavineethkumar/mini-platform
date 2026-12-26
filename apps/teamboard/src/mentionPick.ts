// Mentions in a task comment as a person sees them: the box holds "@Ben Ode", the comment that is sent holds `@{<their id>}`.
// Which words are a mention is kept beside the text (`marks`), not found again by name, so two people who share a name stay
// two people. Pure: MentionBox.tsx draws it, TaskSheet.tsx sends it.
import { addressParts } from "@mini/types";
import type { Comment, Person } from "./core";

/** One mention in the text: the characters from `at` to `end` stand for the person `id`. */
export interface Mark { at: number; end: number; id: string }
/** What is in the comment box. Marks are in order and never overlap. */
export interface Draft { text: string; marks: readonly Mark[] }
export const EMPTY: Draft = { text: "", marks: [] };

type Named = Pick<Person, "id" | "name">;
/** A name on one line, as an input would hold it. */
const nameOf = (p: Named) => p.name.replace(/\s+/g, " ").trim() || "teammate";
export const token = (id: string) => `@{${id}}`;

/**
 * The draft after the box changed to `text`. A mention the change did not touch moves with its words; one it cut into is plain
 * words from then on, and nobody is told through it. `caret` is where the caret stands after the change: with two equal
 * names it says which one went.
 */
export function edit(draft: Draft, text: string, caret?: number | null): Draft {
  const old = draft.text;
  if (text === old) return draft;
  if (!draft.marks.length) return { text, marks: [] };
  const most = Math.min(old.length, text.length);
  let tail = caret == null ? -1 : text.length - caret;
  if (tail < 0 || tail > most || (tail && old.slice(-tail) !== text.slice(-tail))) {
    tail = 0;
    while (tail < most && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++;
  }
  let head = 0;
  while (head < most - tail && old[head] === text[head]) head++;
  const from = old.length - tail, by = text.length - old.length;
  return { text, marks: draft.marks.flatMap((m) => m.end <= head ? [m] : m.at >= from ? [{ ...m, at: m.at + by, end: m.end + by }] : []) };
}

/** Puts a mention of `person` in place of the characters from `from` to `to`. `caret` is where writing goes on. */
export function putMention(draft: Draft, person: Named, from: number, to: number): { draft: Draft; caret: number } {
  const words = `@${nameOf(person)}`, before = draft.text.slice(0, from), after = draft.text.slice(to);
  const gap = after.startsWith(" ") ? "" : " ";
  const next = edit(draft, `${before}${words}${gap}${after}`, from + words.length + gap.length);
  const mark = { at: from, end: from + words.length, id: person.id };
  const marks = [...next.marks.filter((m) => m.end <= mark.at || m.at >= mark.end), mark].sort((a, b) => a.at - b.at);
  return { draft: { text: next.text, marks }, caret: mark.end + 1 };
}

/** Adds a mention at the end, as the "Mention someone" list does. */
export function addMention(draft: Draft, person: Named): Draft {
  const text = draft.text && !/\s$/.test(draft.text) ? `${draft.text} ` : draft.text;
  return putMention({ ...draft, text }, person, text.length, text.length).draft;
}

/** The comment as it is sent. `tell` is somebody it answers: they are named at the end unless the words already do. */
export function bodyOf(draft: Draft, tell?: Person): string {
  let body = "", at = 0;
  for (const m of draft.marks) { body += draft.text.slice(at, m.at) + token(m.id); at = m.end; }
  body = (body + draft.text.slice(at)).trim();
  return tell && body && !told(body, [tell], "").length ? `${body} ${token(tell.id)}` : body;
}

/** The "@…" being typed at the caret. A name can hold spaces, so it goes on until nobody fits it (`suggestions`). */
export function mentionAt(draft: Draft, caret: number): { from: number; query: string } | null {
  const before = draft.text.slice(0, caret), from = before.lastIndexOf("@");
  if (from < 0 || (from > 0 && !/[\s(]/.test(before.charAt(from - 1)))) return null;
  if (draft.marks.some((m) => m.at <= from && from < m.end)) return null;
  const query = before.slice(from + 1);
  return /^\s|\s\s|[{}\n]/.test(query) || query.length > 60 ? null : { from, query };
}

/** Teammates whose name, a word of it or email starts with what was typed, by name. Never the writer. */
export function suggestions(people: readonly Person[], query: string, meId: string, most = 6): Person[] {
  const q = query.toLocaleLowerCase();
  return people.filter((p) => {
    if (p.id === meId) return false;
    const name = nameOf(p).toLocaleLowerCase();
    return !q || name.startsWith(q) || name.split(" ").some((_, i, all) => i > 0 && all.slice(i).join(" ").startsWith(q)) || !!p.email?.toLocaleLowerCase().startsWith(q);
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id)).slice(0, most);
}

/**
 * The person a reply to `c` tells: who wrote it. Nobody when that is the reader, somebody who is not on this board any more,
 * or a bot that does not belong to the person it wrote for.
 */
export function replyTells(c: Pick<Comment, "author" | "from"> | undefined, people: readonly Person[], meId: string): Person | undefined {
  if (!c?.author || c.author.id === meId) return undefined;
  if (c.from) {
    const bot = addressParts(c.from);
    if (bot?.kind !== "bot" || bot.host !== null || bot.owner !== c.author.id) return undefined;
  }
  return people.find((p) => p.id === c.author.id);
}

/**
 * Who Portal tells about `body`: the forms its own reader knows (crates/mini-portal/src/mentions.rs), so "@Ben" typed by hand
 * counts too. Never the writer.
 */
export function told(body: string, people: readonly Person[], meId: string): Person[] {
  const words = new Set(body.split(/\s+/).map((w) => w.replace(/[,.!:;]+$/, "")));
  return people.filter((p) => p.id !== meId && (body.includes(token(p.id)) || body.includes(`@{user:${p.id}}`)
    || (!!p.email && words.has(`@${p.email}`)) || (!!p.name && words.has(`@${p.name.replaceAll(" ", "")}`))));
}

/** "Ben", "Ben and Cy", "Ben, Cy and 2 others". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}
