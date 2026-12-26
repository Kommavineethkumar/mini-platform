// What watched pages have to say that the person has not looked at, and telling them of it (docs/design/page-updates.md). When a
// notice goes out is decided in core/updateSummary.ts; this file reads and keeps what that needs, sends, and sets the time of the next
// look. It runs after every check and at the time it asked for, whichever comes first.
//
// "Looked at" is one time per watch, kept here for all of Mini: a change seen on any screen is seen on every one.
import { DND_AGAIN_MS, markOf, noticeText as summaryText, plan, quietUntil, readPrefs, readTold, type Dnd, type PageChange, type Told } from "../core/updateSummary";
import { backWords } from "../core/snooze";
import { type BackWhy, changedWords, saidIn, type SnoozeBack } from "../core/snoozeChange";
import type { Tab } from "../core/types";
import { pageTitle } from "../core/url";
import { watchUrl } from "./core/page";
import { tellsPerson, type Watch, type WatchEvent } from "./core/types";
import { opensAt } from "./posts/words";
import { everyTime, nameOf, type News, readNewsOf, says, seenOf, was } from "./news";
import { changeWatches, get, readEvents, readWatches, WATCH_KV } from "./store";
import { noticeText, type TellCtx } from "./tell";

export { type PageUpdate, readUpdates, readUpdatesAndWatching } from "./news";

export interface UpdatesCtx extends TellCtx { settings?: Record<string, unknown> }

export const UPDATES_KV = { seen: WATCH_KV.seen, told: "browser.watch.told" } as const;
export const UPDATES_ID = "watch.updates", UPDATES_ACTION = "browser.watch.updates.tell.v1";
const MINUTE = 60_000, TRIES = 8;

const changeOf = (n: News): PageChange => ({
  watch: n.watch.id, title: nameOf(n.watch, n.last), url: n.watch.url, now: markOf(says(n)), was: markOf(was(n)), at: n.last.at, seenAt: n.seenAt,
  rightAway: n.watch.tell === "notice", says: noticeText(n.last, n.watch),
});

/** The news, with each watch's rule read in full: what is told rests on it. */
const readNews = (ctx: UpdatesCtx) => readNewsOf(ctx, readWatches);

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

/** A tab that is back before its time (snoozeWatch.ts), until the person was told. `since`: when it was put away; `first`: when its change was first seen; `at`: when it came back. */
export interface BackNews { id: string; since: number; first?: number; at: number }
export const BACK_KV = "browser.snooze.news";
const backOf = (raw: unknown): BackNews[] => (Array.isArray(raw) ? raw.filter((b): b is BackNews => typeof b?.id === "string" && typeof b.since === "number" && typeof b.at === "number") : []);

export async function keepBack(ctx: UpdatesCtx, items: readonly BackNews[]): Promise<void> {
  for (let i = 0; i < TRIES && items.length; i++) {
    const raw = await get<unknown>(ctx, BACK_KV);
    if (await swap(ctx, BACK_KV, raw, [...backOf(raw).filter((b) => !items.some((x) => x.id === b.id)), ...items])) return;
  }
}

/** Looks this near each other saw the page as it was at one moment. */
const ONE_LOOK_MS = MINUTE;
/** What watches found is said in their own words this often in one notice. What is left is told as if no page had come back: when that is right away, this notice leaves the page to it. */
const IN_WORDS = 2;
/** The person said what they wait for, beyond "anything": the notice says that it is there, not only that the page changed. */
const asked = (w: Watch): boolean => !w.table && (!!w.part || w.rule.kind !== "change");
/** There is no page any more, which is also what its watches would say. */
const over = (why: BackWhy): why is "gone" | "moved" => why === "gone" || why === "moved";

interface Back { b: BackNews; tab: Tab; back: SnoozeBack; /** What the watches of the page found of the same change, and nobody has heard of. */ found: News[] }
/**
 * What a page that is back and the watches of the same page have to say together. Null: the person knows of this change, from a watch that was
 * first or because they looked. What a watch found before or after this change stays its own news, and so does an answer that comes every time.
 */
function together(b: BackNews, tab: Tab, back: SnoozeBack, now: Awaited<ReturnType<typeof readNews>>, told: Told): Back | null {
  const url = watchUrl(tab.url), watches = new Map(now.watches.filter((w) => w.url === url && tellsPerson(w) && !everyTime(w)).map((w) => [w.id, w]));
  if (over(back.why)) return [...watches.values()].some((w) => w.problem?.code === back.why && w.noticed && !w.noticed.over && w.noticed.at >= b.since) ? null : { b, tab, back, found: [] };
  if (back.why !== "changed") return { b, tab, back, found: [] };
  const from = (b.first ?? b.since) - ONE_LOOK_MS;
  const same = (e: WatchEvent) => e.at > b.since && (e.at >= from || saidIn(back.changes, e));
  const knows = (e: WatchEvent) => (now.seen[e.watch.id] ?? 0) >= e.at || !!told.pages[e.watch.id]?.some((m) => m.at >= e.at);
  if (now.events.some((e) => e.kind === "match" && watches.has(e.watch.id) && same(e) && knows(e))) return null;
  const found = now.news.filter((n) => watches.has(n.watch.id) && n.last.at <= b.at + ONE_LOOK_MS && same(n.last));
  return { b, tab, back, found: found.sort((x, y) => Number(y.watch.tell === "notice") - Number(x.watch.tell === "notice")) };
}

/**
 * Tells of the tabs that are back, all in one notice, once quiet hours and Do Not Disturb are over; until then the time they end is
 * answered. A tab the person opened or closed meanwhile is not spoken of. A page they also watch is told of once: here, in the words of the
 * watch when it waits for something of its own, or, when its watch already said it, not again.
 */
export async function tellBack(ctx: UpdatesCtx, tabOf: (id: string) => Promise<Tab | undefined>): Promise<number | null> {
  for (let i = 0; i < TRIES; i++) {
    const raw = await get<unknown>(ctx, BACK_KV), waiting = backOf(raw);
    if (!waiting.length) return null;
    const here: { b: BackNews; tab: Tab; back: SnoozeBack }[] = [];
    for (const b of waiting) { const tab = await tabOf(b.id), back = tab?.snoozeBack; if (tab && back?.at === b.at && !tab.snoozedUntil && tab.lastActive <= b.at) here.push({ b, tab, back }); }
    if (here.length) { const silent = await silentUntil(ctx); if (silent !== null) return silent; }
    const now = Date.now(), kept = await readNews(ctx), rawTold = await get<unknown>(ctx, UPDATES_KV.told), told = readTold(rawTold, now), pages = { ...told.pages };
    const say = here.flatMap(({ b, tab, back }) => together(b, tab, back, kept, told) ?? []);
    const words = say.flatMap((x) => x.found.filter((n) => asked(n.watch))).slice(0, IN_WORDS);
    for (const n of say.flatMap((x) => x.found)) if (!asked(n.watch) || words.includes(n)) pages[n.watch.id] = [...(pages[n.watch.id] ?? []), { now: markOf(says(n)), at: now }];
    // Kept as told before it is sent, in one write with the watches' own marks: two runs at once never say it twice.
    const done = await ctx.cap("storage.kv", "compareExchangeMany", { checks: { [BACK_KV]: wrap(raw), [UPDATES_KV.told]: wrap(rawTold) }, entries: { [BACK_KV]: [], [UPDATES_KV.told]: { ...told, pages } } });
    if (!done?.swapped) continue;
    const [first] = [...say.filter((x) => x.found.some((n) => words.includes(n))), ...say];
    if (!first) return null;
    await leaveTrouble(ctx, say, now);
    const rest = say.filter((x) => !x.found.some((n) => words.includes(n) || (asked(n.watch) && n.watch.tell === "notice"))), name = (x: Back) => pageTitle(x.tab);
    const text = words.length ? [...words.map((n) => noticeText(n.last, n.watch)), ...(rest.length ? [`${backWords(rest.map(name))}.`] : [])].join(" ") : say.length === 1 ? changedWords(name(first).slice(0, 40), first.back) : backWords(say.map(name));
    // The person waits for it, so it also goes out as a system notification when no Mini window is in front.
    await ctx.cap("notify", "toast", { text, action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params: { tabId: first.tab.id } }, deliver: true });
    return null;
  }
  return null;
}
/** A page that is gone was just said to be gone: its watches do not say it again in a notice of their own. Page updates shows it on their rows. */
async function leaveTrouble(ctx: UpdatesCtx, said: readonly Back[], now: number): Promise<void> {
  const gone = new Map(said.flatMap((x) => (over(x.back.why) ? [[watchUrl(x.tab.url), x.back.why] as const] : [])));
  const its = (w: Watch) => { const why = gone.get(w.url); return !!why && w.status === "on" && !w.noticed && (!w.problem || w.problem.code === why); };
  if (gone.size) await changeWatches(ctx, (watches) => (watches.some(its) ? { watches: watches.map((w) => (its(w) ? { ...w, noticed: { at: now, lasting: true, times: 1 } } : w)), result: true } : null)).catch(() => {});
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
