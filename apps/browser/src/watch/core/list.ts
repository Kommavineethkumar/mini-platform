// The list of watched pages in words: which group a watch stands in, what it waits for, and one line on how it goes. Pure.
import { cut } from "./page";
import { DAY, type Check, type Watch } from "./types";
import type { ShownWatch } from "../worker";
import { isShopRule, priceWords, shopRuleName } from "./shop";

export type WatchGroup = "trouble" | "on" | "paused" | "over";
/** Trouble first: it is what needs the person. What is over comes last. */
export const GROUPS: readonly { id: WatchGroup; title: string }[] = [
  { id: "trouble", title: "Can’t be checked" }, { id: "on", title: "Watching" }, { id: "paused", title: "Paused" }, { id: "over", title: "Finished" },
];
export const groupOf = (w: Pick<Watch, "status" | "problem">): WatchGroup => (w.status === "done" || w.status === "ended" ? "over" : w.status === "paused" ? "paused" : w.problem?.told ? "trouble" : "on");

/** Newest news first among those that are over; the others as they were made, newest first, so a check never moves a row. */
export function inOrder<T extends Watch>(watches: readonly T[]): T[] {
  const when = (w: T) => (groupOf(w) === "over" ? w.lastMatch?.at ?? w.until : w.createdAt);
  return [...watches].sort((a, b) => when(b) - when(a) || (a.id < b.id ? -1 : 1));
}

/** What it waits for, as a name for the row. */
export function wants(w: Pick<Watch, "rule" | "ask">): string {
  if (w.rule.kind === "change") return "Any change";
  if (w.rule.kind === "says") return w.rule.not ? `“${w.rule.words}” is gone` : `It says “${w.rule.words}”`;
  if (isShopRule(w.rule)) return shopRuleName(w.rule);
  return cut(w.ask, 120);
}
/** Of a price or stock: the news in Mini's words, and how it stands now. */
function shopLine(w: Watch, now: number): { news?: string; now: string } {
  if (!isShopRule(w.rule)) return { now: "" };
  const { seen, stock } = w.shop ?? {}, m = w.lastMatch, p = m?.price;
  const news = m && (w.rule.kind === "stock" ? "Back in stock" : p ? `${p.was !== undefined && p.was < p.n ? "Up" : "Down"} to ${priceWords(p)}` : "");
  return { ...(m && news ? { news: `${news} ${since(m.at, now)}` } : {}), now: [seen && `${priceWords(seen)} now`, stock === "out" && "sold out"].filter(Boolean).join(", ") };
}
export const sentence = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);

/** "Today at 14:05", "Tomorrow", "3 March", "3 March 2027": a day a person can place. */
export function dayWords(at: number, now: number, time = false): string {
  const d = new Date(at), n = new Date(now), start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(n)) / DAY);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
  return time ? `${day} at ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : day;
}
/** "just now", "12 min ago", "3 hours ago", then the day. */
export function since(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} ${m < 120 ? "hour" : "hours"} ago`;
  return dayWords(at, now);
}
const until = (at: number, now: number): string => {
  const m = Math.ceil((at - now) / 60_000);
  return m <= 1 ? "in a moment" : m < 60 ? `in ${m} min` : dayWords(at, now, true);
};

/** Days before its end that a watch says so, with the way to keep it. */
export const ENDING_DAYS = 7;
export const endsSoon = (w: Pick<Watch, "status" | "until">, now: number): boolean => w.status === "on" && w.until - now < ENDING_DAYS * DAY;

export interface Line { tone: "calm" | "news" | "warn"; text: string; /** The page's own words. */ quote?: string }

/** How it goes, in one line. */
export function lineOf(w: ShownWatch, now: number): Line {
  const news = w.lastMatch, shop = shopLine(w, now), quote = news?.quote && !shop.news ? { quote: news.quote } : {};
  if (w.status === "done") return { tone: "news", text: shop.news ?? `Happened ${news ? since(news.at, now) : "already"}`, ...quote };
  if (w.status === "ended") return { tone: "calm", text: `Its last day was ${dayWords(w.until, now)}${news ? `. Last news ${since(news.at, now)}` : ", with no news"}`, ...quote };
  if (w.status === "paused") return { tone: "calm", text: w.lastOkAt ? `Last checked ${since(w.lastOkAt, now)}` : "Not checked yet" };
  if (w.problem) {
    const again = w.nextAt ? ` Mini tries again ${until(w.nextAt, now)}.` : "";
    // One failed check is no trouble yet: most pass by themselves.
    return w.problem.told ? { tone: "warn", text: `${w.problemSays ?? "Mini can’t check this page."}${again}` } : { tone: "calm", text: `The last check didn’t work.${again}` };
  }
  if (endsSoon(w, now)) return { tone: "calm", text: `Stops ${dayWords(w.until, now)}` };
  if (shop.news) return { tone: "news", text: [shop.news, shop.now].filter(Boolean).join(" · ") };
  if (news) return { tone: "news", text: `${w.rule.kind === "change" ? "Changed" : "Happened"} ${since(news.at, now)}`, ...quote };
  if (!w.lastAt) return { tone: "calm", text: "First check soon" };
  if (shop.now) return { tone: "calm", text: `${sentence(shop.now)} · checked ${since(w.lastAt, now)}` };
  return { tone: "calm", text: `${w.met ? "It’s so now, waiting for the next time" : "Nothing yet"} · checked ${since(w.lastAt, now)}` };
}

/** What one check came to, for the list of them. */
export function checkWords(c: Check, problemSays: (code: NonNullable<Check["problem"]>) => string): string {
  if (c.price || c.out) return [c.price && priceWords(c.price), c.out && "sold out"].filter(Boolean).join(", ").replace(/^s/, "S");
  switch (c.result) {
    case "match": return c.quote || c.added?.length ? "Found something" : "It happened";
    case "true": return "Still so";
    case "no": return "Nothing yet";
    case "unsure": return "Mini couldn’t tell";
    case "first": return "First look";
    case "again": return "Looked different, so Mini looks again";
    case "failed": return c.problem ? problemSays(c.problem) : "The check didn’t work";
  }
}
