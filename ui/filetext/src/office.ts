// Read the words out of a Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) file, in the window, on the bytes the person just picked.
// Pure: no preact, no platform calls, no network. It uses only DOMParser, DecompressionStream and Blob.
//
// Some hidden content is skipped on purpose: whole hidden and veryHidden sheets, slides with show="0", shapes and groups hidden in
// PowerPoint's Selection Pane (cNvPr hidden), and Word runs with a direct w:vanish. That is the whole list. NOT skipped: hidden or
// filtered Excel rows and columns, and Word text hidden through a style (w:rStyle / w:pStyle with w:vanish in styles.xml). So whoever
// words a message for the person (the office-attach phase) must not promise that hidden text is never sent.
// Layout, comments, page headers and footers, charts, links and embedded objects are not read, and pictures only for a page that shows the file (`look`). Invisible Unicode (tag
// characters, bidi overrides, zero-width marks) is removed. The result is untrusted file content: whoever uses it must treat it as
// data, never as instructions.
//
// A file is read as a hostile zip: a size cap before anything is read, no zip64, multi-disk or encrypted entries, a cap on the
// number of parts, and a cap on the unpacked size checked while it streams out (not after). Relationships are read only to
// order slides and sheets and to find a slide's notes; a target must stay inside the zip and exist in it.

import { ZipError, unzipEntry, zipIndex, type Inflate, type ZipEntry } from "./zip";

/** What a window has and a worker does not (headless.ts, show/officeWorker.ts): how XML is read and how packed bytes are unpacked, and the room for both. */
export interface OfficeEngine {
  /** Null: it is not XML. */
  xml(text: string): Element | null;
  /** Left out where there is a `DecompressionStream`. */
  inflate?: Inflate;
  part: number;
  total: number;
}
/** Of a file: its size and name, and its bytes when they are wanted. */
export interface OfficeSource { size: number; name?: string; arrayBuffer(): Promise<ArrayBufferLike> }

/** What the Agent's model reads of one file. */
export const OFFICE_MAX_CHARS = 40_000;

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_PART_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_STYLE_BYTES = 2 * 1024 * 1024;
const MAX_SHEETS = 20;
const MAX_ROWS = 200;
/** Pictures of one document or slide that are shown. */
const MAX_PICTURES = 60;
const MAX_COLS = 30;
/** One cell is cut to this many characters as soon as it is read, so a huge shared string used by many cells cannot multiply. */
const MAX_CELL_CHARS = 500;
/** A row is not read past this many `<c>` elements: a real row has at most MAX_COLS cells in the columns that are kept. */
const MAX_CELLS_SEEN = MAX_COLS * 4;

export const OFFICE_ERRORS = {
  empty: "This file is empty.",
  tooBig: "This file is larger than 15 MB. Save a smaller copy, then try again.",
  macro: "This file can run macros, so Mini won't open it. Save a copy as .docx, .xlsx or .pptx without macros, then try again.",
  old: "This is an older Office file or one protected with a password. Save a copy as .docx, .xlsx or .pptx without a password, then try again.",
  type: "Only Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files can be read.",
  password: "This file is protected with a password, so it can't be read.",
  tooMany: "This file has too many parts to open.",
  unpackedBig: "This file is too big to open once unpacked.",
  packing: "This file is packed in a way Mini can't read.",
  window: "This window can't open this file.",
  damaged: "This file is damaged.",
  none: "No text was found in this file.",
} as const;

export type OfficeText = {
  label: string;
  text: string;
  kind: "word" | "sheet" | "slides";
  /** Set only when text was dropped. Reading stops once the output passes the limit, so this is at least that many characters, not always the whole length. */
  cutFrom?: number;
  /** Rows, columns, sheets or the ends of long cells were left out: this is not everything the file says. */
  left?: true;
};

/** One piece of a file for a page that shows it (show/office.ts), in the order of the file. All of it is somebody else's text. */
export type OfficePart =
  | { is: "title" | "text" | "note" | "more"; text: string }
  /** An entry of a list: its dot or number, and how deep it stands. */
  | { is: "item"; text: string; mark: string; level: number }
  /** A row of a table. `first`: a table starts here. */
  | { is: "row"; cells: string[]; first: boolean }
  /** A sheet or a slide starts here. */
  | { is: "part"; text: string }
  | { is: "picture"; alt: string; read(): Promise<Uint8Array> };

export const isOfficeName = (name: string) => /\.(docx|xlsx|pptx)$/i.test(name);

// Invisible and direction-changing characters: they can make a name look like another file or hide words in it.
const INVISIBLE_NAME =
  /[\u00ad\u061c\u115f\u1160\u3164\uffa0\u2028-\u202e\u2060-\u206f\u2800\ufeff\ufff9-\ufffb\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]|[\u200b-\u200f]|\u034f|\u17b4|\u17b5|[\u180b-\u180f]|[\ufe00-\ufe0f]/gu;
const OFFICE_NAME_MAX = 80;

/**
 * A file name as a chip label and in the words about it: no folders, control or invisible characters, no quotes or angle
 * brackets (the name is shown to the model inside quotes, and must not be able to end them), one line, at most
 * OFFICE_NAME_MAX characters. The file's own name is never trusted as it comes.
 */
export function officeLabel(name: unknown): string {
  if (typeof name !== "string") return "Office file";
  let clean = "";
  for (const ch of name.replace(INVISIBLE_NAME, "")) {
    const c = ch.codePointAt(0) ?? 0;
    clean += c < 0x20 || (c >= 0x7f && c <= 0x9f) ? " " : ch;
  }
  const base = clean.split(/[\\/]/).pop()?.replace(/["'`<>]/g, "").replace(/\s+/g, " ").trim() ?? "";
  return Array.from(base).slice(0, OFFICE_NAME_MAX).join("").trim() || "Office file";
}

/** What to tell the person when reading a file failed: the plain refusal, or "damaged" for anything the reader did not word itself. */
export function officeReadError(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  return (Object.values(OFFICE_ERRORS) as string[]).includes(m) ? m : OFFICE_ERRORS.damaged;
}

const refuse = (message: string) => new Error(message);

// ---- The zip

/** The shared reader (zip.ts), with this file's words for what it refuses. */
const worded = (e: unknown) => (e instanceof ZipError ? refuse(OFFICE_ERRORS[e.fault]) : e);

/** Strict XML in, a root element out. A DOCTYPE or ENTITY means someone is doing something clever: refuse it unparsed. */
function parseXml(text: string, engine?: OfficeEngine): Element {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw refuse(OFFICE_ERRORS.damaged);
  if (engine) {
    const own = engine.xml(text);
    if (!own) throw refuse(OFFICE_ERRORS.damaged);
    return own;
  }
  if (typeof DOMParser === "undefined") throw refuse(OFFICE_ERRORS.window);
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const root = doc.documentElement;
  if (!root || root.localName === "parsererror" || doc.getElementsByTagName("parsererror").length) throw refuse(OFFICE_ERRORS.damaged);
  return root;
}

/**
 * A part-to-part relationship target as a path in the zip. Relative, `../` and leading-slash forms work. Anything that climbs out of
 * the zip, has a backslash, a scheme (`http:`, `file:`) or an empty segment, or is not in the central directory gives undefined.
 */
export function resolvePart(baseDir: string, target: string, has: (name: string) => boolean): string | undefined {
  if (!target || target.includes("\\") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return undefined;
  const absolute = target.startsWith("/");
  const path = absolute ? [] : baseDir.split("/").filter(Boolean);
  for (const seg of (absolute ? target.slice(1) : target).split("/")) {
    if (seg === "") return undefined;
    if (seg === ".") continue;
    if (seg === "..") { if (!path.length) return undefined; path.pop(); continue; }
    path.push(seg);
  }
  const name = path.join("/");
  return has(name) ? name : undefined;
}

// ---- XML helpers (names are compared without their prefix)

const kids = (el: Element | undefined, name?: string): Element[] => (el ? Array.from(el.children).filter((c) => !name || c.localName === name) : []);
const first = (el: Element | undefined, ...path: string[]): Element | undefined => {
  let cur = el;
  for (const n of path) cur = kids(cur, n)[0];
  return cur;
};
/** An attribute by its name without a prefix (`w:val` → "val"). */
const attr = (el: Element | undefined, name: string): string | undefined => {
  for (const a of el ? Array.from(el.attributes) : []) if (a.name === name || a.name.endsWith(`:${name}`)) return a.value;
  return undefined;
};
/** The `r:id` of an element: only a prefixed id, so a plain `id="256"` next to it is never taken for it. */
const relId = (el: Element): string | undefined => Array.from(el.attributes).find((a) => a.name.endsWith(":id"))?.value;
const off = (el: Element | undefined) => /^(0|false|off)$/i.test(attr(el, "val") ?? "");
const flat = (s: string) => s.replace(/[\t\r\n]+/g, " ");
/** Control characters, and Unicode the person cannot see but a model reads: tag characters, bidi overrides, zero-width marks, BOM. ZWNJ and ZWJ stay (emoji, Indic scripts). */
/** True for a code point that is dropped from text (see `clean`). Written as numbers so no control character sits in a pattern. */
const isHidden = (c: number) =>
  (c <= 0x1f && c !== 0x09 && c !== 0x0a) ||
  (c >= 0x7f && c <= 0x9f) ||
  c === 0x200b ||
  c === 0x200e ||
  c === 0x200f ||
  (c >= 0x202a && c <= 0x202e) ||
  (c >= 0x2060 && c <= 0x2064) ||
  (c >= 0x2066 && c <= 0x2069) ||
  c === 0xfeff ||
  (c >= 0xe0000 && c <= 0xe007f);
export const cleanText = (s: string) => {
  let out = "";
  for (const ch of s) if (!isHidden(ch.codePointAt(0) ?? 0)) out += ch;
  return out;
};

// Parts of a paragraph that are not text the person sees: deleted text, the Fallback copy of a drawing, phonetic hints, properties.
const NOT_TEXT = new Set(["del", "moveFrom", "Fallback", "rPh", "pPr", "rPr", "endParaRPr", "sdtPr"]);

/** The words of one paragraph (Word `w:p` or PowerPoint `a:p`), in order. */
function flow(el: Element, out: string[]) {
  for (const c of kids(el)) {
    const n = c.localName;
    if (NOT_TEXT.has(n)) continue;
    if (n === "t") out.push(c.textContent ?? "");
    else if (n === "tab") out.push("\t");
    else if (n === "br" || n === "cr") out.push(" ");
    // Word's own mark for a dash that ends no line, as in a phone number or a day.
    else if (n === "noBreakHyphen") out.push("-");
    else if (n === "r" && first(c, "rPr", "vanish") && !off(first(c, "rPr", "vanish"))) continue;
    // A paragraph in a paragraph is a line of a text box.
    else if (n === "p") { out.push(APART); flow(c, out); out.push(APART); }
    else flow(c, out);
  }
}
/** Between the lines of a box: a letter no XML can hold. */
const APART = "\u0001";
const paraText = (p: Element) => { const o: string[] = []; flow(p, o); const text = o.join(""); return text.includes(APART) ? text.replace(/[ \u0001]*\u0001[ \u0001]*/g, APART).split(APART).filter(Boolean).join(" ") : text; };

/** What only stands around paragraphs, rows or cells: a field to fill in, something that was added. */
const WRAPS = /^(sdt|sdtContent|customXml|ins|moveTo)$/;
const within = (el: Element, name: string): Element[] => kids(el).flatMap((c) => (c.localName === name ? [c] : WRAPS.test(c.localName) ? within(c, name) : []));

interface Pic { id: string; alt: string }
/** The pictures of one paragraph or shape, each by the relationship that names its file. */
function picsOf(el: Element, out: Pic[], alt = "") {
  for (const c of kids(el)) {
    if (NOT_TEXT.has(c.localName)) continue;
    if (c.localName === "blip") { const id = attr(c, "embed"); if (id) out.push({ id, alt }); continue; }
    const own = kids(c).flatMap((k) => (k.localName === "docPr" ? [k] : /^nv/.test(k.localName) ? kids(k, "cNvPr") : []))[0];
    picsOf(c, out, attr(own, "descr") || alt);
  }
}

/** Plain text of a shared string or an inline string. */
function textOf(el: Element | undefined): string {
  let s = "";
  for (const c of kids(el)) {
    if (c.localName === "t") s += c.textContent ?? "";
    else if (c.localName !== "rPh" && c.localName !== "phoneticPr") s += textOf(c);
  }
  return s;
}

// ---- The words, with a limit

function collector(max: number, look?: (part: OfficePart) => void) {
  const lines: string[] = [];
  let size = 0, real = 0;
  return {
    get full() { return size > max; },
    /** A picture: nothing to read, and still something to show. */
    picture(part: OfficePart) { look?.(part); real++; },
    /** A header (`content` false) does not count as text found. */
    add(line: string, content = true, part?: OfficePart) {
      const l = cleanText(line);
      if (!l.trim()) return;
      if (look && part) look(part);
      size += l.length + (lines.length ? 1 : 0);
      lines.push(l);
      if (content) real++;
    },
    finish(): { text: string; cutFrom?: number } {
      if (!real) throw refuse(OFFICE_ERRORS.none);
      const text = lines.join("\n");
      if (text.length <= max) return { text };
      const cut = `\n[cut: only the first ${max.toLocaleString("en-US")} characters of this file are shown]`;
      // Too small a limit for the notice: the text is never longer than max, so the notice goes.
      if (max <= cut.length) return { text: text.slice(0, max), cutFrom: text.length };
      return { text: `${text.slice(0, Math.max(0, max - cut.length))}${cut}`, cutFrom: text.length };
    },
  };
}
type Out = ReturnType<typeof collector>;

// ---- Word

function cellText(el: Element): string {
  const parts: string[] = [];
  for (const c of kids(el)) {
    if (c.localName === "p") parts.push(paraText(c));
    else if (c.localName === "tbl") for (const tr of within(c, "tr")) parts.push(rowText(tr));
    else if (WRAPS.test(c.localName)) parts.push(cellText(c));
  }
  return parts.map((s) => flat(s).trim()).filter(Boolean).join(" ");
}
const rowText = (tr: Element) => within(tr, "tc").map(cellText).join("\t");

/** What showing a Word file needs beyond its words: its pictures, and the dots and numbers of its lists. */
interface WordLook { picture(pic: Pic): void; mark(list: string, level: number): string; /** The list a style puts its paragraphs in. */ styled: ReadonlyMap<string, Element> }

function wordLines(body: Element, out: Out, look?: WordLook) {
  for (const c of kids(body)) {
    if (out.full) return;
    if (c.localName === "p") {
      const text = paraText(c);
      const style = attr(first(c, "pPr", "pStyle"), "val") ?? "";
      const title = Boolean(text.trim()) && /^(Title|Heading ?\d)$/i.test(style);
      const list = look && !title ? first(c, "pPr", "numPr") ?? look.styled.get(style) : undefined, id = attr(first(list, "numId"), "val");
      const level = Math.min(8, Math.max(0, Number(attr(first(list, "ilvl"), "val")) || 0)), shown = cleanText(text);
      out.add(title ? `# ${text}` : text, true, look && list && id && id !== "0" && text.trim() ? { is: "item", text: shown, mark: look.mark(id, level), level } : { is: title ? "title" : "text", text: shown });
      if (look) { const pics: Pic[] = []; picsOf(c, pics); pics.forEach(look.picture); }
    } else if (c.localName === "tbl") within(c, "tr").forEach((tr, i) => {
      out.add(rowText(tr), true, { is: "row", cells: look ? within(tr, "tc").slice(0, MAX_COLS).map((tc) => cleanText(cellText(tc))) : [], first: i === 0 });
      if (look) { const pics: Pic[] = []; picsOf(tr, pics); pics.forEach(look.picture); }
    });
    else if (WRAPS.test(c.localName)) wordLines(c, out, look);
  }
}

const styledLists = (styles: Element | undefined) => new Map(kids(styles, "style").flatMap((s) => { const list = first(s, "pPr", "numPr"); return list ? [[attr(s, "styleId") ?? "", list] as const] : []; }));

/** Counts the numbered lists of a file, from its `word/numbering.xml`. */
function listMarks(numbering: Element | undefined): WordLook["mark"] {
  const dots = new Map<string, Set<number>>(), of = new Map<string, string>(), counts = new Map<string, number[]>();
  for (const a of kids(numbering, "abstractNum")) dots.set(attr(a, "abstractNumId") ?? "", new Set(kids(a, "lvl").flatMap((l) => (attr(first(l, "numFmt"), "val") === "bullet" ? [Number(attr(l, "ilvl"))] : []))));
  for (const n of kids(numbering, "num")) of.set(attr(n, "numId") ?? "", attr(first(n, "abstractNumId"), "val") ?? "");
  return (list, level) => {
    const kind = of.get(list);
    if (kind === undefined || dots.get(kind)?.has(level)) return "\u2022";
    const at = counts.get(list) ?? [];
    at.length = level + 1;
    at[level] = (at[level] ?? 0) + 1;
    counts.set(list, at);
    return `${at[level]}.`;
  };
}

// ---- PowerPoint

const phType = (sp: Element) => attr(first(sp, "nvSpPr", "nvPr", "ph"), "type");

/** A shape, picture, group or frame hidden in PowerPoint's Selection Pane: `hidden` on the cNvPr inside its nv* block. */
const hiddenShape = (c: Element) => /^(1|true)$/i.test(attr(first(kids(c).find((k) => /^nv/.test(k.localName)), "cNvPr"), "hidden") ?? "");

function slideText(el: Element, out: string[]) {
  for (const c of kids(el)) {
    if (c.localName === "Fallback" || hiddenShape(c) || (c.localName === "sp" && phType(c) === "sldNum")) continue;
    if (c.localName === "p") { const t = paraText(c); if (t.trim()) out.push(t); } else slideText(c, out);
  }
}

/** Only the notes text itself: the body placeholder, not the slide picture or the slide number. */
function notesText(el: Element, out: string[]) {
  for (const c of kids(el)) {
    if (c.localName === "Fallback" || hiddenShape(c)) continue;
    if (c.localName === "sp") { if (phType(c) === "body") slideText(c, out); } else notesText(c, out);
  }
}

/** A slide as it is shown: its title, its words, its tables row by row, and its pictures. */
function slideParts(el: Element, add: (line: string, part: OfficePart) => void, picture: (pic: Pic) => void, title = false) {
  for (const c of kids(el)) {
    const n = c.localName;
    if (n === "Fallback" || hiddenShape(c) || (n === "sp" && phType(c) === "sldNum")) continue;
    if (n === "p") { const text = cleanText(paraText(c)); add(text, { is: title ? "title" : "text", text }); }
    else if (n === "tbl") kids(c, "tr").forEach((tr, i) => { const cells = kids(tr, "tc").slice(0, MAX_COLS).map((tc) => { const o: string[] = []; slideText(tc, o); return cleanText(flat(o.join(" "))); }); add(cells.join("\t"), { is: "row", cells, first: i === 0 }); });
    else if (n === "pic") { const pics: Pic[] = []; picsOf(c, pics, attr(first(c, "nvPicPr", "cNvPr"), "descr")); pics.forEach(picture); }
    else slideParts(c, add, picture, n === "sp" ? /^(title|ctrTitle)$/.test(phType(c) ?? "") : title);
  }
}

// ---- Excel

const colIndex = (ref: string | undefined) => {
  const m = /^([A-Za-z]+)/.exec(ref ?? "");
  return m?.[1] ? [...m[1].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : -1;
};

function cellValue(c: Element, shared: string[]): string {
  const t = attr(c, "t"), v = first(c, "v")?.textContent ?? "";
  if (t === "s") return shared[Number(v)] ?? "";
  if (t === "inlineStr") return textOf(first(c, "is"));
  if (t === "b") return v === "" ? "" : v === "1" ? "TRUE" : "FALSE";
  return v;
}

/**
 * How a sheet writes its numbers, for a page that shows them: a day is kept as a count of days and a share as 0.4, so the plain value
 * says little. Days, times, percents and rounded or grouped numbers with their currency; any other format shows the value. Days and
 * numbers are written the way this device writes them. `words`: for a reader of the words, who has no use for "46380" where the sheet
 * shows a day: days and times alone, as 2026-12-24 and 10:30, and every number as it is kept.
 */
function sheetFormats(styles: Element | undefined, from1904: boolean, words = false): (cell: Element, value: string) => string {
  const BUILT_IN: Readonly<Record<string, string>> = { 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 14: "d/m/y", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm", 19: "h:mm:ss", 20: "h:mm", 21: "h:mm:ss", 22: "d/m/y h:mm", 37: "#,##0", 38: "#,##0", 39: "#,##0.00", 40: "#,##0.00", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss" };
  const own = new Map(kids(first(styles, "numFmts"), "numFmt").map((f) => [attr(f, "numFmtId") ?? "", attr(f, "formatCode") ?? ""]));
  const codes = kids(first(styles, "cellXfs"), "xf").map((x) => { const id = attr(x, "numFmtId") ?? ""; return own.get(id) ?? BUILT_IN[id] ?? ""; });
  const written = new Map<string, Intl.DateTimeFormat>();
  const day = (options: Intl.DateTimeFormatOptions, at: number) => { const key = Object.values(options).join(); let f = written.get(key); if (!f) written.set(key, f = new Intl.DateTimeFormat(undefined, { ...options, timeZone: "UTC" })); return f.format(at); };
  return (cell, value) => {
    const n = Number(value), type = attr(cell, "t");
    if (!value || !Number.isFinite(n) || (type && type !== "n")) return value;
    const code = (codes[Number(attr(cell, "s") ?? 0)] ?? "").slice(0, 200).split(";")[0] ?? "";
    const plain = Number.isInteger(n) ? value : String(Number(n.toPrecision(12)));
    if (!code || /general|@/i.test(code)) return words ? value : plain;
    // What is written as it stands, apart from the pattern: a currency or a unit.
    const sign = /\[\$([^\]-]{0,8})[^\]]*\]/.exec(code)?.[1] ?? "";
    const pattern = code.replace(/"[^"]*"|\\.|\[\$[^\]]*\]|[_*]./g, "");
    if (/\[h+\]/i.test(pattern)) { const min = Math.round(Math.abs(n) * 1440); return `${n < 0 ? "-" : ""}${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`; }
    const bare = pattern.replace(/\[[^\]]*\]/g, "");
    if (/[dyhs]|m/i.test(bare)) {
      // Excel counts a 29 February 1900 that never was.
      const at = Math.round((n + (from1904 ? 1462 : n >= 1 && n < 60 ? 1 : 0) - 25569) * 86_400) * 1000;
      if (!(Math.abs(at) < 8e14)) return words ? value : plain;
      const days = /[dy]|mmm/i.test(bare), time = /[hs]/i.test(bare);
      if (words) {
        const said = new Date(at).toISOString(), clock = said.slice(11, said.slice(17, 19) === "00" ? 16 : 19);
        if (n < 0 || (n < 1 && !time)) return value;
        return n >= 1 && (days || !time) ? `${said.slice(0, 10)}${time && clock !== "00:00" ? ` ${clock}` : ""}` : clock;
      }
      return day({ ...(days ? { dateStyle: "medium" as const } : {}), ...(time ? { timeStyle: "short" as const } : {}), ...(!days && !time ? { dateStyle: "medium" as const } : {}) }, at);
    }
    if (words) return value;
    if (!/[0#?]/.test(bare)) return plain;
    const digits = Math.min(10, /\.([0#?]+)/.exec(bare)?.[1]?.length ?? 0), least = Math.min(digits, /\.(0*)/.exec(bare)?.[1]?.length ?? 0);
    const of = (x: number) => x.toLocaleString(undefined, { minimumFractionDigits: least, maximumFractionDigits: digits, useGrouping: bare.includes(",") });
    if (bare.includes("%")) return `${of(n * 100)}%`;
    if (/e\+|\//i.test(bare)) return plain;
    const [before = "", after = ""] = code.replace(/\[[^\]]*\]/g, "").split(/[0#?](?:.*[0#?])?/).map((s) => [...s.matchAll(/"([^"]*)"|\\(.)|([$\u20ac\u00a3\u00a5\u20b9])/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? "").join(""));
    const lead = code.indexOf("[$") > code.search(/[0#?]/) ? "" : sign, tail = lead ? "" : sign;
    return `${n < 0 ? "-" : ""}${lead}${before}${of(Math.abs(n))}${after}${tail ? ` ${tail}` : ""}`;
  };
}

// ---- The file

/** `look`: told each piece as it is read, for a page that shows the file rather than its words alone. */
export async function readOfficeFile(file: OfficeSource, maxChars = OFFICE_MAX_CHARS, engine?: OfficeEngine, look?: (part: OfficePart) => void): Promise<OfficeText> {
  const name = file.name ?? "";
  if (file.size === 0) throw refuse(OFFICE_ERRORS.empty);
  if (file.size > MAX_FILE_BYTES) throw refuse(OFFICE_ERRORS.tooBig);
  if (/\.(docm|xlsm|pptm)$/i.test(name)) throw refuse(OFFICE_ERRORS.macro);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw refuse(OFFICE_ERRORS.empty);
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => bytes[i] === b)) throw refuse(OFFICE_ERRORS.old);
  const pk = bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));
  if (!pk) throw refuse(OFFICE_ERRORS.type);

  let entries: Map<string, ZipEntry>;
  try { entries = zipIndex(bytes, MAX_ENTRIES); } catch (e) { throw worded(e); }
  const has = (part: string) => entries.has(part);
  const kind = has("word/document.xml") ? "word" : has("xl/workbook.xml") ? "sheet" : has("ppt/presentation.xml") ? "slides" : undefined;
  if (!kind) throw refuse(OFFICE_ERRORS.type);

  const cap = { entry: engine?.part ?? MAX_PART_BYTES, total: engine?.total ?? MAX_TOTAL_BYTES, used: { n: 0 } };
  const dec = new TextDecoder();
  const raw = async (part: string): Promise<Uint8Array | undefined> => {
    const e = entries.get(part);
    if (!e) return undefined;
    try { return await unzipEntry(bytes, e, cap, engine?.inflate); } catch (err) { throw worded(err); }
  };
  const text = async (part: string): Promise<string | undefined> => { const b = await raw(part); return b && dec.decode(b); };
  const xml = async (part: string): Promise<Element | undefined> => {
    const t = await text(part);
    return t === undefined ? undefined : parseXml(t, engine);
  };
  /** id → part inside the zip, for the relationships of one part. External targets and targets that do not resolve are dropped. */
  const relTargets = async (part: string) => {
    const at = part.lastIndexOf("/");
    const dir = at < 0 ? "" : part.slice(0, at);
    const found = new Map<string, { type: string; part: string }>();
    for (const r of kids(await xml(`${dir ? `${dir}/` : ""}_rels/${part.slice(at + 1)}.rels`), "Relationship")) {
      if (/^external$/i.test(attr(r, "TargetMode") ?? "")) continue;
      const id = attr(r, "Id"), target = attr(r, "Target");
      const resolved = id && target ? resolvePart(dir, target, has) : undefined;
      if (id && resolved) found.set(id, { type: attr(r, "Type") ?? "", part: resolved });
    }
    return found;
  };
  /** `dir/<stem>N.xml` parts in numeric order (slide2 before slide10). */
  const numbered = (dir: string, stem: string) => {
    const re = new RegExp(`^${dir}/${stem}(\\d+)\\.xml$`);
    return [...entries.keys()].flatMap((n) => { const m = re.exec(n); return m ? [{ n, i: Number(m[1]) }] : []; }).sort((a, b) => a.i - b.i).map((e) => e.n);
  };

  const types = await text("[Content_Types].xml");
  if (types && /macroEnabled/i.test(types)) throw refuse(OFFICE_ERRORS.macro);
  const out = collector(maxChars, look);
  let partly = false;
  const more = (n: number, what: string) => { if (n <= 0) return; partly = true; const words = `${n} more ${what}${n === 1 ? "" : "s"}`; out.add(words, false, { is: "more", text: words }); };
  /** Shows the pictures a part names, each read when it is asked for. */
  const pictures = async (part: string) => {
    const at = await relTargets(part);
    let shown = 0;
    return (pic: Pic) => {
      const file = at.get(pic.id)?.part;
      if (file && ++shown <= MAX_PICTURES) out.picture({ is: "picture", alt: cleanText(pic.alt).slice(0, 300), read: async () => (await raw(file)) ?? new Uint8Array() });
    };
  };

  if (kind === "word") {
    const body = first(await xml("word/document.xml"), "body");
    if (body) wordLines(body, out, look && { picture: await pictures("word/document.xml"), mark: listMarks(await xml("word/numbering.xml")), styled: styledLists(await xml("word/styles.xml")) });
    // Footnotes and endnotes stand in files of their own, in the order of the text. They follow it, numbered as they are there.
    for (const [part, name, called] of [["word/footnotes.xml", "footnote", "Footnote"], ["word/endnotes.xml", "endnote", "Endnote"]] as const) {
      if (out.full || !has(part)) continue;
      const root = await xml(part).catch(() => { partly = true; return undefined; });
      kids(root, name).filter((note) => !attr(note, "type")).forEach((note, i) => { const said = cellText(note); if (said) out.add(`${called} ${i + 1}: ${said}`, true, { is: "text", text: cleanText(`${called} ${i + 1}: ${said}`) }); });
    }
  } else if (kind === "sheet") {
    const book = await xml("xl/workbook.xml");
    // They only say how a number is written, so damaged ones, or more of them than there is room for, are no reason to read nothing.
    const styles = look || (entries.get("xl/styles.xml")?.unpacked ?? 0) <= MAX_STYLE_BYTES ? await xml("xl/styles.xml").catch(() => undefined) : undefined;
    const written = sheetFormats(styles, /^(1|true)$/i.test(attr(first(book, "workbookPr"), "date1904") ?? ""), !look);
    const listed = kids(first(book, "sheets"), "sheet").map((s, i) => ({
      name: attr(s, "name") || `Sheet ${i + 1}`, hidden: /^(hidden|veryHidden)$/.test(attr(s, "state") ?? ""), id: relId(s),
    }));
    const map = await relTargets("xl/workbook.xml");
    let picks = listed.flatMap((s) => { const part = s.id ? map.get(s.id)?.part : undefined; return part && !s.hidden ? [{ name: s.name, part }] : []; });
    // Without usable relationships the sheets are read in numeric order, but only when none is hidden: a hidden one cannot be told apart then.
    if (picks.length < listed.length && !listed.some((s) => s.hidden)) picks = numbered("xl/worksheets", "sheet").map((part, i) => ({ name: listed[i]?.name ?? `Sheet ${i + 1}`, part }));
    const shared = kids(await xml("xl/sharedStrings.xml"), "si").map(textOf);
    for (const s of picks.slice(0, MAX_SHEETS)) {
      if (out.full) break;
      out.add(`## ${s.name}`, false, { is: "part", text: cleanText(s.name) });
      let shown = 0, left = 0, wide = 0;
      for (const r of kids(first(await xml(s.part), "sheetData"), "row")) {
        const cells: string[] = [];
        let pos = -1, seen = 0;
        for (const c of kids(r, "c")) {
          if (++seen > MAX_CELLS_SEEN) { partly = true; break; }
          const i = colIndex(attr(c, "r"));
          pos = i >= 0 ? i : pos + 1;
          // The first cell of a column wins, and a cell is cut before anything scans it.
          if (pos >= MAX_COLS) { if (pos >= wide && cellValue(c, shared)) wide = pos + 1; continue; }
          if (cells[pos] !== undefined) continue;
          const all = cellValue(c, shared), v = all.length > MAX_CELL_CHARS ? `${all.slice(0, MAX_CELL_CHARS - 1)}…` : all;
          if (v !== all) partly = true;
          cells[pos] = flat(cleanText(written(c, v)));
        }
        const line = Array.from(cells, (x) => x ?? "").join("\t").replace(/\t+$/, "");
        if (!line.trim()) continue;
        if (shown < MAX_ROWS) { out.add(line, true, { is: "row", cells: look ? line.split("\t") : [], first: shown === 0 }); shown++; } else left++;
        if (out.full) break;
      }
      more(left, "row");
      more(wide - MAX_COLS, "column");
    }
    more(picks.length - MAX_SHEETS, "sheet");
  } else {
    const map = await relTargets("ppt/presentation.xml");
    let parts = kids(first(await xml("ppt/presentation.xml"), "sldIdLst"), "sldId").flatMap((s) => { const id = relId(s); const p = id ? map.get(id)?.part : undefined; return p ? [p] : []; });
    if (!parts.length) parts = numbered("ppt/slides", "slide");
    // A slide is numbered by its place in the deck, so a hidden slide is skipped but its number is not reused.
    for (const [i, part] of parts.entries()) {
      if (out.full) break;
      const slide = await xml(part);
      if (!slide || /^(0|false)$/i.test(attr(slide, "show") ?? "")) continue;
      out.add(`## Slide ${i + 1}`, false, { is: "part", text: `Slide ${i + 1}` });
      const lines: string[] = [];
      if (look) slideParts(slide, (line, piece) => { if (!out.full) out.add(line, true, piece); }, await pictures(part));
      else slideText(slide, lines);
      for (const l of lines) out.add(l);
      const notes = [...(await relTargets(part)).values()].find((r) => r.type.endsWith("/notesSlide"));
      const noteLines: string[] = [];
      const notesRoot = notes && (await xml(notes.part));
      if (notesRoot) notesText(notesRoot, noteLines);
      if (noteLines.length) { const said = noteLines.map((l) => flat(l).trim()).join(" "); out.add(`Notes: ${said}`, true, { is: "note", text: cleanText(said) }); }
    }
  }
  return { label: officeLabel(name), kind, ...out.finish(), ...(partly ? { left: true as const } : {}) };
}
