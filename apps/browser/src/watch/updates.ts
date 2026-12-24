// What watched pages have to say that the person has not looked at, and telling them of it (docs/design/page-updates.md). When a
// notice goes out is decided in core/updateSummary.ts; this file reads and keeps what that needs, sends, and sets the time of the next
// look. It runs after every check and at the time it asked for, whichever comes first.
//
// "Looked at" is one time per watch, kept here for all of Mini: a change seen on any screen is seen on every one.
import { DND_AGAIN_MS, markOf, noticeText as summaryText, plan, quietUntil, readPrefs, readTold, type Dnd, type PageChange } from "../core/updateSummary";
import { NEVER_KV_KEY, onNeverList, readNeverList } from "../core/lookAgain";
import { backWords } from "../core/snooze";
import { changedWords } from "../core/snoozeChange";
import { foundWords, opensAt, together } from "./posts/words";
import type { Tab } from "../core/types";
import { pageTitle } from "../core/url";
import { watchUrl } from "./core/page";
import { tellsPerson, type PostsFound, type Watch, type WatchEvent } from "./core/types";
import { get, readEvents, readWatches, WATCH_KV } from "./store";
import { answerWords } from "../pageAnswer/core/answer";
import { noticeText, type TellCtx } from "./tell";
import { priceWords } from "./core/shop";

export interface UpdatesCtx extends TellCtx { settings?: Record<string, unknown> }

export const UPDATES_KV = { seen: WATCH_KV.seen, told: "browser.watch.told" } as const;
export const UPDATES_ID = "watch.updates", UPDATES_ACTION = "browser.watch.updates.tell.v1";
const MINUTE = 60_000, TRIES = 8;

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
const seenOf = (raw: unknown): Seen => {
  const pages = raw && typeof raw === "object" ? (raw as { pages?: unknown }).pages : undefined;
  return Object.fromEntries(Object.entries(pages && typeof pages === "object" ? pages : {}).filter((e): e is [string, number] => typeof e[1] === "number"));
};

interface News { watch: Watch; first: WatchEvent; last: WatchEvent; times: number; seenAt: number }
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
const eachTime = (n: News): boolean => n.watch.rule.kind === "answer" && n.watch.rule.speak === "each";
/** A mark that is the same whenever the page says the same, and the one for what it said when the person last looked. */
const says = (n: News): string => n.last.answer ? `${eachTime(n) ? `${n.last.at} ` : ""}${answerWords(n.last.answer)}` : n.last.added?.join("\n") || n.last.quote || `-${n.last.gone?.join("\n") ?? ""}`;
const was = (n: News): string => n.first.answer ? (n.first.was && !eachTime(n) ? answerWords(n.first.was) : "") : n.first.gone?.join("\n") || "";

/** The part's name first, where only a part of the page is watched. */
const nameOf = (w: Watch, e: WatchEvent): string => { const page = w.title || e.watch.title; const part = w.part ?? w.table; return part?.name ? `${part.name}, ${page}` : page; };
const updateOf = ({ watch: w, last: e, times, seenAt }: News): PageUpdate => ({
  id: w.id, url: e.posts ? opensAt(e.posts, w).url : w.url, title: nameOf(w, e), ask: w.ask, at: e.at, seenAt, times, rightAway: w.tell === "notice", goesOn: w.status === "on" || w.status === "paused",
  ...(e.quote ? { quote: e.quote } : {}), ...(w.rule.kind === "stock" ? { now: "It can be bought now" } : w.rule.kind === "price" && e.price ? { now: `It costs ${priceWords(e.price)} now` } : e.posts ? { now: foundWords(e.posts, w.ask), posts: e.posts } : {}), ...(e.added ? { added: e.added } : {}), ...(e.gone ? { gone: e.gone } : {}), ...(w.owner.appId ? { appId: w.owner.appId } : {}),
});
const changeOf = (n: News): PageChange => ({
  watch: n.watch.id, title: nameOf(n.watch, n.last), url: n.watch.url, now: markOf(says(n)), was: markOf(was(n)), at: n.last.at, seenAt: n.seenAt,
  rightAway: n.watch.tell === "notice", says: noticeText(n.last, n.watch),
});

async function readNews(ctx: UpdatesCtx): Promise<{ watches: Watch[]; news: News[] }> {
  const [all, events, seen, never] = await Promise.all([readWatches(ctx), readEvents(ctx), get<unknown>(ctx, UPDATES_KV.seen), get<unknown>(ctx, NEVER_KV_KEY)]);
  // A site the person has since put on the list Mini never keeps pages of is not spoken of either.
  const hosts = readNeverList(never), watches = all.filter((w) => !onNeverList(w.url, hosts));
  return { watches, news: newsOf(watches, events, seenOf(seen)) };
}
export const readUpdates = async (ctx: UpdatesCtx): Promise<PageUpdate[]> => (await readNews(ctx)).news.map(updateOf);
/** The same, and how many pages are being watched: what a place says when nothing is new. */
export async function readUpdatesAndWatching(ctx: UpdatesCtx): Promise<{ updates: PageUpdate[]; watching: number }> {
  const { watches, news } = await readNews(ctx);
  return { updates: news.map(updateOf), watching: watches.filter((w) => w.status === "on" && tellsPerson(w)).length };
}

const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
async function swap(ctx: UpdatesCtx, key: string, seen: unknown, value: unknown): Promise<boolean> {
  return !!(await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [key]: wrap(seen) }, entries: { [key]: value } }))?.swapped;
}

/**
 * Marks watches as looked at, or puts them back as they were before any look since their last news. Answers how many. `upTo` is the time
 * of the newest news the person had in front of them: what was found after it stays new.
 */
export async function setSeen(ctx: UpdatesCtx, ids: readonly string[], seen: boolean, upTo = Date.now()): Promise<number> {
  for (let i = 0; i < TRIES; i++) {
    const [raw, watches, events] = await Promise.all([get<unknown>(ctx, UPDATES_KV.seen), readWatches(ctx), readEvents(ctx)]);
    const here = new Set(watches.map((w) => w.id)), pages = Object.fromEntries(Object.entries(seenOf(raw)).filter(([id]) => here.has(id)));
    for (const id of ids) {
      const last = events.filter((e) => e.kind === "match" && e.watch.id === id).at(-1);
      pages[id] = seen ? Math.max(pages[id] ?? 0, Math.min(upTo, Date.now())) : last ? last.at - 1 : pages[id] ?? 0;
    }
    if (await swap(ctx, UPDATES_KV.seen, raw, { v: 1, pages })) return ids.length;
  }
  throw Object.assign(new Error("What you looked at kept changing. Try again."), { code: "conflict" });
}

/** Mini's own Do Not Disturb. A host without `notify/dnd` still holds native notices back itself. */
const dndNow = (ctx: UpdatesCtx): Promise<Dnd> => ctx.cap("notify", "dnd", {}).then((d) => ({ on: d?.on === true, until: typeof d?.until === "number" ? d.until : null }), () => ({ on: false, until: null }));
/** When quiet hours and Do Not Disturb are both over, or when to ask again where the latter has no end. Null: a notice may go out now. */
export async function silentUntil(ctx: UpdatesCtx): Promise<number | null> {
  const now = Date.now(), quiet = quietUntil(now, readPrefs(ctx.settings).quiet), dnd = await dndNow(ctx);
  return dnd.on ? Math.max(quiet ?? 0, dnd.until !== null && dnd.until > now ? dnd.until : now + DND_AGAIN_MS) : quiet;
}

/** Tells the person what is due and asks to be woken for the next. What was told is kept before it is sent: twice is worse than a notice lost to a crash. `also`: another time to be woken at. */
export async function tellPerson(ctx: UpdatesCtx, also: number | null = null): Promise<{ sent: number; wakeAt: number | null }> {
  const dnd = await dndNow(ctx);
  for (let i = 0; i < TRIES; i++) {
    const { watches, news } = await readNews(ctx), raw = await get<unknown>(ctx, UPDATES_KV.told), now = Date.now();
    const watching = news.length > 0 || watches.some((w) => w.status === "on" && tellsPerson(w));
    const p = plan(news.map(changeOf), readTold(raw, now), readPrefs(ctx.settings), now, dnd, watching);
    if (JSON.stringify(p.told) !== JSON.stringify(raw) && !(await swap(ctx, UPDATES_KV.told, raw, p.told))) continue;
    if (p.send) {
      const one = p.send.pages.length === 1 ? news.find((n) => n.watch.id === p.send?.pages[0]?.watch) : undefined, quote = one?.last.quote?.replace(/^…|…$/g, "");
      const params = one?.last.posts ? opensAt(one.last.posts, one.watch) : one ? { url: one.watch.url, ...(quote ? { quote } : {}) } : { updates: true };
      await ctx.cap("notify", "toast", { text: summaryText(p.send), action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params }, deliver: true });
    }
    const at = also !== null && (p.wakeAt === null || also < p.wakeAt) ? also : p.wakeAt;
    await wakeAt(ctx, at);
    return { sent: p.send?.pages.length ?? 0, wakeAt: at };
  }
  return { sent: 0, wakeAt: null }; // others kept telling meanwhile, and set the time
}

// ------------------------------------------------------------------ pages that were away until they changed

/** A tab that is back before its time (snoozeWatch.ts), until the person was told. `since`: when it was put away; `at`: when it came back. */
export interface BackNews { id: string; since: number; at: number }
export const BACK_KV = "browser.snooze.news";
const backOf = (raw: unknown): BackNews[] => (Array.isArray(raw) ? raw.filter((b): b is BackNews => typeof b?.id === "string" && typeof b.since === "number" && typeof b.at === "number") : []);

export async function keepBack(ctx: UpdatesCtx, items: readonly BackNews[]): Promise<void> {
  for (let i = 0; i < TRIES && items.length; i++) {
    const raw = await get<unknown>(ctx, BACK_KV);
    if (await swap(ctx, BACK_KV, raw, [...backOf(raw).filter((b) => !items.some((x) => x.id === b.id)), ...items])) return;
  }
}

/**
 * Tells of the tabs that are back, all in one notice, once quiet hours and Do Not Disturb are over; until then the time they end is
 * answered. A tab the person opened or closed meanwhile is not spoken of. A page they also watch is told of once: here, or, when its
 * watch already said the same, not again.
 */
export async function tellBack(ctx: UpdatesCtx, tabOf: (id: string) => Promise<Tab | undefined>): Promise<number | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<unknown>(ctx, BACK_KV), waiting = backOf(raw);
    if (!waiting.length) return null;
    const here: { b: BackNews; tab: Tab }[] = [];
    for (const b of waiting) { const tab = await tabOf(b.id); if (tab?.snoozeBack?.at === b.at && !tab.snoozedUntil && tab.lastActive <= b.at) here.push({ b, tab }); }
    if (here.length) { const silent = await silentUntil(ctx); if (silent !== null) return silent; }
    const now = Date.now(), { news } = await readNews(ctx), rawTold = await get<unknown>(ctx, UPDATES_KV.told), told = readTold(rawTold, now), pages = { ...told.pages };
    const say = here.filter(({ b, tab }) => {
      const url = watchUrl(tab.url), same = news.filter((n) => n.watch.url === url && n.last.at >= b.since);
      if (same.some((n) => told.pages[n.watch.id]?.some((m) => m.now === says(n) && m.at >= b.since))) return false;
      for (const n of same) pages[n.watch.id] = [...(pages[n.watch.id] ?? []), { now: says(n), at: now }];
      return true;
    });
    // Kept as told before it is sent, in one write with the watches' own marks: two runs at once never say it twice.
    const kept = await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [BACK_KV]: wrap(raw), [UPDATES_KV.told]: wrap(rawTold) }, entries: { [BACK_KV]: [], [UPDATES_KV.told]: { ...told, pages } } });
    if (!kept?.swapped) continue;
    const [first] = say;
    if (first?.tab.snoozeBack) {
      const text = say.length === 1 ? changedWords(pageTitle(first.tab).slice(0, 40), first.tab.snoozeBack) : backWords(say.map((x) => pageTitle(x.tab)));
      // The person waits for it, so it also goes out as a system notification when no Mini window is in front.
      await ctx.cap("notify", "toast", { text, action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params: { tabId: first.tab.id } }, deliver: true });
    }
    return null;
  }
  return null;
}

/**
 * One entry of the host's schedule. It names a minute and no day: when that minute was missed for so long that the host skips it, it
 * still comes the next day, not the next year.
 */
export async function wakeAt(ctx: TellCtx, at: number | null, entry: { id: string; action: string; label: string } = { id: UPDATES_ID, action: UPDATES_ACTION, label: "Tell you about the pages you watch" }): Promise<void> {
  const held = ((await ctx.cap("schedule", "list", {}))?.schedules as { id?: string; enabled?: boolean; spec?: { expr?: string } }[] | undefined)?.find((s) => s.id === entry.id);
  if (at === null) { if (held) await ctx.cap("schedule", "remove", { id: entry.id }); return; }
  const d = new Date(Math.ceil(at / MINUTE) * MINUTE), cron = `${d.getUTCMinutes()} ${d.getUTCHours()} * * *`;
  if (held?.enabled !== false && held?.spec?.expr === cron) return;
  await ctx.cap("schedule", "set", { ...entry, cron, tzOffsetMinutes: 0, catchUp: true, enabled: true });
}
