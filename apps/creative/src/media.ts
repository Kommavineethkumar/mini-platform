// Pictures, links and files on the board (Labs; stream 34). Paste or drop a picture, a link or a file on a session's
// board and it becomes a card with a preview that everyone in the session sees, live, like any other card.
//
// What is Mini's own, past a plain "attach a file":
// - A picture is drawn again on this device as a small copy before it is shared. The copy carries only pixels: where a
//   photo was taken and the camera's details never leave the device. It also keeps a session's room small enough to hold
//   many pictures (a room entry stops at 32 KB, a room at 4 MB).
// - A link is never visited to make its card. Its words come from what was copied (a browser puts a link's own words on
//   the clipboard beside its address), and its look comes from its address: a stamp of the site's first letter in a
//   colour that is the same for that site on every board.
// - A file stays on the device it was dropped from. The card shares its name, its kind, its size and, for a text file,
//   its first few lines: enough for the group to talk about it.
// - A picture that lands develops like an instant photo, from its own colour to sharp (media.css; reduced motion: it simply
//   appears).
//
// Everything in this file but `shrinkPicture` and `peekText` is pure, so the tests check it without a browser.

/** Creative's own Labs switch, in its manifest (default off). Only making these cards needs it; showing them does not. */
export const MEDIA_SETTING = "labsMediaCards";
export function mediaLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[MEDIA_SETTING] === true;
}

export interface PictureMedia {
  k: "picture";
  /** The small copy, as a `data:` image (WebP, else JPEG): never an address that would have to be fetched. */
  src: string;
  w: number; h: number;
  /** The picture's own average colour (`#rrggbb`), shown while it develops and behind it while it draws. */
  tone?: string;
}
export interface LinkMedia {
  k: "link";
  /** The address, http or https, with no user name or password in it. */
  url: string;
  /** The site, as the address names it (an international name is kept in its `xn--` form, so it cannot pass for another). */
  host: string;
  /** The link's own words, from what was copied. Never fetched. */
  title?: string;
}
export interface FileMedia {
  k: "file";
  name: string;
  /** Its kind as the system named it (`application/pdf`), or "" when it did not say. */
  type: string;
  size: number;
  /** The first lines of a text file, for everyone to read. */
  peek?: string;
}
export type CardMedia = PictureMedia | LinkMedia | FileMedia;

export const MEDIA_LIMITS = {
  /** The longest small copy a card keeps, in characters of its `data:` address: well inside a room entry's 32 KB. */
  src: 24_000,
  /** The longest side of a small copy, in pixels. */
  side: 720,
  url: 2048, title: 200, host: 253, name: 200, type: 100, peek: 400,
  /** A picture bigger than this is not opened to draw its copy: it becomes a file card. */
  pictureBytes: 40 * 1024 * 1024,
  /** A text file read for its first lines is read no further than this. */
  peekBytes: 8 * 1024,
} as const;

// ---------------------------------------------------------------- reading a card's media strictly

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const exactKeys = (x: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) => {
  const keys = Object.keys(x);
  return required.every((k) => k in x) && keys.every((k) => required.includes(k) || optional.includes(k));
};
/** Control characters and the marks that turn text around, which a card's words never carry. Tab, new line and return are
 * not among them here: each caller decides about those. */
const hidden = (c: number): boolean => c < 0x09 || c === 0x0b || c === 0x0c || (c > 0x0d && c < 0x20) || c === 0x7f ||
  (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
const CONTROL = { test: (s: string): boolean => { for (let i = 0; i < s.length; i++) if (hidden(s.charCodeAt(i))) return true; return false; } };
/** `s` with each hidden character (and, when `lines` is false, each tab, new line and return too) put in by `by`. */
const scrub = (s: string, by: string, lines: boolean): string => {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += hidden(c) || (!lines && c < 0x20) || (lines && c === 0xfffd) ? by : s[i];
  }
  return out;
};
const lineText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max && !/[\n\r]/.test(x) && !CONTROL.test(x);
const SRC = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/;
const TONE = /^#[0-9a-f]{6}$/;
const TYPE = /^(?:[a-z0-9][a-z0-9!#$&^_.+-]{0,40}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,57})?$/;
const side = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) && x >= 1 && x <= MEDIA_LIMITS.side;

/** A link's address, read strictly: http or https, a host, no user name or password, no white space. Null otherwise. */
export function linkAddress(text: unknown): URL | null {
  if (typeof text !== "string" || text.length > MEDIA_LIMITS.url || /\s/.test(text) || CONTROL.test(text)) return null;
  if (!/^https?:\/\//i.test(text)) return null;
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.hostname === "" || u.username !== "" || u.password !== "") return null;
  return u;
}

/** Whether `m` is media a card may carry: its own keys only, each checked. A card with anything else is refused. */
export function isCardMedia(m: unknown): m is CardMedia {
  if (!isRecord(m)) return false;
  if (m.k === "picture") {
    if (!exactKeys(m, ["k", "src", "w", "h"], ["tone"])) return false;
    return typeof m.src === "string" && m.src.length <= MEDIA_LIMITS.src && SRC.test(m.src) && side(m.w) && side(m.h) &&
      (m.tone === undefined || (typeof m.tone === "string" && TONE.test(m.tone)));
  }
  if (m.k === "link") {
    if (!exactKeys(m, ["k", "url", "host"], ["title"])) return false;
    const u = linkAddress(m.url);
    return u !== null && m.host === u.hostname && (m.title === undefined || lineText(m.title, MEDIA_LIMITS.title));
  }
  if (m.k === "file") {
    if (!exactKeys(m, ["k", "name", "type", "size"], ["peek"])) return false;
    return lineText(m.name, MEDIA_LIMITS.name) && typeof m.type === "string" && TYPE.test(m.type) &&
      typeof m.size === "number" && Number.isSafeInteger(m.size) && m.size >= 0 &&
      (m.peek === undefined || (typeof m.peek === "string" && m.peek.trim() !== "" && m.peek.length <= MEDIA_LIMITS.peek && !CONTROL.test(m.peek)));
  }
  return false;
}

// ---------------------------------------------------------------- what a paste or a drop brings

/** One thing a paste or a drop brought, before it is made into a card. */
export type Incoming = { kind: "picture"; file: File } | { kind: "file"; file: File } | { kind: "link"; url: string; title?: string };

/** The kinds of picture drawn again as a small copy. Anything else (SVG, HEIC this browser cannot open) is a file card. */
const PICTURE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif"]);
export const isPictureFile = (f: { type: string; size: number }): boolean => PICTURE_TYPES.has(f.type) && f.size <= MEDIA_LIMITS.pictureBytes;

/** At most this many things from one paste or drop become cards; the rest are left, and the person is told. */
export const MAX_AT_ONCE = 8;

/** The link a piece of copied text is, when the whole of it is one address. */
export function linkOfText(text: string): string | null {
  const t = text.trim();
  return linkAddress(t) ? t : null;
}

/** A Firefox-style `text/x-moz-url`: the address, a new line, the link's words. */
export function mozLink(text: string): { url: string; title?: string } | null {
  const [url = "", title = ""] = text.split(/\r?\n/);
  if (!linkAddress(url.trim())) return null;
  const words = cleanWords(title);
  return words && words !== url.trim() ? { url: url.trim(), title: words } : { url: url.trim() };
}

/** A link's words as copied, on one line and within the limit; null when nothing readable is left. */
export function cleanWords(text: string): string | null {
  const t = scrub(text, " ", false).replace(/\s+/g, " ").trim();
  if (t === "") return null;
  return t.length > MEDIA_LIMITS.title ? `${t.slice(0, MEDIA_LIMITS.title - 1).trimEnd()}…` : t;
}

/**
 * The words of the one link in copied HTML, when the HTML is that link (a browser copies a link as `<a href>words</a>`).
 * The HTML is only parsed, never shown, and nothing in it is loaded.
 */
export function linkOfHtml(html: string, parse: (html: string) => Document = (h) => new DOMParser().parseFromString(h, "text/html")): { url: string; title?: string } | null {
  if (html.length > 64 * 1024) return null;
  let doc: Document;
  try { doc = parse(html); } catch { return null; }
  const links = doc.querySelectorAll("a[href]");
  if (links.length !== 1) return null;
  const a = links[0] as HTMLAnchorElement;
  const url = a.getAttribute("href")?.trim() ?? "";
  if (!linkAddress(url)) return null;
  // The HTML must be only this link (and white space), or it is a passage of text that happens to hold one.
  const rest = (doc.body?.textContent ?? "").replace(a.textContent ?? "", "").trim();
  if (rest !== "") return null;
  const words = cleanWords(a.textContent ?? "");
  return words && words !== url ? { url, title: words } : { url };
}

/** What a transfer looks like to this file: the parts of a DataTransfer that it reads. */
export interface TransferLike {
  files?: ArrayLike<File> | null;
  types?: readonly string[] | ArrayLike<string> | null;
  getData(type: string): string;
}

/**
 * What a paste or a drop brought: its files (pictures first among them as they came), else one link. Plain text that is
 * not a link brings nothing, so an ordinary paste is left alone. At most MAX_AT_ONCE things.
 */
export function readTransfer(dt: TransferLike, parse?: (html: string) => Document): Incoming[] {
  const files = dt.files ? Array.from(dt.files) : [];
  if (files.length > 0) {
    return files.slice(0, MAX_AT_ONCE).map((file): Incoming => (isPictureFile(file) ? { kind: "picture", file } : { kind: "file", file }));
  }
  const types = dt.types ? Array.from(dt.types) : [];
  const get = (t: string) => { try { return types.includes(t) ? dt.getData(t) : ""; } catch { return ""; } };
  const moz = get("text/x-moz-url");
  if (moz) { const l = mozLink(moz); if (l) return [{ kind: "link", ...l }]; }
  const plain = get("text/plain");
  const uriList = get("text/uri-list").split(/\r?\n/).filter((l) => l.trim() !== "" && !l.startsWith("#"));
  const url = linkOfText(plain) ?? (uriList.length === 1 ? linkOfText(uriList[0] ?? "") : null);
  if (!url) return [];
  const html = get("text/html");
  const fromHtml = html ? linkOfHtml(html, parse) : null;
  return [fromHtml && fromHtml.url === url ? { kind: "link", ...fromHtml } : { kind: "link", url }];
}

/** Whether a drag carries files from outside the page (a card dragged between lanes carries none). */
export function carriesFiles(dt: { types?: readonly string[] | ArrayLike<string> | null } | null | undefined): boolean {
  return !!dt?.types && Array.from(dt.types).includes("Files");
}

// ---------------------------------------------------------------- the words and look of each card

/** A file's name without its kind at the end ("Roadmap.pdf" → "Roadmap"). */
export function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Names a pasted screenshot or photo gets from the system, which say nothing to the group. */
const PLAIN_NAMES = /^(?:image|img|photo|picture|screenshot|screen shot|pasted|clipboard|untitled|unknown|blob|dsc|dcim|pxl|mvimg)(?:[\s_\-.:]*(?:\d+|at|am|pm|copy|\(\d+\)))*\s*$/i;

/** The words a new card starts with: the person can write over them, as on any card. */
export function cardWords(m: Incoming): string {
  if (m.kind === "link") {
    if (m.title) return m.title;
    const u = linkAddress(m.url);
    return u ? linkLine(u) : m.url;
  }
  const name = stem(cleanWords(m.file.name) ?? "").slice(0, MEDIA_LIMITS.name);
  if (m.kind === "picture") return name === "" || PLAIN_NAMES.test(name) ? "A picture" : name;
  return cleanWords(m.file.name)?.slice(0, MEDIA_LIMITS.name) ?? "A file";
}

/** A site's name to show: its host without a leading `www.`. */
export function siteOf(host: string): string {
  return host.replace(/^www\./i, "");
}

/** A link in one short line: its site and the last readable part of its path ("github.com › pull 474"). */
export function linkLine(u: URL): string {
  const parts = linkTrail(u);
  return parts.length ? `${siteOf(u.hostname)} › ${parts.join(" › ")}` : siteOf(u.hostname);
}

/** The readable parts of a link's path, at most three, the last ones: words, not ids. */
export function linkTrail(u: URL): string[] {
  const out: string[] = [];
  for (const raw of u.pathname.split("/")) {
    if (raw === "") continue;
    let p: string;
    try { p = decodeURIComponent(raw); } catch { p = raw; }
    p = p.replace(/\.(?:html?|php|aspx?)$/i, "").replace(/[-_+]+/g, " ").trim();
    // Long runs of letters and digits are ids, not words.
    if (p === "" || (/^[A-Za-z0-9]{16,}$/.test(p) && /\d/.test(p) && /[A-Za-z]/.test(p))) continue;
    out.push(p.length > 40 ? `${p.slice(0, 39)}…` : p);
  }
  return out.slice(-3);
}

/** The media a link card carries. */
export function linkMedia(url: string, title?: string): LinkMedia | null {
  const u = linkAddress(url);
  if (!u) return null;
  const words = title ? cleanWords(title) : null;
  return { k: "link", url, host: u.hostname, ...(words ? { title: words } : {}) };
}

/** A site's stamp: its first letter, and a hue that is the same for that site on every board and every device. */
export function siteStamp(host: string): { letter: string; hue: number } {
  const site = siteOf(host);
  const letter = (site.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase();
  let h = 2166136261;
  for (let i = 0; i < site.length; i++) { h ^= site.charCodeAt(i); h = Math.imul(h, 16777619); }
  return { letter, hue: (h >>> 0) % 360 };
}

/** A size in words a person reads ("2.4 MB"). */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1024, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ${units[i]}`;
}

/** A file's kind in a word or two ("PDF", "Spreadsheet"), from its type or, failing that, its name. */
export function kindText(type: string, name: string): string {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  if (type === "application/pdf" || ext === "pdf") return "PDF";
  if (/spreadsheet|excel|csv/.test(type) || ["xlsx", "xls", "csv", "numbers", "ods"].includes(ext)) return "Spreadsheet";
  if (/presentation|powerpoint/.test(type) || ["pptx", "ppt", "key", "odp"].includes(ext)) return "Slides";
  if (/wordprocessing|msword|opendocument\.text/.test(type) || ["docx", "doc", "pages", "odt", "rtf"].includes(ext)) return "Document";
  if (type.startsWith("image/")) return "Picture";
  if (type.startsWith("video/")) return "Video";
  if (type.startsWith("audio/")) return "Sound";
  if (/zip|compressed|tar|gzip/.test(type) || ["zip", "gz", "tgz", "rar", "7z"].includes(ext)) return "Archive";
  if (["md", "markdown"].includes(ext)) return "Markdown";
  if (type.startsWith("text/") || ["txt", "json", "log", "yaml", "yml", "toml"].includes(ext)) return "Text";
  return ext ? ext.toUpperCase().slice(0, 8) : "File";
}

/** Whether a file is text whose first lines are worth showing. */
export function peekable(type: string, name: string, size: number): boolean {
  if (size === 0) return false;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return type.startsWith("text/") || type === "application/json" || ["md", "markdown", "txt", "csv", "json", "log", "yaml", "yml", "toml"].includes(ext);
}

/** The first few lines of a text, tidied for a card: at most five lines and MEDIA_LIMITS.peek characters. */
export function peekOf(text: string): string | null {
  const lines = scrub(text.replace(/\r\n?/g, "\n"), "", true).replace(/\t/g, "  ")
    .split("\n").map((l) => l.replace(/\s+$/, "")).filter((l, i, all) => l !== "" || (i > 0 && all[i - 1] !== ""));
  const kept = lines.slice(0, 5).join("\n").trim();
  if (kept === "") return null;
  return kept.length > MEDIA_LIMITS.peek ? `${kept.slice(0, MEDIA_LIMITS.peek - 1).trimEnd()}…` : kept;
}

/** The media a file card carries: name, kind and size, and a peek when one was read. */
export function fileMedia(file: { name: string; type: string; size: number }, peek?: string | null): FileMedia {
  const name = (cleanWords(file.name) ?? "A file").slice(0, MEDIA_LIMITS.name);
  const type = TYPE.test(file.type.toLowerCase()) ? file.type.toLowerCase() : "";
  return { k: "file", name, type, size: Math.max(0, Math.floor(file.size)), ...(peek ? { peek } : {}) };
}

/** What a card with media says to a screen reader, before its words. */
export function mediaLabel(m: CardMedia): string {
  if (m.k === "picture") return "Picture";
  if (m.k === "link") return `Link to ${siteOf(m.host)}`;
  return `${kindText(m.type, m.name)}, ${sizeText(m.size)}`;
}

/** The one-time line that says what sharing each kind does, the first time a person shares one. */
export const SHARED_NOTE: Record<CardMedia["k"], string> = {
  picture: "Everyone in the session sees a small copy of the picture. Where it was taken and the camera's details are left out.",
  link: "Everyone in the session sees the link. Mini did not visit it to make the card.",
  file: "Everyone in the session sees the file's name and, for a text file, its first lines. The file itself stays on this device.",
};

// ---------------------------------------------------------------- the parts that need a browser

/** The step sizes and qualities tried, largest first, until the copy fits. */
const STEPS: readonly (readonly [number, number])[] = [[720, 0.8], [640, 0.72], [520, 0.66], [420, 0.6], [340, 0.55], [260, 0.5], [200, 0.45]];

/** A picture's size scaled so its longest side is at most `max`. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** `#rrggbb` from red, green and blue. */
export const toneOf = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/**
 * The small copy of a picture, drawn on this device: it carries pixels only, so where a photo was taken and the camera's
 * details are left behind. Null when the browser cannot open the picture or no copy fits; the caller makes a file card.
 */
export async function shrinkPicture(file: Blob): Promise<PictureMedia | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return null; }
  try {
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d");
    if (!g) return null;
    // Its own colour: the whole picture drawn into one pixel.
    canvas.width = 1; canvas.height = 1;
    g.drawImage(bmp, 0, 0, 1, 1);
    let tone: string | undefined;
    try { const [r = 0, gr = 0, b = 0] = g.getImageData(0, 0, 1, 1).data; tone = toneOf(r, gr, b); } catch { tone = undefined; }
    for (const [max, quality] of STEPS) {
      const size = fitWithin(bmp.width, bmp.height, max);
      canvas.width = size.w; canvas.height = size.h;
      g.fillStyle = "white";
      g.fillRect(0, 0, size.w, size.h);
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, size.w, size.h);
      for (const type of ["image/webp", "image/jpeg"]) {
        const src = canvas.toDataURL(type, quality);
        if (!src.startsWith(`data:${type}`)) continue;
        if (src.length <= MEDIA_LIMITS.src) return { k: "picture", src, w: size.w, h: size.h, ...(tone ? { tone } : {}) };
        break;
      }
    }
    return null;
  } finally {
    bmp.close();
  }
}

/** The first lines of a text file, read only as far as MEDIA_LIMITS.peekBytes. */
export async function peekText(file: Blob & { name: string; type: string }): Promise<string | null> {
  if (!peekable(file.type, file.name, file.size)) return null;
  try { return peekOf(await file.slice(0, MEDIA_LIMITS.peekBytes).text()); } catch { return null; }
}

/** Turn what came in into a card's words and media. A picture that cannot be drawn again becomes a file card. */
export async function mediaOf(m: Incoming): Promise<{ text: string; media: CardMedia } | null> {
  if (m.kind === "link") {
    const media = linkMedia(m.url, m.title);
    return media ? { text: cardWords(m).slice(0, 500), media } : null;
  }
  if (m.kind === "picture") {
    const media = await shrinkPicture(m.file);
    if (media) return { text: cardWords(m), media };
  }
  return { text: cardWords({ kind: "file", file: m.file }), media: fileMedia(m.file, await peekText(m.file)) };
}
