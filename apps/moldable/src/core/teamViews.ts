// Views a team shares: what one looks like as an entry of a room, and reading it back. A shared view is a name, a few words and the
// view's script as text. Nothing here runs it. Everything read was written by someone else's device: it is checked, bounded and
// cleaned, and who shared it is the room's word, never the entry's. Pure.
import { coverLines } from "@mini/kit/src/secretCover";
import { calledBy, cleanLine, cleanText, ENTRY_MOST, entryBytes, TITLE_MOST } from "./teamPages";

export interface ViewEntry { v: 1; title: string; /** What it shows, in the sharer's words. */ about: string; source: string; /** What the sharer was called then. */ by: string; /** People use it together: what they do in it is the team's. */ together?: true }
export interface TeamView {
  key: string;
  title: string; about: string; source: string;
  /** "You" for one's own. */
  by: string; mine: boolean;
  /** People use it together (core/together.ts). */
  together?: true;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
}

/** What its owner chooses to share of a view. */
export type Shareable = Pick<ViewEntry, "title" | "about" | "source" | "together">;

export const ABOUT_MOST = 300;
/** What one person's views may take of the list, and the whole list. */
export const MINE_MOST = 50;
export const LIST_MOST = 300;

/** The room's entry for a view: the person who shares it, and an id that stays with the view on their side. */
export const viewKey = (person: string, shareId: string): string => `v/${person}/${shareId}`;
export const newShareId = (): string => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
const KEY = /^v\/([^/\s]{1,80})\/[a-z0-9]{8,32}$/;
export const isViewKey = (key: string | undefined): boolean => !!key && KEY.test(key);
/** The person a key belongs to. */
export const keyOwner = (key: string): string | undefined => KEY.exec(key)?.[1];

/** A script as it is shown and sent: marks that show nothing are left out, so that it does nothing its reader cannot see. */
export const cleanSource = (s: string): string => cleanText(s).replace(/[\u200b\u200e\u200f\u2060]/g, "");
const oneLine = (s: string, most: number): string => cleanLine(s, most).replace(/\s+/g, " ").trim();
export const entryOf = (view: Shareable, by: string): ViewEntry =>
  ({ v: 1, title: oneLine(view.title, TITLE_MOST) || "Untitled", about: oneLine(view.about, ABOUT_MOST), source: cleanSource(view.source), by: oneLine(by, 60), ...(view.together === true ? { together: true } : {}) });

/** Why the room must not take this entry, or null. */
export function viewProblem(key: string, value: unknown): string | null {
  const e = value as Record<string, unknown> | null;
  if (!isViewKey(key) || !e || typeof e !== "object" || e.v !== 1) return "not a shared view";
  return [e.title, e.about, e.source, e.by].every((x) => typeof x === "string") && entryBytes(e as never) <= ENTRY_MOST ? null : "not a shared view";
}

/** The views in a room's entries, by title. One that stands under another person's name is left out, and nobody crowds out the others. */
export function viewsOf(entries: readonly { id: string; value: unknown; by: string; at: number; pending?: boolean }[], me: string | undefined): TeamView[] {
  const count = new Map<string, number>(), out: TeamView[] = [];
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    const n = count.get(e.by) ?? 0;
    if (keyOwner(e.id) !== e.by || n >= MINE_MOST || out.length >= LIST_MOST || viewProblem(e.id, e.value)) continue;
    count.set(e.by, n + 1);
    const { title, about, source, by, together } = entryOf(e.value as ViewEntry, (e.value as ViewEntry).by), mine = e.by === me;
    out.push({ key: e.id, title, about, source, by: mine ? "You" : calledBy(by), mine, ...(together && { together }), waiting: !!e.pending });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title) || (a.key < b.key ? -1 : 1));
}

/** Where something looks like a secret, in words for the screen, or null. */
export function secretIn({ title, about, source }: Pick<ViewEntry, "title" | "about" | "source">): string | null {
  const [name, words, ...lines] = coverLines([title, about]).concat(coverLines(source.split("\n")));
  const at = lines.flatMap((ranges, i) => (ranges.length ? [i + 1] : []));
  const where = [...(name?.length ? ["the name"] : []), ...(words?.length ? ["the words about it"] : []), ...(at.length ? [`line${at.length > 1 ? "s" : ""} ${at.slice(0, 5).join(", ")}`] : [])];
  if (!where.length) return null;
  const list = where.join(" and ");
  return `${list[0]?.toUpperCase()}${list.slice(1)} ${at.length > 1 || where.length > 1 ? "look like secrets" : "looks like a secret"}, so this cannot be shared. Take it out first.`;
}

/** Tells two versions of a script apart, without keeping the first: 53 bits (cyrb53). */
export function sourceMark(source: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${source.length}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
