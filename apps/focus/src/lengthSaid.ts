// A length said at the end of the intention: "Write the report for 45 min", "Read 1.5 h", "Email half an hour". The words are English;
// a line that ends in anything else is only a title. Pure.
import { BLOCK_MAX, BLOCK_MIN } from "./moreTime";

/** `title`: the line without the words that say the length. */
export interface Said { title: string; minutes: number }

const FOR = "[\\s,]+(?:for\\s+)?";
const FORMS: readonly [RegExp, (m: RegExpExecArray) => number][] = [
  [new RegExp(`${FOR}(\\d)\\s?h(?:ours?|rs?)?\\s?(\\d{1,2})\\s?(?:m|mins?|minutes?)?$`, "i"), (m) => Number(m[1]) * 60 + Number(m[2])],
  [new RegExp(`${FOR}(\\d{1,3})\\s?(?:m|mins?|minutes?)$`, "i"), (m) => Number(m[1])],
  [new RegExp(`${FOR}(\\d(?:[.,]\\d+)?)\\s?h(?:ours?|rs?)?$`, "i"), (m) => Math.round(Number((m[1] ?? "").replace(",", ".")) * 60)],
  [new RegExp(`${FOR}(?:an|one)\\s+hour\\s+and\\s+a\\s+half$`, "i"), () => 90],
  [new RegExp(`${FOR}half\\s+an\\s+hour$`, "i"), () => 30],
  [new RegExp(`${FOR}(?:an|one)\\s+hour$`, "i"), () => 60],
];

/** What is left of a line that is a length and nothing else, like "1 h 30 min". */
const ONLY_LENGTH = /^(?:half|for|\d+(?:[.,]\d+)?\s?(?:h(?:ours?|rs?)?)?)$/i;

/** What a line says of its length; null for one that says none, or one that no block can have. */
export function lengthSaid(line: string): Said | null {
  const text = line.trim();
  for (const [form, minutesOf] of FORMS) {
    const m = form.exec(text), title = m && text.slice(0, m.index).trim(), minutes = m ? minutesOf(m) : 0;
    if (title && !ONLY_LENGTH.test(title)) return minutes >= BLOCK_MIN && minutes <= BLOCK_MAX ? { title, minutes } : null;
  }
  return null;
}
