// The launcher's text tools as rows: how each is found by its everyday name, which text it works on, which few are offered for a
// selection, and where the rows stand in the list. The work itself is in state/textTools.ts; nothing here runs anything. Pure.
//
// The text is the words typed after the tool's name, else what was selected when the launcher opened, else what was copied last.
// A row works its result out when it is first asked for (it is shown, or run), and once.
import type { PaletteItem } from "../../state/rank";
import { scoreItem, titleMatch } from "../../state/rank";
import {
  TEXT_MAX, bulletList, cannotUse, countSaid, countText, decodeBase64, decodeUrl, dropEmptyLines, dropRepeats, encodeBase64, encodeUrl, escapeHtml, formatJson,
  joinLines, looksLikeBase64, looksLikeJson, looksLikeStamp, lorem, lowerCase, momentSaid, newPassword, newUuid, numberedList, PASSWORD_LENGTH,
  qrWords, quoteLines, randomNumber, readColour, readLorem, readMoment, readRange, reverseLines, sentenceCase, shrinkJson, slug, sortLines, tidySpaces,
  titleCase, upperCase, withoutMarks, writeColour, type Colour, type ColourAs, type RandomBytes, type TextResult,
} from "../../state/textTools";
import type { PaletteGroup } from "./bar";
import { SELECTION_MAX, shortSelection, type BarSelection } from "./barRows";
import { wordsOf } from "./peekText";

export const TEXT_GROUP_KEY = "text:tools";
const PREFIX = "text:";
/** At most this many are offered for a selection while nothing is typed, and this many while a name is only half typed. */
export const OFFER_CAP = 3;
const LOOSE_CAP = 4;

export type TextFrom = "typed" | "selected" | "copied" | "made" | "none";
export interface TextFact { label: string; value: string }
/** What a row's `data` holds. */
export interface TextRow {
  tool: string;
  from: TextFrom;
  source: string;
  /** The result, worked out the first time it is asked for. */
  out: () => TextResult;
  /** `result` is put back or copied, `answer` is only copied (it is about the text, not instead of it), `qr` is a picture. */
  gives: "result" | "answer" | "qr";
  /** Shown in the mono face, as code is. */
  code?: true;
  /** Never named, sent on or kept: a password. */
  secret?: true;
  /** Another press can make another. */
  again?: true;
  facts?: () => TextFact[];
  colour?: string;
  /** What takes the row's place in the field when there is no text to work on. */
  fill?: string;
  /** The selection could only be read in part, so its result is never put back over the whole. */
  part?: true;
  selection?: BarSelection;
}
export const textRowOf = (it: PaletteItem | undefined): TextRow | null => (it?.id.startsWith(PREFIX) ? (it.data as TextRow) : null);

/** The text a selection stands for. `whole`: false when the app's report was cut to its limit. */
export interface TextSelection extends BarSelection { whole: boolean }

export interface TextContext {
  typed: string;
  selection: TextSelection | null;
  /** What was copied last, from the clipboard history; null when there is none or it is off. */
  copied: string | null;
  now: number;
  random?: RandomBytes;
}

// ---------------------------------------------------------------- the tools

interface Tool {
  id: string;
  title: string;
  icon: string;
  /** Names that mean this tool and nothing else: typed in full they lead, with or without words after them. */
  names: string[];
  /** Everyday words that may mean something else too: they find it, and lead only with words after them that `fits` takes. */
  also?: string[];
  /** Whether what follows the name is something it can work on. Without it, any words are. */
  fits?: (rest: string, name: string) => boolean;
}
/** A tool that turns the text into another one. */
interface Change extends Tool { does: (text: string) => TextResult; code?: true }

const CHANGES: readonly Change[] = [
  { id: "upper", title: "Uppercase", icon: "edit", names: ["uppercase", "upper case", "to uppercase", "make uppercase", "all caps"], also: ["upper", "capitals", "capital letters", "caps"], does: upperCase },
  { id: "lower", title: "Lowercase", icon: "edit", names: ["lowercase", "lower case", "to lowercase", "make lowercase"], also: ["lower", "small letters"], does: lowerCase },
  { id: "title", title: "Title case", icon: "edit", names: ["title case", "titlecase"], also: ["capitalize", "capitalise", "capitalize words"], does: titleCase },
  { id: "sentence", title: "Sentence case", icon: "edit", names: ["sentence case"], also: ["capitalize sentences", "normal case"], does: sentenceCase },
  { id: "tidy", title: "Tidy spaces", icon: "wand", names: ["tidy spaces", "trim spaces", "remove extra spaces", "clean up spaces", "remove spaces"], also: ["trim", "tidy", "tidy text", "clean text", "whitespace"], does: tidySpaces },
  { id: "join", title: "Remove line breaks", icon: "list", names: ["remove line breaks", "join lines", "unwrap lines", "remove newlines", "one line"], also: ["line breaks", "newlines", "unwrap"], does: joinLines },
  { id: "sort", title: "Sort lines", icon: "filter", names: ["sort lines", "sort a to z", "sort alphabetically", "alphabetize", "alphabetise"], also: ["sort", "sort list", "a to z"], does: sortLines },
  { id: "unique", title: "Remove repeated lines", icon: "filter", names: ["remove repeated lines", "remove duplicates", "remove duplicate lines", "unique lines", "dedupe"], also: ["duplicates", "repeated", "unique"], does: dropRepeats },
  { id: "noempty", title: "Remove empty lines", icon: "filter", names: ["remove empty lines", "remove blank lines", "delete empty lines", "delete blank lines"], also: ["empty lines", "blank lines"], does: dropEmptyLines },
  { id: "reverse", title: "Reverse the lines", icon: "filter", names: ["reverse the lines", "reverse lines", "reverse line order", "last line first"], also: ["reverse", "reverse order", "reverse list"], does: reverseLines },
  { id: "bullets", title: "Make a list", icon: "list", names: ["bullet list", "bulleted list", "bullet points", "make bullets"], also: ["make a list", "bullets", "list"], does: bulletList },
  { id: "numbers", title: "Make a numbered list", icon: "list", names: ["numbered list", "number lines", "number the lines", "make a numbered list"], also: ["numbering", "ordered list"], does: numberedList },
  { id: "quote", title: "Quote", icon: "chat", names: ["quote text", "quote lines", "block quote", "blockquote"], also: ["quote", "quoted"], does: quoteLines },
  { id: "plain", title: "Remove formatting", icon: "doc", names: ["remove formatting", "strip formatting", "remove markdown", "strip markdown", "clear formatting"], also: ["plain text", "markdown to text", "formatting", "markdown"], does: (t) => withoutMarks(t, wordsOf) },
  { id: "slug", title: "Make a name for a web address", icon: "link", names: ["slug", "slugify", "make a slug", "url slug"], also: ["web address name", "file name", "kebab case"], does: slug, code: true },
  { id: "json", title: "Format JSON", icon: "code", names: ["format json", "json format", "pretty json", "beautify json", "json", "check json", "validate json"], fits: jsonish, does: formatJson, code: true },
  { id: "jsonmin", title: "Shrink JSON", icon: "code", names: ["shrink json", "minify json", "json minify", "compact json", "json"], fits: jsonish, does: shrinkJson, code: true },
  { id: "urlenc", title: "Encode for a web address", icon: "link", names: ["url encode", "encode url", "percent encode", "encode for a web address", "encode uri"], also: ["encode"], does: encodeUrl, code: true },
  { id: "urldec", title: "Decode a web address", icon: "link", names: ["url decode", "decode url", "percent decode", "decode a web address", "decode uri"], also: ["decode"], does: decodeUrl, code: true },
  { id: "b64enc", title: "Encode as Base64", icon: "code", names: ["base64", "base64 encode", "encode base64", "to base64", "encode as base64"], also: ["encode"], does: encodeBase64, code: true },
  { id: "b64dec", title: "Decode Base64", icon: "code", names: ["base64 decode", "decode base64", "from base64", "base64"], also: ["decode"], fits: (r, n) => n !== "base64" || looksLikeBase64(r), does: decodeBase64 },
  { id: "html", title: "Escape HTML", icon: "code", names: ["escape html", "html escape", "html entities", "encode html"], also: ["escape"], does: escapeHtml, code: true },
];
/** Broken JSON is worth reading too, to say where it breaks. Other words after "json" are a search for something else. */
function jsonish(rest: string): boolean { return /^\s*[{["]/.test(rest); }

const COUNT: Tool = { id: "count", title: "Word count", icon: "doc", names: ["word count", "wordcount", "count words", "character count", "count characters", "letter count", "reading time"], also: ["count", "how many words", "how long to read", "length of text"] };
const STAMP: Tool = { id: "stamp", title: "Timestamp", icon: "clock", names: ["timestamp", "unix time", "unix timestamp", "epoch", "epoch time", "timestamp to date", "date to timestamp"], fits: (r) => readMoment(r) !== null || /^now$/i.test(r) };
const COLOUR: Tool = { id: "colour", title: "Colour", icon: "sun", names: ["hex to rgb", "rgb to hex", "hex to hsl", "hsl to hex", "rgb to hsl", "hsl to rgb", "convert colour", "convert color"], also: ["colour", "color", "hex", "rgb", "hsl"], fits: (r) => colourAfter(r) !== null };
/** After a colour's name the "#" can be left out. */
function colourAfter(rest: string): Colour | null { return readColour(rest) ?? readColour(`#${rest}`); }
const UUID: Tool = { id: "uuid", title: "New UUID", icon: "tag", names: ["uuid", "guid", "new uuid", "generate uuid", "random id"], also: ["unique id"], fits: () => false };
const PASSWORD: Tool = { id: "password", title: "New random password", icon: "key", names: ["random password", "new password", "strong password", "generate password", "password generator", "make a password"], also: ["password"], fits: (r) => /^\d{1,3}(?: ?(?:characters?|letters?|long))?$/i.test(r) };
const NUMBER: Tool = { id: "number", title: "Random number", icon: "puzzle", names: ["random number", "pick a number"], also: ["random", "roll a dice", "dice"], fits: (r) => readRange(r) !== null };
const LOREM: Tool = { id: "lorem", title: "Placeholder text", icon: "doc", names: ["lorem ipsum", "lorem", "placeholder text", "dummy text", "filler text"], also: ["placeholder"], fits: (r) => readLorem(r) !== null };
const QR: Tool = { id: "qr", title: "QR code", icon: "qr", names: ["qr", "qr code", "make a qr code", "qr code for"], also: ["barcode"] };
const TOOLS: readonly Tool[] = [...CHANGES, COUNT, STAMP, COLOUR, UUID, PASSWORD, NUMBER, LOREM, QR];

// ---------------------------------------------------------------- finding them

const one = (s: string): string => s.toLowerCase().trim().replace(/\s+/g, " ");
/** Words that say nothing about which tool is meant. */
const EMPTY_WORDS = new Set("a an and as for from in into make new of remove text the to with line lines words word".split(" "));

export interface Found { tool: Tool; /** The words after the name. */ rest: string; /** Named in full. */ named: boolean }

const longest = (names: readonly string[], low: string): string => names.filter((n) => low === n || (low.startsWith(n) && /[\s:]/.test(low[n.length] ?? ""))).sort((a, b) => b.length - a.length)[0] ?? "";

/** The tools `typed` names, in full (with the words to work on after the name) or by the beginning of a name. */
export function findTools(typed: string): Found[] {
  const raw = typed.trimStart(), low = raw.toLowerCase().replace(/\s/g, " ");
  // A name is matched on the words as typed, so the text after it keeps its own spaces and capitals.
  if (one(raw).length < 2) return [];
  if (one(raw) === "text tools") return TOOLS.map((tool) => ({ tool, rest: "", named: true }));
  let best = 0;
  const full: (Found & { len: number })[] = [];
  for (const tool of TOOLS) {
    const strong = longest(tool.names, low.replace(/ +$/, "")), loose = longest(tool.also ?? [], low.replace(/ +$/, ""));
    const n = strong.length >= loose.length ? strong : loose;
    if (!n) continue;
    const rest = raw.slice(n.length).replace(/^\s*:?\s*/, "").trimEnd();
    if (rest ? (tool.fits ? !tool.fits(rest, n) : n !== strong) : false) continue;
    // A word that may mean something else, on its own, only finds the tool.
    if (!rest && n !== strong) continue;
    full.push({ tool, rest, named: true, len: n.length });
    best = Math.max(best, n.length);
  }
  // "url encode x" is that tool and not "encode" with "x" after it.
  if (full.length) return full.filter((f) => f.len === best).map(({ tool, rest, named }) => ({ tool, rest, named }));
  const words = one(raw).split(" ");
  if (one(raw).length < 3 || !words.some((w) => !EMPTY_WORDS.has(w))) return [];
  return TOOLS.filter((t) => [t.title.toLowerCase(), ...t.names, ...(t.also ?? [])].some((n) => {
    const have = n.split(" ");
    return words.every((w) => have.some((h) => h.startsWith(w)));
  })).slice(0, LOOSE_CAP).map((tool) => ({ tool, rest: "", named: false }));
}

// ---------------------------------------------------------------- one row for each

interface Source { from: TextFrom; text: string; part?: true; selection?: BarSelection }
const once = <T,>(f: () => T): (() => T) => { let got: { v: T } | undefined; return () => { got ??= { v: f() }; return got.v; }; };
const cut = (s: string, max = 60): string => shortSelection(s.length > 400 ? s.slice(0, 400) : s, max);

function sourceFor(rest: string, c: TextContext, takes?: (t: string) => boolean): Source {
  if (rest) return { from: "typed", text: rest };
  const sel = c.selection;
  const picked = sel?.text.trim();
  if (sel && picked) {
    const selection: BarSelection = { text: sel.text, from: sel.from, ...(sel.appId ? { appId: sel.appId } : {}) };
    if (takes && !takes(picked)) return { from: "none", text: "" };
    if (sel.whole) return { from: "selected", text: picked, selection };
    // Only the beginning came from the app. The rest may be on the clipboard, when the person copied it.
    if (c.copied && c.copied.trim().length > picked.length && c.copied.trim().startsWith(picked)) return { from: "copied", text: c.copied, part: true };
    return { from: "selected", text: picked, part: true, selection };
  }
  if (c.copied?.trim() && (!takes || takes(c.copied))) return { from: "copied", text: c.copied };
  return { from: "none", text: "" };
}

/** The words under a row's title: what it works on, or what came out where the typed words are in sight already. */
function under(s: Source, out: () => TextResult): string {
  if (s.from === "none") return "Type the words after it";
  if (s.from === "selected") return `The selected text: ${cut(s.text, 48)}`;
  if (s.from === "copied") return `What you copied last: ${cut(s.text, 48)}`;
  const r = out();
  return r.ok ? cut(r.text) : r.why;
}

const PART = `Apps give the command bar at most ${SELECTION_MAX.toLocaleString("en-US")} characters of a selection. Copy it first, then try again here.`;
const row = (tool: Tool, title: string, sub: string, data: Omit<TextRow, "tool">, id = tool.id): PaletteItem =>
  ({ id: PREFIX + id, kind: "view", title, sub, icon: tool.icon, keywords: [...tool.names, ...(tool.also ?? [])], data: { tool: tool.id, ...data } satisfies TextRow });

function working(tool: Tool, s: Source, does: (text: string) => TextResult): () => TextResult {
  return once(() => {
    if (s.part && s.from === "selected") return { ok: false, why: PART };
    const why = s.from === "none" ? `Type the words after “${tool.names[0]}”, or select some text before you open the command bar.` : cannotUse(s.text);
    return why ? { ok: false, why } : does(s.text);
  });
}
const base = (tool: Tool, s: Source) => ({ from: s.from, source: s.text, ...(s.part ? { part: true as const } : {}), ...(s.selection ? { selection: s.selection } : {}), ...(s.from === "none" ? { fill: `${tool.names[0]} ` } : {}) });

function changeRow(tool: Change, s: Source): PaletteItem {
  const out = working(tool, s, tool.does);
  return row(tool, tool.title, under(s, out), { ...base(tool, s), out, gives: "result", ...(tool.code ? { code: true as const } : {}) });
}

function countRow(s: Source): PaletteItem {
  const counted = once(() => countText(s.text));
  const out = working(COUNT, s, () => ({ ok: true, text: countSaid(counted()) }));
  const r = s.from === "none" ? null : out();
  return row(COUNT, r?.ok ? `Word count: ${r.text}` : COUNT.title, r?.ok ? (s.from === "typed" ? cut(s.text) : under(s, out)) : r ? r.why : under(s, out), {
    ...base(COUNT, s), out, gives: "answer",
    facts: () => {
      if (!out().ok) return [];
      const c = counted(), n = (x: number) => x.toLocaleString("en-US");
      return [{ label: "Words", value: n(c.words) }, { label: "Characters", value: n(c.characters) }, { label: "Without spaces", value: n(c.noSpaces) }, { label: "Lines", value: n(c.lines) }];
    },
  });
}

function qrRow(s: Source): PaletteItem {
  const out = working(QR, s, qrWords);
  return row(QR, QR.title, s.from === "typed" ? cut(s.text) : under(s, out), { ...base(QR, s), out, gives: "qr" });
}

function stampRow(rest: string, c: TextContext): PaletteItem {
  const s = sourceFor(/^now$/i.test(rest) ? "" : rest, c, (t) => t.length < 60 && readMoment(t) !== null);
  const typedNow = s.from === "none" || /^now$/i.test(rest);
  const m = typedNow ? { ms: Math.floor(c.now / 1000) * 1000, was: "date" as const } : readMoment(s.text);
  const said = momentSaid(m?.ms ?? 0);
  const toDate = m?.was === "number";
  return row(STAMP, typedNow ? `Timestamp now: ${said.seconds}` : toDate ? `Timestamp as a date: ${said.here}` : `Date as a timestamp: ${said.seconds}`, typedNow ? "The time now, in seconds" : cut(s.text), {
    from: typedNow ? "made" : s.from, source: typedNow ? "" : s.text, ...(s.selection && !typedNow ? { selection: s.selection } : {}), gives: "result", ...(toDate ? {} : { code: true as const }),
    out: () => ({ ok: true, text: toDate ? said.here : said.seconds }),
    // The result itself is over these.
    facts: () => [...(toDate ? [] : [{ label: "Here", value: said.here }]), { label: "UTC", value: said.utc }, ...(toDate ? [{ label: "Seconds", value: said.seconds }] : []), { label: "Milliseconds", value: said.ms }],
  });
}

const AS: readonly (readonly [ColourAs, string])[] = [["hex", "Hex"], ["rgb", "RGB"], ["hsl", "HSL"]];
/** One row for each way to write the colour, but the one it is written in already. */
function colourRows(s: Source, c: Colour): PaletteItem[] {
  const all = AS.map(([as, name]) => ({ as, name, text: writeColour(c, as) }));
  const given = s.text.trim().toLowerCase().replace(/;$/, "");
  return all.filter((x) => x.text !== given).map((x) => row(COLOUR, `${x.name}: ${x.text}`, s.from === "typed" ? `Colour ${cut(given)}` : under(s, () => ({ ok: true, text: given })), {
    ...base(COLOUR, s), out: () => ({ ok: true, text: x.text }), gives: "result", code: true, colour: writeColour(c, "rgb"),
    facts: () => all.map((o) => ({ label: o.name, value: o.text })),
  }, `colour:${x.as}`));
}

function madeRow(tool: Tool, rest: string, c: TextContext): PaletteItem {
  const made = (title: string, sub: string, make: () => string, more: Partial<TextRow> = {}) =>
    row(tool, title, sub, { from: "made", source: "", gives: "result", again: true, out: once(() => ({ ok: true, text: make() }) as TextResult), ...more });
  switch (tool.id) {
    case "uuid": return made(tool.title, "A new random id", () => newUuid(c.random), { code: true });
    case "password": {
      const want = Number.parseInt(rest, 10) || PASSWORD_LENGTH.min;
      return made(tool.title, "Made on this device and kept nowhere", () => newPassword(want, c.random), { code: true, secret: true });
    }
    case "number": {
      const r = readRange(rest) ?? { from: 1, to: 100 };
      return made(tool.title, `From ${r.from.toLocaleString("en-US")} to ${r.to.toLocaleString("en-US")}`, () => String(randomNumber(r, c.random)));
    }
    default: {
      const want = readLorem(rest) ?? { paragraphs: 1 };
      const n = "words" in want ? want.words : want.paragraphs, what = "words" in want ? "word" : "paragraph";
      return { ...made(tool.title, `Lorem ipsum, ${n.toLocaleString("en-US")} ${what}${n === 1 ? "" : "s"}`, () => lorem(want), {}), data: { tool: tool.id, from: "made", source: "", gives: "result", out: once(() => ({ ok: true, text: lorem(want) }) as TextResult) } satisfies TextRow };
    }
  }
}

function rowsFor(f: Found, c: TextContext): PaletteItem[] {
  const { tool, rest } = f;
  if (tool === COUNT) return [countRow(sourceFor(rest, c))];
  if (tool === QR) return [qrRow(sourceFor(rest, c))];
  if (tool === STAMP) return [stampRow(rest, c)];
  if (tool === COLOUR) {
    const s = sourceFor(rest, c, (t) => readColour(t) !== null), colour = rest ? colourAfter(rest) : readColour(s.text);
    if (colour) return f.named ? colourRows(s, colour) : colourRows(s, colour).slice(0, 1);
    const why = "Type a colour after it, such as #ff8800, rgb(255, 136, 0) or hsl(32, 100%, 50%)."; // style-ok: an example in words
    return [row(COLOUR, "Convert a colour", "Between hex, RGB and HSL", { from: "none", source: "", gives: "result", out: () => ({ ok: false, why }), fill: "convert colour " })];
  }
  const change = CHANGES.find((x) => x.id === tool.id);
  return [change ? changeRow(change, sourceFor(rest, c)) : madeRow(tool, rest, c)];
}

// ---------------------------------------------------------------- what is offered

const changes = (ids: readonly string[], s: Source): PaletteItem[] => ids.flatMap((id) => { const c = CHANGES.find((x) => x.id === id); return c ? [changeRow(c, s)] : []; });

/** The few tools that fit the selected text by its look, the closest first. */
export function fitting(text: string): string[] {
  const t = text.trim(), out: string[] = [];
  if (!t) return out;
  const lines = t.split(/\r\n|\r|\n/), filled = lines.map((l) => l.trim()).filter(Boolean);
  if (readColour(t)) return ["colour"];
  if (looksLikeStamp(t)) return ["stamp"];
  if (looksLikeJson(t)) return /\n/.test(t) ? ["json", "jsonmin"] : ["json"];
  if (!/\s/.test(t) && /^https?:\/\//i.test(t)) return /%[0-9a-f]{2}/i.test(t) ? ["qr", "urldec"] : ["qr"];
  if (looksLikeBase64(t)) return ["b64dec"];
  if (!/\s/.test(t) && /(?:%[0-9a-f]{2}){1,}/i.test(t)) return ["urldec"];
  if (/^\s{0,3}#{1,6} \S|\*\*[^*\n]+\*\*|\[[^\][\n]+\]\(https?:|^```/m.test(t)) out.push("plain");
  if (new Set(filled).size < filled.length) out.push("unique");
  if (/\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t) && (t.match(/\p{L}{2,}/gu)?.length ?? 0) > 1) out.push("sentence");
  // Lines of much the same length that stop in the middle of a sentence were broken to fit a page.
  const middle = lines.slice(0, -1).filter((l) => l.trim());
  const broken = middle.filter((l) => l.trim().length > 40 && !/[.!?:;]["'”’)]*\s*$/.test(l) && !/^\s*(?:[-*+•>#|]|\d+[.)])\s/.test(l));
  if (middle.length > 1 && broken.length * 2 > middle.length) out.push("join");
  if (/\S[ \t\u00a0]{2,}\S/.test(t) && !/^[ \t]{2,}\S/m.test(t)) out.push("tidy");
  if (filled.length > 2 && filled.every((l) => l.length <= 60) && !out.includes("join")) out.push("sort");
  if (t.split(/\s+/).length >= 25) out.push("count");
  return out.slice(0, OFFER_CAP);
}

/** With nothing typed: the tools that fit the selected text, at most `OFFER_CAP` rows. `copied`: those that fit what was copied, with nothing selected. */
export function offeredTools(c: TextContext, copied = false): PaletteItem[] {
  const text = c.selection?.text ?? (copied ? c.copied : null);
  if (!text || text.length > TEXT_MAX) return [];
  const s = sourceFor("", c);
  if (s.part) return [];
  return fitting(s.text).flatMap((id) => {
    if (id === "colour") { const v = readColour(s.text); return v ? colourRows(s, v) : []; }
    return id === "stamp" ? [stampRow("", c)] : id === "count" ? [countRow(s)] : id === "qr" ? [qrRow(s)] : changes([id], s);
  }).slice(0, OFFER_CAP);
}

export interface TextRows { rows: PaletteItem[]; /** Named in full, or plainly a value to convert: they come before what only matches a little. */ lead: boolean }
const NONE: TextRows = { rows: [], lead: false };

/** The rows for what is typed: a tool named, or a colour or some JSON on its own. */
export function textToolRows(c: TextContext): TextRows {
  const typed = c.typed.trim();
  if (!typed) return NONE;
  const bare: Source = { from: "typed", text: typed }, colour = readColour(typed);
  if (colour) return { rows: colourRows(bare, colour), lead: true };
  if (looksLikeJson(typed) && (formatJson(typed).ok || typed.startsWith("{"))) return { rows: changes(["json", "jsonmin"], bare), lead: true };
  const found = findTools(c.typed);
  return found.length ? { rows: found.flatMap((f) => rowsFor(f, c)), lead: found.some((f) => f.named) } : NONE;
}

const FIRST: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/** What a row scores for each word when a name or a search word of its own begins with it (rank.ts). */
const GOOD = 45;
/** Rows offered for any words: a tool comes before them. */
const LAST: ReadonlySet<string> = new Set(["typed", "verb", "agent", "web"]);

/**
 * Where the rows stand. Named in full they lead, after an answer and after anything that is called just that. Found by half a name
 * they come after the groups at the top that the words are a good match for, and before what only has their letters in it somewhere.
 */
export function placeTextTools(groups: PaletteGroup[], found: TextRows, typed: string): PaletteGroup[] {
  if (!found.rows.length) return groups;
  const group: PaletteGroup = { kind: "view", key: TEXT_GROUP_KEY, title: "Text tools", items: found.rows };
  const well = GOOD * typed.trim().split(/\s+/).length;
  let at = 0;
  groups.forEach((g, i) => {
    if (found.lead ? !LAST.has(g.kind) && g.items.some((x) => titleMatch(typed, x.title) === 3) : at === i && !LAST.has(g.kind) && g.items.some((x) => titleMatch(typed, x.title) >= 2 || scoreItem(x, typed) >= well)) at = i + 1;
    else if (FIRST.has(g.kind) && at === i) at = i + 1;
  });
  return [...groups.slice(0, at), group, ...groups.slice(at)];
}

/** The offers join the selection's own rows, after the ones that hand it to an app and before what else it can become. */
export function withOffers(rows: PaletteItem[], offers: readonly PaletteItem[]): PaletteItem[] {
  const at = rows.filter((r) => r.id === "sel:ask" || r.id === "sel:note" || r.id === "sel:task").length;
  return [...rows.slice(0, at), ...offers, ...rows.slice(at)];
}

// ---------------------------------------------------------------- where the result goes

export type TextWay = "replace" | "put" | "copy" | "picture" | "type" | "none";
/** `caret`: Mini knows where the person was typing. `selected`: text there is selected and can be changed. */
export function wayOf(r: TextRow, to: { caret: boolean; selected: boolean }): TextWay {
  if (r.fill) return "type";
  if (!r.out().ok) return "none";
  if (r.gives === "qr") return "picture";
  if (r.gives === "answer" || r.part) return "copy";
  return to.selected ? "replace" : to.caret && r.from !== "selected" ? "put" : "copy";
}
export const WAY_VERB: Record<TextWay, string> = { replace: "replace it", put: "put it in", copy: "copy", picture: "copy the picture", type: "type the words", none: "do nothing" };

/**
 * What stays of the selection a result replaces: the spaces and line breaks at its ends, which the tools work without (an app
 * reports a selection without them). Tidy spaces takes the spaces and leaves the line breaks, so two lines never run together.
 */
export const keepOf = (r: TextRow, way: TextWay): "ends" | "breaks" | undefined => (way !== "replace" || r.from !== "selected" ? undefined : r.tool === "tidy" ? "breaks" : "ends");

/** What is said once it is done. A password is never named. */
export const textSaid = (r: TextRow, way: TextWay) => ({
  inserted: r.secret ? "Put in a new password. Mini did not keep it." : way === "replace" ? "Replaced the selected text." : "Put it where you were typing.",
  copied: r.secret ? "Copied a new password. Mini did not keep it." : way === "replace" ? "Copied the result, because the selected text could not be replaced." : r.from === "made" ? "Copied." : "Copied the result.",
  failed: "Mini could not copy that. Select the result and copy it.",
});

/** What "Send to…" sends for a row (sendContent.ts), or null: a password goes nowhere but where the person puts it. */
export function textToSend(it: PaletteItem): { text: string; from: string; appId?: string } | null {
  const r = textRowOf(it), out = r && !r.secret && !r.fill ? r.out() : null;
  if (!r || !out?.ok) return null;
  return { text: out.text, from: r.selection?.from ?? (r.from === "copied" ? "your clipboard" : "the command bar"), ...(r.selection?.appId ? { appId: r.selection.appId } : {}) };
}
