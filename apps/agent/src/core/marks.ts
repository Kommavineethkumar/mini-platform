// Highlights in answers, and the messages pinned to the top of a chat. One record for each chat, so a chat that is deleted takes its
// own with it. A highlight is known by its own words (@mini/sdk/passage, as in Articles), never by a place alone, so it is found again
// when the answer is drawn anew. The colours and their names are those of the Browser and of Articles. Pure, no DOM.
import type { Anchor } from "@mini/sdk/passage";

export const MARK_COLORS = ["yellow", "blue", "pink", "green"] as const;
export type MarkColor = (typeof MARK_COLORS)[number];
export const MARK_NAMES: Record<MarkColor, string> = { yellow: "Yellow", blue: "Blue", pink: "Pink", green: "Green" };

export interface Mark extends Anchor {
  id: string;
  /** The answer it is in: its item in the chat. */
  item: string;
  color: MarkColor;
  at: number;
  /** The person's own words about it. */
  note?: string;
  tags?: string[];
}
/** A message or an answer kept at the top of its chat, by its first words. */
export interface Pin { item: string; who: "you" | "agent"; text: string; at: number }
export interface ChatMarks { marks: Mark[]; pins: Pin[] }
export const NO_MARKS: ChatMarks = { marks: [], pins: [] };

export const MARKS = { perChat: 200, pins: 10, /** Characters of one passage, of its note and of a tag. Articles keeps as much. */ text: 1200, note: 1000, tag: 32, tags: 8 } as const;
export const MARKS_PREFIX = "ui:marks:";
export const marksKey = (chat: string): string => `${MARKS_PREFIX}${chat}`;

export const isMarkColor = (v: unknown): v is MarkColor => typeof v === "string" && (MARK_COLORS as readonly string[]).includes(v);
const str = (v: unknown): v is string => typeof v === "string";
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const isMark = (v: unknown): v is Mark => {
  const m = v as Mark | null;
  return typeof m === "object" && !!m && str(m.id) && str(m.item) && str(m.text) && !!m.text.trim() && str(m.before) && str(m.after) && num(m.place) && num(m.at) && isMarkColor(m.color)
    && (m.note === undefined || str(m.note)) && (m.tags === undefined || (Array.isArray(m.tags) && m.tags.every(str)));
};
export const isPin = (v: unknown): v is Pin => {
  const p = v as Pin | null;
  return typeof p === "object" && !!p && str(p.item) && str(p.text) && num(p.at) && (p.who === "you" || p.who === "agent");
};

/** A chat's record as stored. What cannot be read is left out here, and stays where it is (`leftOut`, stored.ts). */
export function readMarks(raw: unknown): ChatMarks {
  const r = raw as { marks?: unknown; pins?: unknown } | null | undefined;
  if (typeof r !== "object" || !r) return NO_MARKS;
  return { marks: Array.isArray(r.marks) ? r.marks.filter(isMark) : [], pins: Array.isArray(r.pins) ? r.pins.filter(isPin) : [] };
}
export const noneLeft = (m: ChatMarks): boolean => !m.marks.length && !m.pins.length;

const words = (v: string): string => v.replace(/\r\n?/g, "\n").trim();
export const cleanNote = (v: string | undefined): string | undefined => words(v ?? "").slice(0, MARKS.note).trim() || undefined;

/** Tags from what was typed: with commas or as #words, each once, whatever its case. */
export function tagsFrom(typed: string): string[] {
  const out: string[] = [];
  for (const one of typed.split(/[,\n]|(?:^|\s)#/)) {
    const tag = one.replace(/^#+/, "").replace(/\s+/g, " ").trim().slice(0, MARKS.tag).trim();
    if (tag && !out.some((t) => t.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out.slice(0, MARKS.tags);
}

const withWords = (m: Mark, note: string | undefined, tags: readonly string[] | undefined): Mark => {
  const { note: _n, tags: _t, ...bare } = m, clean = cleanNote(note), some = tagsFrom((tags ?? []).join(","));
  return { ...bare, ...(clean ? { note: clean } : {}), ...(some.length ? { tags: some } : {}) };
};

/** The list with `m` in it, in place of those it lies over: their notes and tags go on in it. */
export function addMark(all: ChatMarks, m: Mark, instead: readonly string[] = []): ChatMarks {
  const under = all.marks.filter((x) => x.item === m.item && instead.includes(x.id)), rest = all.marks.filter((x) => !under.includes(x));
  if (rest.length >= MARKS.perChat) throw new Error(`A chat holds up to ${MARKS.perChat} highlights. Remove one first.`);
  const notes = [m.note, ...under.map((x) => x.note)].filter((n): n is string => !!n);
  return { ...all, marks: [...rest, withWords(m, [...new Set(notes)].join("\n"), [...(m.tags ?? []), ...under.flatMap((x) => x.tags ?? [])])] };
}
export function changeMark(all: ChatMarks, id: string, change: { color?: MarkColor; note?: string; tags?: readonly string[] }): ChatMarks {
  return { ...all, marks: all.marks.map((m) => (m.id !== id ? m : withWords({ ...m, color: change.color ?? m.color }, change.note ?? m.note, change.tags ?? m.tags))) };
}
export const dropMark = (all: ChatMarks, id: string): ChatMarks => ({ ...all, marks: all.marks.filter((m) => m.id !== id) });
/** Put back what was taken off or lay under another: as it was, and what stands in its place goes. */
export const restoreMarks = (all: ChatMarks, was: readonly Mark[], instead?: string): ChatMarks =>
  ({ ...all, marks: [...all.marks.filter((m) => m.id !== instead && !was.some((w) => w.id === m.id)), ...was] });

const PIN_TEXT = 200;
export function addPin(all: ChatMarks, p: Pin): ChatMarks {
  if (all.pins.some((x) => x.item === p.item)) return all;
  if (all.pins.length >= MARKS.pins) throw new Error(`A chat keeps up to ${MARKS.pins} messages at its top. Unpin one first.`);
  const line = p.text.replace(/\s+/g, " ").trim();
  return { ...all, pins: [...all.pins, { ...p, text: line.length > PIN_TEXT ? `${line.slice(0, PIN_TEXT).trimEnd()}…` : line }] };
}
export const dropPin = (all: ChatMarks, item: string): ChatMarks => ({ ...all, pins: all.pins.filter((p) => p.item !== item) });

/** In the order they stand in the chat. An answer that is not in it any more comes last. */
export function inChatOrder<T extends Pick<Mark, "item" | "place" | "at">>(marks: readonly T[], items?: readonly string[]): T[] {
  const at = (x: T) => { const i = items?.indexOf(x.item) ?? -1; return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return [...marks].sort((a, b) => at(a) - at(b) || (a.item === b.item ? a.place - b.place : a.at - b.at));
}

// ---------------------------------------------------------------- the page of all of them

export interface MarkedChat { chat: string; title: string; marks: Mark[]; /** When the newest was made. */ at: number }
export interface MarkFilter { query: string; color?: MarkColor | undefined; tag?: string | undefined }

/** The chats with highlights, the one marked last first. A chat that is not in the list any more is left out. */
export function markedChats(all: Readonly<Record<string, ChatMarks | undefined>>, titles: ReadonlyMap<string, string>): MarkedChat[] {
  return Object.entries(all).flatMap(([chat, m]) => {
    const title = titles.get(chat);
    return m?.marks.length && title !== undefined ? [{ chat, title, marks: [...m.marks].sort((a, b) => b.at - a.at), at: Math.max(...m.marks.map((x) => x.at)) }] : [];
  }).sort((a, b) => b.at - a.at);
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Every word typed is in the passage, its note, its tags or the name of its chat. */
export function findMarks(chats: readonly MarkedChat[], f: MarkFilter): MarkedChat[] {
  const typed = f.query.toLowerCase().split(/\s+/).map((w) => w.replace(/^#/, "")).filter(Boolean);
  return chats.flatMap((c) => {
    const marks = c.marks.filter((m) => {
      if ((f.color && m.color !== f.color) || (f.tag !== undefined && !m.tags?.some((t) => same(t, f.tag ?? "")))) return false;
      const all = `${m.text}\n${m.note ?? ""}\n${(m.tags ?? []).join("\n")}\n${c.title}`.toLowerCase();
      return typed.every((w) => all.includes(w));
    });
    return marks.length ? [{ ...c, marks }] : [];
  });
}
/** Every tag in use and how often, the most used first. */
export function tagCounts(chats: readonly MarkedChat[]): { tag: string; count: number }[] {
  const seen = new Map<string, { tag: string; count: number }>();
  for (const c of chats) for (const m of c.marks) for (const tag of m.tags ?? []) {
    const k = tag.toLowerCase(), was = seen.get(k);
    if (was) was.count++; else seen.set(k, { tag, count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Highlights as Markdown to paste or hand over: each passage a quote, the person's note under it, which says whose words it is, and its tags. */
export function marksMarkdown(marks: readonly Pick<Mark, "text" | "note" | "tags">[]): string {
  return marks.map((m) => [
    m.text.split("\n").map((l) => `> ${l}`).join("\n>\n"),
    m.note ? `My note: ${m.note}` : "",
    m.tags?.length ? m.tags.map((t) => `#${t.replace(/\s+/g, "-")}`).join(" ") : "",
  ].filter(Boolean).join("\n\n")).join("\n\n");
}
/** Several chats in one piece: each under its name. */
export const chatsMarkdown = (chats: readonly MarkedChat[]): string =>
  chats.length === 1 && chats[0] ? marksMarkdown(chats[0].marks) : chats.map((c) => `## ${c.title}\n\n${marksMarkdown(c.marks)}`).join("\n\n");

/** What the message box holds for "Make flashcards": the person reads it over and sends it. */
export const flashcardsPrompt = (chats: readonly MarkedChat[]): string =>
  `Make flashcards from these highlights. One fact on each card, a short question on the front and a short answer on the back. Use only what they say.\n\n${chatsMarkdown(chats)}`;
