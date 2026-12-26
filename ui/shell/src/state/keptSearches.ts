// Searches a person kept in the command bar, to run again in one press: "budget" in Notes, or "Q3" everywhere. A search belongs to
// the workspace it was made in. Kept as "Pick up again" and the person's own words are (state/openedLately.ts, state/foundWords.ts):
// on this device only. What a search found last time is kept as short marks that say nothing of what was found, only so that the
// next answer can tell what is new.
import { signal } from "@preact/signals";
import { headOf } from "./headOf";
import type { CrossKind } from "./crossSearch";
import { fold } from "./words";

export const KEPT_KEY = "mini.palette.searches";
/** The most for one workspace, and over all of them. */
export const KEPT_PER_WORKSPACE = 20;
export const KEPT_MAX = 100;
export const KEPT_NAME_MAX = 60;
const QUERY_MAX = 200, MARKS_MAX = 400;

/** `place`: the word of the place it looks in (frame/palette/typedPlace.ts); absent for everywhere. `seen`: marks of what it found when it was last opened; absent until it was asked once. */
export interface KeptSearch { id: string; ws: string; q: string; place?: string; name?: string; at: number; seen?: string[] }

const line = (v: unknown, max: number): string => (typeof v === "string" ? headOf(v.replace(/[\s\p{Cc}]+/gu, " ").trim(), max).trim() : "");
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

function readOne(v: unknown): KeptSearch | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<KeptSearch>, q = line(o.q, QUERY_MAX), name = line(o.name, KEPT_NAME_MAX);
  if (!text(o.id, 40) || typeof o.ws !== "string" || o.ws.length > 2000 || !q || typeof o.at !== "number" || !Number.isFinite(o.at) || (o.place !== undefined && !text(o.place, 200))) return null;
  const seen = Array.isArray(o.seen) ? o.seen.filter((m): m is string => text(m, 16)).slice(0, MARKS_MAX) : undefined;
  return { id: o.id, ws: o.ws, q, ...(o.place ? { place: o.place } : {}), ...(name ? { name } : {}), at: o.at, ...(seen ? { seen } : {}) };
}
export const readKept = (v: unknown): KeptSearch[] => {
  const ids = new Set<string>();
  return (Array.isArray(v) ? v : []).flatMap((x) => { const k = readOne(x); if (!k || ids.has(k.id)) return []; ids.add(k.id); return [k]; }).slice(0, KEPT_MAX);
};

const same = (a: string, b: string): boolean => fold(a).trim().replace(/\s+/g, " ") === fold(b).trim().replace(/\s+/g, " ");
/** The search as it is kept already. */
export const keptAs = (list: readonly KeptSearch[], ws: string, q: string, place?: string): KeptSearch | undefined =>
  q.trim() ? list.find((k) => k.ws === ws && k.place === place && same(k.q, q)) : undefined;
export const keptIn = (list: readonly KeptSearch[], ws: string): KeptSearch[] => list.filter((k) => k.ws === ws).sort((a, b) => b.at - a.at);
/** What it is called: the person's name for it, or its words. */
export const keptTitle = (k: Pick<KeptSearch, "name" | "q">): string => k.name ?? k.q;

// ---------------------------------------------------------------- what is new

/** Things that come and go as a person works, or that the search itself makes: no news. */
const NO_NEWS: ReadonlySet<CrossKind | "thing"> = new Set<CrossKind | "thing">(["tab", "history", "recent", "session"]);
export interface Found { id: string; kind: CrossKind | "thing" }

/** A short mark of an id: enough to know it again on this device, and nothing to read. */
export function markOf(id: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < id.length; i++) { const c = id.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const tells = (f: Found): boolean => !NO_NEWS.has(f.kind);
export const marksOf = (found: readonly Found[]): string[] => found.filter(tells).map((f) => markOf(f.id)).slice(0, MARKS_MAX);
/**
 * The ids that were not found before. A kind of which `cap` came back is cut short by its app, so one that moved up into sight
 * there cannot be told from a new one, and none of that kind is called new.
 */
export function newOnes(seen: readonly string[] | undefined, found: readonly Found[], cap: number): Set<string> {
  if (!seen) return new Set();
  const had = new Set(seen), per = new Map<string, number>();
  for (const f of found) per.set(f.kind, (per.get(f.kind) ?? 0) + 1);
  return new Set(found.filter((f) => tells(f) && (per.get(f.kind) ?? 0) < cap && !had.has(markOf(f.id))).map((f) => f.id));
}

// ---------------------------------------------------------------- this device

export const keptSearches = signal<readonly KeptSearch[]>([]);

/** Read the device again: another window may have changed it. */
export function reloadKept(): void {
  try {
    const next = readKept(JSON.parse(localStorage.getItem(KEPT_KEY) ?? "[]"));
    if (JSON.stringify(next) !== JSON.stringify(keptSearches.peek())) keptSearches.value = next;
  } catch { /* nothing readable: what this window has stands */ }
}

function write(next: readonly KeptSearch[]): boolean {
  try {
    if (next.length) localStorage.setItem(KEPT_KEY, JSON.stringify(next));
    else localStorage.removeItem(KEPT_KEY);
  } catch { return false; }
  keptSearches.value = next;
  return true;
}
const NOT_SAVED = "Mini could not save that.";
const fresh = (): string => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Keep a search. Answers it, or a sentence that says why not. */
export function keepSearch(ws: string, q: string, place?: string, now = Date.now()): KeptSearch | string {
  reloadKept();
  const list = keptSearches.peek(), words = line(q, QUERY_MAX), had = keptAs(list, ws, words, place);
  if (had) return had;
  if (!words) return "Type what to look for first, then keep the search.";
  if (keptIn(list, ws).length >= KEPT_PER_WORKSPACE || list.length >= KEPT_MAX) return `You have kept ${keptIn(list, ws).length} searches here, which is the most Mini keeps. Remove one first.`;
  const k: KeptSearch = { id: fresh(), ws, q: words, ...(place ? { place } : {}), at: now };
  return write([...list, k]) ? k : NOT_SAVED;
}
const change = (id: string, to: (k: KeptSearch) => KeptSearch): string | null => {
  reloadKept();
  const list = keptSearches.peek();
  if (!list.some((k) => k.id === id)) return "That search is not kept any more.";
  return write(list.map((k) => (k.id === id ? to(k) : k))) ? null : NOT_SAVED;
};
/** Another name for it; an empty one gives it its own words back. Answers why not, or null. */
export const nameSearch = (id: string, name: unknown): string | null => change(id, ({ name: _was, ...k }) => { const n = line(name, KEPT_NAME_MAX); return n && n !== k.q ? { ...k, name: n } : k; });
/** What it found has been looked at. `opened`: by the person, which also puts it first. */
export const sawSearch = (id: string, marks: string[] | null, opened?: number): string | null => change(id, (k) => ({ ...k, ...(marks ? { seen: marks } : {}), ...(opened ? { at: opened } : {}) }));
/** Take it off. Answers what puts it back where it was, or null when it was not there. */
export function forgetSearch(id: string): (() => boolean) | null {
  reloadKept();
  const list = keptSearches.peek(), at = list.findIndex((k) => k.id === id), gone = list[at];
  if (!gone || !write(list.filter((k) => k.id !== id))) return null;
  return () => { reloadKept(); const now = keptSearches.peek(); return !!keptAs(now, gone.ws, gone.q, gone.place) || write([...now.slice(0, at), gone, ...now.slice(at)]); };
}
export const clearKept = (): void => { write([]); };
