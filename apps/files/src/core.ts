import { pathSafety } from "./policy";

export const MAX_PREVIEW_BYTES = 1_000_000;
const MAX_TABLE_PREVIEW_ROWS = 250;
export const MAX_FILE_BYTES = 2_000_000;
export const MAX_CHECKPOINT_TOTAL = 20_000_000;
export const MAX_CHECKPOINTS = 100;
export const CHECKPOINT_PREFIX = "files:checkpoint:";
export const SNAPSHOT_PREFIX = "files:snapshot:";
export const RECENT_KEY = "files:recent";
export const BOOKMARK_KEY = "files:bookmarks";

/** Trash is a folder inside the workspace (the only place Files may write) plus one stored row per item (worker.ts). */
export const TRASH_DIR = ".mini-trash";
export const TRASH_PREFIX = "files:trash:";
export const SORT_KEY = "files:sort";
/** Edits that are not saved yet (draftKeep.ts). A path can be longer than a storage key, so the key is its hash and the value names the path. */
export const DRAFT_PREFIX = "files:draft:";
export const draftKey = (path: string): string => DRAFT_PREFIX + contentHash(path);
/** The host reads and writes at most 10 MB per file, so that is the most one copied file can hold. */
export const MAX_COPY_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_COPY_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_COPY_ITEMS = 2000;

/** One item in Trash: where it came from, so it can go back there. */
export type TrashItem = { id: string; name: string; from: string; kind: string; size: number; trashedAt: number; /** It is in the Trash folder and nothing says where it was: it goes back into the workspace folder. */ placeUnknown?: true; /** Where it goes back to, when the folder it was in was renamed or moved since. */ home?: string };

export type FileEntry = { path: string; name: string; kind: string; size: number; mtime: number | null; hidden: boolean; blocked: boolean; blockReason?: string };
export type Checkpoint = { id: string; path: string; hash: string; contentKey: string; size: number; createdAt: number; label: string };
export type Preview = { kind: "text" | "markdown" | "code" | "json" | "csv" | "html" | "image" | "pdf" | "binary" | "oversize"; /** For an agent reading the preview: where the content can be read. */ hint?: string; content?: string; outline?: string[]; rows?: string[][]; tree?: unknown; summary?: string; size: number; language?: string; /** The file's raw text when `content` is a rendering of it (JSON is pretty-printed, HTML is stripped). The editor works on this. Any other text file has it when `files.read.v1` was asked for `source`. */ source?: string; /** Text in an older form than UTF-8 (oldText.ts): it is shown, and not edited here. */ older?: true };

const imageExt = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"]);
const codeExt = new Set(["js", "jsx", "ts", "tsx", "rs", "py", "go", "c", "h", "cpp", "java", "css", "sh", "toml", "yaml", "yml"]);
const ext = (path: string) => {
  const name = path.split("/").at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};
export const isPdf = (path: string) => ext(path) === "pdf";
export const isImage = (path: string) => imageExt.has(ext(path));
const wordless = new Set(["heic", "tif", "tiff", "ico", "mp3", "m4a", "wav", "ogg", "flac", "aac", "mp4", "mov", "webm", "mkv", "avi", "zip", "gz", "tar", "7z", "rar", "dmg", "woff", "woff2", "ttf", "otf"]);
/** A search inside files has nothing to look for here. An SVG picture is text. */
export const holdsNoWords = (name: string) => ext(name) !== "svg" && (imageExt.has(ext(name)) || wordless.has(ext(name)));
/** It holds words, and Files' search cannot read them. */
export const wordsOutOfReach = (name: string) => ["pdf", "docx", "xlsx", "pptx", "doc", "xls", "ppt", "odt", "ods", "odp", "pages", "numbers", "epub"].includes(ext(name));

export function previewOf(path: string, text: string, size = new TextEncoder().encode(text).byteLength, max = MAX_PREVIEW_BYTES): Preview {
  const extension = ext(path);
  const safety = pathSafety(path);
  if (safety.blocked) return { kind: "binary", size, summary: safety.reason };
  if (imageExt.has(extension)) return { kind: "image", size, summary: `${extension.toUpperCase()} image · ${formatBytes(size)}` };
  // A PDF is not text: never decode it here (no 1 MB limit, no "binary" dead end). The Reader app reads it.
  if (extension === "pdf") return { kind: "pdf", size, summary: `PDF document · ${formatBytes(size)}`, hint: "Read it with the Reader app: reader.text.v1 or reader.outline.v1 with this path." };
  if (size > max) return { kind: "oversize", size, summary: tooLarge(size) };
  // The host rejects malformed UTF-8; a literal U+FFFD is valid text, not a decode failure.
  if (text.includes("\0")) return { kind: "binary", size, summary: `Binary file · ${formatBytes(size)}` };
  if (["csv", "tsv"].includes(extension)) {
    const rows = parseDelimited(text, separatorOf(path, text));
    const limited = rows.length > MAX_TABLE_PREVIEW_ROWS;
    return {
      kind: "csv", size, rows: rows.slice(0, MAX_TABLE_PREVIEW_ROWS),
      ...(limited ? { summary: `Showing the first ${MAX_TABLE_PREVIEW_ROWS} rows. More rows are in the file.` } : {}),
    };
  }
  if (["md", "markdown"].includes(extension)) return { kind: "markdown", size, content: text, outline: text.split(/\r?\n/).filter((line) => /^#{1,6}\s/.test(line)).map((line) => line.replace(/^#{1,6}\s*/, "")).slice(0, 80) };
  if (extension === "json" || extension === "jsonc") {
    try {
      // Programs on Windows put a mark nobody sees before the first letter, which JSON.parse takes for a mistake.
      const tree = JSON.parse(text.replace(/^\uFEFF/, ""));
      // A long id would be shown with other digits (12345678901234567891 as …68000): such a file is shown as it is written.
      if (!numbersLoseDigits(text)) return { kind: "json", size, tree, content: JSON.stringify(tree, null, 2), source: text };
      return { kind: "code", size, content: text, language: "JSON" };
    }
    catch { return { kind: "code", size, content: text, language: "JSON" }; }
  }
  if (["html", "htm"].includes(extension)) return { kind: "html", size, source: text, content: pageWords(text) };
  return { kind: codeExt.has(extension) ? "code" : "text", size, content: text, ...(codeExt.has(extension) ? { language: extension.toUpperCase() } : {}) };
}

const SIGNS: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", deg: "°", times: "×", szlig: "ß" };
const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circ: "\u0302", tilde: "\u0303", uml: "\u0308", ring: "\u030a", caron: "\u030c", cedil: "\u0327" };
/** The letter that `&name;` or `&#8217;` stands for, or the same text when it is none we know. */
function letterOf(all: string, name: string): string {
  if (name.startsWith("#")) {
    const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code >= 160 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) || code >= 32 && code < 127 ? String.fromCodePoint(code) : all;
  }
  const accented = /^([a-z])(grave|acute|circ|tilde|uml|ring|caron|cedil)$/i.exec(name);
  return SIGNS[name.toLowerCase()] ?? (accented ? `${accented[1]}${ACCENTS[accented[2].toLowerCase()]}`.normalize("NFC") : all);
}
/** The words a web page shows. What stands in a comment is not shown, such as the settings Word saves in one; a comment that never ends goes on to the end. */
const pageWords = (html: string): string => html
  .replace(/<!--[\s\S]*?(?:-->|$)|<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, letterOf).replace(/\s+/g, " ").trim();

/** Whether a whole number in this JSON has more digits than a JavaScript number keeps. Digits inside words don't count. */
function numbersLoseDigits(json: string): boolean {
  if (!/\d{16}/.test(json)) return false;
  for (const [token] of json.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g))
    if (/^-?\d{16,}$/.test(token) && BigInt(token) !== BigInt(Number(token))) return true;
  return false;
}

/** What stands between the cells: a tab in a .tsv, and in a .csv what its first line uses most. Excel writes ";" where a comma is for decimals. */
export function separatorOf(path: string, text: string): string {
  if (ext(path) === "tsv") return "\t";
  const count = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && c in count) count[c as keyof typeof count]++;
  }
  return count[";"] > count[","] && count[";"] >= count["\t"] ? ";" : count["\t"] > count[","] ? "\t" : ",";
}

/** Rows of cells. A quote opens a cell only at its start: in 5" pipe it is an inch. It stops one row past `maxRows`, so the caller can tell that there are more. */
export function parseDelimited(text: string, delimiter: string, maxRows = MAX_TABLE_PREVIEW_ROWS): string[][] {
  const rows: string[][] = [];
  const len = text.length;
  const delimCode = delimiter.charCodeAt(0);
  let row: string[] = [];
  let cell = "";
  let quoted = false, was = false; // `was`: a quote in this cell opens nothing any more
  let rowStart = 0;
  let segStart = 0;
  for (let i = 0; i < len && rows.length <= maxRows; i++) {
    const code = text.charCodeAt(i);
    if (code === 34 /* " */ && !quoted && (was || text.slice(segStart, i).trim())) was = true;
    else if (code === 34) {
      was = true;
      if (i > segStart) cell += text.slice(segStart, i);
      if (quoted && i + 1 < len && text.charCodeAt(i + 1) === 34) {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
      segStart = i + 1;
    } else if (!quoted && code === delimCode) {
      row.push(cell.length === 0 ? text.slice(segStart, i) : cell + text.slice(segStart, i));
      cell = ""; was = false;
      segStart = i + 1;
    } else if (!quoted && (code === 10 /* \n */ || code === 13 /* \r */)) {
      row.push(cell.length === 0 ? text.slice(segStart, i) : cell + text.slice(segStart, i));
      rows.push(row);
      row = [];
      cell = ""; was = false;
      if (code === 13 && i + 1 < len && text.charCodeAt(i + 1) === 10) i++;
      rowStart = i + 1;
      segStart = rowStart;
    }
  }
  // A final quoted empty cell still occupies a record even though its decoded text is empty.
  if (rowStart < len && rows.length <= maxRows) {
    row.push(cell.length === 0 ? text.slice(segStart, len) : cell + text.slice(segStart, len));
    rows.push(row);
  }
  return rows;
}

export type RestoreReview = { path: string; currentHash: string | null };

export function contentHash(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return `${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}

/** Bounded line diff for checkpoint review. It emits a unified-style, context-light patch. */
export function unifiedDiff(before: string, after: string, maxLines = 600): string {
  if (before.length + after.length > 200_000) return "Diff too large to display safely.";
  const a = before.split("\n", maxLines + 1), b = after.split("\n", maxLines + 1);
  if (a.length > maxLines || b.length > maxLines || a.length * b.length >= 360_000) return "Diff too large to display safely.";
  // Trim identical leading and trailing lines before running LCS DP so small edits in large files are O(N) instead of O(N^2).
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
  let aEnd = a.length;
  let bEnd = b.length;
  while (aEnd > prefix && bEnd > prefix && a[aEnd - 1] === b[bEnd - 1]) { aEnd--; bEnd--; }

  const out = ["--- checkpoint", "+++ current"];
  for (let k = 0; k < prefix; k++) {
    out.push(` ${a[k]}`);
    if (out.length > 1200) return `${out.slice(0, 1200).join("\n")}\n… diff truncated`;
  }

  const m = aEnd - prefix;
  const n = bEnd - prefix;
  if (m > 0 || n > 0) {
    const stride = n + 1;
    const table = new Uint16Array((m + 1) * stride);
    for (let i = m - 1; i >= 0; i--) {
      const ai = a[prefix + i];
      const rowOff = i * stride;
      const nextOff = (i + 1) * stride;
      for (let j = n - 1; j >= 0; j--) {
        if (ai === b[prefix + j]) {
          table[rowOff + j] = table[nextOff + j + 1]! + 1;
        } else {
          const down = table[nextOff + j]!;
          const right = table[rowOff + j + 1]!;
          table[rowOff + j] = Math.max(down, right);
        }
      }
    }
    let i = 0, j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && a[prefix + i] === b[prefix + j]) { out.push(` ${a[prefix + i]}`); i++; j++; }
      else if (j < n && (i === m || table[i * stride + j + 1]! >= table[(i + 1) * stride + j]!)) out.push(`+${b[prefix + j++]}`);
      else out.push(`-${a[prefix + i++]}`);
      if (out.length > 1200) return `${out.slice(0, 1200).join("\n")}\n… diff truncated`;
    }
  }

  for (let k = aEnd; k < a.length; k++) {
    out.push(` ${a[k]}`);
    if (out.length > 1200) return `${out.slice(0, 1200).join("\n")}\n… diff truncated`;
  }
  return out.join("\n");
}

// Step on what is shown: 1023.95 KB and up would round to "1024.0 KB", so it reads in MB.
/** A file over the preview's limit, in words: how large it is, not the limit. */
export const tooLarge = (size: number) => `At ${formatBytes(size)}, it is too large to show here.`;
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let n = bytes / 1024, unit = 0;
  while (n >= 1023.95 && unit < 3) { n /= 1024; unit++; }
  return `${n.toFixed(1)} ${["KB", "MB", "GB", "TB"][unit]}`;
}

const toneCodeExt = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "rs", "py", "go", "rb", "java", "kt", "swift", "c", "h", "cpp", "cs", "sh", "css", "scss", "html", "vue", "svelte", "sql"]);
const dataExt = new Set(["json", "jsonc", "csv", "tsv", "yaml", "yml", "toml", "xml", "ini", "env", "lock"]);
const docExt = new Set(["md", "mdx", "txt", "rtf", "pdf", "doc", "docx", "org", "rst"]);
/** The colour family a row's badge is tinted with: folders, code, data, documents, images, everything else. */
export type FileTone = "folder" | "code" | "data" | "doc" | "image" | "file";
export const fileTone = (entry: Pick<FileEntry, "kind" | "name">): FileTone => {
  if (entry.kind === "dir") return "folder";
  const e = ext(entry.name);
  return imageExt.has(e) ? "image" : toneCodeExt.has(e) ? "code" : dataExt.has(e) ? "data" : docExt.has(e) ? "doc" : "file";
};

const paperExt = new Set(["log", "odt", "pages", "xls", "xlsx", "ods", "numbers", "ppt", "pptx", "odp", "key", "epub"]);
const packExt = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"]);
const soundExt = new Set(["mp3", "m4a", "wav", "flac", "ogg", "oga", "aac", "opus"]);
const filmExt = new Set(["mp4", "mov", "webm", "mkv", "avi", "m4v"]);
/** The picture beside a name, so a list can be scanned by kind. The Editor's own list uses the same ones for code, writing and pictures. */
export const fileIcon = (entry: Pick<FileEntry, "kind" | "name">) => {
  const tone = fileTone(entry), e = ext(entry.name);
  return tone === "folder" ? "folder" : tone === "image" ? "image" : tone === "code" || (tone === "data" && e !== "csv" && e !== "tsv") ? "code"
    : tone === "doc" || tone === "data" || paperExt.has(e) ? "doc" : packExt.has(e) ? "box" : soundExt.has(e) ? "speaker" : filmExt.has(e) ? "play" : "file";
};

/** The outcome of `mini.intents.send` that matters here (the SDK's `IntentResult`, narrowed). */
export interface SendResult { ok: boolean; handler: string | null; status?: string }

type PdfHandoffOutcome = "opened" | "cancelled" | "pending" | "denied" | "unavailable" | "unconfirmed";

export function handledIntent(result: SendResult | null): PdfHandoffOutcome {
  if (result?.ok === true) return "opened";
  const status = result?.status;
  if (status === "cancelled" || status === "pending" || status === "denied") return status;
  return result?.ok === false && result.handler === null && status === "none" ? "unavailable" : "unconfirmed";
}

/**
 * Try the older `open.pdf` only when the shell confirms that nobody handles `open.file`. A failed or lost reply does not
 * tell us whether a dispatch already happened.
 */
export async function handOffPdf(send: (req: { intent: string; data: Record<string, unknown> }) => Promise<SendResult | null>, hostPath: string): Promise<PdfHandoffOutcome> {
  try {
    const first = handledIntent(await send({ intent: "open.file", data: { path: hostPath, mime: "application/pdf" } }));
    return first === "unavailable" ? handledIntent(await send({ intent: "open.pdf", data: { path: hostPath } })) : first;
  } catch { return "unconfirmed"; }
}

const bytesIn = (text: string): number => { let n = 0; for (const char of text) { const c = char.codePointAt(0) ?? 0; n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; } return n; };
/**
 * A name nothing in `taken` uses: the name itself when it is free, otherwise "name 2", "name 3" and so on, before a
 * file's extension. A number the name already ends in stays, unless the name without it is taken too (a copy of a copy). Names that differ only by case count as taken (the default macOS and Windows disks treat them as one).
 */
export function nextFreeName(name: string, taken: Iterable<string>, kind = "file"): string {
  // A Mac's disk takes the two ways to write an accent as one name.
  const fold = (text: string) => text.normalize("NFC").toLowerCase();
  const used = new Set<string>();
  for (const t of taken) used.add(fold(t));
  if (!used.has(fold(name))) return name;
  const dot = kind === "dir" ? -1 : name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : "";
  // "report 2" beside a taken "report" is a copy, so count on from it. "Budget 2024" with no "Budget" keeps its number.
  const counted = stem.replace(/ \d{1,6}$/, "");
  const base = counted && counted !== stem && used.has(fold(`${counted}${extension}`)) ? counted : stem;
  const baseLower = fold(base);
  const extLower = fold(extension);
  // Most disks give a name 255 bytes, a Mac's 255 letters: one that has more bytes already may keep them.
  const most = Math.max(255, bytesIn(name));
  let baseChars: string[] | null = null;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}${extension}`;
    if (base.length + suffix.length <= 255 && (name.length < 80 || bytesIn(base) + bytesIn(suffix) <= most)) {
      if (!used.has(`${baseLower} ${n}${extLower}`)) return `${base}${suffix}`;
    } else {
      if (!baseChars) baseChars = [...base];
      const room = Math.max(1, 255 - suffix.length), bytes = most - bytesIn(suffix);
      let next = "", size = 0;
      for (const char of baseChars) { size += bytesIn(char); if (next && (next.length + char.length > room || size > bytes)) break; next += char; }
      next += suffix;
      if (!used.has(fold(next))) return next;
    }
  }
}

export type SortBy = "name" | "date" | "size";
export const SORT_CHOICES: readonly SortBy[] = ["name", "date", "size"];
export const isSortBy = (value: unknown): value is SortBy => SORT_CHOICES.includes(value as SortBy);
/** What the list is ordered by, and whether the other way round: Z to A, the oldest or the smallest first. */
export interface Order { by: SortBy; back: boolean }
const BACK = ":back";
/** An order as it is kept, "date" or "date:back"; anything else is by name. */
export const readOrder = (saved: unknown): Order => {
  const by = typeof saved === "string" && saved.endsWith(BACK) ? saved.slice(0, -BACK.length) : saved;
  return isSortBy(by) ? { by, back: by !== saved } : { by: "name", back: false };
};
export const keptOrder = ({ by, back }: Order): string => (back ? `${by}${BACK}` : by);
const ORDER_WORDS: Record<SortBy, readonly [string, string]> = { name: ["A to Z", "Z to A"], date: ["Newest first", "Oldest first"], size: ["Largest first", "Smallest first"] };
export const orderWords = ({ by, back }: Order): string => ORDER_WORDS[by][back ? 1 : 0];

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Folders first, always. Then A to Z, newest first, or largest first (folders have no size, so they go by name); ties go by name. `back` turns it round, the folders still first. Returns a new list. */
export function sortEntries<T extends Pick<FileEntry, "name" | "kind" | "size" | "mtime">>(entries: readonly T[], by: SortBy, back = false): T[] {
  const way = back ? -1 : 1;
  const name = (a: T, b: T) => byName.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [...entries].sort((a, b) => {
    const folders = Number(b.kind === "dir") - Number(a.kind === "dir");
    if (folders) return folders;
    if (by === "date") { const [x, y] = [a.mtime ?? -Infinity, b.mtime ?? -Infinity]; return x === y ? name(a, b) : y > x ? way : -way; }
    if (by === "size" && a.kind !== "dir") return (b.size - a.size) * way || name(a, b);
    return name(a, b) * (by === "name" ? way : 1);
  });
}

/** A folder as the host lists it: folders first and by name already, but letter by letter, which puts "photo 10" before "photo 2". */
export const sortListing = <T extends Pick<FileEntry, "name" | "kind" | "size" | "mtime">>(rows: T[], by: SortBy, back = false): T[] =>
  by === "name" && !back && !rows.some((row) => /\d/.test(row.name)) ? rows : sortEntries(rows, by, back);

/** Sooner for a name that begins with `words`, then one with a word that does, then one that only has them inside, then the words in a file. */
function nearness(row: { path: string; snippet?: string }, words: string): number {
  if (row.snippet !== undefined) return 3;
  const name = (row.path.split("/").at(-1) ?? "").normalize("NFC").toLowerCase(), at = name.indexOf(words);
  if (at <= 0) return at ? 2 : 0;
  for (let i = at; i > 0; i = name.indexOf(words, i + 1)) if (!/[\p{L}\p{N}]/u.test(name[i - 1] ?? "")) return 1;
  return 2;
}
/** What a search for `words` found, in the order of the list: the names nearest to it first and words in files last, or the newest or largest first. */
export function sortFound<T extends { path: string; kind: string; size: number; mtime?: number; snippet?: string }>(rows: readonly T[], by: SortBy, back = false, words = ""): T[] {
  if (by === "name") {
    const wanted = words.trim().normalize("NFC").toLowerCase();
    return rows.map((row) => ({ row, near: nearness(row, wanted) })).sort((a, b) => a.near - b.near).map(({ row }) => row);
  }
  return sortEntries(rows.map((row) => ({ row, name: row.path.split("/").at(-1) ?? row.path, kind: row.kind, size: row.size, mtime: row.mtime ?? null })), by, back).map(({ row }) => row);
}
/** The line under a search that looked at some files by name only. Nothing when it looked inside all of them. */
export const nameOnlyWords = (files: number | undefined): string => !files ? "" : files === 1 ? "1 PDF, Office or large file was searched by name only." : `${files} PDF, Office or large files were searched by name only.`;

/** Making a date formatter is slow, and a list asks for one on every row each time it is drawn. One is kept for a minute, so another
 *  time zone or language still shows. */
const dayFormats = new Map<boolean, { made: number; format: Intl.DateTimeFormat }>();
function dayWords(date: Date, withYear: boolean): string {
  const at = Date.now(), had = dayFormats.get(withYear);
  if (had && at >= had.made && at - had.made < 60_000) return had.format.format(date);
  const format = new Intl.DateTimeFormat(undefined, { ...(withYear ? { year: "numeric" } : {}), month: "short", day: "numeric" });
  dayFormats.set(withYear, { made: at, format });
  return format.format(date);
}

/** "just now", "5 minutes ago", "2 hours ago", "yesterday", "3 days ago", then a short date. Empty when the time is unknown. */
export function relativeTime(at: number | null | undefined, now = Date.now()): string {
  if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) return "";
  // From the future, by a camera or a computer whose clock is wrong: its date, not "just now" for years. Two clocks may be a little apart.
  if (at > now + 300_000) return dayWords(new Date(at), true);
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, "hour");
  // By the calendar: Monday evening is not "yesterday" on Wednesday, though it is less than two days ago.
  const date = new Date(at), day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((day(new Date(now)) - day(date)) / 86_400_000);
  if (days < 1) return plural(hours, "hour"); // the day the clocks go back has 25
  if (days === 1) return "yesterday";
  if (days < 7) return plural(days, "day");
  return dayWords(date, new Date(now).getFullYear() !== date.getFullYear());
}

const many = (n: number): string => n.toLocaleString("en-US");
/** A quiet line under the list: how many folders and files it shows and how much the files hold, like "2 folders · 5 files · 1.2 MB". */
export function folderSummary(rows: readonly { kind: string; size: number }[]): string {
  let folders = 0, files = 0, bytes = 0;
  for (const row of rows) {
    if (row.kind === "dir") folders++;
    else { files++; bytes += Number.isFinite(row.size) && row.size > 0 ? row.size : 0; }
  }
  const parts: string[] = [];
  if (folders) parts.push(`${many(folders)} ${folders === 1 ? "folder" : "folders"}`);
  if (files) parts.push(`${many(files)} ${files === 1 ? "file" : "files"}`, formatBytes(bytes));
  return parts.join(" · ");
}

/** The same quiet line during a search: how many matches the list shows, like "3 matches". */
export function matchSummary(count: number): string {
  return count > 0 ? `${many(count)} ${count === 1 ? "match" : "matches"}` : "";
}

/** `relativeTime` where a row has little room: "2 min ago" and "3 h ago", the words the kit's own lists use, so the name keeps more of its letters. */
export const rowTime = (at: number | null | undefined, now = Date.now()): string => relativeTime(at, now).replace(/ minutes? ago$/, " min ago").replace(/ hours? ago$/, " h ago");
