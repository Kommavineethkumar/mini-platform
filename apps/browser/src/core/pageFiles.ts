// "Save files from this page": what the page script answered (core/pageFilesScript.ts), checked and made into a list of files. Pure.
//
// The list is made from the page's own links, its players and its larger pictures; no other page is opened to look for more. Every
// value is page data: checked for its kind, cut to a size, cleaned of invisible characters, and only ever shown as text. Only kinds
// of file listed here are offered. A program or a script is left out and named, and so is a file whose kind cannot be told.
import { fileSize } from "./downloadDays";
import { cleanName } from "./downloads";
import { cellText } from "./pageTables";
import { sizeStep } from "./sizeStep";
import { isWebUrl } from "./url";

/** `bytes` keeps the script's answer under the 1 MiB an engine sends back. `save` is how many files one press can save. */
export const FILE_LIMITS = { files: 500, save: 100, words: 160, name: 120, url: 4000, bytes: 700_000, elements: 150_000, ms: 3000, left: 200 } as const;
/** A picture counts from this size on: smaller ones are icons, buttons and thumbnails. */
export const PICTURE_MIN = { side: 200, area: 90_000 } as const;
/** Saving more than this together is asked about once. */
export const LARGE_BYTES = 500_000_000;

export type FileKind = "documents" | "spreadsheets" | "slides" | "archives" | "audio" | "video" | "pictures" | "other";
/** The groups in the order they show. */
export const FILE_KINDS: { id: FileKind; label: string }[] = [
  { id: "documents", label: "Documents" },
  { id: "spreadsheets", label: "Spreadsheets" },
  { id: "slides", label: "Slides" },
  { id: "archives", label: "Archives" },
  { id: "audio", label: "Audio" },
  { id: "video", label: "Video" },
  { id: "other", label: "Other files" },
  { id: "pictures", label: "Pictures" },
];

const EXTENSIONS: Record<FileKind, string[]> = {
  documents: ["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "epub", "mobi", "pages", "tex", "ps", "djvu"],
  spreadsheets: ["xls", "xlsx", "ods", "csv", "tsv", "numbers"],
  slides: ["ppt", "pptx", "pps", "ppsx", "odp", "key"],
  archives: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst"],
  audio: ["mp3", "wav", "flac", "aac", "m4a", "ogg", "oga", "opus", "aif", "aiff", "wma"],
  video: ["mp4", "m4v", "mov", "webm", "mkv", "avi", "wmv", "mpg", "mpeg", "ogv"],
  pictures: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tif", "tiff", "heic", "heif", "avif", "psd"],
  other: ["ics", "vcf", "gpx", "kml", "kmz", "stl", "obj", "step", "stp", "dwg", "dxf", "srt", "vtt", "bib", "ris", "sav", "dta", "json", "xml", "geojson"],
};
const KIND_OF = new Map(Object.entries(EXTENSIONS).flatMap(([kind, all]) => all.map((e) => [e, kind as FileKind] as const)));

/** Files that run, or that carry something that runs (an Office file with macros). Never offered in bulk. */
const PROGRAMS = new Set(("exe msi msix msixbundle appx appxbundle appinstaller com scr pif bat cmd ps1 psm1 vb vbs vbe js jse mjs cjs ts wsf wsh wsc hta cpl reg lnk inf dll sys ocx gadget application " +
  "dmg pkg mpkg app command tool workflow action scpt applescript sh bash zsh csh fish ksh run bin deb rpm snap flatpak appimage flatpakref desktop apk xapk aab ipa jar war jnlp class py pyw pyz pl rb php lua swift " +
  "crx xpi xll chm iso img vhd vhdx docm dotm xlsm xltm xlam pptm potm ppsm ppam sldm ade adp mde swf wasm url webloc torrent").split(" "));
/** A page, not a file: a link to one is never listed. */
const PAGES = new Set("htm html xhtml shtml php php3 phtml asp aspx jsp jspx do action cgi cfm nsf".split(" "));
/** The kinds a server's or a link's own type names, for a file whose name does not say. */
const TYPES: Record<string, string> = {
  "application/pdf": "pdf", "application/msword": "doc", "application/rtf": "rtf", "text/rtf": "rtf", "text/plain": "txt", "text/markdown": "md", "application/epub+zip": "epub",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx", "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx", "application/vnd.oasis.opendocument.spreadsheet": "ods", "text/csv": "csv",
  "application/vnd.ms-powerpoint": "ppt", "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx", "application/vnd.oasis.opendocument.presentation": "odp",
  "application/zip": "zip", "application/x-zip-compressed": "zip", "application/x-7z-compressed": "7z", "application/vnd.rar": "rar", "application/x-rar-compressed": "rar", "application/gzip": "gz", "application/x-tar": "tar",
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif", "image/tiff": "tif", "text/calendar": "ics",
};
const TYPE_WORDS: Record<string, string> = {
  doc: "Word", docx: "Word", odt: "Text document", rtf: "Text document", txt: "Text", md: "Text", xls: "Excel", xlsx: "Excel", ppt: "PowerPoint", pptx: "PowerPoint", pps: "PowerPoint", ppsx: "PowerPoint",
  pages: "Pages", numbers: "Numbers", key: "Keynote", jpg: "JPEG", jpeg: "JPEG", tif: "TIFF", webp: "WebP", epub: "E-book", mobi: "E-book", ics: "Calendar",
};

/** The last part of a file name, in small letters: "pdf". Empty when there is none that reads as one. */
export function extOf(name: string): string {
  return /[^./\\\s]\.([a-z0-9]{1,12})\s*$/i.exec(name)?.[1]?.toLowerCase() ?? "";
}
export const isProgram = (name: string): boolean => PROGRAMS.has(extOf(name));

/** What is wrong with a file, from what its site answered when it was asked about it. */
export type Trouble = "missing" | "page";
export interface PageFile {
  /** Its place in the list, which stays the same while the list is open. */
  id: number;
  url: string;
  /** The file's name as the address, the link or the server gives it. */
  name: string;
  /** What the page calls it: the link's words or the picture's description. Empty when the page says nothing of its own. */
  words: string;
  kind: FileKind;
  /** "PDF", "Word", "JPEG". */
  type: string;
  /** What the link asks the file to be called (`download="…"`). */
  asks?: string;
  bytes?: number;
  /** The size is the page's own words, so it may be rounded. */
  about?: boolean;
  /** A picture's size in pixels. */
  size?: { w: number; h: number };
  /** On the page's own site, which can be asked about its type and size. */
  own: boolean;
  /** The site answered for it: it is there, and it is a file. */
  checked?: boolean;
  trouble?: Trouble;
}
export interface PageFiles {
  url: string;
  files: PageFile[];
  /** Names of the programs and scripts the page links to. */
  programs: string[];
  /** Names of files whose kind cannot be told. */
  unknown: string[];
  /** Files left out because the page has more than are read at once. */
  more: number;
  /** Pictures that load only when the page is scrolled to them. */
  later: number;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const count = (v: unknown, max = 1e6): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(max, Math.round(v)) : 0);
const line = (v: unknown, max: number): string => cellText(typeof v === "string" ? v.slice(0, max * 4) : "").replace(/\s+/g, " ").slice(0, max).trim();
const decoded = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** A name that is safe to show and to ask for: no path, nothing invisible, no characters a folder will not take. */
export function tidyName(raw: string): string {
  const s = cleanName(raw.split(/[\\/]/).pop() ?? "").replace(/[<>:"|?*]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+|[. ]+$/g, "");
  if (s.length <= FILE_LIMITS.name) return s;
  const ext = extOf(s);
  return ext ? `${s.slice(0, FILE_LIMITS.name - ext.length - 1).trim()}.${ext}` : s.slice(0, FILE_LIMITS.name).trim();
}

/** The file name an address holds: its last part, or a value after the "?" that reads as a file name ("get?file=a.pdf"). */
export function nameInUrl(url: URL): string {
  const last = tidyName(decoded(url.pathname.split("/").filter(Boolean).pop() ?? ""));
  const ext = extOf(last);
  if (ext && !PAGES.has(ext) && (KIND_OF.has(ext) || PROGRAMS.has(ext))) return last;
  for (const [, v] of url.searchParams) {
    const inside = tidyName(v.split(/[?#]/)[0] ?? "");
    const e = extOf(inside);
    if (e && (KIND_OF.has(e) || PROGRAMS.has(e))) return inside;
  }
  return last;
}

const UNITS: Record<string, number> = { b: 0, k: 1, m: 2, g: 3 };
/** A size written on the page beside a link: "PDF, 1.2 MB", "(340 KB)", "1,5 Mo". */
export function sizeInWords(s: string): number | undefined {
  const m = /(?:^|[^\w.,])(\d{1,4}(?:[.,]\d{1,3})?)\s?(bytes|[KMG]i?B|[KMG]o)(?![\w])/i.exec(s);
  if (!m?.[1] || !m[2]) return undefined;
  const n = Number(m[1].replace(",", ".")) * 1000 ** (UNITS[m[2].charAt(0).toLowerCase()] ?? 0);
  return n > 0 ? Math.round(n) : undefined;
}

// Words that say what a press does and nothing about the file. The file's name is a better first line then.
const PLAIN_WORDS = /^(?:(?:click|tap|press|download|get|open|view|save|see|read|show|the|this|a|an|as|here|now|to|file|files|link|full|version|original|image|picture|photo|pdf|docx?|xlsx?|pptx?|csv|zip|mp3|mp4|jpe?g|png)\b[\s,.:;!()[\]\-–—→↓»>]*)+$/i;
export const saysNothing = (words: string): boolean => !words || PLAIN_WORDS.test(words.replace(/\(?\d[\d.,]*\s?(?:bytes|[KMG]i?B|[KMG]o)\)?/gi, " ").trim() || "file") || !/[\p{L}\p{N}]/u.test(words);

const typeWord = (ext: string): string => TYPE_WORDS[ext] ?? ext.toUpperCase();
const mimeOf = (v: unknown): string => (typeof v === "string" ? (v.split(";")[0] ?? "").trim().toLowerCase().slice(0, 100) : "");
const originOf = (u: string): string => { try { return new URL(u).origin; } catch { return ""; } };

/** Check the page script's answer and make the list. `null`: the page did not answer as it should. */
export function readFiles(raw: unknown): PageFiles | null {
  const r = rec(raw);
  if (!r || r.failed || typeof r.url !== "string" || !Array.isArray(r.links) || !Array.isArray(r.pictures)) return null;
  const page = originOf(r.url);
  const files: PageFile[] = [], at = new Map<string, PageFile>();
  const programs = new Set<string>(), unknown = new Set<string>();
  let more = count(r.more);

  const add = (address: unknown, f: { words: string; asks: string; mime: string; near: string; offered?: boolean; size?: { w: number; h: number }; bytes?: number; fallback?: string }) => {
    if (typeof address !== "string" || address.length > FILE_LIMITS.url || !isWebUrl(address)) return;
    let url: URL;
    try { url = new URL(address); } catch { return; }
    url.hash = "";
    // A name and a password written into an address are not carried along.
    if (url.username || url.password) return;
    const asks = tidyName(f.asks), inUrl = nameInUrl(url);
    // What the server sends decides the real name; until then, the first of these that says what kind of file it is.
    const known = (n: string) => { const e = extOf(n); return KIND_OF.has(e) || PROGRAMS.has(e) ? e : ""; };
    const ext = known(asks) || known(inUrl) || TYPES[f.mime] || f.fallback || "";
    const name = (known(asks) ? asks : known(inUrl) ? inUrl : asks || inUrl) || "File";
    // Either name can give a program away: "report.pdf" that asks to be called "report.exe", and the other way round.
    if (PROGRAMS.has(ext) || isProgram(asks) || (isProgram(inUrl) && !PAGES.has(extOf(inUrl)))) { if (programs.size < FILE_LIMITS.left) programs.add(isProgram(asks) ? asks : isProgram(inUrl) ? inUrl : name); return; }
    const kind = KIND_OF.get(ext);
    // "/people/ada.smith" is a page with a dot in its address; only a link that says it is a download is worth naming.
    if (!kind) { if (f.offered && name !== "File" && unknown.size < FILE_LIMITS.left) unknown.add(name); return; }
    const words = saysNothing(f.words) || f.words === name ? "" : f.words;
    const had = at.get(url.href);
    if (had) {
      if (!had.words && words) had.words = words;
      if (had.bytes === undefined && f.bytes) had.bytes = f.bytes;
      if (!had.size && f.size) had.size = f.size;
      return;
    }
    if (files.length >= FILE_LIMITS.files) { more++; return; }
    const said = f.bytes ?? sizeInWords(f.words) ?? sizeInWords(f.near);
    const file: PageFile = { id: files.length, url: url.href, name, words, kind, type: typeWord(ext), own: url.origin === page, ...(asks ? { asks } : {}), ...(said ? { bytes: said } : {}), ...(said && !f.bytes ? { about: true } : {}), ...(f.size ? { size: f.size } : {}) };
    files.push(file); at.set(url.href, file);
  };

  for (const l of r.links.slice(0, FILE_LIMITS.files * 2)) {
    if (!Array.isArray(l)) continue;
    add(l[0], { words: line(l[1], FILE_LIMITS.words), asks: line(l[2], FILE_LIMITS.name), mime: mimeOf(l[3]), near: line(l[4], 300), offered: l[5] === 1 });
  }
  for (const p of r.pictures.slice(0, FILE_LIMITS.files * 2)) {
    if (!Array.isArray(p)) continue;
    const w = count(p[2], 100_000), h = count(p[3], 100_000);
    if (Math.min(w, h) < PICTURE_MIN.side || w * h < PICTURE_MIN.area) continue;
    const bytes = count(p[4], 1e12);
    add(p[0], { words: line(p[1], FILE_LIMITS.words), asks: "", mime: "", near: "", size: { w, h }, fallback: "image", ...(bytes ? { bytes } : {}) });
  }
  // The groups' order is the list's order, so ticking and saving go from top to bottom.
  const order = new Map(FILE_KINDS.map((k, i) => [k.id, i]));
  files.sort((a, b) => (order.get(a.kind) ?? 0) - (order.get(b.kind) ?? 0) || a.id - b.id);
  return { url: r.url, files: files.map((f, id) => ({ ...f, id })), programs: [...programs], unknown: [...unknown], more, later: count(r.later) };
}
KIND_OF.set("image", "pictures");
TYPE_WORDS.image = "Picture";

/** What a site answered about one of its files. */
export interface FileFact { id: number; status: number; type: string; bytes?: number; name?: string }
export function readFacts(raw: unknown): { done: boolean; facts: FileFact[] } | null {
  const r = rec(raw);
  if (!r || !Array.isArray(r.rows)) return null;
  const facts = r.rows.slice(0, FILE_LIMITS.files).flatMap((x): FileFact[] => {
    if (!Array.isArray(x) || typeof x[0] !== "number" || !Number.isInteger(x[0])) return [];
    const bytes = /^\d{1,15}$/.test(String(x[3] ?? "")) ? Number(x[3]) : 0;
    const name = nameInDisposition(typeof x[4] === "string" ? x[4].slice(0, 1000) : "");
    return [{ id: x[0], status: count(x[1], 999), type: mimeOf(x[2]), ...(bytes ? { bytes } : {}), ...(name ? { name } : {}) }];
  });
  return { done: r.done === true, facts };
}

/** The name in a `Content-Disposition` header. */
export function nameInDisposition(s: string): string {
  const wide = /filename\*\s*=\s*(?:utf-8|iso-8859-1)'[^']*'([^;]+)/i.exec(s)?.[1];
  if (wide) return tidyName(decoded(wide.trim().replace(/^"|"$/g, "")));
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(s);
  return tidyName((plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2] ?? "").trim());
}

/** Put what the site answered on the list. A file that turns out to be a program leaves it, and is named with the others. */
export function withFacts(list: PageFiles, facts: readonly FileFact[]): PageFiles {
  if (!facts.length) return list;
  const by = new Map(facts.map((f) => [f.id, f]));
  const programs = [...list.programs];
  const files = list.files.flatMap((f): PageFile[] => {
    const a = by.get(f.id);
    if (!a) return [f];
    if (a.status === 404 || a.status === 410) return [{ ...f, trouble: "missing" }];
    if (a.status < 200 || a.status >= 300) return [f];
    const served = a.name || f.name;
    if (isProgram(served)) { if (!programs.includes(served)) programs.push(served); return []; }
    if (/^(?:text\/html|application\/xhtml\+xml)$/.test(a.type) && !a.name) return [{ ...f, trouble: "page" }];
    const { about: _rounded, ...rest } = f;
    return [{ ...(a.bytes ? { ...rest, bytes: a.bytes } : f), ...(a.name && KIND_OF.has(extOf(a.name)) ? { name: a.name } : {}), checked: true }];
  });
  return { ...list, files, programs };
}

/** Which files start ticked: every file that is not a picture, or the pictures where the page has nothing else. */
export function firstTicks(files: readonly PageFile[]): Set<number> {
  const good = files.filter((f) => !f.trouble);
  const main = good.filter((f) => f.kind !== "pictures");
  return new Set((main.length ? main : good).slice(0, FILE_LIMITS.save).map((f) => f.id));
}

/** Tick or untick a whole group. Ticking stops at the most that one press can save. */
export function tickGroup(ticks: ReadonlySet<number>, group: readonly PageFile[], on: boolean): Set<number> {
  const next = new Set(ticks);
  for (const f of group) {
    if (!on) next.delete(f.id);
    else if (next.size < FILE_LIMITS.save && !f.trouble) next.add(f.id);
  }
  return next;
}

/** "about 24 MB" for what is known, and whether some sizes are not. */
export function totalOf(files: readonly PageFile[]): { bytes: number; unknown: number; about: boolean } {
  let bytes = 0, unknown = 0, about = false;
  for (const f of files) { if (f.bytes) bytes += f.bytes; else unknown++; if (f.about) about = true; }
  return { bytes, unknown, about };
}
export function totalLine(files: readonly PageFile[], step: number = sizeStep()): string {
  const t = totalOf(files), size = fileSize(t.bytes, step);
  if (!size) return "";
  if (t.unknown) return `${size} or more`;
  return t.about ? `About ${size}` : size;
}

/** The line under a file: its name (where the page's words come first), its type and its size. */
export function fileLine(f: PageFile, step: number = sizeStep()): string {
  const size = fileSize(f.bytes, step);
  return [f.words ? f.name : "", f.type, f.size ? `${f.size.w} × ${f.size.h}` : "", size ? (f.about ? `about ${size}` : size) : ""].filter(Boolean).join(" · ");
}
export const TROUBLE_LINE: Record<Trouble, string> = {
  missing: "The site says this file isn't there",
  page: "The site answers with a page, not a file",
};

const some = (names: readonly string[]): string => names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
/** What was left out, and why, or "". */
export function leftOutLines(l: Pick<PageFiles, "programs" | "unknown" | "more" | "later">): string[] {
  const out: string[] = [];
  const n = l.programs.length, u = l.unknown.length;
  if (n) out.push(`${n === 1 ? "1 file that can run on your computer isn't listed" : `${n} files that can run on your computer aren't listed`}: ${some(l.programs)}. To get one, open its link on the page.`);
  if (u) out.push(`Mini can't tell what ${u === 1 ? "1 link gives, so it isn't listed" : `${u} links give, so they aren't listed`}: ${some(l.unknown)}.`);
  if (l.more) out.push(`The page has more than Mini lists at once. ${l.more} ${l.more === 1 ? "isn't" : "aren't"} shown.`);
  if (l.later) out.push(`${l.later === 1 ? "1 picture hasn't" : `${l.later} pictures haven't`} loaded yet. Scroll the page to the end, then read it again.`);
  return out;
}
