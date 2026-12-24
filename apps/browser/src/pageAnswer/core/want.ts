// The person's words ("the price", "opening hours on Saturday") as something that can be looked for without a model: the shape the
// answer has, and the words that must stand with it. Pure. What this cannot place with certainty is left to a reader (core/ask.ts).
import { clean } from "../../watch/core/page";
import { same } from "../../watch/core/rule";

/** What the answer looks like. `when` is a date, a time or opening hours. `words`: no shape to go by. */
export type Shape = "money" | "phone" | "email" | "percent" | "when" | "count" | "words";
export interface Want {
  shape: Shape;
  /** Words that must stand on the line, or on the short line above it. */
  words: string[];
  /** Exact words the person put in quotes: the line that has them is the answer, or holds it. */
  quoted?: string;
}

/** Words that name a shape. On the page they say the same, so a line with one of them is about it. */
export const SHAPE_WORDS: Record<Exclude<Shape, "words">, RegExp> = {
  money: /^(?:prices?|costs?|fees?|fares?|charges?|preis|preise|prix|precio|prezzo|preco|prijs)$/,
  phone: /^(?:phone|telephone|tel|telefon|telefono|telefonnummer|mobile)$/,
  email: /^(?:e-?mail|mail)$/,
  percent: /^(?:percent|percentage)$/,
  when: /^(?:when|hours|opens?|opening|closes?|closing|time|times|date|offnungszeiten|horaires|horario|orari)$/,
  count: /^(?:number|count|amount|many)$/,
};
/** Asked in this order: "phone number" is a phone, "how many" a count. */
const SHAPES = ["phone", "email", "money", "percent", "when", "count"] as const;

/** Words that say nothing about what is looked for. Every other word has to be on the page beside the answer. */
export const STOP: ReadonlySet<string> = new Set((
  "a an the of for to in on at is are was were be do does did it its this that these there here page site website web please me my i we us our you your they their show tell find get give bring want need know just only current currently now today todays right "
  + "will have has had get cost costs much number numero nummer what whats how who when s from and der die das den fur im am ist was wie viel kostet le la les du de des est quel quelle el los las del es cual il lo di"
).split(" "));
/** Asks a reader has to weigh: a choice, a reason, a sum, a list, a yes or no. Nothing is read off for these. */
const WEIGH = /\b(?:why|how (?:do|does|did|can|to|long|far|often)|which|who|whose|whether|if|than|cheapest|lowest|highest|best|worst|latest|newest|first|last|next(?! to\b)|top|all|every|each|list|summar\w*|compare\w*|difference|between|or|total|average|not|without|except|before|after|new|old|was|used|is (?:it|there|this|the)|are (?:there|they)|can i|do they|does it)\b/;
const QUOTED = /["“”„«]\s*([^"“”„«»]{1,120}?)\s*["“”»]/;

/** The words of a line, folded. "Sunset18:09", two boxes side by side with nothing between them, is a word and a time. */
export const wordsOf = (s: string): string[] => same(s).replace(/(\p{L}{3})(?=\d)/gu, "$1 ").split(/[^\p{L}\p{N}'-]+/u).map((w) => w.replace(/^['-]+|['-]+$/g, "").replace(/'s$/, "")).filter(Boolean);

/** What to look for, or null when only a reader can answer. */
export function wantOf(ask: string): Want | null {
  const said = clean(ask), quoted = QUOTED.exec(said)?.[1];
  const rest = quoted ? said.replace(QUOTED, " ") : said, folded = same(rest).replace(/[?.!]+$/, "");
  const words = wordsOf(folded);
  let shape: Shape = "words";
  if (/\bhow much\b/.test(folded)) shape = "money";
  else if (/\bhow many\b/.test(folded)) shape = "count";
  else if (/\bwhat time\b/.test(folded)) shape = "when";
  else for (const s of SHAPES) if (words.some((w) => SHAPE_WORDS[s].test(w))) { shape = s; break; }
  // "does it open", "when is it": the question's own small words, not a yes or no.
  const asks = shape === "when" ? folded.replace(/\b(?:when|what time) (?:is it|is the|does it|do they|is this|are they|are the)\b/, "when") : folded.replace(/^(?:what|how much) (?:is|are|does) (?:it|this|the)\b/, "");
  if (WEIGH.test(asks)) return null;
  const named = shape === "words" ? null : SHAPE_WORDS[shape];
  const left = [...new Set(words.filter((w) => !STOP.has(w) && !named?.test(w)))];
  if (quoted) return left.some((w) => !/^(?:line|lines|text|says?|with|has|word|words|next|beside|contains?)$/.test(w)) && shape === "words" ? null : { shape, words: [], quoted };
  if (left.length > 5 || (!left.length && shape === "words")) return null;
  return { shape, words: left };
}

/** Whether a word of the ask stands among the words of a line: the same word, or the same but for its ending ("ticket", "tickets"). */
export function has(line: readonly string[], word: string): boolean {
  if (line.includes(word)) return true;
  if (word.length < 5) return line.includes(`${word}s`);
  const stem = word.replace(/(?:ies|es|s|y)$/, "");
  return stem.length >= 4 && line.some((w) => w.replace(/(?:ies|es|s|y)$/, "") === stem);
}
