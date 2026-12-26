// Shared files (Labs, `labsShelf`): what one shared file is, what may be shared, and the words for it. Pure: no SDK, no page.
// Everything that comes out of a shared room passes `checkFile`, `checkPiece` or `checkComment` before anything else sees it.
import { formatBytes, TRASH_DIR } from "../core";
import { isKeptDir } from "../keepfolder/keep";
import { pathSafety, requireLeafName } from "../policy";

/** The list. One small entry per shared file, by its id. */
export const SHELF_ROOM = "shelf";
/** One version's bytes. A version has its own, so an update never leaves half of the old and half of the new. */
export const copyRoom = (copy: string) => `shelf-copy-${copy}`;
export const talkRoom = (id: string) => `shelf-talk-${id}`;

/** On this device only: which file of the person's own is behind each thing they shared (device.ts; a rename in worker.ts follows it). */
export const MINE_PREFIX = "shelf:mine:";
/** And where the copy is that they saved of each thing someone else shared. */
export const KEPT_PREFIX = "shelf:kept:";
export const MAX_SHARED_BYTES = 2 * 1024 * 1024;
/** Raw bytes in one piece: 30,000 base64 characters, under the 32 KB one entry may hold. */
export const PIECE_BYTES = 22_500;
export const PIECE_CHARS = (PIECE_BYTES / 3) * 4;
export const WHY_MAX = 200;
export const COMMENT_MAX = 2000;
export const MAX_COMMENTS = 1000;
/** A filter earns its place once the list no longer fits a look. */
export const FILTER_FROM = 9;

export interface Person { id: string; name: string }
export interface SharedFile {
  v: 1; id: string; name: string; size: number; why?: string; by: Person;
  /** When it was first shared, and when its copy last changed. */
  at: number; updatedAt: number;
  version: number; sha256: string; pieces: number; copy: string;
}
/** What it takes to put a version's bytes together and to know that they are right. */
export type Whole = Pick<SharedFile, "size" | "pieces" | "sha256">;
export interface Comment { v: 1; id: string; text: string; by: Person; at: number }
/** What a room hands out, as far as this module needs it. `by` is stamped by Mini, not by the writer. */
export interface Row<T = unknown> { id: string; value: T; by: string; at: number; seq?: number; pending?: true }

export const TOKEN = /^[a-z0-9]{16,40}$/;
export const SHA = /^[0-9a-f]{64}$/;
// Control characters, and the marks that turn text round, which can make "exe.txt" out of "txt.exe".
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters to refuse
const ODD = /[\u0000-\u001f\u007f\u0080-\u009f\u200e\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069\ufeff]/;
// A comment may hold new lines and tabs.
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters to refuse
const ODD_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
export const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
export const isPerson = (v: unknown): v is Person => isRecord(v) && only(v, ["id", "name"]) &&
  typeof v.id === "string" && v.id.length > 0 && v.id.length <= 200 && typeof v.name === "string" && v.name.trim().length > 0 && v.name.length <= 200 && !ODD.test(v.name);
/** Past this a clock is not a date any more (year 2200). */
export const LATEST = 7_258_118_400_000;

export const newToken = (): string => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
export const piecesFor = (size: number): number => Math.ceil(size / PIECE_BYTES);
export const pieceId = (index: number): string => `p${String(index).padStart(4, "0")}`;

// ------------------------------------------------------------------ what may be shared

/** Names that hold a key or a password store whatever folder they are in. */
const KEY_NAMES = /^(id_(rsa|dsa|ecdsa|ed25519)(_sk)?|credentials(\.(json|csv|xml|ya?ml|toml|ini|txt))?|secrets?(\.(json|ya?ml|toml|ini|env|txt))?|authorized_keys|known_hosts|kubeconfig|service[-_ ]?account.*\.json|client_secret.*\.json)$/i;
const KEY_KINDS = /\.(p12|pfx|p8|ppk|jks|keystore|kdbx?|agilekeychain|opvault|keychain(-db)?|gpg|asc|ovpn|tfstate|pem|key|env)$/i;

/** Why this file may not be shared, in words, or nothing. `kind` and `size` are what the disk said. */
export function shareProblem(path: string, info?: { kind?: string; size?: number }): string | undefined {
  const parts = path.split("/").filter(Boolean), name = parts.at(-1) ?? "";
  if (!name) return "Pick a file to share.";
  if (parts[0] === TRASH_DIR) return "This file is in Trash. Put it back first.";
  if (isKeptDir(parts[0] ?? "")) return "This is a kept copy. Share the file in its own folder.";
  if (parts.some((p) => p.startsWith("."))) return "Hidden files can't be shared. They often hold settings and passwords.";
  if (pathSafety(path).blocked || KEY_NAMES.test(name) || KEY_KINDS.test(name)) return "This file may hold passwords or keys, so it can't be shared.";
  const named = nameProblem(name);
  if (named) return named;
  if (info?.kind === "dir") return "Only a file can be shared, not a folder.";
  // A link can point at any file, also at one that may not be shared.
  if (info?.kind !== undefined && info.kind !== "file") return "This is a link to another file. Share that file instead.";
  if (info?.size !== undefined && info.size > MAX_SHARED_BYTES) return `This file is ${formatBytes(info.size)}. Shared files can be up to ${formatBytes(MAX_SHARED_BYTES)}.`;
  if (info?.size === 0) return "This file is empty, so there is nothing to share yet.";
  return undefined;
}

function nameProblem(name: string): string | undefined {
  if (ODD.test(name)) return "This name has characters that don't show. Rename the file first.";
  try { return requireLeafName(name) === name ? undefined : "This name starts or ends with a space. Rename the file first."; }
  catch (e) { return e instanceof Error ? e.message : "This name can't be shared."; }
}

/** The first `max` characters, without half an emoji or a space at the end. */
const cut = (text: string, max: number) => text.slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();
/** One line, as typed: line breaks and other odd characters become a space. */
export const cleanLine = (text: string, max: number): string => cut([...text].map((c) => ODD.test(c) ? " " : c).join("").replace(/ {2,}/g, " ").trim(), max);
export const cleanWhy = (text: string): string => cleanLine(text, WHY_MAX);
export const cleanComment = (text: string): string => cut([...text.replace(/\r\n?/g, "\n")].filter((c) => !ODD_TEXT.test(c)).join("").replace(/\n{4,}/g, "\n\n\n").trim(), COMMENT_MAX);

// ------------------------------------------------------------------ what comes out of a room

/** Nothing when `value` is a shared file this app can show, otherwise what is wrong (for the SDK, never for the screen). */
export function checkFile(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1) return "not a shared file";
  if (!only(value, ["v", "id", "name", "size", "why", "by", "at", "updatedAt", "version", "sha256", "pieces", "copy"])) return "unknown field";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (typeof value.name !== "string" || value.name.length > 255 || /[\\/]/.test(value.name) || shareProblem(value.name)) return "name not allowed";
  if (!whole(value.size, 1, MAX_SHARED_BYTES)) return "size not allowed";
  if (value.pieces !== piecesFor(value.size)) return "pieces do not match the size";
  if (value.why !== undefined && (typeof value.why !== "string" || !value.why || cleanWhy(value.why) !== value.why)) return "why not allowed";
  if (!isPerson(value.by)) return "no sharer";
  if (!whole(value.at, 1, LATEST) || !whole(value.updatedAt, value.at, LATEST)) return "time not allowed";
  if (!whole(value.version, 1, 1_000_000)) return "version not allowed";
  if (typeof value.sha256 !== "string" || !SHA.test(value.sha256)) return "no fingerprint";
  if (typeof value.copy !== "string" || !TOKEN.test(value.copy)) return "no copy";
  return null;
}

export const checkPiece = (id: string, value: unknown): string | null =>
  /^p\d{4}$/.test(id) && Number(id.slice(1)) < piecesFor(MAX_SHARED_BYTES) && isRecord(value) && only(value, ["d"]) && typeof value.d === "string" &&
  value.d.length > 0 && value.d.length <= PIECE_CHARS && /^[A-Za-z0-9+/]+={0,2}$/.test(value.d) ? null : "not a piece of a file";

export function checkComment(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1 || !only(value, ["v", "id", "text", "by", "at"])) return "not a comment";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (typeof value.text !== "string" || !value.text || cleanComment(value.text) !== value.text) return "text not allowed";
  if (!isPerson(value.by)) return "no author";
  return whole(value.at, 1, LATEST) ? null : "time not allowed";
}

/** When Mini received a row. The writer's own clock can be wrong, or set ahead to hold the first place, so it only counts until then. */
export const stampOf = (said: number, row: Row) => row.at > 0 && !row.pending ? row.at : said;

/** The list to show, newest first. A row whose words name someone other than the person who wrote it is left out. */
export function shelfRows(rows: readonly Row[]): SharedFile[] {
  const out: SharedFile[] = [];
  for (const row of rows) {
    if (checkFile(row.id, row.value) !== null) continue;
    const file = row.value as SharedFile;
    if (file.by.id !== row.by) continue;
    const updatedAt = stampOf(file.updatedAt, row);
    out.push({ ...file, updatedAt, at: file.version === 1 ? updatedAt : Math.min(file.at, updatedAt) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

/** The comments to show, newest last. */
export function commentRows(rows: readonly Row[]): (Comment & { sending: boolean })[] {
  const out: (Comment & { sending: boolean })[] = [];
  for (const row of rows) {
    if (checkComment(row.id, row.value) !== null) continue;
    const comment = row.value as Comment;
    if (comment.by.id === row.by) out.push({ ...comment, at: stampOf(comment.at, row), sending: row.pending === true });
  }
  return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

const fold = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
/** Whether `text` holds every word typed. */
export const holdsWords = (text: string, query: string): boolean => { const all = fold(text); return fold(query).split(/\s+/).filter(Boolean).every((w) => all.includes(w)); };
/** Files whose name, sharer, why or group holds every word typed. */
export const filterRows = (rows: readonly SharedFile[], query: string, group?: (id: string) => string | undefined): SharedFile[] => rows.filter((f) => holdsWords(`${f.name}\n${f.by.name}\n${f.why ?? ""}\n${group?.(f.id) ?? ""}`, query));

// ------------------------------------------------------------------ bytes

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const splitPieces = (bytes: Uint8Array): string[] =>
  Array.from({ length: piecesFor(bytes.length) }, (_, i) => toBase64(bytes.subarray(i * PIECE_BYTES, (i + 1) * PIECE_BYTES)));

export async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Put a copy together: the bytes, or "waiting" while pieces are missing, or "broken" when they are not what the sharer sent. */
export async function joinPieces(file: Whole, piece: (id: string) => unknown): Promise<Uint8Array<ArrayBuffer> | "waiting" | "broken"> {
  const parts: string[] = [];
  for (let i = 0; i < file.pieces; i++) {
    const value = piece(pieceId(i));
    if (value === undefined) return "waiting";
    if (checkPiece(pieceId(i), value) !== null) return "broken";
    parts.push((value as { d: string }).d);
  }
  const out = new Uint8Array(file.size);
  let at = 0;
  for (const part of parts) {
    let bytes: Uint8Array;
    try { bytes = fromBase64(part); } catch { return "broken"; }
    if (at + bytes.length > out.length) return "broken";
    out.set(bytes, at);
    at += bytes.length;
  }
  return at === out.length && await sha256(out) === file.sha256 ? out : "broken";
}

/** The words in a copy, or nothing when it is not plain text. `whole` keeps an invisible mark at the start (BOM), for comparing. */
export function textOf(bytes: Uint8Array<ArrayBuffer>, whole = false): string | undefined {
  try { const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: whole }).decode(bytes); return text.includes("\0") ? undefined : text; }
  catch { return undefined; }
}

// ------------------------------------------------------------------ marks and who may do what

export interface Marks { seen: Readonly<Record<string, number>>; saved: Readonly<Record<string, number>> }
export type Mark = "New" | "Updated" | "Updated since you saved a copy";
/** The newest version this person had in front of them, 0 for none. Saving a copy is looking too. */
export const looked = (file: SharedFile, marks: Marks): number => Math.max(marks.seen[file.id] ?? 0, marks.saved[file.id] ?? 0);
export function markOf(file: SharedFile, marks: Marks, me: string | undefined): Mark | undefined {
  if (file.by.id === me) return undefined;
  const saved = marks.saved[file.id], last = looked(file, marks);
  if (saved !== undefined && saved < file.version) return "Updated since you saved a copy";
  return last === 0 ? "New" : last < file.version ? "Updated" : undefined;
}

/** Workspace owners and admins may take down what someone else shared. In a project they are its managers. */
export const mayStop = (file: SharedFile, me: string | undefined, role: string | undefined): boolean =>
  file.by.id === me || role === "owner" || role === "admin" || role === "manager";

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
