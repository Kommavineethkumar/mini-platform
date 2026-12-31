// Words, characters, sentences and the time it takes to read a text, in any script.
export interface Counts { words: number; characters: number; sentences: number; lines: number; /** Whole minutes; 0 for less than one. */ minutes: number; longest: string[] }

/** Every kind of line end as one: Windows', old Macs', and the ones that a PDF, a slide or a chat puts there, which look the same. */
export const oneEnding = (t: string): string => t.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n");

const WORDS_A_MINUTE = 230, LONGEST = 5;
/** Scripts that write words without spaces: only a dictionary can tell the words apart. */
const NO_SPACES = /[\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\p{Join_Control}.,:-](?=[\p{L}\p{N}])[\p{L}\p{M}\p{N}]+)*/gu;
const EACH = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[\p{L}\p{N}](?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}])[\p{L}\p{M}\p{N}'’])*/gu;
/** What a person sees as one character, for a computer that cannot tell by itself. */
const CLUSTER = /\r\n|\p{RI}\p{RI}|\p{Extended_Pictographic}[\p{M}\p{Emoji_Modifier}]*(?:\u200D\p{Extended_Pictographic}[\p{M}\p{Emoji_Modifier}]*)*|[^\p{M}](?:[\p{M}\p{Join_Control}])*|\p{M}+/gu;
const SEGMENT_MAX = 100_000;
type Kind = "word" | "grapheme";
function segmenter(kind: Kind, size: number): Intl.Segmenter | null {
  if (size > SEGMENT_MAX || typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
  try { return new Intl.Segmenter(undefined, { granularity: kind }); } catch { return null; }
}

export function wordsOf(text: string): string[] {
  if (!NO_SPACES.test(text)) return text.match(WORD) ?? [];
  const seg = segmenter("word", text.length);
  if (!seg) return text.match(EACH) ?? [];
  const out: string[] = [];
  for (const s of seg.segment(text)) if (s.isWordLike) out.push(s.segment);
  return out;
}
export function charactersOf(text: string): number {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: every character of plain English text, line breaks included.
  if (/^[\x00-\x7f]*$/.test(text)) return text.length;
  const seg = segmenter("grapheme", text.length);
  let n = 0;
  if (seg) for (const _ of seg.segment(text)) n += 1;
  else for (const _ of text.matchAll(CLUSTER)) n += 1;
  return n;
}
/** A full stop after one of these ends no sentence. */
const SHORT = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|vs|No|e\.g|i\.e|\p{Lu})\.$/u;
export function sentencesOf(text: string): number {
  let n = 0;
  for (const part of text.split(/\n\s*\n/)) {
    // `seen`: looked at already. Each part of the text is read once, also where rows of full stops have no word between them.
    let from = 0, seen = 0, words = false;
    const hasWords = (to: number): boolean => { if (!words) { words = /[\p{L}\p{N}]/u.test(part.slice(seen, to)); seen = to; } return words; };
    const said = (to: number) => { if (!hasWords(to) || SHORT.test(part.slice(Math.max(from, to - 8), to))) return; n += 1; from = seen = to; words = false; };
    for (const m of part.matchAll(/(?<![.!?…؟])[.!?…؟]+["'”’)\]]*(?=\s|$)|[।॥。！？]+/gu)) said((m.index ?? 0) + m[0].length);
    if (hasWords(part.length)) n += 1;
  }
  return n;
}

/** How long a word looks: an accent or a vowel sign that is written behind its letter makes it no longer. */
const sizeOf = (w: string): number => { let n = 0; for (const _ of w.replace(/[\p{M}\p{Join_Control}]/gu, "")) n += 1; return n; };
/** The characters without spaces and line breaks, as many forms count them. */
export const notSpaces = (text: string, characters: number): number => characters - (oneEnding(text).match(/\s/g)?.length ?? 0);

export function count(raw: string): Counts {
  const text = oneEnding(raw), words = wordsOf(text), long = new Map<string, { word: string; size: number }>();
  // An address is one long run of letters, but no word.
  for (const w of text.includes("://") ? wordsOf(text.replace(/\S+:\/\/\S+/g, " ")) : words) {
    if (/^[\p{N}.,:-]+$/u.test(w)) continue;
    const key = w.normalize("NFC").toLowerCase();
    if (!long.has(key)) long.set(key, { word: w, size: sizeOf(w) });
  }
  const longest = [...long.values()].sort((a, b) => b.size - a.size).slice(0, LONGEST).map((x) => x.word);
  return { words: words.length, characters: charactersOf(text), sentences: sentencesOf(text), lines: text ? text.split("\n").length : 0, minutes: Math.round(words.length / WORDS_A_MINUTE), longest };
}

/** A number with a comma at each thousand, the same wherever it is written. */
export const num = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export const counted = (n: number, one: string, many = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
/** The lines of a result, and how many more or fewer they are than in the text: "3 lines, 2 fewer". */
export function linesLeft(text: string, result: string): string {
  const n = result.split("\n").length, more = n - oneEnding(text).split("\n").length;
  return `${counted(n, "line")}${more ? `, ${num(Math.abs(more))} ${more > 0 ? "more" : "fewer"}` : ""}`;
}
export const readingTime = (c: Counts): string => (!c.words ? "nothing to read" : c.minutes < 1 ? "under a minute to read" : `about ${c.minutes < 90 ? counted(c.minutes, "minute") : counted(Math.round(c.minutes / 60), "hour")} to read`);
export const countLine = (c: Counts): string => [counted(c.words, "word"), counted(c.characters, "character"), counted(c.sentences, "sentence"), readingTime(c)].join(", ");
