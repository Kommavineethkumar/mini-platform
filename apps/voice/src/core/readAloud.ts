// Read aloud: what a text sent or pasted to Voice becomes. Pure (no DOM, no host), so all of it is tested with hostile input.
//
//   - `readArrival`: what `share.text` and `share.url` hand over (CONTRACT § 3.8), read as untrusted: known fields only, cut to size.
//   - `readable`: the text as blocks to show (a heading, a paragraph, a list row, a quote, code) and as sentences to speak, one by one.
//     Markdown is taken off both; what is shown is always plain text, never HTML. Code is shown and not spoken.
//
// Every pattern here runs in time that grows with the text, not with its square: runs inside brackets and tags are bounded.
import { parseIntentBack } from "@mini/sdk";
import { NOT_IN_URL } from "./speechText";
import { hostOf, webUrl } from "./webUrl";

/** The most of one text Voice reads: about four hours aloud. `share.text` allows a megabyte. */
export const MAX_READ = 200_000;
/** The most sentences, so a text of "a. a. a." does not become a page of a hundred thousand parts. */
export const MAX_SENTENCES = 4000;
export const MAX_READ_TITLE = 200;
/** A "sentence" longer than this (a list without stops, a pasted log) is read in pieces, so back and forward stay useful. */
export const MAX_SENTENCE = 400;

// ------------------------------------------------------------------ what arrives

/** The view params that open the thing again in the app that sent it. The app is always the one Mini named (`from`). */
export interface Back { view: string; params: Record<string, unknown> }

/** Something to read aloud. */
export interface ToRead {
  title: string;
  text: string;
  /** The sending app's id, as Mini named it; "" for text the person pasted. */
  from: string;
  back?: Back;
  /** A web page: only its title and the passage the sender had are here, never the page. */
  page?: { url: string; host: string; excerpt: boolean };
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A string as Voice may keep it: line ends made `\n`, control characters and text-direction overrides dropped, cut to `max`. */
export const cleanText = (v: unknown, max: number): string =>
  // One more than `max` survives when there was more, so the caller can tell; the slice first keeps a huge string cheap.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  typeof v === "string" ? v.slice(0, max * 2 + 1).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u202d\u202e\ue000-\ue07f\ufeff]/g, "").slice(0, max) : "";
const oneLine = (v: unknown, max: number) => cleanText(v, max * 4).replace(/\s+/g, " ").trim().slice(0, max);
const appId = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(v) ? v : "");

/** `back` when it is one (CONTRACT § 3.8), read again when it comes back from storage. */
export const readBack = (v: unknown): Back | undefined => parseIntentBack(v) ?? undefined;

/** What an intent hands to Read aloud, or null when it is not for it or holds nothing to read. Never throws. */
export function readArrival(i: { intent?: unknown; data?: unknown; from?: unknown } | null | undefined): ToRead | null {
  const d = rec(i?.data);
  if (!i || !d) return null;
  const from = appId(i.from), title = oneLine(d.title, MAX_READ_TITLE), back = from ? readBack(d.back) : undefined;
  const rest = { from, ...(back ? { back } : {}) };
  if (i.intent === "share.text") {
    const text = cleanText(d.text, MAX_READ + 1);
    return text.trim() ? { title, text, ...rest } : null;
  }
  if (i.intent === "share.url") {
    const url = webUrl(d.url), text = cleanText(d.excerpt, 20_000);
    if (!url || (!title && !text.trim())) return null;
    return { title, text, ...rest, page: { url, host: hostOf(url), excerpt: text.trim() !== "" } };
  }
  return null;
}

/** The person's own pasted or typed text. */
export function readPasted(text: string): ToRead | null {
  const t = cleanText(text, MAX_READ + 1);
  return t.trim() ? { title: "", text: t, from: "" } : null;
}

const NAMES: Record<string, string> = { "dev.mini.sysmon": "System Monitor", "dev.mini.teamboard": "Board", "dev.mini.projecthome": "Projects" };
/** The app as a person knows it ("Notes" for `dev.mini.notes`). The shell never tells an app what else is installed, so it comes from the id. */
export function appLabel(id: string): string {
  if (!id) return "";
  const last = id.split(".").filter(Boolean).pop() ?? "";
  const words = last.replace(/[-_]+/g, " ").trim();
  return NAMES[id] ?? (words ? words.charAt(0).toUpperCase() + words.slice(1) : "");
}

// ------------------------------------------------------------------ inline marks

/** A backslash escape is parked in the private-use area while the marks come off, then put back as the character it named. */
const PARK = 0xe000;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };
const TAG = /<\/?(?:a|abbr|b|big|blockquote|br|center|code|dd|del|details|div|dl|dt|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|s|small|span|strike|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul)(?:\s[^<>]{0,500})?\/?>/gi;
const URL_RE = new RegExp(`https?:\\/\\/[^\\s<>"'\`${NOT_IN_URL}]{1,2000}`, "gi");

const isWord = (c: string) => /[\p{L}\p{N}]/u.test(c);
/** Take off emphasis: a run of marks goes unless it stands between spaces, or joins two words or numbers (2*3, snake_case). */
function unmark(t: string): string {
  return t.replace(/[*_~`]+/g, (run, at: number) => {
    const before = t[at - 1] ?? " ", after = t[at + run.length] ?? " ", c = run.charAt(0);
    if (c === "`") return "";
    if (/\s/.test(before) && /\s/.test(after)) return run;
    if (c === "~") return run.length >= 2 ? "" : run;
    if (c === "_") return isWord(before) && isWord(after) ? run : "";
    return /\d/.test(before) && /\d/.test(after) ? run : "";
  });
}

/** One line of markdown as plain words. */
export function plainInline(line: string): string {
  const t = line
    .replace(/\\([!-/:-@[-`{-~])/g, (_, c: string) => String.fromCharCode(PARK + c.charCodeAt(0)))
    .replace(/<!--[^<>]{0,1000}-->/g, "")
    .replace(/!\[([^[\]]{0,500})\]\([^()\s]{0,2000}(?:\s[^()]{0,200})?\)/g, "$1")
    .replace(/\[([^[\]]{1,1000})\]\([^()\s]{0,2000}(?:\([^()\s]{0,500}\)[^()\s]{0,500})?(?:\s[^()]{0,200})?\)/g, "$1")
    .replace(/!?\[\[([^[\]|]{1,300})(?:\|([^[\]|]{1,300}))?\]\]/g, (_, to: string, name?: string) => name ?? to)
    .replace(/\[\^[^[\]\s]{1,60}\]/g, "")
    .replace(TAG, (tag) => (/^<(?:br|\/?(?:p|div|li|td|th|tr))\b/i.test(tag) ? " " : ""));
  let out = "", end = 0;
  // An address keeps its underscores and stars.
  for (const m of t.matchAll(URL_RE)) { out += unmark(t.slice(end, m.index)) + m[0]; end = m.index + m[0].length; }
  out += unmark(t.slice(end));
  return out
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, e: string) => ENTITIES[e] ?? "")
    .replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - PARK))
    .replace(/[ \t]+/g, " ").trim();
}

/** The words for the voice: an address is said by its site, and marks no voice should spell out are left out. "" when nothing is left to say. */
export function spoken(text: string): string {
  const t = text
    .replace(URL_RE, (u) => ` link to ${hostOf(u.replace(/[.,;:!?)\]]+$/, "")) || "a page"}${/[.!?]$/.test(u) ? u.slice(-1) : ""} `)
    .replace(/[|#<>^~=*_\\•·→←↑↓─-╿☐☑✓✔]+/g, " ")
    .replace(/([!?.,;:-])\1{2,}/g, "$1")
    .replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

// ------------------------------------------------------------------ sentences

/** Not the end of a sentence: "Dr. Rao", "e.g. this", "J. Smith". */
const SHORTENED = /(?:^|[\s("'“‘])(?:mr|mrs|ms|dr|prof|st|sr|jr|vs|e\.g|i\.e|cf|fig|approx|\p{Lu})\.$/iu;
type Segmenter = { segment(t: string): Iterable<{ segment: string }> };

function firstSplit(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: new (l: undefined, o: { granularity: "sentence" }) => Segmenter }).Segmenter;
  if (Seg) return [...new Seg(undefined, { granularity: "sentence" }).segment(text)].map((s) => s.segment);
  return text.match(/[^.!?…。！？।]+(?:[.!?…。！？।]+["'”’)\]]*\s*|$)|[.!?…。！？।]+\s*/g) ?? [text];
}

/** A text as sentences, in order; joined again they are the text. Works in any script the browser knows (`Intl.Segmenter`). */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const raw of firstSplit(text)) {
    const s = raw.trim();
    if (!s) continue;
    const last = out[out.length - 1];
    // A shortened word ended the last piece, or this one is only marks ("…", ")"): it belongs to the one before.
    if (last !== undefined && last.length < MAX_SENTENCE && (SHORTENED.test(last.slice(-12)) || !/[\p{L}\p{N}]/u.test(s))) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
  }
  return out.flatMap(pieces);
}

/** A run too long to be one step, cut at a comma or a space. */
function pieces(s: string): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > MAX_SENTENCE) {
    const w = rest.slice(0, MAX_SENTENCE);
    let at = Math.max(w.lastIndexOf(", "), w.lastIndexOf("; "), w.lastIndexOf(": "), w.lastIndexOf("、"), w.lastIndexOf("，"));
    if (at < MAX_SENTENCE * 0.5) at = w.lastIndexOf(" ");
    // No space at all: cut there, but never through a surrogate pair.
    if (at < 1) at = /[\ud800-\udbff]/.test(w.slice(-1)) ? MAX_SENTENCE - 2 : MAX_SENTENCE - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

// ------------------------------------------------------------------ blocks

export interface Sentence { /** As it is shown. */ text: string; /** As it is spoken; "" is passed over. */ say: string }
export type BlockKind = "title" | "heading" | "text" | "item" | "quote" | "code";
export interface Block {
  kind: BlockKind;
  /** A list row's own mark: "•", "3.", "☐" or "☑". */
  mark?: string;
  /** How deep a list row sits, 0 to 4. */
  depth?: number;
  /** The place of its first sentence among all of them. */
  from: number;
  sentences: Sentence[];
  /** Code, shown as it is and not spoken. */
  code?: string;
}
export interface Readable {
  blocks: Block[];
  sentences: Sentence[];
  /** There was more than Voice reads at once. */
  cut: boolean;
  /** Some of it is code, which is shown and not spoken. */
  code: boolean;
}

/** A line this long was most likely wrapped, so the next one goes on with it; a shorter one stands alone (a list without marks, an address). */
const WRAPPED = 48;

export function readable(title: string, text: string): Readable {
  let cut = text.length > MAX_READ;
  const blocks: Block[] = [], sentences: Sentence[] = [];
  let code = false;
  const add = (kind: BlockKind, lines: string[], more: Pick<Block, "mark" | "depth"> = {}) => {
    const mine: Sentence[] = [];
    for (const line of lines) for (const s of splitSentences(line)) mine.push({ text: s, say: spoken(s) });
    const room = MAX_SENTENCES - sentences.length;
    if (mine.length > room) { cut = true; mine.length = Math.max(0, room); }
    if (!mine.length) return;
    blocks.push({ kind, ...more, from: sentences.length, sentences: mine });
    sentences.push(...mine);
  };
  if (title) add("title", [title]);

  let para: string[] = [], paraKind: BlockKind = "text", paraMore: Pick<Block, "mark" | "depth"> = {};
  const flush = () => { if (para.length) add(paraKind, para, paraMore); para = []; paraKind = "text"; paraMore = {}; };
  let fence = "", codeLines: string[] = [];
  const endCode = () => { const c = codeLines.join("\n").replace(/\s+$/, ""); if (c.trim() && blocks.length < MAX_SENTENCES) { code = true; blocks.push({ kind: "code", from: sentences.length, sentences: [], code: c }); } fence = ""; codeLines = []; };
  let raw = "", joins = false;
  const push = (line: string) => {
    const t = plainInline(line);
    if (!t) return;
    if (para.length && joins) para[para.length - 1] += ` ${t}`; else para.push(t);
    raw = line;
    joins = raw.trim().length >= WRAPPED;
  };

  const lines = text.slice(0, MAX_READ).split("\n");
  for (const [n, line] of lines.entries()) {
    if (sentences.length >= MAX_SENTENCES) { cut = true; break; }
    const t = line.trim();
    if (fence) { if (t.startsWith(fence) && !t.slice(fence.length).trim()) endCode(); else codeLines.push(line); continue; }
    const f = /^(?:`{3,}|~{3,})/.exec(t);
    if (f) { flush(); fence = f[0]; continue; }
    if (!t) { flush(); joins = false; continue; }
    // Rules, underlined headings' lines and the lines between a table's head and body.
    if (/^(?:[-*_=:|+] ?){3,}$/.test(t.slice(0, 400)) && !/[\p{L}\p{N}]/u.test(t)) { flush(); continue; }
    const h = /^#{1,6}(?=\s)/.exec(t);
    if (h) {
      flush();
      const words = plainInline(t.slice(h[0].length).replace(/\s#+$/, ""));
      // A note often starts with its own title again.
      if (words && !(sentences.length && blocks.length === 1 && blocks[0]?.kind === "title" && words === title)) add("heading", [words]);
      continue;
    }
    const q = /^(?:> ?){1,8}/.exec(t);
    if (q) {
      if (paraKind !== "quote") { flush(); paraKind = "quote"; joins = false; }
      push(t.slice(q[0].length).replace(/^\[![A-Za-z]{1,20}\][+-]?/, ""));
      continue;
    }
    const li = /^([-*+•‣◦]|\d{1,4}[.)])\s+/.exec(t);
    if (li) {
      flush();
      const own = li[1] ?? "";
      const indent = (/^[ \t]{0,40}/.exec(line)?.[0] ?? "").replace(/\t/g, "  ").length;
      const box = /^\[([ xX])\]\s+/.exec(t.slice(li[0].length));
      paraKind = "item";
      paraMore = { mark: box ? (box[1] === " " ? "☐" : "☑") : /^\d/.test(own) ? own.replace(")", ".") : "•", depth: Math.min(4, Math.floor(indent / 2)) };
      joins = false;
      push(t.slice(li[0].length + (box?.[0].length ?? 0)));
      continue;
    }
    if (t.startsWith("|") && t.indexOf("|", 1) > 0) { flush(); joins = false; push(t.split("|").map((c) => c.trim()).filter(Boolean).join(", ")); flush(); continue; }
    if (paraKind === "quote") { flush(); joins = false; }
    // A plain text's first line is often its title too.
    if (n === 0 && title && plainInline(t) === title && blocks.length === 1) continue;
    push(line);
  }
  if (fence) endCode();
  flush();
  return { blocks, sentences, cut, code };
}

/** The first sentence at or after `at` that has something to say, or -1. */
export function nextSpoken(list: readonly Sentence[], at: number): number {
  for (let i = Math.max(0, at); i < list.length; i++) if (list[i]?.say) return i;
  return -1;
}
/** The nearest one before `at`, or -1. */
export function prevSpoken(list: readonly Sentence[], at: number): number {
  for (let i = Math.min(list.length, at) - 1; i >= 0; i--) if (list[i]?.say) return i;
  return -1;
}

/** A name for a text that came without one: its first words. */
export function nameFor(r: ToRead, doc: Pick<Readable, "sentences">): string {
  const first = r.title || doc.sentences[0]?.text || r.page?.host || "Your text";
  return first.length > 80 ? `${first.slice(0, 79).replace(/\s+\S*$/, "")}…` : first;
}

/** "About 6 minutes" for a text that is not opened yet, or "" for one so short that nobody asks. */
export function lengthSaid(text: string, rate: number): string {
  const min = Math.ceil(minutesLeft([{ say: text.trim() } as Sentence], 0, rate));
  return min <= 1 ? "" : `About ${min} minutes`;
}
/** Pasted words that are only a web address: there is nothing in them to read, and the page is not fetched for it. */
export const isOnlyAddress = (text: string): boolean => !/\s/.test(text.trim()) && webUrl(text) !== undefined;
export const ONLY_ADDRESS = "That is only an address, so there is nothing to read. Open the page in Browser and choose Read this page aloud, or paste its words here.";

/** About how long the rest takes, in minutes, at `rate`. */
export function minutesLeft(list: readonly Sentence[], at: number, rate: number): number {
  let chars = 0;
  for (let i = Math.max(0, at); i < list.length; i++) chars += list[i]?.say.length ?? 0;
  return chars / (14 * 60 * Math.max(0.5, rate));
}
