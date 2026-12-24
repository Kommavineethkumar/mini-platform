// Reading a folder for an agent (`files.folder.read.v1`): which files are read, how long a part is, and what is said about the files that
// were not read or only in part. Pure: the reading itself is in read.ts.
import { FILE_ERRORS, type FileWords } from "@mini/filetext";
import { OFFICE_ERRORS } from "@mini/filetext/office";
import { PDF_ERRORS } from "@mini/filetext/pdf";

/** What an agent reads at once: a part stays under what the Agent shows of one answer (22,000 characters), marks and all. */
export const PART = 16_000;
/** Characters read of one file, so that one long book does not take the place of the rest. Asked for by name, a file gives more. */
export const EACH = 60_000, EACH_NAMED = 200_000, NAMED = 3;
export const LIMITS = { files: 1000, named: 200, depth: 10, walkMs: 6000, /** No new file is started after this, and none may take longer than `fileMs`: the host waits 30 seconds. */ partMs: 9000, fileMs: 12_000 };

export interface Entry { path: string; size: number; mtime: number }
/** Files with one reason. The names stay whole, so that the reason can be told for each. */
export interface Reason { why: string; files: string[] }

const EXT = /\.([^./]+)$/;
export const endingOf = (path: string): string => EXT.exec(path)?.[1]?.toLowerCase() ?? "";
const set = (words: string) => new Set(words.split(" "));
const PICTURES = set("png jpg jpeg gif webp heic heif tif tiff bmp ico svg avif"), OLD = set("doc xls ppt docm xlsm pptm xlsb rtf odt ods odp pages numbers key epub mobi msg");
const OTHER = set("psd ai sketch fig mp3 m4a wav flac ogg aac mp4 mov avi mkv webm zip gz tgz bz2 xz 7z rar tar dmg iso exe msi dll so dylib app bin dat db sqlite woff woff2 ttf otf eot class jar wasm o a pyc lock map parquet");
/** Written by a program for a program. */
const MADE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$|\.min\.(js|css)$/i;
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(["node_modules", "bower_components", "target", "dist", "__pycache__", "venv", "site-packages"]);

export const WHY = {
  // What is in a table is told only when the person asks it, by Tables itself (apps/tables/src/agentAnswers.ts): "Yes, when I ask".
  table: "a table; the person can ask about it by its name",
  picture: "a picture, so there is no text to read",
  old: "a kind of document Mini can't read here; a copy saved as PDF, .docx or .pptx works",
  other: "not a document",
  closed: "Mini keeps files with passwords and keys closed",
  link: "a link, which is not followed",
  folder: "a folder that could not be looked into",
  gone: "no longer there",
  failed: "it could not be opened",
  slow: "it takes too long to read",
} as const;

const TABLES = set("csv tsv xlsx");
/** Why a file is not opened at all, going by its name; nothing for one that is read. */
export function notOpened(path: string): string | undefined {
  const ending = endingOf(path);
  return TABLES.has(ending) ? WHY.table : PICTURES.has(ending) ? WHY.picture : OLD.has(ending) ? WHY.old : OTHER.has(ending) || MADE.test(path) ? WHY.other : undefined;
}

const SAID: Record<string, string> = {
  [PDF_ERRORS.none]: "a scan: its pages are pictures, with no text to read", [PDF_ERRORS.password]: "locked with a password", [PDF_ERRORS.damaged]: "damaged", [PDF_ERRORS.tooBig]: "too large to read here (over 24 MB)",
  [PDF_ERRORS.slow]: WHY.slow, [PDF_ERRORS.window]: WHY.failed, [PDF_ERRORS.empty]: "empty",
  [OFFICE_ERRORS.tooBig]: "too large to read here (over 15 MB)", [OFFICE_ERRORS.macro]: "it can run macros, so Mini won't open it", [OFFICE_ERRORS.old]: "an older Office file, or one locked with a password",
  [OFFICE_ERRORS.password]: "locked with a password", [OFFICE_ERRORS.tooMany]: "too large to read here", [OFFICE_ERRORS.unpackedBig]: "too large to read here", [OFFICE_ERRORS.damaged]: "damaged", [OFFICE_ERRORS.none]: "there is no text in it",
  [FILE_ERRORS.kind]: WHY.other, [FILE_ERRORS.blank]: "there is no text in it",
};
/** Why reading failed, to stand after a file's name. */
export const failedWords = (e: unknown): string => SAID[e instanceof Error ? e.message : ""] ?? WHY.failed;

const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** What of a file is missing from its text, or nothing when all of it is there. */
export function missingOf(words: FileWords, most: number): string | undefined {
  const out: string[] = [];
  if (words.cut) out.push(words.kind === "pdf" && words.pages && words.upTo ? `only pages 1 to ${words.upTo} of ${words.pages} were read` : `only its first ${most.toLocaleString("en-US")} characters were read`);
  if (words.kind === "pdf") {
    const blank = [...words.text.matchAll(/^\[Page (\d+): no text here, it is blank or a scan\]$/gm)].map((m) => m[1]);
    if (blank.length) out.push(blank.length === 1 ? `page ${blank[0]} has no text, it is blank or a scan` : `${count(blank.length, "page")} have no text, they are blank or scans (${blank.slice(0, 12).join(", ")}${blank.length > 12 ? ", …" : ""})`);
  }
  return out.length ? out.join("; ") : undefined;
}

/** Files under the same reason stand together, in the order the reasons came up. */
export function grouped(rows: readonly { path: string; why: string }[], most = 100): Reason[] {
  const all = new Map<string, string[]>();
  for (const { path, why } of rows) all.set(why, [...(all.get(why) ?? []), path]);
  let room = most;
  return [...all].map(([why, files]) => {
    const shown = files.slice(0, Math.max(0, room));
    room -= shown.length;
    return shown.length < files.length ? { why: `${why} (${files.length} in all, ${shown.length} named)`, files: shown } : { why, files };
  });
}

/** Never half of an emoji, and at the end of a line where one is near. */
export function cutAt(text: string, from: number, length: number): number {
  let end = from + length;
  if (end >= text.length) return text.length;
  const line = text.lastIndexOf("\n", end);
  if (line > from + length * 0.8) return line + 1;
  if (/[\udc00-\udfff]/.test(text.charAt(end)) && /[\ud800-\udbff]/.test(text.charAt(end - 1))) end--;
  return end;
}

/** About how many characters a file gives. A document holds far more bytes than words. */
export const guessOf = ({ path, size }: Entry): number => Math.min(EACH, endingOf(path) === "pdf" ? size / 15 : ["docx", "pptx"].includes(endingOf(path)) ? size / 6 : size);

/** Where reading goes on: which list, from which file to which, at which file and how far into it. */
export interface Place { job: string; from: number; to: number; at: number; offset: number }
export const placeText = (p: Place): string => `${p.job}.${p.from}-${p.to}.${p.at}.${p.offset}`;
export function readPlace(raw: unknown): Place | undefined {
  const m = typeof raw === "string" ? /^([a-z0-9]{6,24})\.(\d{1,5})-(\d{1,5})\.(\d{1,5})\.(\d{1,7})$/.exec(raw.trim()) : null;
  if (!m) return undefined;
  const p = { job: m[1] ?? "", from: Number(m[2]), to: Number(m[3]), at: Number(m[4]), offset: Number(m[5]) };
  return p.from <= p.at && p.at <= p.to ? p : undefined;
}

export const MOST_SHARES = 4;
/** A long rest in up to four shares of about the same length, for helpers that read side by side; none when one reader is as quick. */
export function sharesOf(job: string, files: readonly Entry[], at: number): { next: string; files: number }[] {
  const rest = files.slice(at), size = rest.map(guessOf), total = size.reduce((a, b) => a + b, 0), n = Math.min(MOST_SHARES, Math.floor(total / (3 * PART)), Math.floor(rest.length / 4));
  if (n < 2 || total < 6 * PART) return [];
  const out: { next: string; files: number }[] = [];
  let from = at, sum = 0;
  for (let i = 0; i < rest.length; i++) {
    sum += size[i] ?? 0;
    const to = at + i + 1;
    if (out.length < n - 1 && sum >= (total * (out.length + 1)) / n) { out.push({ next: placeText({ job, from, to, at: from, offset: 0 }), files: to - from }); from = to; }
  }
  if (from < files.length) out.push({ next: placeText({ job, from, to: files.length, at: from, offset: 0 }), files: files.length - from });
  return out;
}
