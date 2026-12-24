// How a step's condition compares (stepEach.ts `when`): words without regard to capitals, line breaks, extra spaces or curly
// quotes, and a text as a number when it is one and nothing else.
//
//                        text                  number        yes/no      list                 several fields
//   contains             the words, anywhere   its digits    true/false  in any one item      in any one value, never in a field's name
//   equals               the same words        same number   yes/no      its only item is it  no
//
// Pure.

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Results that say how a call went, or are for an agent: nobody asks whether these contain something. */
const NO_USE = new Set(["ok", "undo", "untrusted", "injection", "prompts", "dialogOpened", "settled", "trusted", "screen", "dryRun", "truncated", "more", "remapped", "nextCursor"]);
const SPACE = /[\s\u200b\ufeff]+/g;

export const plainWords = (s: string): string => s.normalize("NFC").replace(/\u00ad/g, "").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(SPACE, " ").trim().toLowerCase();

/** A text that is one number and nothing else, or undefined: "1,299.50", "$20" and "15%" are, "5 left" is not. */
export function numberIn(text: string): number | undefined {
  const m = /^([-+\u2212]?)\p{Sc}? ?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+) ?(?:\p{Sc}|%)?$/u.exec(text.replace(SPACE, " ").trim());
  const n = m ? Number((m[2] ?? "").replace(/,/g, "")) : Number.NaN;
  return Number.isFinite(n) ? (m?.[1] && m[1] !== "+" ? -n : n) : undefined;
}

/** Are these words (`plainWords`) in it? */
export function hasWords(v: unknown, words: string): boolean {
  if (v === undefined || v === null) return false;
  if (Array.isArray(v)) return v.some((x) => hasWords(x, words));
  if (isRecord(v)) return Object.entries(v).some(([k, x]) => !NO_USE.has(k) && hasWords(x, words));
  return plainWords(String(v)).includes(words);
}

export function sameAs(v: unknown, words: string): boolean {
  if (Array.isArray(v)) return v.length === 1 && !Array.isArray(v[0]) && sameAs(v[0], words);
  if (typeof v === "number") return numberIn(words) === v;
  if (typeof v === "boolean") return (v ? ["yes", "true"] : ["no", "false"]).includes(plainWords(words));
  return typeof v === "string" && plainWords(v) === plainWords(words);
}

/** A text shorter than this is not the part of a result that was cut. */
const LONG = 1000;
/** Did the app give only part of this? `whole`: all that its step gave. Then what is not in it may still be in the rest. */
export function isPart(v: unknown, whole: unknown): boolean {
  if (!isRecord(whole) || !(whole.truncated === true || whole.more === true || (typeof whole.nextCursor === "string" && whole.nextCursor !== ""))) return false;
  return typeof v === "string" ? v.length >= LONG : typeof v === "object";
}
