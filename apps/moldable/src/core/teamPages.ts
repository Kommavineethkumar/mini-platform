// Notebook pages a team edits together: what a shared page looks like as entries of a room, and reading them back. One entry for
// each page (its title), one for each snippet, and the order in the room's arrangement, so two people in different snippets never
// write over each other. Everything read here was written by someone else's device: it is checked, bounded and cleaned. Pure.
import { coverLines } from "@mini/kit/src/secretCover";
import type { CollabRole } from "@mini/types";
import type { Page, Snippet, SnippetKind } from "./notebook";
import { readQuestion } from "./questions";

export interface PageEntry { v: 1; title: string; /** Who shared it, as they were called then. */ by: string }
/** `made`: when it was added, for the order of the snippets nobody has moved. */
export interface PartEntry { v: 1; kind: SnippetKind; source: string; made: number; /** Who answered the question it is, as they were called then. Counts only while the room says that person wrote it last. */ who?: { id: string; name: string } }
export type TeamEntry = PageEntry | PartEntry;

export interface TeamPage extends Page { by: string }

/** May take away what a teammate left in the team's lists, since that teammate may be gone. */
export const looksAfter = (role: CollabRole): boolean => role === "owner" || role === "admin" || role === "manager";

export const TITLE_MOST = 120;
export const PARTS_MOST = 300;
/** The most that one entry may hold as JSON: the room's own ceiling. */
export const ENTRY_MOST = 64 * 1024;

const ID = "[A-Za-z0-9_-]{1,64}";
// Ids of shared pages start with `w_`, so one is never taken for a page of the person's own (`p_`), whoever made it.
const PAGE = "w_[A-Za-z0-9_-]{1,62}";
const KEY = new RegExp(`^(?:p/(${PAGE})|s/(${PAGE})/(${ID}))$`);
const KINDS: readonly unknown[] = ["text", "script", "example"];

export const pageKey = (page: string): string => `p/${page}`;
export const partKey = (page: string, part: string): string => `s/${page}/${part}`;
export function readKey(key: string): { page: string; part?: string } | null {
  const m = KEY.exec(key);
  return !m ? null : m[1] ? { page: m[1] } : { page: m[2], part: m[3] };
}

const rid = (prefix: string): string => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
export const isTeamId = (id: string | null | undefined): boolean => !!id?.startsWith("w_");
export const newTeamId = (): string => rid("w");
export const newPartId = (): string => rid("s");

// Characters that show nothing or turn the text around them: control characters, line separators, and the marks that reorder
// text, which could make a script read as another one. The joiners stay: emoji and several scripts are written with them.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const cleanText = (s: string): string => s.replace(/\r\n?/g, "\n").replace(HIDDEN, "");
export const cleanLine = (s: string, most: number): string =>
  Array.from(cleanText(s).replace(/[\n\t]/g, " ").replace(/[\u200b\u200e\u200f\u2060]/g, "")).slice(0, most).join("");

/** What a teammate is called on screen. One who calls themselves "You" would read as the reader. */
export const calledBy = (name: string): string => { const by = cleanLine(name, 60).replace(/\s+/g, " ").trim(); return !by || /^you$/i.test(by) ? "A teammate" : by; };

/** Why the room must not take this entry, or null. */
export function entryProblem(key: string, value: unknown): string | null {
  const at = readKey(key), e = value as Record<string, unknown> | null;
  if (!at || !e || typeof e !== "object" || e.v !== 1) return "not part of a notebook page";
  if (!at.part) return typeof e.title === "string" && e.title.length <= TITLE_MOST * 4 && typeof e.by === "string" && e.by.length <= 400 ? null : "not a page title";
  return KINDS.includes(e.kind) && typeof e.source === "string" && Number.isFinite(e.made) ? null : "not a snippet";
}

/** The snippets of a page in order: as arranged, and those the arrangement does not name after them, first made first. */
export function inOrder(parts: (Snippet & { made: number })[], arranged: unknown): Snippet[] {
  const place = new Map((Array.isArray(arranged) ? arranged : []).map((id, i) => [id, i]));
  const at = (s: Snippet) => place.get(s.id) ?? Number.POSITIVE_INFINITY;
  return [...parts]
    .sort((a, b) => (at(a) === at(b) ? a.made - b.made || (a.id < b.id ? -1 : 1) : at(a) - at(b)))
    .map(({ id, kind, source }) => ({ id, kind, source }));
}

export const byTitle = (a: TeamPage, b: TeamPage): number => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1);

/** The pages in a room's entries. A snippet whose page is gone is left out. */
export function pagesOf(entries: readonly { id: string; value: TeamEntry; at: number }[], arrangement: Record<string, unknown>): TeamPage[] {
  const pages = new Map<string, TeamPage & { parts: (Snippet & { made: number })[] }>();
  const parts: { page: string; part: string; value: PartEntry; at: number }[] = [];
  for (const { id, value, at } of entries) {
    const k = readKey(id);
    if (!k || entryProblem(id, value)) continue;
    if (k.part) parts.push({ page: k.page, part: k.part, value: value as PartEntry, at });
    else { const v = value as PageEntry; pages.set(k.page, { id: k.page, title: cleanLine(v.title, TITLE_MOST), by: v.by.trim() && calledBy(v.by), snippets: [], updated: at, parts: [] }); }
  }
  for (const { page, part, value, at } of parts) {
    const p = pages.get(page);
    if (!p) continue;
    p.parts.push({ id: part, kind: value.kind, source: cleanText(value.source), made: value.made });
    p.updated = Math.max(p.updated, at);
  }
  return [...pages.values()]
    .map(({ parts: own, ...p }) => ({ ...p, snippets: inOrder(own, arrangement[p.id]) }))
    .sort(byTitle);
}

/** What a copy of `page` puts in the room: new ids, the words and scripts, nothing else. */
export function entriesOf(page: Pick<Page, "title" | "snippets">, id: string, by: string, now: number): { id: string; value: TeamEntry }[] {
  return [
    { id: pageKey(id), value: { v: 1, title: cleanLine(page.title, TITLE_MOST), by: cleanLine(by, 60).trim() } },
    ...page.snippets.map((s, i) => ({ id: partKey(id, newPartId()), value: { v: 1 as const, kind: s.kind, source: cleanText(s.source), made: now + i } })),
  ];
}

/** The first line of a text that looks like it holds a secret, counted from 1, or 0. */
export const secretLine = (text: string): number => coverLines(cleanText(text).split("\n")).findIndex((ranges) => ranges.length > 0) + 1;

/** Where a page looks like it holds a secret, in words for the screen, or null. */
export function secretInPage({ title, snippets }: Pick<Page, "title" | "snippets">): string | null {
  const [first] = snippets.flatMap((s, i) => { const line = secretLine(s.source); return line ? [`Line ${line} of snippet ${i + 1}`] : []; });
  const where = secretLine(title) ? "The title" : first;
  return where ? `${where} looks like a secret, so this page cannot be shared. Take it out first.` : null;
}

export const entryBytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

/** "3 texts, 2 scripts and 1 example". */
export function countWords(snippets: readonly Snippet[]): string {
  const kinds = snippets.map((s) => (s.kind === "text" && readQuestion(s.source) ? "question" : s.kind));
  const parts = (["text", "question", "script", "example"] as const).flatMap((kind) => {
    const n = kinds.filter((k) => k === kind).length;
    return n ? [`${n} ${kind}${n === 1 ? "" : "s"}`] : [];
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "no snippets";
}

/** Where the caret belongs after `was` became `now` by a change made elsewhere in the text. */
export function movedCaret(was: string, now: string, caret: number): number {
  const most = Math.min(was.length, now.length);
  let start = 0, end = 0;
  while (start < most && was[start] === now[start]) start++;
  while (end < most - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
  if (caret <= start) return caret;
  return caret >= was.length - end ? caret + now.length - was.length : Math.min(caret, now.length - end);
}
