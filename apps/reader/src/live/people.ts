// Live reviews: who else has this review open, what their windows say, and which notes are new. Pure, no SDK.
//
// The room of a review holds no entries. Each window's presence carries `live: { rev, page, wrote }`: the revision and page
// it shows, and how many comments or replies it has sent since it opened. `wrote` going up means "ask the Portal again";
// what was written, and whether this person may read it, is only ever the Portal's answer. Anything else in a peer's
// presence is ignored, and a number that is not a sane one counts as not given: another client may send anything.
import type { ReviewView } from "../review";

export interface PeerLike { id: string; name: string; role: string; session: string; hue: number; live?: unknown; at?: number }

export interface Place { revision: number; page: number }
export interface Signal { place: Place | null; wrote: number }

const MAX_NUMBER = 1_000_000;
const count = (v: unknown, min: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= MAX_NUMBER;

/** What a peer's presence says, with everything unusable left out. */
export function parseSignal(live: unknown): Signal {
  const l = live && typeof live === "object" && !Array.isArray(live) ? (live as Record<string, unknown>) : {};
  return { place: count(l.rev, 1) && count(l.page, 1) ? { revision: l.rev, page: l.page } : null, wrote: count(l.wrote, 0) ? l.wrote : 0 };
}
export const signalOf = (revision: number, page: number, wrote: number) => ({ rev: revision, page, wrote: Math.min(wrote, MAX_NUMBER) });

/** The room of a review: a name every teammate works out alike, whatever letters the review's id has. */
export const roomName = (reviewHash: string): string => `review-${reviewHash.slice(0, 40)}`;

/** Letters that hide or turn round the text beside them. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
export function shownName(name: unknown): string {
  const n = typeof name === "string" ? name.replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/\p{Surrogate}/gu, "").trim() : "";
  return n || "A teammate";
}

/** A teammate with the review open. One row a person, whatever number of windows they have. */
export interface Reader { id: string; name: string; role: string; session: string; hue: number; place: Place }

/**
 * The other people here, by name. Someone with two windows is where they last moved: `moved` says when each session's page
 * last changed, as this window saw it (a heartbeat from the other window is not a move). A window that says no place is not
 * showing the review: it is just leaving, or it is not a Reader.
 */
export function readersOf(peers: readonly PeerLike[], me: string | undefined, moved: ReadonlyMap<string, number>): Reader[] {
  const best = new Map<string, PeerLike>();
  for (const p of peers) {
    if (typeof p.id !== "string" || !p.id || p.id === me || !parseSignal(p.live).place) continue;
    const had = best.get(p.id);
    if (!had || (moved.get(p.session) ?? 0) > (moved.get(had.session) ?? 0)) best.set(p.id, p);
  }
  return [...best.values()]
    .flatMap((p) => {
      const place = parseSignal(p.live).place;
      return place ? [{ id: p.id, name: shownName(p.name), role: p.role, session: p.session, hue: p.hue, place }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** The page of this window's revision a person is on, or null when it is another revision, or past the end. */
export const pageHere = (r: Reader, revision: number, pages: number): number | null =>
  r.place.revision === revision && r.place.page <= pages ? r.place.page : null;

/** Where a person is, after their name: "page 4", with the revision when it is not the one shown here. */
export function placeWords(r: Reader, revision: number, pages: number): string {
  if (r.place.revision !== revision) return `on revision ${r.place.revision}, page ${r.place.page}`;
  return r.place.page <= pages ? `page ${r.place.page}` : "here";
}

// ---------------------------------------------------------------------------------------------------------- the room's scope

export interface ScopeLike { kind: string; account?: string; orgId?: string; workspaceId: string; projectId?: string; self?: { id: string; name: string }; capabilities: { canRead: boolean } }
export interface ReviewPlace { account: string; org: string; workspace: string; project: string }

/** Rooms belong to the project in front. A review is only joined there: never from another project, nor from a personal copy. */
export const scopeFits = (s: ScopeLike | undefined, at: ReviewPlace): boolean =>
  !!s && s.kind === "project" && s.account === at.account && s.orgId === at.org && s.workspaceId === at.workspace
  && s.projectId === at.project && s.capabilities.canRead && !!s.self?.id;

// ---------------------------------------------------------------------------------------------------------- what is new

export interface News { review: string; known: ReadonlySet<string>; fresh: ReadonlySet<string>; latest: number }
export interface Arrivals { comments: string[]; replies: string[]; revision?: number }

export const noteKey = (id: string) => `n:${id}`;
export const replyKeyOf = (id: string) => `r:${id}`;

/**
 * The notes and replies that came since the review was opened here and that this person has not seen. What is there on
 * opening is not new, nor is anything they wrote. Without knowing who they are (`me`) nothing is marked.
 */
export function readNews(prev: News | null, view: ReviewView, me: string | undefined): { news: News; came: Arrivals } {
  const all: { key: string; by: { id: string; name: string } }[] = [];
  for (const n of view.comments) {
    all.push({ key: noteKey(n.id), by: n.author });
    for (const r of n.replies) all.push({ key: replyKeyOf(r.id), by: r.author });
  }
  const came: Arrivals = { comments: [], replies: [] };
  const latest = view.review.latestRevision;
  if (!prev || prev.review !== view.review.id) {
    return { news: { review: view.review.id, known: new Set(all.map((x) => x.key)), fresh: new Set(), latest }, came };
  }
  const added = all.filter((x) => !prev.known.has(x.key));
  const newer = latest > prev.latest;
  if (newer) came.revision = latest;
  if (!added.length && !newer) return { news: prev, came };
  const fresh = new Set(prev.fresh), known = new Set(prev.known);
  for (const { key, by } of added) {
    known.add(key);
    if (!me || by.id === me) continue;
    fresh.add(key);
    (key.startsWith("n:") ? came.comments : came.replies).push(shownName(by.name));
  }
  return { news: { review: prev.review, known, fresh, latest: Math.max(latest, prev.latest) }, came };
}

/** Those items have been seen. The same object when none of them was new. */
export function markSeen(news: News, keys: readonly string[]): News {
  if (!keys.some((k) => news.fresh.has(k))) return news;
  const fresh = new Set(news.fresh);
  for (const k of keys) fresh.delete(k);
  return { ...news, fresh };
}

const plural = (n: number, word: [string, string]) => `${n} new ${n === 1 ? word[0] : word[1]}`;

/** One sentence for everything that came at once, or "" for nothing. */
export function arrivalWords(a: Arrivals): string {
  const c = a.comments.length, r = a.replies.length;
  const parts: string[] = [];
  if (c || r) {
    const names = [...new Set([...a.comments, ...a.replies])];
    const who = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`
      : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    const what = c + r === 1 ? (c ? "New comment" : "New reply")
      : [c ? plural(c, ["comment", "comments"]) : "", r ? plural(r, ["reply", "replies"]) : ""].filter(Boolean).join(" and ");
    parts.push(`${what} from ${who}.`);
  }
  if (a.revision) parts.push(`Revision ${a.revision} is available.`);
  return parts.join(" ");
}
