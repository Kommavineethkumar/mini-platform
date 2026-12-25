// Turn words into a task, event or card (Labs: the Reader's `labsPassOn`): the mark a passage keeps of what came of it. One key
// per workspace and PDF, on this device, written only when something was made or a mark was taken off. A mark holds the words,
// their page and which thing in which app they became; where that thing stands now is asked of its app and never kept. Pure.
import { leftOut } from "../stored";
import { cut, oneLine } from "../study/model";
import { requirePdfPath } from "../policy";

export type Kind = "task" | "event" | "card";
export const KINDS: readonly Kind[] = ["task", "event", "card"];
export const KIND_WORD: Record<Kind, string> = { task: "Task", event: "Event", card: "Card" };

export interface Mark {
  /** "p" and ten letters or digits, made here. Schedule keeps it as the task `pass:<id>` its event is for. */
  id: string;
  kind: Kind;
  page: number;
  /** The words on that page, spaces folded. A selection that runs on is marked where it starts. */
  quote: string;
  /** Which one it is when the page says the same words more than once, from 0. */
  nth: number;
  title: string;
  /** The task's, event's or card's id in its own app. */
  item: string;
  /** Tasks: the project whose board it was put on, or "" for the workspace's own. Only that board is asked about it. */
  board?: string;
  /** Cards: the deck, which is what Flashcards opens. */
  deck?: string;
  /** Events: when it was made for, on this device's clock (`YYYY-MM-DDTHH:mm`). */
  start?: string;
  end?: string;
  at: number;
}

export const PASS_PREFIX = "mini.reader.passon.v1:";
export const LIMITS = { marks: 200, quote: 2000, title: 200, item: 200 } as const;
export const passKey = (workspace: string, path: string): string => `${PASS_PREFIX}${encodeURIComponent(workspace)}:${encodeURIComponent(path)}`;
export const workspacePrefix = (workspace: string): string => `${PASS_PREFIX}${encodeURIComponent(workspace)}:`;
/** The PDF a key is for, or null when it is no PDF's. */
export function pathOf(key: string, workspace: string): string | null {
  const mine = workspacePrefix(workspace);
  if (!key.startsWith(mine)) return null;
  try { const path = decodeURIComponent(key.slice(mine.length)); return requirePdfPath(path) === path ? path : null; } catch { return null; }
}

const ID = /^p[a-z0-9]{10}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
/** An id of another app: one word, as it was given. */
export const itemId = (v: unknown): string => (typeof v === "string" && v.length > 0 && v.length <= LIMITS.item && !/[\p{Cc}\s]/u.test(v) ? v : "");
export const isStamp = (v: unknown): v is string => typeof v === "string" && STAMP.test(v);

export function markId(random: () => number = Math.random): string {
  let out = "p";
  for (let i = 0; i < 10; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function readMark(v: unknown): Mark | null {
  const r = rec(v), kind = KINDS.find((k) => k === r.kind);
  if (!kind || typeof r.id !== "string" || !ID.test(r.id) || !Number.isSafeInteger(r.page) || (r.page as number) < 1) return null;
  const quote = typeof r.quote === "string" ? oneLine(r.quote).slice(0, LIMITS.quote) : "", item = itemId(r.item);
  if (!quote || !item) return null;
  const deck = itemId(r.deck);
  return {
    id: r.id, kind, page: r.page as number, quote, item,
    nth: Number.isSafeInteger(r.nth) && (r.nth as number) > 0 ? Math.min(r.nth as number, 9999) : 0,
    title: (typeof r.title === "string" && cut(oneLine(r.title), LIMITS.title)) || KIND_WORD[kind],
    ...(kind === "task" ? { board: itemId(r.board) } : {}),
    ...(kind === "card" && deck ? { deck } : {}),
    ...(kind === "event" && isStamp(r.start) && isStamp(r.end) ? { start: r.start, end: r.end } : {}),
    at: typeof r.at === "number" && Number.isFinite(r.at) && r.at > 0 ? r.at : 0,
  };
}

/** What was stored, each mark checked on its own: a bad one is left out, never the lot. Oldest first, the order they were made in. */
export function readMarks(stored: unknown): Mark[] {
  const r = rec(stored), seen = new Set<string>(), out: Mark[] = [];
  if (r.v !== 1 || !Array.isArray(r.marks)) return out;
  for (const raw of r.marks) {
    if (out.length >= LIMITS.marks) break;
    const m = readMark(raw);
    if (m && !seen.has(m.id)) { seen.add(m.id); out.push(m); }
  }
  return out;
}
/** The same in place of `stored`: a mark that could not be read stays with the rest. Throws when none could. */
export const writeMarksOver = (stored: unknown, marks: readonly Mark[]): { v: 1; marks: readonly unknown[] } =>
  ({ v: 1, marks: [...marks, ...leftOut(stored, "marks", readMarks(stored).map((m) => m.id))] });
export const writeMarks = (marks: readonly Mark[]): { v: 1; marks: readonly Mark[] } => ({ v: 1, marks });

/** With this mark. One that is there already stays as it is. */
export const withMark = (marks: readonly Mark[], m: Mark, index = marks.length): readonly Mark[] =>
  marks.some((x) => x.id === m.id) || marks.length >= LIMITS.marks ? marks : [...marks.slice(0, index), m, ...marks.slice(index)];
export const withoutMark = (marks: readonly Mark[], id: string): readonly Mark[] => (marks.some((m) => m.id === id) ? marks.filter((m) => m.id !== id) : marks);

/** The marks as the PDF is read: by page, then as they were made. */
export const inOrder = (marks: readonly Mark[], pageOf: (m: Mark) => number): Mark[] => [...marks].sort((a, b) => pageOf(a) - pageOf(b) || a.at - b.at || (a.id < b.id ? -1 : 1));
/** The mark after this one, round to the first. */
export function nextMark(ordered: readonly Mark[], after: string | null): Mark | undefined {
  return ordered[(ordered.findIndex((m) => m.id === after) + 1) % ordered.length];
}
