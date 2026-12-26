// What watched pages have to say that the person has not looked at. Only read here; updates.ts tells the person and keeps what was seen.
// The "Page updates" widget loads this file, so import nothing that is slow to load (docs/CONTRACT.md § 3.7).
import { onNeverList, NEVER_KV_KEY, readNeverList } from "../core/neverList";
import { priceWords } from "../core/amountWords";
import { answerWords } from "../pageAnswer/core/words";
import { tellsPerson, type PostsFound, type Watch, type WatchEvent } from "./core/types";
import { foundWords, opensAt, together } from "./posts/words";
import { get, readEvents, readKeptWatches, type StoreCtx, WATCH_KV } from "./stored";

export interface PageUpdate {
  /** The watch's id. */
  id: string;
  url: string;
  /** The page's name and its words (`quote`, `added`, `gone`) are the page's own: draw them as text. */
  title: string;
  ask: string;
  quote?: string;
  /** Of a price or stock, what it is now in Mini's words: a page's line of prices has the crossed-out one too. */
  now?: string;
  added?: string[];
  gone?: string[];
  at: number;
  seenAt: number;
  /** How often it changed since the person looked. */
  times: number;
  /** Told right away, not in the summary. */
  rightAway: boolean;
  /** Mini still looks at the page. False: it found what the person waited for, or its last day passed. */
  goesOn: boolean;
  /** The app that made the watch. */
  appId?: string;
  /** New posts since the person looked: how many, and the newest few with where they are. `url` is then the post's own when it is one. */
  posts?: PostsFound;
}

type Seen = Record<string, number>;
export const seenOf = (raw: unknown): Seen => {
  const pages = raw && typeof raw === "object" ? (raw as { pages?: unknown }).pages : undefined;
  return Object.fromEntries(Object.entries(pages && typeof pages === "object" ? pages : {}).filter((e): e is [string, number] => typeof e[1] === "number"));
};

export interface News { watch: Watch; first: WatchEvent; last: WatchEvent; times: number; seenAt: number }
/** New posts add up: a second look with one more does not make the three before it old. */
function withPosts(before: WatchEvent, e: WatchEvent): WatchEvent {
  const posts = before.posts && e.posts ? together([before.posts, e.posts]) : undefined;
  return posts ? { ...e, posts, added: posts.list.map((p) => p.title) } : e;
}
/** The matches of each watch since the person looked. Those of a watch that is gone, or that another feature tells of, are left out. */
function newsOf(watches: readonly Watch[], events: readonly WatchEvent[], seen: Seen): News[] {
  const byId = new Map(watches.filter(tellsPerson).map((w) => [w.id, w])), out = new Map<string, News>();
  for (const e of events) {
    const watch = byId.get(e.watch.id), seenAt = seen[e.watch.id] ?? watch?.createdAt ?? 0;
    if (e.kind !== "match" || !watch || e.at <= seenAt) continue;
    const had = out.get(watch.id);
    out.set(watch.id, had ? { ...had, last: withPosts(had.last, e), times: had.times + 1 } : { watch, first: e, last: e, times: 1, seenAt });
  }
  return [...out.values()].filter((n) => says(n) !== was(n)).sort((a, b) => b.last.at - a.last.at);
}
/** An answer the person wants every time is news every time, also when it is the same one. */
export const everyTime = (w: Watch): boolean => w.rule.kind === "answer" && w.rule.speak === "each";
const eachTime = (n: News): boolean => everyTime(n.watch);
/** A mark that is the same whenever the page says the same, and the one for what it said when the person last looked. */
export const says = (n: News): string => n.last.answer ? `${eachTime(n) ? `${n.last.at} ` : ""}${answerWords(n.last.answer)}` : n.last.added?.join("\n") || n.last.quote || `-${n.last.gone?.join("\n") ?? ""}`;
export const was = (n: News): string => n.first.answer ? (n.first.was && !eachTime(n) ? answerWords(n.first.was) : "") : n.first.gone?.join("\n") || "";

/** The part's name first, where only a part of the page is watched. */
export const nameOf = (w: Watch, e: WatchEvent): string => { const page = w.title || e.watch.title; const part = w.part ?? w.table; return part?.name ? `${part.name}, ${page}` : page; };
const updateOf = ({ watch: w, last: e, times, seenAt }: News): PageUpdate => ({
  id: w.id, url: e.posts ? opensAt(e.posts, w).url : w.url, title: nameOf(w, e), ask: w.ask, at: e.at, seenAt, times, rightAway: w.tell === "notice", goesOn: w.status === "on" || w.status === "paused",
  ...(e.quote ? { quote: e.quote } : {}), ...(w.rule.kind === "stock" ? { now: "It can be bought now" } : w.rule.kind === "price" && e.price ? { now: `It costs ${priceWords(e.price)} now` } : e.posts ? { now: foundWords(e.posts, w.ask), posts: e.posts } : {}), ...(e.added ? { added: e.added } : {}), ...(e.gone ? { gone: e.gone } : {}), ...(w.owner.appId ? { appId: w.owner.appId } : {}),
});

export async function readNewsOf(ctx: StoreCtx, readWatches: (ctx: StoreCtx) => Promise<Watch[]> = readKeptWatches): Promise<{ watches: Watch[]; news: News[]; events: WatchEvent[]; seen: Seen }> {
  const [all, events, seen, never] = await Promise.all([readWatches(ctx), readEvents(ctx), get<unknown>(ctx, WATCH_KV.seen), get<unknown>(ctx, NEVER_KV_KEY)]);
  // A site the person has since put on the list Mini never keeps pages of is not spoken of either.
  const hosts = readNeverList(never), watches = all.filter((w) => !onNeverList(w.url, hosts));
  return { watches, news: newsOf(watches, events, seenOf(seen)), events, seen: seenOf(seen) };
}
export const readUpdates = async (ctx: StoreCtx): Promise<PageUpdate[]> => (await readNewsOf(ctx)).news.map(updateOf);
/** The same, and how many pages are being watched: what a place says when nothing is new. */
export async function readUpdatesAndWatching(ctx: StoreCtx): Promise<{ updates: PageUpdate[]; watching: number }> {
  const { watches, news } = await readNewsOf(ctx);
  return { updates: news.map(updateOf), watching: watches.filter((w) => w.status === "on" && tellsPerson(w)).length };
}
