// Which post leads the front page, which stand beside it, and the days under them. Pure: no DOM, no storage, no model. It gets posts
// and says where they go, by id; which posts there are is decided elsewhere (the person's words, or anything else that filters New).
//
// What leads can always be said in one line (`why`), because it is only this: a word the person watches for wins; then points for being
// new, for a site they often open, for a site that seldom posts, for being long enough to sit down with, and for having a picture.
import { dayOfPost, SHOWN_PER_SITE } from "../../core/cadence";
import { sameStory } from "../../core/stories";
import type { Post, Site } from "../../core/types";
import { keyOf } from "../params";

export type Look = "front" | "cards" | "list";
export const LOOKS: readonly Look[] = ["front", "cards", "list"];

export type Reason = "watched" | "today" | "days" | "often" | "seldom" | "long";
/** Posts under one heading: the first ones, and the ones behind "N more". By key (`keyOfPost`). */
export interface Section { id: string; title: string; shown: string[]; folded: string[] }
export interface Arranged {
  lead?: { key: string; why: Reason[] };
  beside: string[];
  sections: Section[];
}

type SiteOf = Pick<Site, "id" | "perWeek">;
export interface Signals {
  sites: readonly SiteOf[];
  /** Sites the person opens often (ui/front/opened.ts). */
  often?: ReadonlySet<string>;
  now?: number;
}

export const keyOfPost = (p: Pick<Post, "siteId" | "id">): string => keyOf({ kind: "post", siteId: p.siteId, id: p.id });

const DAY = 86_400_000;
/** From here on a text is one to sit down with: about three minutes. */
const LONG_WORDS = 650;
/** All of a post this short is a note, and no lead while there is anything else. */
const NOTE_WORDS = 60;
const LONG_SECONDS = 15 * 60;
/** Posts beside the lead, once there are enough for days under them. */
const BESIDE = 3;
/** Up to this many posts are one front with nothing under it: a day with a single post in it says less than a place at the top. */
const ALL_ON_TOP = 5;
/** Posts of a day before the rest of them is one row. */
export const SHOWN_A_DAY = 12;

const midnight = (at: number): number => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** Days between two moments by the calendar of this device. A post from later today, by its site's clock, is from today. */
export const daysAgo = (at: number, now = Date.now()): number => Math.max(0, Math.round((midnight(now) - midnight(dayOfPost(at).getTime())) / DAY));

export function reasonsFor(p: Post, s: Signals): Reason[] {
  const ago = daysAgo(p.at, s.now), site = s.sites.find((x) => x.id === p.siteId);
  const long = p.plays ? (p.plays.seconds ?? 0) >= LONG_SECONDS : !p.partial && !p.bare && p.words >= LONG_WORDS;
  return [
    ...(p.watched?.length ? ["watched" as const] : []),
    ...(ago === 0 ? ["today" as const] : ago <= 2 ? ["days" as const] : []),
    ...(s.often?.has(p.siteId) ? ["often" as const] : []),
    ...(site?.perWeek !== undefined && site.perWeek <= 1 ? ["seldom" as const] : []),
    ...(long ? ["long" as const] : []),
  ];
}
const POINTS: Record<Reason, number> = { watched: 0, today: 3, days: 1, often: 3, seldom: 1, long: 2 };
export const pictureOf = (p: Pick<Post, "picture" | "plays">): string | undefined => p.plays?.picture ?? p.picture;

function points(p: Post, why: readonly Reason[]): number {
  const note = !p.plays && !p.partial && !p.bare && p.words < NOTE_WORDS;
  return why.reduce((n, r) => n + POINTS[r], 0) + (pictureOf(p) ? 1 : 0) - (note ? 3 : 0);
}

const newest = (a: Post, b: Post) => b.at - a.at || (a.id < b.id ? -1 : 1);

/** The posts from best to worst for the top. What was read already comes after all that was not. */
function ranked(posts: readonly Post[], s: Signals): { post: Post; why: Reason[] }[] {
  return posts.map((post) => { const why = reasonsFor(post, s); return { post, why, n: points(post, why) }; })
    .sort((a, b) => Number(!!a.post.readAt) - Number(!!b.post.readAt) || Number(b.why[0] === "watched") - Number(a.why[0] === "watched") || b.n - a.n || newest(a.post, b.post));
}

/** The first `n` for the top: of different sites and about different things while there are such, then whatever comes next. */
function forTheTop(from: { post: Post; why: Reason[] }[], n: number) {
  const top: typeof from = [];
  const other = (p: Post, sites: boolean) => top.every((t) => t.post !== p && (!sites || t.post.siteId !== p.siteId) && !sameStory(t.post, p));
  for (const fits of [(p: Post) => other(p, true), (p: Post) => other(p, false), (p: Post) => top.every((t) => t.post !== p)]) {
    for (const r of from) { if (top.length >= n) return top; if (fits(r.post)) top.push(r); }
  }
  return top;
}

/** A busy site shows its newest few of a day, as it does in the list. A fold is never one post: that takes the same row. */
function fold(id: string, title: string, posts: Post[], perSite: number): Section {
  const had = new Map<string, number>(), shown: Post[] = [], folded: Post[] = [];
  for (const p of posts) {
    const n = (had.get(p.siteId) ?? 0) + 1;
    had.set(p.siteId, n);
    (n <= perSite && shown.length < SHOWN_A_DAY ? shown : folded).push(p);
  }
  if (folded.length === 1) return { id, title, shown: posts.map(keyOfPost), folded: [] };
  return { id, title, shown: shown.map(keyOfPost), folded: folded.map(keyOfPost) };
}

function dayTitle(ago: number, at: number): string {
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : ago < 7 ? dayOfPost(at).toLocaleDateString(undefined, { weekday: "long" }) : "Earlier";
}

function sectionsOf(posts: readonly Post[], now: number): Section[] {
  const watched = posts.filter((p) => p.watched?.length).sort(newest), days = new Map<number, Post[]>();
  for (const p of posts.filter((p) => !p.watched?.length).sort(newest)) {
    const ago = Math.min(7, daysAgo(p.at, now)), list = days.get(ago);
    if (list) list.push(p); else days.set(ago, [p]);
  }
  return [
    ...(watched.length ? [fold("watched", "Watched", watched, Number.POSITIVE_INFINITY)] : []),
    ...[...days].sort(([a], [b]) => a - b).map(([ago, list]) => fold(`day-${ago}`, dayTitle(ago, list[0]?.at ?? now), list, SHOWN_PER_SITE)),
  ];
}

/** Where each post stands. Posts of a site that is not in `sites` are left out, as in the list. Null for the list, and with no posts. */
export function arrange(all: readonly Post[], look: Look, s: Signals): Arranged | null {
  const now = s.now ?? Date.now(), sites = new Set(s.sites.map((x) => x.id)), posts = all.filter((p) => sites.has(p.siteId));
  if (look === "list" || !posts.length) return null;
  if (look === "cards") return { beside: [], sections: sectionsOf(posts, now) };
  const [lead, ...beside] = forTheTop(ranked(posts, { ...s, now }), posts.length <= ALL_ON_TOP ? posts.length : 1 + BESIDE);
  const top = new Set([lead, ...beside].map((r) => r?.post));
  return {
    ...(lead ? { lead: { key: keyOfPost(lead.post), why: lead.why } } : {}),
    beside: beside.map((r) => keyOfPost(r.post)),
    sections: sectionsOf(posts.filter((p) => !top.has(p)), now),
  };
}

/** Every post in the order it is drawn, folded ones too. */
export const keysIn = (a: Arranged): string[] => [...(a.lead ? [a.lead.key] : []), ...a.beside, ...a.sections.flatMap((s) => [...s.shown, ...s.folded])];

const SAID: Record<Reason, string> = { watched: "has a word you watch for", today: "new today", days: "from the last few days", often: "from a site you often open", seldom: "from a site that seldom posts", long: "long enough to sit down with" };
/** "On top: new today, from a site you often open". Three reasons are enough for a line, and with none there is nothing to say. */
export const whyOnTop = (why: readonly Reason[]): string | null => (why.length ? `On top: ${why.slice(0, 3).map((r) => SAID[r]).join(", ")}` : null);
