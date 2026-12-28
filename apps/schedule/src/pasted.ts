// "Paste a plan": an itinerary, the dates of a course or of a mail, pasted into Schedule. Read as what another app sends is (sentIn.ts,
// sentMany.ts), and shown as the same list, so nothing is made before the person presses Add. Pure.
import { CLOCK_WORDS, DAY_WORDS, bare, findWhen, type Sent } from "./sentIn";
import { localeDayFirst } from "./locale";
import { daysFirst, findMany, isMany, type Many } from "./sentMany";
import { dayFromKey, type Stored, type WeekStart } from "./model";

/** More than this is a document and not a plan. */
export const PASTE_MAX = 20_000;

export interface Pasted { sent: Sent; many: Many; /** How many events it names, a single one included. */ count: number; /** It opens as the list: several events, or one that the form would read otherwise ("every Tuesday", "29/1"). */ list: boolean }

/** "Lisbon trip" over the dates: a short first line that names no day is what the whole plan is called. */
function planName(lines: string[]): string {
  const [first = "", ...rest] = lines.map(bare).filter(Boolean);
  return rest.length > 1 && first.length <= 60 && /\p{L}{2}/u.test(first) && !/[.!?:,]$/.test(first) && !DAY_WORDS.test(first) && !CLOCK_WORDS.test(first) ? first : "";
}

/** What was pasted, with the events its words name; `count` is 0 when they name no day still ahead. */
export function readPasted(text: string, o: { now: number; weekStart: WeekStart; stored: readonly Stored[] }): Pasted {
  const words = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").slice(0, PASTE_MAX).trim();
  const sent: Sent = { title: planName(words.split("\n")), text: words, url: null, when: null, words: true, card: false, reads: true, origin: null };
  const first = daysFirst(words, o.now), many = findMany(sent, { ...o, dayFirst: { is: first ?? localeDayFirst(), guess: first === null } }), count = many.rows.length + many.rest;
  const found = words ? findWhen(words, o.now, o.weekStart) : null, [only] = many.rows;
  const list = isMany(many) || (!!only && (!!only.repeat || found?.typed.day !== dayFromKey(only.date)));
  return { sent, many, count: count || (found ? 1 : 0), list };
}

/** Whether a paste was meant for the schedule itself, and not for a field in it. */
export const pasteIsOurs = (target: EventTarget | null): boolean =>
  !(target instanceof Element && target.closest("input, textarea, select, [contenteditable], [role='dialog'], [role='menu']"));
