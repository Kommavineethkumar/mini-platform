// The list of watched pages in words: which group a watch stands in, what it waits for, and one line on how it goes. Pure.
import { goesOn } from "./rule";
import { buyable } from "../../shop/core/stock";
import { cut } from "./page";
import { isShopRule, priceWords, shopRuleName } from "./shop";
import { newWords } from "../posts/words";
import { troubleOf } from "./trouble";
import { fileName } from "../table/link";
import { DAY, type Check, type Watch } from "./types";
import type { ShownWatch } from "../worker";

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

/** The part of the page that is watched, by its name or its first words. "" for the whole page. */
export const partName = (w: Pick<Watch, "part" | "table">): string => (w.table ? cut(w.table.name, 60) || "A table" : w.part ? cut(w.part.name || w.part.says, 60) || "One part" : "");
/** What it waits for, as a name for the row: "Prices: Any change" when it is one part of the page. */
export const wants = (w: Pick<Watch, "rule" | "ask" | "part" | "table">): string => (w.part || w.table ? `${partName(w)}: ${asked(w)}` : asked(w));
function asked(w: Pick<Watch, "rule" | "ask" | "part">): string {
  if (w.rule.kind === "change") return "Any change";
  if (w.rule.kind === "posts" && !w.part) return sentence(newWords({ n: 2 }, w.ask).replace("2 ", ""));
  if (isShopRule(w.rule)) return shopRuleName(w.rule);
  if (w.rule.kind === "says") return w.rule.not ? `“${w.rule.words}” is gone` : `It says “${w.rule.words}”`;
  return sentence(cut(w.ask, 120));
}
export const sentence = (s: string): string => s.slice(0, 1).toUpperCase() + s.slice(1);

/** "08:00", as it is kept, the way the person's clock says it. */
export const clockWords = (clock: string): string => new Date(2000, 0, 1, Number(clock.slice(0, 2)), Number(clock.slice(3))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
/** "every day at 08:00" with that time. */
export const whenSaid = (when: string): string => when.replace(/\b\d\d:\d\d$/, clockWords);

/** "Today at 14:05", "Tomorrow", "3 March", "3 March 2027": a day a person can place. */
export function dayWords(at: number, now: number, time = false): string {
  const d = new Date(at), n = new Date(now), start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(d) - start(n)) / DAY);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
  return time ? `${day} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : day;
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

export interface Line { /** note: worth reading whole. */ tone: "calm" | "note" | "news" | "warn"; text: string; /** The page's own words. */ quote?: string }

/** How it goes, in one line. */
export function lineOf(w: ShownWatch, now: number): Line {
  const news = w.lastMatch, cost = news?.price ? `, at ${priceWords(news.price)}` : "", quote = news?.quote && !cost ? { quote: news.quote } : {};
  if (w.status === "done") return { tone: "news", text: `Happened ${news ? since(news.at, now) : "already"}${cost}`, ...quote };
  if (w.status === "ended") return { tone: "calm", text: `Its last day was ${dayWords(w.until, now)}${news ? `. Last news ${since(news.at, now)}` : ", with no news"}`, ...quote };
  if (w.status === "paused") return { tone: "calm", text: w.checkedSays };
  if (w.problem) {
    const again = w.nextAt ? ` Mini tries again ${until(w.nextAt, now)}.` : "";
    // One failed check is no trouble yet: most pass by themselves.
    const t = troubleOf(w.problem, w.url);
    return w.problem.told ? { tone: "warn", text: `${t.says} ${t.todo}` } : { tone: "calm", text: `The last check didn’t work.${again}` };
  }
  if (w.file?.held && !w.file.held.wait) return { tone: "warn", text: `${fileName(w.file.path)} is paused. ${w.file.held.words}` };
  // Checks that were missed are said before news the person has had time to see.
  if (w.note && !(news && now - news.at < DAY)) return { tone: "note", text: `${w.checkedSays}. ${w.note}` };
  if (endsSoon(w, now)) return { tone: "calm", text: `Stops ${dayWords(w.until, now)}` };
  if (news?.posts) return { tone: "news", text: `${sentence(newWords(news.posts, w.ask))} ${since(news.at, now)}`, ...quote };
  if (news) return { tone: "news", text: `${goesOn(w.rule) ? "Changed" : w.rule.kind === "answer" ? "Answered" : "Happened"} ${since(news.at, now)}${cost}`, ...quote };
  if (!w.lastAt) return { tone: "calm", text: "First check soon" };
  return { tone: "calm", text: `${w.met ? "It’s so now, waiting for the next time" : w.shop?.stock && !buyable(w.shop.stock) && w.shop.stock !== "unknown" ? "Can’t be bought now" : w.shop?.seen ? `${priceWords(w.shop.seen)} now` : "Nothing yet"} · ${w.checkedSays.toLowerCase()}` };
}

/** What one check came to, for the list of them. */
export function checkWords(c: Check, problemSays: (code: NonNullable<Check["problem"]>) => string): string {
  // Of a price, what it was says more than that nothing happened.
  if (c.price || c.out) return sentence([c.price && priceWords(c.price), c.out && "sold out"].filter(Boolean).join(", "));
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
