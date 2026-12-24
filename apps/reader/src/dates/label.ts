// "Keep a PDF's dates" (Labs, `labsKeepDates`): the words for a date. What it is, taken from its own sentence for the person to
// change, and the one line of the start screen. Rules, no model, in English: a sentence in another language gives its own words
// before the date. Amounts and contact details are left out of what is offered, as a calendar is often on a shared screen. Pure.
import { factsIn, whenWords } from "../labs/facts";
import { clipWords, oneClean } from "../passon/text";
import { dayOf, LIMITS, WEEK, type Kept, type KeptDate } from "./model";

/** The number a clause or a list item starts with. */
const LEAD = /^(?:[•·▪◦‣*–—-]\s+|\(?(?:\d{1,3}(?:\.\d{1,3}){0,4}|[a-z]|[ivx]{1,4})[.)]\s+|\d{1,3}(?:\.\d{1,3}){1,4}\s+)+/i;
/** What only leads up to the date. */
const TAIL = /(?:^|\s)(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|on|or|by|at|in|of|the|to|from|is|no later than|not later than|\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)|midnight|noon|close of business|(?:the )?end of|date)$/i;
const UNTIL = /(?:^|\s)(?:until|till|through|up to|valid to)$/i, BEFORE = /(?:^|\s)(?:before|prior to)$/i;
const ENDS = /[\s,:;|(–—-]+$/;
/** The start of a part that only sets the scene: "in London", "if the rent is late". */
const SCENE = /^(?:if|when|where|unless|upon|after|before|on|in|at|during|for|within|subject to|as|once|while|under|by|with|from|and|or|but|which|that)\b/i;

/** Without amounts, addresses and numbers to call. */
function bare(text: string): string {
  let out = "", at = 0;
  for (const h of factsIn(text)) if (h.kind === "amounts" || h.kind === "contacts") { out += text.slice(at, h.start); at = h.end; }
  return (out + text.slice(at)).replace(/\s+/g, " ").trim();
}
/** The words without what only leads up to the date, and what kind of day that makes it. */
function trimmed(text: string): { words: string; last?: "until" | "before" } {
  let words = text.replace(ENDS, ""), last: "until" | "before" | undefined;
  for (let n = 0; n < 6; n++) {
    const was = words;
    if (UNTIL.test(words)) { last ??= "until"; words = words.replace(UNTIL, ""); }
    else if (BEFORE.test(words)) { last ??= "before"; words = words.replace(BEFORE, ""); }
    // "Renewal date" names the day; "on the date of" does not.
    else if (!/^\S+(?:\s\S+)?\sdate$/i.test(words)) words = words.replace(TAIL, "");
    words = words.replace(ENDS, "");
    if (words === was) break;
  }
  return { words, ...(last ? { last } : {}) };
}
/** The part of a sentence that says what happens: the last one that is more than a scene. */
function partOf(text: string, from: "end" | "start"): string {
  const parts = text.split(/[;:|]\s*|,\s+/).map((p) => p.trim()).filter(Boolean), good = parts.filter((p) => !SCENE.test(p) && /\p{L}.*\s.*\p{L}/u.test(p));
  return (from === "end" ? good.at(-1) ?? parts.at(-1) : good[0] ?? parts[0]) ?? "";
}
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** What the date at `mark` in its sentence is: "Notice period ends". */
export function labelOf(sentence: string, mark: readonly [number, number]): string {
  const put = (s: string) => clipWords(capital(s.replace(/^(?:the|a|an|this)\s+/i, "")), LIMITS.label);
  const before = trimmed(bare(partOf(oneClean(sentence.slice(0, mark[0])).replace(LEAD, "").replace(ENDS, ""), "end")));
  // Twice, for "Pay ₹500 by": what stood between the words and the date went with the amount.
  const words = trimmed(before.words).words;
  if (/\p{L}{2}/u.test(words) && !(SCENE.test(words) && !/\s/.test(words))) {
    return before.last === "until" ? clipWords(`Last day ${words.charAt(0).toLowerCase()}${words.slice(1)}`, LIMITS.label) : before.last === "before" ? `${put(words).slice(0, LIMITS.label - 17)} before this day` : put(words);
  }
  const after = trimmed(bare(partOf(oneClean(sentence.slice(mark[1])).split(/[.!?](?:\s|$)/)[0]?.replace(/^[\s,:;|)–—-]+/, "") ?? "", "start"))).words.replace(/^(?:is|shall be|will be)\s+/i, "");
  return /\p{L}{2}/u.test(after) ? put(after) : "Date to remember";
}

/** First words that are no one's name, so that a label can go on in the middle of a line. */
const COMMON = /^(?:notice|payment|pay|rent|lease|tenancy|contract|agreement|renewal|renew|offer|trial|deadline|date|due|last|first|final|term|terms|policy|cover|warranty|licence|license|permit|visa|passport|invoice|bill|fee|fees|deposit|balance|instalment|return|send|submit|give|cancel|sign|file|report|application|applications|entry|entries|booking|meeting|hearing|response|reply|delivery|work|works|loan|interest|insurance|membership|subscription|registration|either|landlord|tenant|supplier|customer|seller|buyer|employee|employer|party|parties|it|you|we|all|each|any)\b/i;
const inLine = (label: string): string => (COMMON.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);

/** The one line of the start screen: the next date of the week ahead that is not done. */
export function comingLine(k: Kept, today: number): { date: KeptDate; words: string } | null {
  let next: { date: KeptDate; day: number } | null = null;
  for (const date of k.items) {
    const day = dayOf(date.day);
    if (day !== null && !date.done && day >= today && day <= today + WEEK && (!next || day < next.day)) next = { date, day };
  }
  if (!next) return null;
  const { label, pdf } = next.date, when = whenWords(next.day, today).toLowerCase();
  return { date: next.date, words: `${pdf}: ${inLine(label)} ${when}` };
}
