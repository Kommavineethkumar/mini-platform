// The launcher's text tools: change, count, convert and make text, worked out on this device. Pure: no DOM, nothing kept and
// nothing sent. Every tool answers with its result or with one plain sentence that says why there is none. Text is never cut to
// fit: a text that is too long is refused, because half a result put back over the whole would lose the rest.
// `frame/palette/textToolRows.ts` says how the tools are found and offered.

export type TextResult = { ok: true; text: string; /** One quiet line about the result. */ note?: string } | { ok: false; why: string };

/** The longest text a tool works on, in characters. */
export const TEXT_MAX = 200_000;

const yes = (text: string, note?: string): TextResult => (note ? { ok: true, text, note } : { ok: true, text });
const no = (why: string): TextResult => ({ ok: false, why });
const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** Why `text` cannot be worked on at all, or null. */
export function cannotUse(text: string): string | null {
  if (!text.trim()) return "There is no text here to work on.";
  if (text.length > TEXT_MAX) return `That is longer than ${TEXT_MAX.toLocaleString("en-US")} characters. Pick a shorter piece.`;
  return null;
}

// ---------------------------------------------------------------- lines

const BREAK = /\r\n|\r|\n/;
/** The kind of line break the text uses, so it keeps it. */
const breakOf = (text: string): string => BREAK.exec(text)?.[0] ?? "\n";
const linesOf = (text: string): string[] => text.split(BREAK);
const eachLine = (text: string, f: (line: string) => string): string => linesOf(text).map(f).join(breakOf(text));

/** One line's parts between commas, and what stands between them. A comma inside double quotes that open a part parts nothing. */
function commaParts(line: string): { parts: string[]; between: string } {
  const at: number[] = [];
  let quoted = false, from = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (c === '"') quoted = !quoted && !line.slice(from, i).trim() && line.includes('"', i + 1);
    else if (!quoted && /[,，、]/.test(c)) { at.push(i); from = i + 1; }
  }
  // "1,000, 2,000" is two numbers: where commas have a space after them, only those part anything.
  const spaced = at.filter((i) => /\s/.test(line.charAt(i + 1))), cuts = spaced.length ? spaced : at;
  return { parts: [...cuts, line.length].map((end, i) => line.slice(i ? (cuts[i - 1] ?? 0) + 1 : 0, end).trim()).filter(Boolean), between: `${line.charAt(cuts[0] ?? line.length)}${spaced.length ? " " : ""}` };
}

/** What the line and list tools act on: the lines that hold something, or, for one line, its parts and the comma `between` them. */
function partsOf(text: string): { parts: string[]; between?: string } {
  const lines = linesOf(text).map((l) => l.trimEnd()).filter((l) => l.trim());
  const one = lines.length === 1 ? commaParts(lines[0] ?? "") : null;
  return one && one.parts.length > 1 ? one : { parts: lines };
}

let order: Intl.Collator | undefined;
/** A to Z as a person sorts: numbers by their value, capitals beside small letters. */
export function sortLines(text: string): TextResult {
  order ??= new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const sorts = order;
  const { parts, between } = partsOf(text);
  if (parts.length < 2) return no("There is only one line, so there is nothing to sort.");
  return yes([...parts].sort((a, b) => sorts.compare(a.trim(), b.trim())).join(between ?? breakOf(text)));
}

export function dropRepeats(text: string): TextResult {
  const { parts, between } = partsOf(text);
  if (parts.length < 2) return no("There is only one line, so nothing is repeated.");
  // The empty lines stay where they are.
  const all = between ? parts : linesOf(text);
  const seen = new Set<string>();
  const kept = all.filter((l) => { const k = l.trim(); if (!k) return true; if (seen.has(k)) return false; seen.add(k); return true; });
  const gone = all.length - kept.length;
  const what = between ? "word" : "line";
  return yes(kept.join(between ?? breakOf(text)), gone ? `Took out ${many(gone, `repeated ${what}`)}.` : `No ${what} is repeated.`);
}

/** Every line that holds something, exactly as it is. */
export function dropEmptyLines(text: string): TextResult {
  const all = linesOf(text), kept = all.filter((l) => l.trim()), gone = all.length - kept.length;
  return yes(kept.join(breakOf(text)), gone ? `Took out ${many(gone, "empty line")}.` : "No line is empty.");
}

/** The last line first. */
export function reverseLines(text: string): TextResult {
  const { parts, between } = partsOf(text);
  if (parts.length < 2) return no("There is only one line, so there is nothing to turn round.");
  return yes([...parts].reverse().join(between ?? breakOf(text)));
}

const MARK = /^(\s*)(?:[-*+•‣◦–]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/;
const unmarked = (line: string): string => line.replace(MARK, "$1");

export function bulletList(text: string): TextResult {
  const { parts } = partsOf(text);
  return yes(parts.map((l) => { const s = unmarked(l); const lead = /^\s*/.exec(s)?.[0] ?? ""; return `${lead}- ${s.slice(lead.length)}`; }).join(breakOf(text)));
}
export const numberedList = (text: string): TextResult => yes(partsOf(text).parts.map((l, i) => `${i + 1}. ${unmarked(l).trim()}`).join(breakOf(text)));
export const quoteLines = (text: string): TextResult => yes(eachLine(text, (l) => (l.trim() ? `> ${l}` : ">")));

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Lines that were broken to fit a page, as whole paragraphs. An empty line still parts two paragraphs. */
export function joinLines(text: string): TextResult {
  const br = breakOf(text), paras: string[] = [];
  let now = "";
  for (const raw of linesOf(text)) {
    const line = raw.trim();
    if (!line) { if (now) paras.push(now); now = ""; continue; }
    if (!now) { now = line; continue; }
    const last = [...now.slice(-2)].at(-1) ?? "", first = String.fromCodePoint(line.codePointAt(0) ?? 32);
    const tight = (UNSPACED.test(last) && UNSPACED.test(first)) || (/\p{L}-$/u.test(now) && /\p{L}/u.test(first));
    now += tight ? line : ` ${line}`;
  }
  if (now) paras.push(now);
  return yes(paras.join(br + br), paras.length > 1 ? "The empty lines between paragraphs stay." : undefined);
}

/** One space between words, none at the ends of a line, and one empty line at most between two paragraphs. */
export function tidySpaces(text: string): TextResult {
  const br = breakOf(text), out: string[] = [];
  for (const raw of linesOf(text)) {
    const line = raw.replace(/[\t\p{Zs}]+/gu, " ").trim();
    if (line || out.at(-1)) out.push(line);
  }
  while (out.length && !out.at(-1)) out.pop();
  const done = out.join(br);
  return yes(done, done === text ? "Its spaces are tidy already." : undefined);
}

// ---------------------------------------------------------------- capitals

export const upperCase = (text: string): TextResult => yes(text.toLocaleUpperCase());
export const lowerCase = (text: string): TextResult => yes(text.toLocaleLowerCase());

/** Written in capitals throughout: its capitals say nothing about its names. */
const shouts = (text: string): boolean => /\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu;
/** Capitals inside the word are how it is written: iPhone, NASA, McKay. */
const ownCapitals = (w: string): boolean => /^\P{L}*\p{L}.*\p{Lu}/u.test(w);
const capital = (w: string): string => { const first = String.fromCodePoint(w.codePointAt(0) ?? 32); return first.toLocaleUpperCase() + w.slice(first.length); };
/** Small words stay small inside an English title. */
const SMALL = new Set("a an and as at but by for from in into nor of on or per the to up via vs with".split(" "));

export function titleCase(text: string): TextResult {
  const loud = shouts(text);
  return yes(eachLine(text, (line) => {
    const words = [...line.matchAll(WORD)];
    const last = words.length - 1;
    let i = -1, after = 0;
    return line.replace(WORD, (w, at: number) => {
      i++;
      // Only the signs between this word and the one before it say whether it opens a sentence.
      const between = line.slice(after, at);
      after = at + w.length;
      if (!loud && ownCapitals(w)) return w;
      const low = w.toLocaleLowerCase();
      const opens = i === 0 || i === last || /[.!?:]["'”’)\]]*\s+["'“‘([]*$/.test(between);
      return !opens && SMALL.has(low) ? low : capital(low);
    });
  }));
}

export function sentenceCase(text: string): TextResult {
  const loud = shouts(text);
  let opens = true, at = 0, out = "";
  for (const m of text.matchAll(WORD)) {
    const between = text.slice(at, m.index);
    // A full stop inside a number or a name ("3.5", "mini.dev") ends nothing.
    if (/[.!?。！？…]["'”’)\]]*\s|[。！？]|(?:\r\n|\r|\n)\s*$/.test(between)) opens = true;
    const w = m[0], low = w.toLocaleLowerCase();
    const word = !loud && ownCapitals(w) ? w : opens ? capital(low) : /^i(?:['’](?:m|ll|d|ve))?$/.test(low) ? capital(low) : low;
    out += between + word;
    at = m.index + w.length;
    opens = false;
  }
  return yes(out + text.slice(at), "A name may need its capital back.");
}

const PLAIN_LETTER: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
/** A name for a web address or a file: small letters and numbers with "-" between them. Letters of every script stay. */
export function slug(text: string): TextResult {
  const s = text.toLowerCase().replace(/[ßæœøłđðþı]/g, (c) => PLAIN_LETTER[c] ?? c)
    // Accents come off Latin letters only: in other scripts the marks are part of the word.
    .normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC")
    .replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return s ? yes(s) : no("There are no letters or numbers in it to make a name from.");
}

// ---------------------------------------------------------------- Markdown marks

const FENCE = /^\s*(`{3,}|~{3,})/;
/** The text without its Markdown marks. `inline` takes the marks out of one line (peekText.ts `wordsOf`); code stays as written. */
export function withoutMarks(text: string, inline: (line: string) => string): TextResult {
  let fence = "";
  const out: string[] = [];
  for (const line of linesOf(text)) {
    const f = FENCE.exec(line)?.[1];
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length) fence = ""; else out.push(line); continue; }
    if (f) { fence = f; continue; }
    if (/^\s{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|={3,})$/.test(line)) continue;
    if (/^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/.test(line)) continue;
    const words = unmarked(line.replace(/^\s{0,3}(?:>[ \t]?)+/, "").replace(/^\s{0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/, "$1"));
    const cells = /^\s*\|.*\|\s*$/.test(words) ? words.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim()).join("\t") : words;
    out.push(inline(cells));
  }
  const done = out.join(breakOf(text)).replace(/((?:\r\n|\r(?!\n)|\n){2})(?:\r\n|\r|\n)+/g, "$1").replace(/^(?:\r\n|\r|\n)+|(?:\r\n|\r|\n)+$/g, "");
  return yes(done, done === text ? "There was no formatting in it." : undefined);
}

// ---------------------------------------------------------------- JSON

type Tok = { t: string; at: number };
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y, NAME = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

class Broken extends Error {
  constructor(readonly at: number, readonly said: string) { super(said); }
}
const place = (text: string, at: number): string => {
  const before = linesOf(text.slice(0, at)), line = before.length;
  return `${line > 1 || BREAK.test(text) ? `Line ${line.toLocaleString("en-US")}, character` : "Character"} ${((before.at(-1)?.length ?? 0) + 1).toLocaleString("en-US")}`;
};

/** Where the text that opens at `from` is over, just after its closing quote. */
function endOfText(text: string, from: number): number {
  for (let j = from + 1; j < text.length; j++) {
    const c = text.charAt(j);
    if (c === '"') return j + 1;
    if (c === "\\") {
      if (!/^\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/.test(text.slice(j, j + 6))) throw new Broken(j, 'a "\\" here is not followed by something it can stand before. Write "\\\\" for a plain one');
      j++;
    } else if (c === "\n" || c === "\r") throw new Broken(from, "a text starts here and has no closing quote on its line");
    else if (c < " ") throw new Broken(j, c === "\t" ? 'a text here holds a tab. Write it as "\\t"' : "a text here holds a sign that cannot be seen. Take it out");
  }
  throw new Broken(from, "a text starts here and is never closed with a quote");
}

/** The marks and values of a JSON text, each exactly as written, or what is wrong with it. */
function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === " " || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
    if ("{}[],:".includes(c)) { out.push({ t: c, at: i++ }); continue; }
    if (c === '"') {
      const end = endOfText(text, i);
      out.push({ t: text.slice(i, end), at: i });
      i = end;
      continue;
    }
    if (c === "'" || c === "“" || c === "”" || c === "‘" || c === "’") throw new Broken(i, 'only straight double quotes (") can go around a text');
    if (c === "/" && /[/*]/.test(text[i + 1] ?? "")) throw new Broken(i, "JSON takes no comments");
    NUMBER.lastIndex = i;
    const n = NUMBER.exec(text)?.[0];
    if (n && !/[\w.]/.test(text[i + n.length] ?? "")) { out.push({ t: n, at: i }); i += n.length; continue; }
    NAME.lastIndex = i;
    const w = NAME.exec(text)?.[0];
    if (w === "true" || w === "false" || w === "null") { out.push({ t: w, at: i }); i += w.length; continue; }
    if (w) throw new Broken(i, `“${w.length > 24 ? `${w.slice(0, 24)}…` : w}” needs double quotes around it`);
    if (n || /[-+.\d]/.test(c)) throw new Broken(i, "this number is not written in a way JSON takes");
    throw new Broken(i, `“${String.fromCodePoint(text.codePointAt(i) ?? 32)}” does not belong here`);
  }
  return out;
}

/** The most that spreading a text over lines may add to it, in characters. */
const SPREAD_MAX = 4_000_000;
class TooDeep extends Error {}
/** The JSON written again, from its own marks: long numbers and escapes stay exactly as they were. */
function writeJson(text: string, spread: boolean): string {
  const list = tokens(text), open: string[] = [];
  const end = (): Broken => {
    const o = open.at(-1);
    return new Broken(text.trimEnd().length, o ? `it ends before the ${open.length > 1 ? "last " : ""}“${o}” is closed. A “${o === "{" ? "}" : "]"}” is missing` : "it ends too early");
  };
  const out: string[] = [];
  // Every level indents what is in it, so text nested very deep would grow far beyond what a window can hold.
  let room = SPREAD_MAX;
  const line = (n: number) => { if (!spread) return; room -= 2 * n + 1; if (room < 0) throw new TooDeep(); out.push(`\n${"  ".repeat(n)}`); };
  // What may come next: a value, a name, the ":" after a name, or what follows a finished value.
  let want: "value" | "name" | "colon" | "after" = "value";
  let fresh = false; // straight after "{" or "["
  let last: Tok = { t: "", at: 0 }, now = last;
  for (const token of list) {
    last = now; now = token;
    const { t, at } = token;
    const inside = open.at(-1);
    if ((t === "}" && inside === "{" && (want === "after" || (want === "name" && fresh))) || (t === "]" && inside === "[" && (want === "after" || (want === "value" && fresh)))) {
      open.pop();
      if (!fresh) line(open.length);
      out.push(t); want = "after"; fresh = false; continue;
    }
    if ((t === "}" || t === "]") && inside && t !== (inside === "{" ? "}" : "]")) throw new Broken(at, `“${t}” is here, but “${inside}” was opened last and closes with “${inside === "{" ? "}" : "]"}”`);
    if ((t === "}" || t === "]") && inside && !fresh && last.t === ",") throw new Broken(last.at, "there is a comma here with nothing after it");
    if (want === "after") {
      if (!inside) throw new Broken(at, "it is complete before this, and then there is more");
      if (t !== ",") throw new Broken(at, t === ":" ? "a “:” does not belong here" : `a comma is missing before ${t.length > 24 ? `${t.slice(0, 24)}…` : t}`);
      out.push(","); line(open.length); want = inside === "{" ? "name" : "value"; fresh = false; continue;
    }
    if (want === "colon") {
      if (t !== ":") throw new Broken(at, `a “:” is missing after the name ${last.t.slice(0, 24)}`);
      out.push(spread ? ": " : ":"); want = "value"; continue;
    }
    if (want === "name" && t[0] !== '"') throw new Broken(at, t === "," ? "there is one comma too many" : "a name in double quotes belongs here");
    if (t === "," || t === ":" || t === "}" || t === "]") throw new Broken(at, t === "," && !fresh && last.t === "," ? "there is one comma too many" : "a value is missing here");
    if (fresh) line(open.length);
    out.push(t);
    if (want === "name") { want = "colon"; fresh = false; continue; }
    if (t === "{" || t === "[") { open.push(t); want = t === "{" ? "name" : "value"; fresh = true; continue; }
    want = "after"; fresh = false;
  }
  if (want !== "after" || open.length) throw end();
  return out.join("");
}

function json(text: string, spread: boolean): TextResult {
  try { return yes(writeJson(text, spread)); }
  catch (e) { if (e instanceof TooDeep) return no("It is nested too deep to spread over lines. Shrink it instead."); if (e instanceof Broken) return no(`This JSON is broken. ${place(text, e.at)}: ${e.said}.`); throw e; }
}
export const formatJson = (text: string): TextResult => json(text, true);
export const shrinkJson = (text: string): TextResult => json(text, false);
/** Text that means to be JSON: worth offering to format, and worth saying where it is broken. */
export function looksLikeJson(text: string): boolean {
  const t = text.trim();
  if (!/^(?:\{\s*(?:["}]|[\w$]+\s*:)|\[\s*(?:[[\]{"]|-?\d|true\b|false\b|null\b))/.test(t)) return false;
  return /[}\]]$/.test(t) ? t.length > 2 : /"[^"]*"\s*:/.test(t);
}

// ---------------------------------------------------------------- web addresses, Base64, HTML

/** Half of a character that a cut left behind cannot be written as bytes. */
const whole = (text: string): string => text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");

export const encodeUrl = (text: string): TextResult => yes(encodeURIComponent(whole(text)));
export function decodeUrl(text: string): TextResult {
  if (!/%[0-9a-f]{2}/i.test(text)) return no("There is nothing encoded in it. An encoded web address has parts like %20.");
  try { return yes(decodeURIComponent(text)); }
  catch { return no("One of its % parts is not complete, so it cannot be decoded."); }
}

export function encodeBase64(text: string): TextResult {
  const bytes = new TextEncoder().encode(text);
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return yes(btoa(s));
}
export function decodeBase64(text: string): TextResult {
  const t = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]+$/.test(t) || t.length % 4 === 1) return no("This is not Base64.");
  try {
    const bytes = Uint8Array.from(atob(t.padEnd(Math.ceil(t.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (/[^\P{Cc}\t\n\v\f\r]/u.test(s)) return no("What is inside is not text, so it cannot be shown.");
    return yes(s);
  } catch { return no("What is inside is not text, so it cannot be shown."); }
}
/** Long enough, and reads as words once decoded: "password" is Base64 too, by its letters alone. */
export function looksLikeBase64(text: string): boolean {
  const t = text.trim();
  if (t.length < 12 || !/^[A-Za-z0-9+/_\s-]+={0,2}$/.test(t) || /[ \t]/.test(t) || !/[A-Z]/.test(t) || !/[a-z]/.test(t)) return false;
  const r = decodeBase64(t);
  return r.ok && !/[^\p{L}\p{N}\p{P}\p{S}\p{Z}\p{M}\s]/u.test(r.text) && (/=$/.test(t) || /[\d+/]/.test(t));
}

const HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string): TextResult => yes(text.replace(/[&<>"']/g, (c) => HTML[c] ?? c));

// ---------------------------------------------------------------- moments

export interface Moment { ms: number; /** What was given: a timestamp or a written date. */ was: "number" | "date" }
/** The first and last moment a date can hold. */
const FAR = 8.64e15;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A timestamp (seconds, or thousandths and finer by its length) or a date written out in full, or null. */
export function readMoment(text: string): Moment | null {
  const t = text.trim();
  if (/^-?\d{1,19}$/.test(t)) {
    const digits = t.replace("-", "").length;
    const ms = digits <= 11 ? Number(t) * 1000 : digits <= 14 ? Number(t) : digits <= 17 ? Number(t) / 1000 : Number(t) / 1e6;
    return Math.abs(ms) <= FAR ? { ms: Math.floor(ms), was: "number" } : null;
  }
  const clock = String.raw`(?:(?:[T ]|,? +(?:at +)?)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?: *([ap])\.?m\.?)?)?(?: *(Z|UTC|GMT|[+-]\d{2}:?\d{2}))?`;
  const iso = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${clock}$`, "i").exec(t);
  const word = iso ? null : new RegExp(`^(?:[a-z]{3,9},? +)?(?:(\\d{1,2})(?:st|nd|rd|th)? +([a-z]{3,9})\\.?|([a-z]{3,9})\\.? +(\\d{1,2})(?:st|nd|rd|th)?),? +(\\d{4})${clock}$`, "i").exec(t);
  let y: number, mo: number, d: number, rest: (string | undefined)[];
  if (iso) { y = Number(iso[1]); mo = Number(iso[2]) - 1; d = Number(iso[3]); rest = iso.slice(4); }
  else if (word) { y = Number(word[5]); mo = MONTHS.indexOf((word[2] ?? word[3] ?? "").slice(0, 3).toLowerCase()); d = Number(word[1] ?? word[4]); rest = word.slice(6); }
  else return null;
  const [hh, mm, ss, half, zone] = rest;
  let h = Number(hh ?? 0);
  if (half) { if (h < 1 || h > 12) return null; h = (h % 12) + (half.toLowerCase() === "p" ? 12 : 0); }
  const m = Number(mm ?? 0), s = Number(ss ?? 0);
  if (mo < 0 || mo > 11 || d < 1 || d > new Date(Date.UTC(2000, mo + 1, 0)).getUTCDate() || h > 23 || m > 59 || s > 59) return null;
  const at = zone ? Date.UTC(y, mo, d, h, m, s) : new Date(y, mo, d, h, m, s).getTime();
  // The 30th of February would quietly become the 1st of March.
  if (new Date(Date.UTC(y, mo, d)).getUTCMonth() !== mo) return null;
  const off = /^([+-])(\d{2}):?(\d{2})$/.exec(zone ?? "");
  return { ms: off ? at - (off[1] === "-" ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) * 60_000 : at, was: "date" };
}
/** A number that is most likely a moment: between 2001 and 2100, in seconds or thousandths. */
export function looksLikeStamp(text: string): boolean {
  const t = text.trim(), n = Number(t);
  return (/^\d{10}$/.test(t) && n >= 1e9 && n < 4.1e9) || (/^\d{13}$/.test(t) && n >= 1e12 && n < 4.1e12);
}

export interface MomentSaid { here: string; utc: string; seconds: string; ms: string }
export const momentSaid = (ms: number, locale?: string): MomentSaid => ({
  here: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" }).format(ms).replace(/\u202f/g, " "),
  utc: new Date(ms).toISOString().replace(".000Z", "Z"),
  seconds: String(Math.floor(ms / 1000)), ms: String(ms),
});

// ---------------------------------------------------------------- colours

/** Red, green and blue from 0 to 255, and how solid it is from 0 to 1. */
export interface Colour { r: number; g: number; b: number; a: number }

const share = (v: string, of: number): number => (v.endsWith("%") ? (Number(v.slice(0, -1)) / 100) * of : Number(v));
const byte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));
const solid = (v: string | undefined): number => (v === undefined ? 1 : Math.max(0, Math.min(1, share(v, 1))));

function fromHsl(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** A colour written as #f80, #ff8800, rgb(255, 136, 0) or hsl(32, 100%, 50%), with or without how solid it is. */
export function readColour(text: string): Colour | null {
  const t = text.trim().replace(/;$/, "").toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t)?.[1];
  if (hex) {
    const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
    const at = (i: number) => Number.parseInt(full.slice(i, i + 2), 16);
    return { r: at(0), g: at(2), b: at(4), a: full.length === 8 ? Math.round((at(6) / 255) * 100) / 100 : 1 };
  }
  const fn = /^(rgb|hsl)a?\(\s*([^()]+?)\s*\)$/.exec(t);
  if (!fn) return null;
  const v = (fn[2] ?? "").split(/\s*[,/]\s*|\s+/);
  if (v.length < 3 || v.length > 4) return null;
  const [x = "", y = "", z = "", w] = v;
  const num = /^[+-]?(?:\d+\.?\d*|\.\d+)$/, per = /^(?:\d+\.?\d*|\.\d+)%$/;
  if (w !== undefined && !num.test(w) && !per.test(w)) return null;
  if (fn[1] === "rgb") return [x, y, z].every((n) => num.test(n) || per.test(n)) ? { r: byte(share(x, 255)), g: byte(share(y, 255)), b: byte(share(z, 255)), a: solid(w) } : null;
  const h = x.replace(/deg$/, "");
  if (!num.test(h) || ![y, z].every((n) => per.test(n) || num.test(n))) return null;
  const pct = (n: string) => Math.min(1, Number(n.replace("%", "")) / 100);
  const [r, g, b] = fromHsl(((Number(h) % 360) + 360) % 360, pct(y), pct(z));
  return { r: byte(r), g: byte(g), b: byte(b), a: solid(w) };
}

export type ColourAs = "hex" | "rgb" | "hsl";
export function writeColour(c: Colour, as: ColourAs): string {
  const a = Math.round(c.a * 100) / 100, tail = a < 1 ? `, ${a}` : "", fn = (name: string) => (a < 1 ? `${name}a` : name);
  if (as === "hex") return `#${[c.r, c.g, c.b, ...(a < 1 ? [Math.round(a * 255)] : [])].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  if (as === "rgb") return `${fn("rgb")}(${c.r}, ${c.g}, ${c.b}${tail})`;
  const r = c.r / 255, g = c.g / 255, b = c.b / 255, max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return `${fn("hsl")}(${Math.round(h * 60) % 360}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%${tail})`;
}

// ---------------------------------------------------------------- counting

export interface Counted { words: number; characters: number; noSpaces: number; lines: number; minutes: number }
/** Words a minute, and characters a minute for scripts written without spaces: an easy silent reading pace. */
const PACE = 220, PACE_UNSPACED = 450;

const segmenter = (by: "grapheme" | "word"): Intl.Segmenter | null => (typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: by }) : null);

/** What a person sees as one character: an emoji with its skin colour, or a letter with its accent, counts once. */
function characters(text: string): number {
  if (!/[^\t\n -\u02ff\u0370-\u0482\u048a-\u0590\u2010-\u2027\u2030-\u205e]/.test(text)) return text.length;
  const seg = segmenter("grapheme");
  if (!seg) return [...text].length;
  let n = 0;
  for (const _ of seg.segment(text)) n++;
  return n;
}

export function countText(text: string): Counted {
  const t = text.replace(/\r\n?/g, "\n");
  let words = 0, unspaced = 0;
  let seg: Intl.Segmenter | null | undefined;
  for (const token of t.split(/\s+/u)) {
    if (!/[\p{L}\p{N}]/u.test(token)) continue;
    if (!UNSPACED.test(token)) { words++; continue; }
    seg ??= segmenter("word");
    unspaced += [...token].filter((c) => UNSPACED.test(c)).length;
    if (!seg) words++;
    else for (const s of seg.segment(token)) if (s.isWordLike) words++;
  }
  const spaced = Math.max(0, words - (unspaced ? Math.round(unspaced / 1.7) : 0));
  return {
    words, characters: characters(t), noSpaces: characters(t.replace(/\s+/gu, "")),
    lines: t ? t.replace(/\n$/, "").split("\n").length : 0,
    minutes: spaced / PACE + unspaced / PACE_UNSPACED,
  };
}

/** "less than a minute to read", "about 4 minutes to read". */
export const readingSaid = (minutes: number): string => (minutes < 0.75 ? "less than a minute to read" : `about ${many(Math.max(1, Math.round(minutes)), "minute")} to read`);
/** "34 words, 201 characters, less than a minute to read". */
export const countSaid = (c: Counted): string => `${many(c.words, "word")}, ${many(c.characters, "character")}, ${readingSaid(c.minutes)}`;

// ---------------------------------------------------------------- making things

/** Fills `into` with random bytes; the browser's own unless a test hands another. */
export type RandomBytes = (into: Uint8Array) => Uint8Array;
const device: RandomBytes = (into) => crypto.getRandomValues(into as Uint8Array<ArrayBuffer>);

export function newUuid(bytes: RandomBytes = device): string {
  const b = bytes(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

/** A whole number from 0 up to, and not including, `below`, every one as likely. */
function pick(below: number, bytes: RandomBytes): number {
  const room = 2 ** 53, fair = room - (room % below);
  for (;;) {
    const b = bytes(new Uint8Array(7));
    let n = (b[0] ?? 0) & 0x1f;
    for (let i = 1; i < 7; i++) n = n * 256 + (b[i] ?? 0);
    if (n < fair) return n % below;
  }
}

/** Letters and numbers that are hard to mistake for each other when read off a screen (no l, I, O, 0 or 1). */
const EASY = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GROUP = 6;
/** The shortest and longest password made, in groups of six: 20 to 69 characters. */
export const PASSWORD_GROUPS = { min: 3, max: 10 } as const;
export const PASSWORD_LENGTH = { min: PASSWORD_GROUPS.min * 7 - 1, max: PASSWORD_GROUPS.max * 7 - 1 } as const;

/**
 * Groups of six with "-" between them, at least `length` characters long, with a small letter, a capital, a number and a sign in
 * it, as most sites ask. The shape is also how Mini knows its own passwords and leaves them out of the clipboard history, in
 * every window and with nothing written down (state/clipKeep.ts `MADE_PASSWORD`): change both or neither.
 */
export function newPassword(length: number = PASSWORD_LENGTH.min, bytes: RandomBytes = device): string {
  const groups = Math.max(PASSWORD_GROUPS.min, Math.min(PASSWORD_GROUPS.max, Math.ceil((length + 1) / (GROUP + 1))));
  for (;;) {
    const s = Array.from({ length: groups }, () => Array.from({ length: GROUP }, () => EASY[pick(EASY.length, bytes)]).join("")).join("-");
    if (/[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s)) return s;
  }
}

export interface Range { from: number; to: number }
/** "1 to 6", "between 5 and 10", "10-20", or a single "50" for 1 to 50; null when it is none of these. */
export function readRange(text: string): Range | null {
  const t = text.trim().toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1");
  if (!t) return { from: 1, to: 100 };
  const m = /^(?:from |between )?(-?\d{1,15})\s*(?:to|and|-|–|\.\.\.?|\s)\s*(-?\d{1,15})$/.exec(t) ?? /^(?:up to |under |to )?()(\d{1,15})$/.exec(t);
  if (!m) return null;
  const a = m[1] === "" ? 1 : Number(m[1]), b = Number(m[2]);
  return a === b && m[1] !== "" ? null : { from: Math.min(a, b), to: Math.max(a, b) };
}
export const randomNumber = (r: Range, bytes: RandomBytes = device): number => r.from + pick(r.to - r.from + 1, bytes);

const LOREM = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.",
  "Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo. Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos qui ratione voluptatem sequi nesciunt.",
  "At vero eos et accusamus et iusto odio dignissimos ducimus qui blanditiis praesentium voluptatum deleniti atque corrupti quos dolores et quas molestias excepturi sint occaecati cupiditate non provident. Nam libero tempore, cum soluta nobis est eligendi optio cumque nihil impedit quo minus id quod maxime placeat facere possimus.",
] as const;
export const LOREM_MOST = { paragraphs: 20, words: 2000 } as const;
/** "" for one paragraph, "3" or "3 paragraphs", "40 words"; null when it is none of these. */
export function readLorem(text: string): { paragraphs: number } | { words: number } | null {
  const m = /^(\d{1,6})?\s*(paragraphs?|words?)?$/i.exec(text.trim());
  if (!m) return null;
  const n = Math.max(1, Number(m[1] ?? 1));
  return /^w/i.test(m[2] ?? "") ? { words: Math.min(LOREM_MOST.words, n) } : { paragraphs: Math.min(LOREM_MOST.paragraphs, n) };
}
export function lorem(want: { paragraphs: number } | { words: number }): string {
  if ("paragraphs" in want) return Array.from({ length: want.paragraphs }, (_, i) => LOREM[i % LOREM.length]).join("\n\n");
  const bank = LOREM.join(" ").split(" ");
  const s = Array.from({ length: want.words }, (_, i) => bank[i % bank.length]).join(" ");
  return `${s.replace(/[.,]$/, "")}.`;
}

/** The most a QR code can hold and a phone still read with ease, in bytes. */
export const QR_MAX = 1_000;
export function qrWords(text: string): TextResult {
  const t = whole(text.trim());
  return new TextEncoder().encode(t).length > QR_MAX ? no("That is too long for a QR code a phone can read. Use a link or a shorter text.") : yes(t);
}
