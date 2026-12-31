// Make text fit for a speech synthesiser: strip markup, keep it short, split it into pieces browsers will not cut off.

/** About three quarters of a minute of speech: what is read out of an answer the person also has in front of them. */
export const READ_OUT_MAX = 700;

/** Marks that no address has in it: in Chinese the sentence goes on right behind one, with no space. Without its brackets, for a pattern. */
export const NOT_IN_URL = "，。；：！？、（）【】《》「」『』“”‘’।॥";
const URLS = new RegExp(`https?:\\/\\/[^\\s${NOT_IN_URL}]+`, "g");

/** Plain spoken text from markdown-ish input. */
export function toSpeakable(input: string, maxChars = 1200): string {
  let t = input
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(URLS, " link ")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/[*_~>|]+/g, "")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.\s*\.(\s*\.)*/g, ".")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > maxChars) {
    const cut = t.slice(0, whole(t, maxChars));
    const end = Math.max(...[". ", "? ", "! ", "。", "？", "！", "।"].map((c) => cut.lastIndexOf(c)));
    // A text without spaces may have its last one near the start: cut there, next to nothing would be read.
    const space = cut.search(/\s+\S*$/);
    t = `${(end > maxChars * 0.5 ? cut.slice(0, end + 1) : space > maxChars * 0.5 ? cut.slice(0, space) : cut).replace(/[.。।]$/, "")}…`;
  }
  return t;
}

/** Where to cut `t` at `at` at the latest, without cutting a character in two (an emoji is two units long): half of one is no text. */
const whole = (t: string, at: number): number => (/[\ud800-\udbff]/.test(t.charAt(at - 1)) ? at - 1 : at);

/** Letters that stand for a whole syllable or word: a voice says three or four of them in a second. */
const SYLLABLES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const syllables = (t: string): number => t.match(SYLLABLES)?.length ?? 0;

/** Pieces of at most `max` characters, cut at sentence ends where possible. Chrome stops long utterances after about 15 seconds. */
export function chunkSpeech(text: string, max = syllables(text) > text.length / 2 ? 50 : 200): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let at = Math.max(window.lastIndexOf(". "), window.lastIndexOf("? "), window.lastIndexOf("! "), window.lastIndexOf("; "), ...["。", "！", "？", "；"].map((c) => window.lastIndexOf(c)));
    if (at < max * 0.4) at = Math.max(window.lastIndexOf(", "), window.lastIndexOf(" "), window.lastIndexOf("，"), window.lastIndexOf("、"));
    if (at < 1) at = whole(rest, max) - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * The longest speaking may take, to end the "speaking" state if the engine never reports the end (headless browsers, missing voices).
 * It is for a slow voice: what is still being said when it is over is cut off.
 */
export const estimateSpeechMs = (text: string, rate: number) => {
  const slow = syllables(text);
  return Math.round(((text.length - slow) / 10 + slow / 3) / Math.max(0.5, rate) * 1000) + 2500;
};
