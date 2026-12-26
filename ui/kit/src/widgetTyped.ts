// What a widget's one-line box makes of the words put in it: the day they name, the lines of a pasted list, and what was dropped on
// it. Pure logic; widgetAddBox.tsx draws the box. It is read here, where the box is drawn, and not by the app: the person sees the day
// while typing, with nothing sent anywhere and no app run for a letter, and every place that draws the box reads it the same way.
import { dateOrder, dayInLine, type DateOrder } from "./quickAdd";

/** Lines added at once. The rest wait in the box for the next press. */
export const MANY_MAX = 20;
/** The most the box holds, as when it is typed in. */
export const BOX_MAX = 500;

export interface TypedDay { /** `YYYY-MM-DD` */ day: string; title: string }

let order: DateOrder | undefined;
const two = (n: number): string => String(n).padStart(2, "0");
/** The day the words name and the words without it, or null. */
export function typedDay(words: string, now = Date.now()): TypedDay | null {
  order ??= dateOrder();
  const d = dayInLine(words, { now, order });
  if (!d) return null;
  return { title: d.title, day: dayOfTime(d.day) };
}
/** The day a moment is on here, `YYYY-MM-DD`. */
export const dayOfTime = (t: number): string => { const at = new Date(t); return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`; };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Whether the month comes first where the person is, as the apps' own dates have it (`monthFirst` of @mini/sdk/days). Not where nothing is chosen. */
export function monthFirst(): boolean {
  const home = (globalThis as { miniHome?: { dates: string } }).miniHome;
  return !!home && dateOrder(home.dates) === "mdy";
}
/** "Fri 25 Dec" or "Fri, Dec 25", as a row's own menu says a day; with the year when it is more than half a year away. */
export function dayWords(day: string, now = Date.now()): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number), at = new Date(y, m - 1, d);
  const year = at.getTime() - now > 183 * 86_400_000, weekday = DAYS[at.getDay()], month = MONTHS[m - 1];
  return monthFirst() ? `${weekday}, ${month} ${d}${year ? `, ${y}` : ""}` : `${weekday} ${d} ${month}${year ? ` ${y}` : ""}`;
}
/** The same with how it is said when it is near: "Tomorrow, Fri 25 Dec". */
export function dayLabel(day: string, now = Date.now()): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number), n = new Date(now);
  const away = Math.round((new Date(y, m - 1, d).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86_400_000);
  return `${away === 0 ? "Today, " : away === 1 ? "Tomorrow, " : ""}${dayWords(day, now)}`;
}

/** Characters that draw nothing or turn the text around: a dropped line may come from anyone. */
const UNSEEN = /[\p{Cc}\u200b\u202a-\u202e\u2060-\u2069\ufeff]+/gu;
/** One plain line of any text. */
export const oneLine = (text: string): string => text.replace(UNSEEN, " ").replace(/\s+/g, " ").trim();
/** What a list puts before an item: a bullet, a number, a box to tick. */
const MARK = /^(?:[-*+•▪●◦‣·–—]\s+|\(?\d{1,3}[.)]\s+|\[[ xX]?\]\s*|[☐☑☒✓✔]\s*)/u;
/** The items of a pasted list, in order, without what stood before them. Empty lines are none. */
export function linesOf(text: string): string[] {
  return text.split(/\r\n|[\r\n\u2028\u2029]/).map((raw) => {
    let line = oneLine(raw);
    for (let i = 0; i < 3 && MARK.test(line); i++) line = line.replace(MARK, "");
    return line.trim();
  }).filter((line) => /[\p{L}\p{N}]/u.test(line));
}

/** "Milk, Eggs, Bread and 3 more": what a press would add. */
export function fewOf(lines: readonly string[]): string {
  const shown = lines.slice(0, 3).map((l) => (l.length > 40 ? `${[...l].slice(0, 39).join("").trimEnd()}…` : l)), more = lines.length - shown.length;
  return more ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown.join("");
}

/** What was not added, in a sentence or two. The words themselves are back in the box, so they are not said again. */
export function notAdded(added: number, why: readonly string[]): string {
  const reasons = [...new Set(why.map((w) => w.trim()).filter(Boolean))].slice(0, 2).join(" ");
  const said = added ? `${added} added. ${why.length === 1 ? "This one was" : `These ${why.length} were`} not.` : "Nothing was added.";
  return reasons ? `${said} ${reasons}` : said;
}

// ---------------------------------------------------------------- dropping

/** Mini's own drags (a tab, a widget, a pane) carry a type of their own and mean something else. */
const OWN = /(?:^|[/.-])(?:x-)?mini(?:[-.]|$)/i;
/** Whether what is dragged over a widget is text or a link that may be copied into its box. */
export function takesDrop(t: Pick<DataTransfer, "types" | "effectAllowed"> | null | undefined): boolean {
  const types = [...(t?.types ?? [])];
  return !!t && !types.includes("Files") && !types.some((x) => OWN.test(x)) && types.some((x) => /^text\/(?:plain|uri-list)$/i.test(x))
    && !/^(?:move|link|linkMove)$/.test(t.effectAllowed ?? "");
}
/** The dropped words: the text, or a link's own words with its address after them. */
export function droppedText(t: Pick<DataTransfer, "getData">): string {
  const text = t.getData("text/plain"), url = t.getData("text/uri-list").split(/[\r\n]+/).find((l) => l && !l.startsWith("#"))?.trim() ?? "";
  if (!url || (text.trim() && text.trim() !== url)) return text || url;
  const html = t.getData("text/html");
  // Read as an inert document: nothing in it loads or runs, and only its words are taken.
  const said = html && typeof DOMParser !== "undefined" ? oneLine(new DOMParser().parseFromString(html, "text/html").querySelector("a")?.textContent ?? "") : "";
  return said && said !== url ? `${said} ${url}` : url;
}
