// Several dashboards in one workspace. Pure: what is stored about them, what a change makes of it, and which tabs fit.
//
// The dashboard a person always had is the first one, and stays where every Mini has kept it (`DOC_KEY`), so an older Mini still reads
// it and writes it. The others stand beside it, each under a key of its own (`pageKey`). What they are called, how they look and in what
// order they come is one small list (`PAGES_KEY`), made with the second dashboard. A list that cannot be read, or that a newer Mini
// made, is left alone: then only the first dashboard shows, and nothing is written over the list.
import { DOC_KEY } from "./doc";

export const PAGES_KEY = "dashboard.pages.v1";
export const PAGE_PREFIX = "dashboard.page.v1.";
/** The dashboard that was open last on this Mini. */
export const FRONT_KEY = "dashboard.front.v1";
/** The id of the one kept under `DOC_KEY`. */
export const MAIN = "main";
export const MAX_PAGES = 12;
export const NAME_MAX = 40;

export const PAGE_TONES = ["orange", "blue", "green", "pink", "amber", "teal", "violet", "red"] as const;
export type PageTone = (typeof PAGE_TONES)[number];
export const TONE_WORD: Record<PageTone, string> = { orange: "Orange", blue: "Blue", green: "Green", pink: "Pink", amber: "Amber", teal: "Teal", violet: "Violet", red: "Red" };

export interface Page {
  id: string; name: string;
  /** A name from ui/pageIcons.ts. One this Mini does not know is kept, and drawn as the usual one. */
  icon: string; tone: PageTone;
  /** The id it had before it took the first one's place, so what still names that id finds it. */
  was?: string;
}
export const FIRST: Page = { id: MAIN, name: "Overview", icon: "grid", tone: "orange" };

/** The stored list as it was read. `raw` and `odd` keep what this Mini does not know, for the next write. */
export interface PageList { pages: Page[]; ok: boolean; rest: Record<string, unknown>; raw: Record<string, Record<string, unknown>>; odd: unknown[] }

const ID = /^[\w-]{1,60}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const cleanName = (v: unknown): string => (typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, NAME_MAX).trim() : "");
export const pageKey = (id: string): string => (id === MAIN ? DOC_KEY : PAGE_PREFIX + id);
/** Whose dashboard a storage key holds, or null when it is something else. */
export const pageOfKey = (key: string): string | null => (key === DOC_KEY ? MAIN : key.startsWith(PAGE_PREFIX) ? key.slice(PAGE_PREFIX.length) : null);

export function readPages(raw: unknown): PageList {
  const none = { pages: [FIRST], rest: {}, raw: {}, odd: [] };
  if (raw === undefined || raw === null) return { ...none, ok: true };
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.pages)) return { ...none, ok: false };
  const pages: Page[] = [], byId: PageList["raw"] = {}, odd: unknown[] = [];
  for (const p of raw.pages) {
    const name = isObj(p) ? cleanName(p.name) : "";
    if (!isObj(p) || typeof p.id !== "string" || !ID.test(p.id) || !name || Object.hasOwn(byId, p.id) || pages.length >= MAX_PAGES) { odd.push(p); continue; }
    byId[p.id] = p;
    pages.push({ id: p.id, name, icon: typeof p.icon === "string" && /^[\w-]{1,40}$/.test(p.icon) ? p.icon : FIRST.icon, tone: PAGE_TONES.find((t) => t === p.tone) ?? "orange", ...(typeof p.was === "string" && ID.test(p.was) ? { was: p.was } : {}) });
  }
  // The first one is always there, whatever the list says.
  if (!Object.hasOwn(byId, MAIN)) pages.unshift(FIRST);
  const { v: _v, pages: _p, ...rest } = raw;
  return { pages, ok: true, rest, raw: byId, odd };
}

/** What is stored for a changed list, with what this Mini did not know of it. */
export function pagesFile(list: PageList, pages: readonly Page[]): unknown {
  const known = (p: Page) => (p.was !== undefined ? list.raw[p.was] : undefined) ?? list.raw[p.id] ?? {};
  return { ...list.rest, v: 1, pages: [...pages.map((p) => { const { was: _w, ...kept } = known(p); return { ...kept, ...p }; }), ...list.odd] };
}

/** A name nobody has yet: "Study", then "Study 2". */
export function freeName(want: string, pages: readonly Pick<Page, "name">[]): string {
  const base = cleanName(want) || "New dashboard", has = new Set(pages.map((p) => p.name.toLowerCase()));
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base.slice(0, NAME_MAX - 4).trim()} ${n}`; if (!has.has(name.toLowerCase())) return name; }
}
/** A colour no other dashboard has, while there is one. */
export const freeTone = (pages: readonly Pick<Page, "tone">[], want?: PageTone): PageTone => {
  const free = (t: PageTone) => !pages.some((p) => p.tone === t);
  return want && free(want) ? want : PAGE_TONES.find(free) ?? want ?? "blue";
};

export const pageById = (pages: readonly Page[], id: string | null | undefined): Page | undefined => pages.find((p) => p.id === id) ?? pages.find((p) => p.was !== undefined && p.was === id);

/** The dashboard somebody names: by its name, however it is written, or by its id. */
export function pageNamed(pages: readonly Page[], words: string): Page | undefined {
  const w = cleanName(words).toLowerCase();
  return pages.find((p) => p.name.toLowerCase() === w) ?? pageById(pages, words.trim());
}
/** "Overview", "Home and money" and "Study" */
export const namesOf = (pages: readonly Page[]): string => pages.map((p) => `“${p.name}”`).join(", ").replace(/, ([^,]*)$/, " and $1");

export function movedTo(pages: readonly Page[], id: string, to: number): Page[] {
  const from = pages.findIndex((p) => p.id === id), out = [...pages];
  if (from < 0) return out;
  const [p] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, p);
  return out;
}

/** At most this many tabs stand in the row; the rest are behind More. */
export const MOST_TABS = 5;
/** About how wide a tab is: its picture, its name and the room around them. */
export const tabRoom = (name: string, scale = 1): number => Math.min(196, Math.max(64, 50 + name.length * 7.1 * scale));

/**
 * Which tabs stand in the row and which wait behind More. They keep their order; the one in front is always in the row, in the last
 * place when it would not be there by itself. `width` is the room for tabs alone.
 */
export function splitTabs(pages: readonly Page[], front: string, width: number, scale = 1): { row: Page[]; more: Page[] } {
  let used = 0, n = 0;
  while (n < pages.length && n < MOST_TABS) {
    used += tabRoom(pages[n].name, scale);
    if (n > 0 && used > width) break;
    n++;
  }
  const row = pages.slice(0, n), at = pages.findIndex((p) => p.id === front);
  if (at >= n && n > 0) row[n - 1] = pages[at];
  const shown = new Set(row.map((p) => p.id));
  return { row, more: pages.filter((p) => !shown.has(p.id)) };
}

/** A bare digit typed outside any field goes to that dashboard. */
export function pageDigit(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "defaultPrevented" | "target">): number | null {
  if (!/^[1-9]$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return null;
  return (e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable],[role=textbox],[role=menu],[role=dialog]") ? null : Number(e.key);
}
