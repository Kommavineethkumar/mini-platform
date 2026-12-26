// The articles a team workspace or project reads together: the rules, without a page or a room.
//
// The room "reading" holds small entries, so that people do not write over each other:
//   a:<article>            its address, title and site, who shared it and, if they wrote one, a line on why. Never its text.
//   r:<article>:<person>   "I've read this": only that person's own word counts, so nobody can say it in someone else's name
// <article> is the id its saved copy and its highlights have (highlights.ts), so the same page shared twice is one entry.
import { articleId } from "./highlights";
import { absolute, withoutHash, withoutTracking } from "./url";

export const READING_ROOM = "reading";
/** Far under what a room holds, with everyone's marks. */
export const READING_MAX = 300;
export const WHY_MAX = 280;
const TITLE_MAX = 300, NAME_MAX = 200;

export interface Person { id: string; name: string }
export interface SharedArticle { url: string; title: string; site: string; why?: string; who: Person; at: number }
export interface ReadMark { name: string }
export type ReadingValue = SharedArticle | ReadMark;
export interface ReadingEntry { id: string; value: ReadingValue; by: string }
/** `ifSeq` is the version a change was made on, 0 for "not there yet": the Portal refuses it once somebody else has been there. */
export type ReadingOp = { op: "set"; id: string; value: ReadingValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export const articleKey = (id: string): string => `a:${id}`;
export const readKey = (id: string, person: string): string => `r:${id}:${person}`;
const KEY = /^([ar]):([A-Za-z0-9_-]{1,60})(?::(.{1,200}))?$/;
export function readingKeyOf(key: string): { kind: "a" | "r"; article: string; person?: string } | null {
  const m = KEY.exec(key), kind = m?.[1] as "a" | "r";
  return m && (kind === "r") === (m[3] !== undefined) ? { kind, article: m[2] as string, ...(m[3] ? { person: m[3] } : {}) } : null;
}

/** One line for the page: a name or a title that somebody else wrote. */
const line = (s: string, most: number): string => [...s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, most).join("");
export const cleanName = (s: string): string => line(s, 80) || "Someone";
/** The address as the team gets it: the page itself, without the part after "#" and what only says where readers come from. */
export const sharedAddress = (url: string | undefined): string | null => { const a = absolute(url); return a ? withoutHash(withoutTracking(a)) : null; };

const text = (v: unknown, most: number): v is string => typeof v === "string" && v.length <= most;
/** For the room: why a value is not one of ours, or null. */
export function readingProblem(id: string, v: unknown): string | null {
  const key = readingKeyOf(id);
  if (!key) return "id";
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "value";
  const x = v as Partial<SharedArticle> & Partial<ReadMark>;
  if (key.kind === "r") return text(x.name, NAME_MAX) ? null : "name";
  // Its address is opened and fetched: only a plain web address, and the one its id is made from.
  if (typeof x.url !== "string" || sharedAddress(x.url) !== x.url || articleId(x.url) !== key.article) return "url";
  if (!text(x.title, TITLE_MAX) || !line(x.title, TITLE_MAX)) return "title";
  if (!text(x.site, NAME_MAX)) return "site";
  if (x.why !== undefined && !text(x.why, WHY_MAX)) return "why";
  if (!x.who || !text(x.who.id, NAME_MAX) || !text(x.who.name, NAME_MAX)) return "who";
  return typeof x.at === "number" && Number.isFinite(x.at) ? null : "at";
}

/** What a person shares, ready for the room. Null for what has no web address. */
export function toShare({ url, title, site, why }: { url: string; title: string; site: string; why: string }, who: Person, at: number): { id: string; value: SharedArticle } | null {
  const address = sharedAddress(url), id = articleId(address ?? undefined);
  if (!address || !id) return null;
  const note = line(why, WHY_MAX).slice(0, WHY_MAX), short = (s: string, most: number) => line(s, most).slice(0, most);
  return { id, value: { url: address, title: short(title, TITLE_MAX) || short(address, TITLE_MAX), site: short(site, NAME_MAX), ...(note ? { why: note } : {}), who: { id: who.id, name: short(who.name, NAME_MAX) }, at } };
}

export interface TeamArticle extends SharedArticle { id: string; /** Who said they read it, the person first. */ readers: Person[]; read: boolean; mine: boolean }

/** The list as `me` sees it, the newest first. */
export function readReading(entries: readonly ReadingEntry[], me: string): TeamArticle[] {
  const list = new Map<string, TeamArticle>();
  for (const e of entries) {
    const k = readingKeyOf(e.id);
    if (k?.kind !== "a") continue;
    const v = e.value as SharedArticle;
    list.set(k.article, { ...v, title: line(v.title, TITLE_MAX), site: line(v.site, NAME_MAX), ...(v.why ? { why: line(v.why, WHY_MAX) } : {}), who: { id: v.who.id, name: cleanName(v.who.name) }, id: k.article, readers: [], read: false, mine: v.who.id === me });
  }
  for (const e of entries) {
    const k = readingKeyOf(e.id), a = k?.kind === "r" && k.person === e.by ? list.get(k.article) : undefined;
    if (!a) continue;
    const who = { id: e.by, name: cleanName((e.value as ReadMark).name) };
    if (e.by === me) { a.read = true; a.readers.unshift(who); } else a.readers.push(who);
  }
  return [...list.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

/** What a person shared themselves is not waiting for them. */
export const waiting = (a: TeamArticle): boolean => !a.read && !a.mine;

/** "Read by you and Asha", "Read by Asha, Ben and 3 others", or nothing. */
export function readersText({ readers, read }: Pick<TeamArticle, "readers" | "read">): string {
  const names = readers.map((r, i) => (read && i === 0 ? "you" : r.name)), [a, b, ...rest] = names;
  if (!a) return "";
  return `Read by ${!b ? a : !rest.length ? `${a} and ${b}` : `${a}, ${b} and ${rest.length === 1 ? rest[0] : `${rest.length} others`}`}`;
}

/** Marks on articles that were taken off. They stay until something is shared, so that Undo brings an article back with them. */
export function lostMarks(entries: readonly { id: string }[]): ReadingOp[] {
  const have = new Set(entries.map((e) => e.id));
  return entries.flatMap((e): ReadingOp[] => { const k = readingKeyOf(e.id); return k?.kind === "r" && !have.has(articleKey(k.article)) ? [{ op: "del", id: e.id }] : []; });
}

/** Who shared it may take it off, and whoever runs the place. */
export const mayTakeOff = (a: Pick<SharedArticle, "who">, me: string, role: string): boolean => a.who.id === me || role === "owner" || role === "admin" || role === "manager";
