// What a file is, from its name, its type and a small look at its first bytes. Pure: no host, no storage, no logging.
// The one kind that needs care is a list of passwords: it is known by the names of its columns (its first line only), and
// what this module gives back about it is a count and nothing else. No value of a cell ever leaves `recognise` or `countIn`.

export type FileKind =
  | "pdf" | "calendar" | "note" | "text" | "table" | "picture" | "code" | "package" | "bookmarks"
  /** A list of logins Vault can read. */
  | "passwords"
  /** Passwords in a form Vault cannot read (another password app's own file). Never kept, never opened. */
  | "passwordsOther"
  /** A spreadsheet. Tables opens .xlsx and nothing here opens the other kinds (`old`). */
  | "sheet"
  | "other" | "empty" | "folder"
  /** Named as one thing and holding another, or cut off. */
  | "broken";

export interface Look { name: string; type?: string; size: number }
export interface Found {
  kind: FileKind;
  /** Kind `broken`: what its name says it is ("PDF", "calendar file"). */
  meant?: string;
  /** Kind `broken`: text in an older or two-byte encoding, whose letters could be read wrongly. */
  encoding?: true;
  /** Kind `sheet`: .xls, .ods or .numbers. */
  old?: true;
}

/** How much of a file is read to tell what it is. */
export const HEAD_BYTES = 64 * 1024;
/** Only a file up to this size is read whole to count what is in it; the count is left out of a larger one. */
export const COUNT_BYTES = 10 * 1024 * 1024;

export const extensionOf = (name: string): string => /\.([^./\\]+)$/.exec(name.trim())?.[1]?.toLowerCase() ?? "";

const PICTURES = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "heic", "heif", "tif", "tiff", "ico"]);
const SHEETS = new Set(["xlsx", "xls", "xlsm", "ods", "numbers"]);
const PASSWORD_APPS = new Set(["kdbx", "kdb", "1pux", "1pif", "agilekeychain", "opvault", "psafe3"]);

/** The bytes as text, or null when they are not UTF-8 text. `cut`: the end may fall inside a letter, which is no fault. */
export function textOf(bytes: Uint8Array, cut = false): string | null {
  if (bytes.includes(0)) return null;
  let end = bytes.length;
  // Step back over a letter the cut went through: at most three trailing bytes and the one that starts them.
  if (cut) { let k = 0; while (k < 3 && end > 0 && ((bytes[end - 1] ?? 0) & 0xc0) === 0x80) { end--; k++; } if (end > 0 && (bytes[end - 1] ?? 0) >= 0xc0) end--; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, end)); } catch { return null; }
}

const has = (b: Uint8Array, at: number, ...want: number[]) => want.every((w, i) => b[at + i] === w);
const ascii = (b: Uint8Array, from: number, n: number) => String.fromCharCode(...b.subarray(from, from + n));

/** The picture formats that say what they are in their first bytes. */
function pictureBytes(b: Uint8Array): boolean {
  if (has(b, 0, 0x89, 0x50, 0x4e, 0x47) || has(b, 0, 0xff, 0xd8, 0xff)) return true;
  const four = ascii(b, 0, 4);
  return four === "GIF8" || (four === "RIFF" && ascii(b, 8, 4) === "WEBP") || (ascii(b, 4, 4) === "ftyp" && /^(avif|avis|heic|heix|mif1|msf1)/.test(ascii(b, 8, 4))) || has(b, 0, 0x49, 0x49, 0x2a, 0) || has(b, 0, 0x4d, 0x4d, 0, 0x2a);
}

/** The first line of a table as its cells, quotes off, lower case. Commas, semicolons or tabs, whichever there are most of. */
export function headerCells(text: string): string[] {
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let quoted = false, end = from;
  const seen: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  for (; end < text.length; end++) {
    const c = text[end] as string;
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && c in seen) seen[c] = (seen[c] ?? 0) + 1;
  }
  const line = text.slice(from, end);
  const sep = Object.entries(seen).sort((a, b) => b[1] - a[1])[0] as [string, number];
  const cells: string[] = [];
  let cell = ""; quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === sep[0] && !quoted) { cells.push(cell); cell = ""; } else cell += c;
  }
  cells.push(cell);
  return cells.map((x) => x.trim().toLowerCase());
}

// The column names Vault's import reads (apps/vault/src/transferCore.ts): a table with both is one it can bring in.
const VAULT_SITE = ["url", "login_uri", "website", "urls", "uri", "web site", "site"];
const VAULT_PASSWORD = ["password", "login_password"];
/** Other names a column of passwords goes by. Such a table is not a list Vault reads, and it is still never kept in the open. */
const PASSWORD_WORDS = [...VAULT_PASSWORD, "pass", "passwd", "pwd", "passphrase", "passwords", "passwort", "kennwort", "mot de passe", "contraseña", "senha", "wachtwoord", "hasło", "пароль", "密码", "パスワード"];

/** Is the table under this first line a list of passwords, and can Vault read it? */
export function passwordHeader(text: string): "vault" | "other" | null {
  const cells = headerCells(text);
  if (cells.length < 2 || !cells.some((c) => PASSWORD_WORDS.includes(c))) return null;
  return cells.some((c) => VAULT_SITE.includes(c)) && cells.some((c) => VAULT_PASSWORD.includes(c)) ? "vault" : "other";
}

const isPasswordJson = (t: string) => /^\s*[{[]/.test(t) && /"(login|logins|items|entries)"\s*:/.test(t) && /"(password|passwordEnc|encryptedPassword|encKeyValidation_DO_NOT_EDIT)"\s*:/.test(t);
const isBookmarks = (t: string) => /<!doctype\s+netscape-bookmark-file/i.test(t.slice(0, 600)) || (/^\s*\{/.test(t) && (/"bookmark_bar"\s*:/.test(t) || t.includes("text/x-moz-place-container")));

/** What a file is. `head` is its first `HEAD_BYTES` bytes, or all of a smaller file. */
export function recognise(f: Look, head: Uint8Array): Found {
  const ext = extensionOf(f.name), type = (f.type ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  if (f.size <= 0) return { kind: "empty" };
  if (PASSWORD_APPS.has(ext)) return { kind: "passwordsOther" };
  if (ascii(head, 0, 1024).includes("%PDF-")) return { kind: "pdf" };
  if (ext === "pdf") return { kind: "broken", meant: "PDF" };
  const zip = has(head, 0, 0x50, 0x4b);
  if (ext === "minipkg") return zip ? { kind: "package" } : { kind: "broken", meant: "Mini app" };
  if (pictureBytes(head)) return { kind: "picture" };
  if (SHEETS.has(ext)) return ext === "xlsx" ? { kind: "sheet" } : { kind: "sheet", old: true };

  const text = zip ? null : textOf(head, f.size > head.length);
  if (text === null) {
    if (PICTURES.has(ext)) return ["bmp", "ico"].includes(ext) ? { kind: "picture" } : { kind: "broken", meant: "picture" };
    if (ext === "ics") return { kind: "broken", meant: "calendar file" };
    // Text in an older or two-byte encoding is not read wrongly here: its columns cannot be checked, so it is not called a table.
    if (["csv", "tsv", "md", "markdown", "txt"].includes(ext) && !zip) return { kind: "broken", encoding: true };
    return { kind: "other" };
  }
  // Passwords first, whatever the file is called: nothing below may keep a copy of them in the open.
  if (!["md", "markdown"].includes(ext)) {
    const listed = passwordHeader(text);
    if (listed) return { kind: listed === "vault" ? "passwords" : "passwordsOther" };
  }
  if (isPasswordJson(text)) return { kind: "passwordsOther" };
  if (/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) return { kind: "calendar" };
  if (ext === "ics" || type === "text/calendar") return { kind: "broken", meant: "calendar file" };
  if (isBookmarks(text)) return { kind: "bookmarks" };
  if (ext === "svg" || (type === "image/svg+xml" && /<svg[\s>]/i.test(text))) return /<svg[\s>]/i.test(text) ? { kind: "picture" } : { kind: "broken", meant: "picture" };
  if (PICTURES.has(ext)) return { kind: "broken", meant: "picture" };
  if (ext === "md" || ext === "markdown" || type === "text/markdown") return { kind: "note" };
  if (ext === "csv" || ext === "tsv" || type === "text/csv" || type === "text/tab-separated-values") return { kind: "table" };
  if (ext === "txt" || ext === "text" || (!ext && type === "text/plain")) return { kind: "text" };
  return { kind: "code" };
}

/** Kinds that hold a number of things worth saying before the person decides. */
export const COUNTED: ReadonlySet<FileKind> = new Set(["calendar", "passwords", "table", "bookmarks"]);

/** Rows under the first line, blank lines left out; a line break inside quotes is part of its row. Counts, keeps nothing. */
function rowsUnder(text: string): number {
  let rows = 0, quoted = false, filled = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) { quoted = !quoted; filled = true; }
    else if (!quoted && (c === 10 || c === 13)) { if (filled) rows++; filled = false; }
    else if (c !== 32) filled = true;
  }
  if (filled) rows++;
  return Math.max(0, rows - 1);
}

/** How many events, logins, rows or bookmarks the whole text holds. */
export function countIn(kind: FileKind, text: string): number | undefined {
  if (kind === "calendar") return (text.match(/^BEGIN:VEVENT\s*$/gim) ?? []).length;
  if (kind === "passwords" || kind === "table") return rowsUnder(text);
  if (kind === "bookmarks") return (text.match(/<a\s[^>]*href=/gi) ?? text.match(/"url"\s*:|"uri"\s*:/g) ?? []).length;
  return undefined;
}

type Readable = Look & Pick<Blob, "slice" | "arrayBuffer">;

/** Look at one file: its first bytes, and the whole of a small one when there is something to count. A file that cannot be read says so. */
export async function lookAt(f: Readable): Promise<Found & { count?: number; unreadable?: true }> {
  try {
    const head = new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer());
    const found = recognise(f, head);
    if (!COUNTED.has(found.kind) || f.size > COUNT_BYTES) return found;
    const text = textOf(f.size <= head.length ? head : new Uint8Array(await f.arrayBuffer()));
    // The start read well and the rest does not: not a file to hand on as if it were whole.
    if (text === null) return found.kind === "passwords" ? { kind: "passwordsOther" } : { kind: "broken", encoding: true };
    const count = countIn(found.kind, text);
    return count === undefined ? found : { ...found, count };
  } catch { return { kind: "other", unreadable: true }; }
}
