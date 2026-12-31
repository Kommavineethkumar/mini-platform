// The rules of Text tools: what each step does to a text. Pure, the same for the view, the Agent and the launcher.

import { oneEnding } from "./count";

/** The longest text one action takes, in characters. The screen itself has no limit. */
export const TEXT_MAX = 200_000;
export const STEPS_MAX = 20;
export const FIND_MAX = 500;

export const STEP_NAMES = ["spaces", "blank", "join", "straight", "curly", "sort", "flip", "unique", "number", "unmark", "comma", "split", "keep", "add", "sentence", "title", "upper", "lower", "replace"] as const;
export type StepName = (typeof STEP_NAMES)[number];
export interface Step { do: StepName; /** What to look for, for `keep` and `replace`; for `add`, what comes in front of each line. */ find?: string; /** What comes in its place; for `add`, what comes behind each line. */ with?: string; wholeWords?: boolean }
export type Group = "Tidy" | "Lines" | "Letters";

export interface Tool { do: StepName; title: string; /** One plain line: what comes out. */ sub: string }
export const TOOLS: Record<Group, Tool[]> = {
  Tidy: [
    { do: "spaces", title: "Tidy spaces", sub: "Takes out extra spaces and spare empty lines" },
    { do: "blank", title: "Remove empty lines", sub: "Leaves only lines with words" },
    { do: "join", title: "Join broken lines", sub: "For text copied from a PDF or an email" },
    { do: "straight", title: "Straight quotes", sub: "“Hello” becomes \"Hello\"" },
    { do: "curly", title: "Curly quotes", sub: "\"Hello\" becomes “Hello”" },
  ],
  Lines: [
    { do: "sort", title: "Sort A to Z", sub: "Numbers in order too, so 9 is before 10" },
    { do: "flip", title: "Last line first", sub: "Turns the order around: after a sort, Z to A" },
    { do: "unique", title: "Remove repeated lines", sub: "Keeps the first of each, whatever its capitals" },
    { do: "number", title: "Number the lines", sub: "1. 2. 3. in front of each line" },
    { do: "unmark", title: "Remove numbers and bullets", sub: "Boxes to tick too, off the front of each line" },
    { do: "comma", title: "Lines to a comma list", sub: "One line, with commas between" },
    { do: "split", title: "Comma list to lines", sub: "Each item on its own line" },
  ],
  Letters: [
    { do: "sentence", title: "Sentence case", sub: "A capital only where a sentence starts" },
    { do: "title", title: "Title Case", sub: "A Capital on Each Main Word" },
    { do: "upper", title: "UPPER CASE", sub: "Every letter a capital, but not in links" },
    { do: "lower", title: "lower case", sub: "No capitals, but links stay as they are" },
  ],
};
const TITLES = new Map(Object.values(TOOLS).flat().map((t) => [t.do, t.title]));
const short = (s: string, max = 24): string => { const all = [...s]; return all.length > max ? `${all.slice(0, max - 1).join("")}…` : s; };

/** A step in words: "Tidy spaces", "Replace “colour” with “color”". */
export function stepTitle(s: Step): string {
  const find = short(s.find ?? "");
  if (s.do === "keep") return `Only lines with “${find}”`;
  if (s.do === "add") return `Add ${[s.find && `“${find}” in front`, s.with && `“${short(s.with)}” behind`].filter(Boolean).join(" and ")}`;
  if (s.do === "replace") return `${s.with ? `Replace “${find}” with “${short(s.with)}”` : `Remove “${find}”`}${s.wholeWords ? ", whole words" : ""}`;
  return TITLES.get(s.do) ?? s.do;
}

/** What is wrong with a step, as a sentence, or null. */
export function stepProblem(s: Step): string | null {
  if (!STEP_NAMES.includes(s.do)) return `There is no step called “${short(String(s.do))}”. The steps are: ${STEP_NAMES.join(", ")}.`;
  if ((s.do === "keep" || s.do === "replace") && !s.find) return s.do === "keep" ? "Say which words the lines you keep should have." : "Say what to find.";
  if (s.do === "add" && !s.find && !s.with) return "Say what to add in front of each line, behind it, or both.";
  if ((s.find?.length ?? 0) > FIND_MAX || (s.with?.length ?? 0) > FIND_MAX) return `Keep each of the words you give under ${FIND_MAX} characters.`;
  return null;
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** Finds plain words, whatever their capitals. An é is one character or an e with its accent behind it, and looks the same: either finds
 *  both, and an e alone finds neither. The capital of a Turkish i keeps its dot, and is an i all the same. A whole word has no letter, mark or digit of any script beside it. */
export function finder(find: string, whole = false): RegExp {
  const body = `(?:${[...new Set([find, find.normalize("NFC"), find.normalize("NFD")])].map((f) => escaped(f).replace(/\\-/g, "\\x2d").replace(/i\u0307|[iİ]/gi, "(?:i\\u0307|[iİ])")).join("|")})(?![\\u0300-\\u036f])`;
  return new RegExp(whole ? `(?<![\\p{L}\\p{M}\\p{N}_])${body}(?![\\p{L}\\p{M}\\p{N}_])` : body, "giu");
}
export const howMany = (text: string, s: Step): number => { let n = 0; for (const _ of text.matchAll(finder(s.find ?? "", s.wholeWords))) n += 1; return n; };

const SPACES = /[^\S\n]+/g;
const linesOf = (t: string): string[] => t.split("\n");
const mapLines = (t: string, f: (line: string) => string): string => linesOf(t).map(f).join("\n");
const filled = (t: string): string[] => linesOf(t).filter((l) => l.trim());
const spaces = (t: string): string => mapLines(t.replace(/[\u200B\uFEFF]/g, ""), (l) => l.replace(SPACES, " ").trim()).replace(/\n{3,}/g, "\n\n").trim();

/** The marks in front of a list's lines, also the ones that Google Docs, Word and slides leave in a copied text. */
const MARK = /^\s*(?:[-*•‣▪–☐☑☒●○■□◦·▫➢➤\uF0A7\uF0B7]|\p{Nd}{1,7}[.)])\s+/u;
/** The box of a checklist, as "- [ ] milk" has it. */
const TICK = /^\[[ xX]?\]\s+/;
/** Letters and marks of the languages that write no space between words: Chinese, Japanese, Thai, Lao, Khmer and Burmese. */
const CLOSE = "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}\\uFF01-\\uFF0F\\uFF1A-\\uFF20\\uFF3B-\\uFF65]";
const CLOSE_END = new RegExp(`${CLOSE}$`, "u"), CLOSE_START = new RegExp(`^${CLOSE}`, "u");
/** Lines of one paragraph become one line; an empty line still ends it, and a list keeps its rows. A word cut by a hyphen is whole again. */
function join(t: string): string {
  // `out` holds pieces and the breaks between them, so that a long paragraph is not looked through again for each of its lines.
  const out: string[] = [];
  let open = false, last = "";
  for (const raw of linesOf(t)) {
    const line = raw.replace(SPACES, " ").trim();
    if (!line) { if (open) out.push("\n"); open = false; continue; }
    if (!open || MARK.test(line)) out.push(out.length ? "\n" : "", line);
    else if (/\p{L}\u00AD$/u.test(last) || (/\p{L}[-‐]$/u.test(last) && /^\p{Ll}/u.test(line))) out.splice(-1, 1, last.slice(0, -1), line);
    else out.push(CLOSE_END.test(last) && CLOSE_START.test(line) ? "" : " ", line);
    open = true; last = line;
  }
  return out.join("").trim();
}

const straight = (t: string): string => t.replace(/[“”„‟]/g, "\"").replace(/[‘’‚‛]/g, "'");
const curly = (t: string): string => t
  .replace(/(^|[\s([{—–/“‘])"/gmu, "$1“").replace(/"/g, "”")
  .replace(/(^|[\s([{—–/“])'(?=\p{Nd}\p{Nd}s?\b)/gmu, "$1’")
  .replace(/(^|[\s([{—–/“])'/gmu, "$1‘").replace(/'/g, "’");

/** Order of lines as a person's language has it. Where the computer knows no language, capitals and accents still do not count. */
export function order(lang?: string): (a: string, b: string) => number {
  if (typeof Intl !== "undefined" && typeof Intl.Collator === "function") {
    try { return new Intl.Collator(lang, { numeric: true, sensitivity: "variant" }).compare; } catch { /* A name of a language it does not know. */ }
    return new Intl.Collator(undefined, { numeric: true }).compare;
  }
  return plainOrder;
}
const plain = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export function plainOrder(a: string, b: string): number {
  const x = plain(a).match(/\d+|\D+/g) ?? [], y = plain(b).match(/\d+|\D+/g) ?? [];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i] ?? "", q = y[i] ?? "";
    if (p === q) continue;
    const n = Number(p) - Number(q);
    return Number.isFinite(n) && n ? n : p < q ? -1 : 1;
  }
  return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0);
}
/** A line that is a number and nothing else: -10, 1.25, 1,250. */
const NUMBER = /^[-−+]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
/** The same where a comma stands before the decimals: 1,25 and 1.250,50. */
const COMMA_NUMBER = /^[-−+]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/;
const worth = (l: string): number => Number(l.trim().replace(/−/, "-").replace(/,/g, ""));
const swapped = (l: string): string => l.replace(/[.,]/g, (c) => (c === "," ? "." : ""));
/** What each line is worth, when all of them are numbers written in one way. */
function worths(all: readonly string[]): ((l: string) => number) | null {
  if (all.every((l) => NUMBER.test(l.trim()))) return worth;
  return all.every((l) => COMMA_NUMBER.test(l.trim())) ? (l) => worth(swapped(l)) : null;
}
function sort(t: string, lang?: string): string {
  const by = order(lang), all = filled(t), value = worths(all);
  // Letter by letter, -5 would come before -10 and 1.5 before 1.25.
  if (value) return all.sort((a, b) => value(a) - value(b)).join("\n");
  return all.map((l) => ({ l, k: l.trim() })).sort((a, b) => by(a.k, b.k)).map((x) => x.l).join("\n");
}
/** Spare empty lines around the text stay out, or the last of them would stand first. */
function flip(t: string): string {
  const all = linesOf(t);
  let from = 0, to = all.length;
  while (from < to - 1 && !all[from]?.trim()) from++;
  while (to > from + 1 && !all[to - 1]?.trim()) to--;
  return all.slice(from, to).reverse().join("\n");
}
/** "Milk" repeats "milk", as it does for finding and sorting. A link is the same only letter for letter. */
function unique(t: string, lang?: string): string {
  const seen = new Set<string>();
  return linesOf(t).filter((l) => { const k = lower(l.trim().normalize("NFC"), lang); if (!k) return true; if (seen.has(k)) return false; seen.add(k); return true; }).join("\n");
}
function number(t: string): string { let n = 0; return mapLines(t, (l) => (l.trim() ? `${++n}. ${l.trim()}` : l)); }
/** Items that hold a comma themselves are kept apart by semicolons, which `split` reads back. */
const comma = (t: string): string => { const all = filled(t).map((l) => l.trim().replace(/[,;]$/, "")); return all.join(all.some((l) => l.includes(",")) ? "; " : ", "); };
/** In a list with a space after its commas, the comma of 1,000 has none and is a part of the number. */
const split = (t: string): string => t.split(t.includes(";") ? /[;\n]/ : /, /.test(t) ? /(?<!\d),|,(?!\d{3}(?!\d))|[،、\n]/ : /[,،、\n]/).map((x) => x.trim()).filter(Boolean).join("\n");

/** A web address opens another page, or none, once its capitals change, so no step touches them. Looked for only where a word begins: a long text without spaces stays quick. */
const LINK = /(?<!\S)\S*?(?:https?:\/\/|www\.)\S+/giu;
const besideLinks = (t: string, f: (part: string) => string): string => {
  let at = 0, out = "";
  for (const m of t.matchAll(LINK)) { out += f(t.slice(at, m.index)) + m[0]; at = m.index + m[0].length; }
  return out + f(t.slice(at));
};
const upper = (t: string, lang?: string): string => besideLinks(t, (p) => { try { return p.toLocaleUpperCase(lang); } catch { return p.toUpperCase(); } });
/** An İ outside Turkish becomes an i with a second dot that stands beside it: nobody writes that, so only the i stays. Lithuanian does write it. */
const lower = (t: string, lang?: string): string => besideLinks(t, (p) => { const low = ((): string => { try { return p.toLocaleLowerCase(lang); } catch { return p.toLowerCase(); } })(); return /^lt\b/i.test(lang ?? "") ? low : low.replace(/i\u0307/g, "i"); });
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\p{Join_Control}][\p{L}\p{M}\p{N}]+)*/gu;
/** A link, an email address or a name like @asha, which are no words of a sentence; or else a word. */
const ADDRESS = /(?<!\S)\S*?(?:https?:\/\/|www\.|@)\S+/iu;
const PIECE = new RegExp(`${ADDRESS.source}|${WORD.source}`, "giu");
const isAddress = (w: string): boolean => ADDRESS.test(w);
/** The marks behind an address belong to the sentence it stands in. */
const bare = (address: string): string => address.replace(/[.!?…।॥。！？؟"'”’)\]]+$/u, "");
const shouted = (given: string): boolean => { const t = given.replace(new RegExp(ADDRESS.source, "giu"), " "); return /\p{Lu}{2}/u.test(t) && !/\p{Ll}/u.test(t); };
/** NASA and iPhone keep their letters, unless the whole text is in capitals. */
const ownLetters = (w: string): boolean => /^.+\p{Lu}/u.test(w);
/** The English word: one letter that is always a capital. */
const I_WORD = /^i(?:['’](?:m|ll|d|ve))?$/i;
/** One capital in front, and the İ that a word began with stays one. Georgian has capitals for whole words only, so a word there gets none. A joined letter such as ﬁ becomes two of them, and only the first one is a capital then. */
const first = (w: string, lang?: string, was = ""): string => { const c = [...w][0] ?? ""; if (/\p{sc=Georgian}/u.test(c)) return w; if (/^(?:İ|I\u0307)/.test(was)) return `İ${w.slice(1)}`; const [head = "", ...more] = [...upper(c, lang)]; return head + lower(more.join(""), lang) + w.slice(c.length); };

function sentence(t: string, lang?: string): string {
  const loud = shouted(t), english = !lang || /^en\b/i.test(lang);
  let at = 0, start = true;
  return t.replace(PIECE, (w, i: number) => {
    const between = t.slice(at, i);
    if (/[.!?…।॥。！？؟]["'”’)\]]*\s|[。！？]|\n/u.test(between) && !(/^\.[^.!?\n]*$/.test(between) && GOES_ON.test(t.slice(Math.max(0, at - 4), at)))) start = true;
    const was = start;
    at = i + (isAddress(w) ? bare(w) : w).length; start = false;
    if (isAddress(w)) return w;
    if (!loud && ownLetters(w)) return w;
    const low = lower(w, lang);
    // In Polish or Italian a lone “i” is a word of its own; an I that somebody wrote there is left as it is.
    if (!was && I_WORD.test(w) && !/^\.\p{L}/u.test(t.slice(i + w.length, i + w.length + 3))) return english ? first(low, lang) : loud ? low : w;
    return was ? first(low, lang, w) : low;
  });
}
/** A full stop behind one of these ends no sentence, and what follows is no name either. */
const GOES_ON = /(?:^|[^\p{L}\p{N}])(?:e\.g|i\.e|vs)$/iu;
const SMALL = new Set("a an and as at but by for from in into nor of on or per the to via with".split(" "));
function title(t: string, lang?: string): string {
  const loud = shouted(t);
  return mapLines(t, (line) => {
    const last = [...line.matchAll(PIECE)].at(-1)?.index;
    let head = true;
    return line.replace(PIECE, (w, i: number) => {
      const edge = head || i === last || /[:.!?]\s+["“‘(]*$/.test(line.slice(Math.max(0, i - 6), i));
      head = false;
      if (isAddress(w)) return w;
      if (!loud && ownLetters(w)) return w;
      const low = lower(w, lang);
      return !edge && SMALL.has(low) ? low : first(low, lang, w);
    });
  });
}

export function applyStep(t: string, s: Step, lang?: string): string {
  switch (s.do) {
    case "spaces": return spaces(t);
    case "blank": return filled(t).join("\n");
    case "join": return join(t);
    case "straight": return straight(t);
    case "curly": return curly(t);
    case "sort": return sort(t, lang);
    case "flip": return flip(t);
    case "unique": return unique(t, lang);
    case "number": return number(t);
    case "unmark": return mapLines(t, (l) => (MARK.test(l) ? l.replace(MARK, "").replace(TICK, "") : l));
    case "comma": return comma(t);
    case "split": return split(t);
    case "keep": { const f = new RegExp(finder(s.find ?? "", s.wholeWords).source, "iu"); return linesOf(t).filter((l) => f.test(l)).join("\n"); }
    case "add": return mapLines(t, (l) => (l.trim() ? `${s.find ?? ""}${l}${s.with ?? ""}` : l));
    case "sentence": return sentence(t, lang);
    case "title": return title(t, lang);
    case "upper": return upper(t, lang);
    case "lower": return lower(t, lang);
    case "replace": { const put = s.with ?? ""; return t.replace(finder(s.find ?? "", s.wholeWords), () => put); }
  }
}
/** Every step in turn, each on what the one before it made. */
export const change = (text: string, steps: readonly Step[], lang?: string): string => steps.reduce((t, s) => applyStep(t, s, lang), oneEnding(text));
