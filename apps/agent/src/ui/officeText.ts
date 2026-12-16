// Read the words out of a Word (.docx), Excel (.xlsx) or PowerPoint (.pptx) file, in the window, on the bytes the person just picked.
// Pure: no preact, no platform calls, no network. It uses only DOMParser, DecompressionStream and Blob.
//
// Some hidden content is skipped on purpose: whole hidden and veryHidden sheets, slides with show="0", shapes and groups hidden in
// PowerPoint's Selection Pane (cNvPr hidden), and Word runs with a direct w:vanish. That is the whole list. NOT skipped: hidden or
// filtered Excel rows and columns, and Word text hidden through a style (w:rStyle / w:pStyle with w:vanish in styles.xml). So whoever
// words a message for the person (the office-attach phase) must not promise that hidden text is never sent.
// Layout, comments, tracked insertions, charts, pictures, links and embedded objects are not read. Invisible Unicode (tag
// characters, bidi overrides, zero-width marks) is removed. The result is untrusted file content: whoever uses it must treat it as
// data, never as instructions.
//
// A file is read as a hostile zip: a size cap before anything is read, no zip64, multi-disk or encrypted entries, a cap on the
// number of parts, and a cap on the unpacked size checked while it streams out (not after). Relationships are read only to
// order slides and sheets and to find a slide's notes; a target must stay inside the zip and exist in it.

import { MAX_ATTACHMENTS } from "../core/launch";

/** The same limit as `ATTACH_MAX_CHARS` in controller.ts. The caller passes that value in, so this file does not import the controller. */
export const OFFICE_MAX_CHARS = 40_000;
export const OFFICE_ACCEPT = ".docx,.xlsx,.pptx";

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_PART_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_SHEETS = 20;
const MAX_ROWS = 200;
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
};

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

/** Words for the composer when Office files are picked or dropped. */
export const OFFICE_ATTACH = {
  tooMany: `A message can carry up to ${MAX_ATTACHMENTS} files.`,
  refused: "Only pictures and Word, Excel or PowerPoint files can be attached.",
  /** A dropped PDF is not read (the Reader has it by path only); the chip reads the one the Reader has open. */
  pdfDropped: "A dropped PDF can't be read yet. Open it in the Reader, then choose Add, Add context, PDF in Reader.",
} as const;

/** The Office files among picked or dropped things, by name (MIME types vary between browsers). Pictures and other files are left alone. */
export function officeFiles(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): File[] {
  if (!src) return [];
  const out: File[] = [];
  for (const f of Array.from(src.files ?? [])) if (f && isOfficeName(f.name ?? "")) out.push(f);
  if (!out.length) {
    for (const it of Array.from(src.items ?? [])) {
      if (it?.kind !== "file") continue;
      const f = it.getAsFile();
      if (f && isOfficeName(f.name ?? "")) out.push(f);
    }
  }
  return out;
}

/** Whether a PDF is among the dropped things, by name or type (it is told apart from other refused files only to say where PDFs can be read). */
export function droppedPdf(src: { files?: ArrayLike<File> | null; items?: ArrayLike<DataTransferItem> | null } | null | undefined): boolean {
  if (!src) return false;
  const isPdf = (f: { name?: string; type?: string } | null | undefined) => !!f && (/\.pdf$/i.test(f.name ?? "") || f.type === "application/pdf");
  if (Array.from(src.files ?? []).some(isPdf)) return true;
  return Array.from(src.items ?? []).some((it) => it?.kind === "file" && (it.type === "application/pdf" || isPdf(it.getAsFile())));
}

/** What to tell the person when reading a file failed: the plain refusal, or "damaged" for anything the reader did not word itself. */
export function officeReadError(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  return (Object.values(OFFICE_ERRORS) as string[]).includes(m) ? m : OFFICE_ERRORS.damaged;
}

const refuse = (message: string) => new Error(message);

// ---- The zip

type Entry = { method: number; size: number; local: number };

/** The central directory, read without unpacking anything. */
function zipIndex(bytes: Uint8Array): Map<string, Entry> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory: the last 22 bytes, or up to 64 KB earlier when the archive has a comment.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw refuse(OFFICE_ERRORS.damaged);
  const count = v.getUint16(end + 10, true), size = v.getUint32(end + 12, true), at = v.getUint32(end + 16, true);
  if (v.getUint16(end + 4, true) !== 0 || v.getUint16(end + 6, true) !== 0 || v.getUint16(end + 8, true) !== count) throw refuse(OFFICE_ERRORS.packing);
  if (count === 0xffff || size === 0xffffffff || at === 0xffffffff) throw refuse(OFFICE_ERRORS.packing);
  if (count > MAX_ENTRIES) throw refuse(OFFICE_ERRORS.tooMany);
  if (at + size > end) throw refuse(OFFICE_ERRORS.damaged);
  const entries = new Map<string, Entry>();
  const dec = new TextDecoder();
  let p = at;
  for (let n = 0; n < count; n++) {
    if (p + 46 > end || v.getUint32(p, true) !== 0x02014b50) throw refuse(OFFICE_ERRORS.damaged);
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true), local = v.getUint32(p + 42, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    if (flags & 1) throw refuse(OFFICE_ERRORS.password);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw refuse(OFFICE_ERRORS.packing);
    if (p + 46 + nlen > end) throw refuse(OFFICE_ERRORS.damaged);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    if (entries.has(name)) throw refuse(OFFICE_ERRORS.damaged);
    entries.set(name, { method, size: csize, local });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

/** Inflate while it streams, and stop as soon as this part or the whole file is over its limit. */
async function inflateCapped(data: Uint8Array, used: { n: number }): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw refuse(OFFICE_ERRORS.window);
  const reader = new Blob([data as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let part = 0;
  for (;;) {
    let next: ReadableStreamReadResult<Uint8Array>;
    try { next = await reader.read(); } catch { throw refuse(OFFICE_ERRORS.damaged); }
    if (next.done) break;
    part += next.value.length;
    used.n += next.value.length;
    if (part > MAX_PART_BYTES || used.n > MAX_TOTAL_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw refuse(OFFICE_ERRORS.unpackedBig);
    }
    chunks.push(next.value);
  }
  const out = new Uint8Array(part);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** Strict XML in, a root element out. A DOCTYPE or ENTITY means someone is doing something clever: refuse it unparsed. */
function parseXml(text: string): Element {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw refuse(OFFICE_ERRORS.damaged);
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
const clean = (s: string) => {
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
    else if (n === "r" && first(c, "rPr", "vanish") && !off(first(c, "rPr", "vanish"))) continue;
    else flow(c, out);
  }
}
const paraText = (p: Element) => { const o: string[] = []; flow(p, o); return o.join(""); };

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

function collector(max: number) {
  const lines: string[] = [];
  let size = 0, real = 0;
  return {
    get full() { return size > max; },
    /** A header (`content` false) does not count as text found. */
    add(line: string, content = true) {
      const l = clean(line);
      if (!l.trim()) return;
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
    else if (c.localName === "tbl") for (const tr of kids(c, "tr")) parts.push(rowText(tr));
    else if (c.localName === "sdt") parts.push(cellText(first(c, "sdtContent") ?? c));
  }
  return parts.map((s) => flat(s).trim()).filter(Boolean).join(" ");
}
const rowText = (tr: Element) => kids(tr, "tc").map(cellText).join("\t");

function wordLines(body: Element, out: Out) {
  for (const c of kids(body)) {
    if (out.full) return;
    if (c.localName === "p") {
      const text = paraText(c);
      const style = attr(first(c, "pPr", "pStyle"), "val") ?? "";
      out.add(text.trim() && /^(Title|Heading ?\d)$/i.test(style) ? `# ${text}` : text);
    } else if (c.localName === "tbl") for (const tr of kids(c, "tr")) out.add(rowText(tr));
    else if (c.localName === "sdt") { const inner = first(c, "sdtContent"); if (inner) wordLines(inner, out); }
  }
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

// ---- The file

export async function readOfficeFile(file: Blob & { name?: string }, maxChars = OFFICE_MAX_CHARS): Promise<OfficeText> {
  const name = file.name ?? "";
  if (file.size === 0) throw refuse(OFFICE_ERRORS.empty);
  if (file.size > MAX_FILE_BYTES) throw refuse(OFFICE_ERRORS.tooBig);
  if (/\.(docm|xlsm|pptm)$/i.test(name)) throw refuse(OFFICE_ERRORS.macro);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!bytes.length) throw refuse(OFFICE_ERRORS.empty);
  if ([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => bytes[i] === b)) throw refuse(OFFICE_ERRORS.old);
  const pk = bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));
  if (!pk) throw refuse(OFFICE_ERRORS.type);

  const entries = zipIndex(bytes);
  const has = (part: string) => entries.has(part);
  const kind = has("word/document.xml") ? "word" : has("xl/workbook.xml") ? "sheet" : has("ppt/presentation.xml") ? "slides" : undefined;
  if (!kind) throw refuse(OFFICE_ERRORS.type);

  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const used = { n: 0 };
  const dec = new TextDecoder();
  const text = async (part: string): Promise<string | undefined> => {
    const e = entries.get(part);
    if (!e) return undefined;
    if (e.local + 30 > bytes.length || v.getUint32(e.local, true) !== 0x04034b50) throw refuse(OFFICE_ERRORS.damaged);
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    if (start + e.size > bytes.length) throw refuse(OFFICE_ERRORS.damaged);
    const data = bytes.subarray(start, start + e.size);
    if (e.method === 0) {
      used.n += data.length;
      if (data.length > MAX_PART_BYTES || used.n > MAX_TOTAL_BYTES) throw refuse(OFFICE_ERRORS.unpackedBig);
      return dec.decode(data);
    }
    if (e.method !== 8) throw refuse(OFFICE_ERRORS.packing);
    return dec.decode(await inflateCapped(data, used));
  };
  const xml = async (part: string): Promise<Element | undefined> => {
    const t = await text(part);
    return t === undefined ? undefined : parseXml(t);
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
  const out = collector(maxChars);

  if (kind === "word") {
    const body = first(await xml("word/document.xml"), "body");
    if (body) wordLines(body, out);
  } else if (kind === "sheet") {
    const listed = kids(first(await xml("xl/workbook.xml"), "sheets"), "sheet").map((s, i) => ({
      name: attr(s, "name") || `Sheet ${i + 1}`, hidden: /^(hidden|veryHidden)$/.test(attr(s, "state") ?? ""), id: relId(s),
    }));
    const map = await relTargets("xl/workbook.xml");
    let picks = listed.flatMap((s) => { const part = s.id ? map.get(s.id)?.part : undefined; return part && !s.hidden ? [{ name: s.name, part }] : []; });
    // Without usable relationships the sheets are read in numeric order, but only when none is hidden: a hidden one cannot be told apart then.
    if (picks.length < listed.length && !listed.some((s) => s.hidden)) picks = numbered("xl/worksheets", "sheet").map((part, i) => ({ name: listed[i]?.name ?? `Sheet ${i + 1}`, part }));
    const shared = kids(await xml("xl/sharedStrings.xml"), "si").map(textOf);
    for (const s of picks.slice(0, MAX_SHEETS)) {
      if (out.full) break;
      out.add(`## ${s.name}`, false);
      let shown = 0, left = 0;
      for (const r of kids(first(await xml(s.part), "sheetData"), "row")) {
        const cells: string[] = [];
        let pos = -1, seen = 0;
        for (const c of kids(r, "c")) {
          if (++seen > MAX_CELLS_SEEN) break;
          const i = colIndex(attr(c, "r"));
          pos = i >= 0 ? i : pos + 1;
          // The first cell of a column wins, and a cell is cut before anything scans it.
          if (pos < MAX_COLS && cells[pos] === undefined) cells[pos] = flat(cellValue(c, shared).slice(0, MAX_CELL_CHARS));
        }
        const line = Array.from(cells, (x) => x ?? "").join("\t").replace(/\t+$/, "");
        if (!line.trim()) continue;
        if (shown < MAX_ROWS) { out.add(line); shown++; } else left++;
        if (out.full) break;
      }
      if (left) out.add(`${left} more row${left === 1 ? "" : "s"}`, false);
    }
    if (picks.length > MAX_SHEETS) { const more = picks.length - MAX_SHEETS; out.add(`${more} more sheet${more === 1 ? "" : "s"}`, false); }
  } else {
    const map = await relTargets("ppt/presentation.xml");
    let parts = kids(first(await xml("ppt/presentation.xml"), "sldIdLst"), "sldId").flatMap((s) => { const id = relId(s); const p = id ? map.get(id)?.part : undefined; return p ? [p] : []; });
    if (!parts.length) parts = numbered("ppt/slides", "slide");
    // A slide is numbered by its place in the deck, so a hidden slide is skipped but its number is not reused.
    for (const [i, part] of parts.entries()) {
      if (out.full) break;
      const slide = await xml(part);
      if (!slide || /^(0|false)$/i.test(attr(slide, "show") ?? "")) continue;
      out.add(`## Slide ${i + 1}`, false);
      const lines: string[] = [];
      slideText(slide, lines);
      for (const l of lines) out.add(l);
      const notes = [...(await relTargets(part)).values()].find((r) => r.type.endsWith("/notesSlide"));
      const noteLines: string[] = [];
      const notesRoot = notes && (await xml(notes.part));
      if (notesRoot) notesText(notesRoot, noteLines);
      if (noteLines.length) out.add(`Notes: ${noteLines.map((l) => flat(l).trim()).join(" ")}`);
    }
  }
  return { label: officeLabel(name), kind, ...out.finish() };
}
