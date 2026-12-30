// The words and numbers under a title: how old, how long, how big. Pure.
import { cadenceWords, dayOfPost, readingMinutes } from "../core/cadence";
import { lengthText, playsText, sumOf, type PlaysSum } from "../core/plays";
import type { Post, SavedPage, Site } from "../core/types";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const grouped = (n: number): string => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = `${one}s`): string => `${grouped(n)} ${n === 1 ? one : many}`;

/** A site that offers no feed: said before following it, and shorter on its page. */
export const PAGE_PROMISE = "This site doesn't send its posts to other apps, so Mini will look at the page itself, once an hour at most, and may miss some.";
export const FROM_PAGE = "Mini looks for its posts on the page itself, and may miss some.";

/** How often a site posts. With its posts at hand, a site that has gone quiet says since when. */
export const rhythmWords = (site: Pick<Site, "perWeek">, posts?: readonly Pick<Post, "at">[]): string | undefined => cadenceWords(site.perWeek, posts?.[0]?.at);

/** An age short enough for the quiet column beside a title: "Now", "12 min", "3 h", "Tue", "18 Dec", "2024". */
export function shortAge(at: number, now = Date.now()): string {
  const gone = now - at;
  if (gone < MIN) return "Now";
  if (gone < HOUR) return `${Math.floor(gone / MIN)} min`;
  if (gone < DAY) return `${Math.floor(gone / HOUR)} h`;
  const d = dayOfPost(at);
  if (gone < 6 * DAY) return d.toLocaleDateString(undefined, { weekday: "short" });
  if (d.getFullYear() === new Date(now).getFullYear() || gone < 180 * DAY) return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return String(d.getFullYear());
}

export const fullDate = (at: number): string => dayOfPost(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const iso = (at: number): string | undefined => (Number.isFinite(at) ? new Date(at).toISOString() : undefined);

/** "a moment ago", "12 minutes ago", "3 hours ago", "on 18 December". */
export function longAgo(at: number, now = Date.now()): string {
  const gone = now - at;
  if (gone < 90_000) return "a moment ago";
  if (gone < HOUR) return `${plural(Math.round(gone / MIN), "minute")} ago`;
  if (gone < DAY) return `${plural(Math.round(gone / HOUR), "hour")} ago`;
  return `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
}

export function bytesText(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(bytes >= 10_000_000 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

export interface Edition { total: number; left: number; sites: number; /** To read, for the articles among those left. */ minutes: number; /** Those left to watch or to hear. Their time is never added to the reading. */ plays?: PlaysSum | undefined; /** Some of all of them are not articles. */ mixed?: boolean }
export function editionOf(posts: Post[]): Edition {
  const left = posts.filter((p) => !p.readAt);
  return { total: posts.length, left: left.length, sites: new Set(posts.map((p) => p.siteId)).size, minutes: left.reduce((n, p) => n + (p.plays ? 0 : readingMinutes(p.words)), 0), plays: sumOf(left), mixed: posts.some((p) => p.plays) };
}
/** From two hours on, nobody counts in minutes. */
const roughly = (minutes: number): string => (minutes < 120 ? plural(minutes, "minute") : plural(Math.round(minutes / 60), "hour"));
const TO = { watch: "to watch", hear: "to hear", both: "to watch or hear" } as const;
/**
 * "about 22 minutes", or "about 6 hours", when all of it is articles; "about 22 minutes to read and 3 to watch (1 h 12 min)"; "all to hear (2 h)". A length that
 * a site does not give is not guessed: then it says "at least", or nothing.
 */
export function timeWords(e: Edition): string {
  const read = `about ${roughly(e.minutes)}`, p = e.plays;
  if (!p) return read;
  const long = p.seconds ? ` (${p.unsure ? "at least " : ""}${lengthText(p.seconds)})` : "", to = `${TO[p.kind]}${long}`;
  return p.n < e.left ? `${read} to read and ${grouped(p.n)} ${to}` : `${e.left > 1 ? "all " : ""}${to}`;
}
/** "7 new from 4 sites, about 22 minutes", then "3 of 7 left, about 9 minutes", then "All 7 read". */
export function editionWords(e: Edition): string {
  if (!e.total) return "Nothing new right now";
  if (!e.left) return e.total === 1 ? `The one new post is ${e.mixed ? "seen" : "read"}` : `All ${grouped(e.total)} ${e.mixed ? "seen" : "read"}`;
  const time = timeWords(e);
  return e.left === e.total ? `${grouped(e.total)} new from ${plural(e.sites, "site")}, ${time}` : `${grouped(e.left)} of ${grouped(e.total)} left, ${time}`;
}

/** The pages the person saved, without the copies Articles made by itself. */
export const mine = (pages: SavedPage[]): SavedPage[] => pages.filter((p) => !p.auto);

export type SavedGroup = "left" | "unread" | "done";
export function savedGroup(p: SavedPage): SavedGroup {
  if (p.finishedAt) return "done";
  // How far the notes were scrolled says nothing about how far it was watched.
  if (p.plays) return "unread";
  return (p.progress ?? 0) > 0.02 ? "left" : "unread";
}
/** How long is left of a page the person stopped in, else how long the whole of it takes. */
export function savedTime(p: SavedPage): string {
  if (p.plays) return playsText(p.plays);
  const all = readingMinutes(p.words);
  return savedGroup(p) === "left" ? `${plural(Math.max(1, Math.round(all * (1 - (p.progress ?? 0)))), "minute")} left` : plural(all, "minute");
}
export const savedWhere = (p: SavedPage): string => (p.pending ? "Keeping its pictures…" : `${p.plays ? (p.plays.kind === "watch" ? "Description on" : "Notes on") : p.cited ? "Kept for a note, on" : "On"} this device, ${bytesText(p.bytes)}`);
/** What turns a post back into a new one, and the other way: a video is not read. */
export const markWords = (p: Pick<Post, "readAt" | "plays">): string => (p.plays ? (p.readAt ? "Mark as not seen" : "Mark as seen") : p.readAt ? "Mark as unread" : "Mark as read");

export const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
