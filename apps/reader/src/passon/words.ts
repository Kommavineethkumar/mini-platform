// Turn words into a task, event or card (Labs: `labsPassOn`): what a selected passage says about the thing it may become. Its
// first sentence is the title, one certain date the day, "X means …" the front of a card. Rules, no model, and strict on
// purpose: a field left empty costs one press, a wrong date a missed day. Pure: no DOM, no SDK; the time is handed in.
import { factsIn, todayNumber } from "../labs/facts";
import { clipWords, oneClean, tidy } from "./text";
import { sentencesOf } from "../labs/units";

export { clipWords, tidy } from "./text";

/** The longest title offered: what an event's holds, and as much as a task's reads well with. */
export const TITLE_MAX = 120;

/** The marks a list, a clause or a heading starts with. */
const LEAD = /^(?:[•·▪◦‣*–—-]\s+|\(?(?:\d{1,3}(?:\.\d{1,3}){0,4}|[a-z]|[ivx]{1,4})[.)]\s+|\d{1,3}(?:\.\d{1,3}){1,4}\s+)+/i;

/** A title from the words: the first sentence that says something, without its number or its full stop. */
export function titleOf(passage: string): string {
  const all = sentencesOf(passage).map((s) => passage.slice(s.start, s.end).replace(LEAD, "").trim());
  const first = all.find((s) => s.length > 3) ?? passage.trim();
  return clipWords(first.replace(/[.;:,]+$/, ""), TITLE_MAX);
}

/** Days since 1970 as `YYYY-MM-DD`. */
const dayText = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** The one day the words name, today or later, as `YYYY-MM-DD`. "" when they name none, several, or one that is not certain. */
export function dayIn(passage: string, now: Date): string {
  const dates = factsIn(passage).flatMap((h) => (h.kind === "dates" && h.date ? [h.date] : []));
  const day = dates[0]?.day;
  if (day === null || day === undefined || day < todayNumber(now)) return "";
  return dates.every((d) => d.sure && !d.month && !d.relative && d.day === day) ? dayText(day) : "";
}

const HALF_DAY = /(?<![\d:.,])(\d{1,2})(?:[:.]([0-5]\d))?\s?([ap])\.?\s?m\b/gi;
const CLOCK = /(?<![\d:.,])([01]?\d|2[0-3]):([0-5]\d)(?![\d:]|\s?[ap]\.?\s?m)/gi;
const two = (n: number) => String(n).padStart(2, "0");

/** The one time of day the words name, as `HH:mm`, or "". */
export function timeIn(passage: string): string {
  const found = new Set<string>();
  for (const m of passage.matchAll(HALF_DAY)) {
    const h = Number(m[1]);
    if (h >= 1 && h <= 12) found.add(`${two((h % 12) + (m[3]?.toLowerCase() === "p" ? 12 : 0))}:${m[2] ?? "00"}`);
  }
  for (const m of passage.matchAll(CLOCK)) found.add(`${two(Number(m[1]))}:${m[2]}`);
  return found.size === 1 ? [...found][0] as string : "";
}

/** The day and time an event starts with: what the words say, and nine in the morning when they only name the day. */
export function startIn(passage: string, now: Date): { date: string; time: string } {
  const date = dayIn(passage, now), said = timeIn(passage);
  if (!date || said) return { date, time: said };
  const nine = new Date(`${date}T09:00`).getTime();
  if (nine > now.getTime()) return { date, time: "09:00" };
  // Today, with the morning gone: the next half hour, while there is one.
  const next = new Date(Math.ceil((now.getTime() + 1) / 1_800_000) * 1_800_000);
  return { date, time: next.getDate() === now.getDate() ? `${two(next.getHours())}:${two(next.getMinutes())}` : "" };
}

const NOT_A_TERM = /^(?:this|that|these|those|it|its|he|she|they|we|you|i|there|here|which|who|what|where|when|why|how|all|each|any|some|one|if|as|in|on|at|for|by|to|and|or|but|so|such|nothing|neither|either)\b/i;
const DEFINED = /^(?:the\s+term\s+)?["“'‘]?((?:(?:a|an|the)\s+)?[\p{L}\p{N}][^"“”‘.;:!?\n]{0,60}?)["”'’]?(?:\s*\([^)]{1,40}\))?\s*,?\s+(?:is|are|means?|refers?\s+to|is\s+defined\s+as|denotes?)\s+(?!not\b)\S/iu;

/** The term a passage explains: "Escrow" of "Escrow means money held …". "" when it does not read as one. */
export function termIn(passage: string): string {
  const said = DEFINED.exec(passage.replace(LEAD, ""))?.[1]?.replace(/^(?:a|an|the)\s+/i, "").trim() ?? "";
  if (!said || NOT_A_TERM.test(said) || said.split(/\s+/).length > 6 || !/\p{L}/u.test(said)) return "";
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** The PDF's title as it is said elsewhere. Some files carry the place they were made in as their title: only its last part goes on. */
export function pdfName(title: string, name: string): string {
  const said = oneClean(title) || oneClean(name);
  return clipWords(/[\\/].*\.\w{2,5}$/.test(said) ? said.replace(/^.*[\\/]/, "") : said, 150) || "a PDF";
}

/** A task's notes: where it is from, and the words themselves when the title does not hold them all. Never the file's place. */
export const taskNotes = (from: { pdf: string; page: number }, passage: string, title: string): string =>
  `From “${from.pdf}”, page ${from.page}${passage.length > title.length ? `\n\n${clipWords(passage, 2000)}` : ""}`;
/** An event's, which only the person sees. */
export const eventNotes = (from: { pdf: string; page: number }, passage: string): string => `${clipWords(passage, 1700)}\n\n“${from.pdf}”, page ${from.page}`;

/** A selection as one line of plain words: lines joined, a word cut by the end of its line put together again. */
export const passageOf = (raw: string): string => tidy(raw.replace(/(\p{Ll})(?:-|\u00ad)[ \t]*\n[ \t]*(\p{Ll})/gu, "$1$2"));
