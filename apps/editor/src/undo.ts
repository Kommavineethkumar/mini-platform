// "The bar knows the pane", one undo in the Editor (CONTRACT "Undo from the bar"; hub command.html#bar: "one undo, ⌘Z, for
// 10 minutes, is the safety net instead of a confirm dialog"). "Write a workspace file" runs from the bar on Return with no
// confirm step and writes straight to disk, with no checkpoint first, so a write over a file had no way back. Now, when the
// person writes over a file that was there (never an agent run, another app or a new file), the worker keeps the text the
// file held before, for 10 minutes, in the Editor's own per-workspace key in storage.kv on this device, and answers with an
// `undo` hint: the Editor's own `editor.write.undo.v1` with the kept copy's id, the path and a hash of what was written.
// The hint never carries the file's text. The shell keeps the newest hint in the window's memory and runs it only on the
// person's press.
//
// - Putting back refuses when the copy is gone or older than 10 minutes, and when the file no longer holds exactly what was
//   written (so a later edit, by the person, an agent or another app, is never lost).
// - Once put back, the copy is dropped and the file's text as the write left it is kept the same way, so the answer offers
//   the write again, under the same checks.
// - Kept: at most 5 copies, each up to 256 KB of text, 1 MB in all, the newest first; a second write to the same file
//   replaces its copy. A file larger than that, one that does not read back as plain text, or a write that changed nothing
//   keeps none and offers no undo.
// Pure: the worker does the reading and writing.
import { sha256Hex as sha256HexSync } from "@mini/sdk/sha256";
import { basename } from "./paths";

/** How long a copy is kept: the bar's own ten minutes. */
export const UNDO_TTL_MS = 10 * 60_000;
/** The longest text a copy keeps (characters). */
export const UNDO_TEXT_MAX = 256 * 1024;
/** The most copies kept in a workspace, and the most text in all. */
export const UNDO_KEEP_MAX = 5;
export const UNDO_TOTAL_MAX = 1024 * 1024;
export const UNDO_ACTION = "editor.write.undo.v1";

export const UNDO_PREFIX = "mini.editor.undo.v1:";
export const undoKey = (workspace: string): string => `${UNDO_PREFIX}${encodeURIComponent(workspace)}`;

/**
 * One kept copy: the text `path` held before a write, and a hash of the text the write left there. `again` marks the copy kept
 * when a put-back ran, whose text is what the write had left (so its undo writes it again).
 */
export interface KeptWrite { id: string; path: string; before: string; writtenHash: string; at: number; again?: true }

export interface EditorUndo { action: string; input: { id: string; path: string; writtenHash: string }; title: string }

/** A short hash of a text, as Files' `contentHash` (two FNV-style 32-bit lanes), with a letter first so it never reads as a number. */
export function textHash(text: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return `h${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * The hex SHA-256 of a text's UTF-8 bytes, as `editor.read.v1` answers it and `editor.write.v1`'s `expectedSha256` takes it
 * (a guarded write: only while the file still holds exactly that text). QuickJS workers expose crypto.randomUUID but not crypto.subtle.
 */
export async function sha256Hex(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle) return sha256HexSync(text);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Why a guarded write (`expectedSha256`) refused, in the Editor's words. */
export const WRITE_CHANGED = "That file changed since it was read, so it was left as it is.";
export const WRITE_MISSING = "That file is not there, so nothing was written.";

/** Can this text be kept and put back as it was: not too long, and read as plain text (no character the read replaced). */
export function keepable(text: unknown): text is string {
  return typeof text === "string" && text.length <= UNDO_TEXT_MAX && !text.includes("�");
}

const isKept = (v: unknown): v is KeptWrite => {
  const k = v as Partial<KeptWrite> | null;
  return !!k && typeof k.id === "string" && !!k.id && typeof k.path === "string" && !!k.path && typeof k.before === "string"
    && typeof k.writtenHash === "string" && typeof k.at === "number" && Number.isFinite(k.at);
};

/** The copies a stored value holds that are still in time, newest first. Anything malformed is dropped. */
export function readKept(value: unknown, now: number): KeptWrite[] {
  const list = (value as { v?: unknown; kept?: unknown } | null)?.v === 1 ? (value as { kept?: unknown }).kept : null;
  if (!Array.isArray(list)) return [];
  return list.filter(isKept).filter((k) => now - k.at < UNDO_TTL_MS && k.at <= now).sort((x, y) => y.at - x.at);
}

/** The list with `entry` first, the same file's older copy dropped, cut to the count and the total. */
export function withKept(list: readonly KeptWrite[], entry: KeptWrite): KeptWrite[] {
  const out: KeptWrite[] = [entry];
  let total = entry.before.length;
  for (const k of list) {
    if (k.path === entry.path || k.id === entry.id) continue;
    if (out.length >= UNDO_KEEP_MAX || total + k.before.length > UNDO_TOTAL_MAX) break;
    out.push(k);
    total += k.before.length;
  }
  return out;
}

export const withoutKept = (list: readonly KeptWrite[], id: string): KeptWrite[] => list.filter((k) => k.id !== id);

const NAME_MAX = 40;
/** A file's own name for the line, cut in the middle past 40 characters, so the line stays within the shell's 80. */
export function nameOf(path: string): string {
  const name = basename(path) || path;
  const chars = [...name.replace(/[\p{Cc}\p{Cf}]/gu, " ")];
  if (chars.length <= NAME_MAX) return chars.join("");
  const half = Math.floor((NAME_MAX - 1) / 2);
  return `${chars.slice(0, half).join("")}…${chars.slice(-half).join("")}`;
}

/** The hint for a kept copy: `again` when it takes back a put-back, so the line offers the write again. */
export function undoHint(k: KeptWrite, again = false): EditorUndo {
  return {
    action: UNDO_ACTION,
    input: { id: k.id, path: k.path, writtenHash: k.writtenHash },
    title: again ? `Write “${nameOf(k.path)}” again as the write left it` : `Put “${nameOf(k.path)}” back as it was before the write`,
  };
}

/** Why putting back refused, in the Editor's words. */
export const UNDO_GONE = "The Editor no longer keeps the text from before that write (it keeps it for 10 minutes), so the file was left as it is.";
export const UNDO_CHANGED = "That file changed since, so it was left as it is.";
export const UNDO_MISSING = "That file is no longer there, so nothing was put back.";
export const UNDO_NOT_YOU = "Only you can put a file back from the bar.";

/** The slice of the SDK's `mini.kv` the view's sweep uses. */
export interface SweepKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  delete(key: string, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, value: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

/**
 * Drop copies older than 10 minutes from this workspace's key, so a file's old text never stays on the device past its
 * time just because nothing was written since. The view runs it when it opens a workspace and when its places are read.
 * Takes away only; never fails.
 */
export async function sweepKept(kv: SweepKv | undefined, workspace: string, now = Date.now()): Promise<void> {
  if (!kv) return;
  const key = undoKey(workspace);
  try {
    const raw = await kv.get(key, workspace);
    if (raw === undefined || raw === null) return;
    const list = (raw as { kept?: unknown }).kept;
    const left = readKept(raw, now);
    if (Array.isArray(list) && left.length === list.length) return;
    const value = left.length ? { v: 1, kept: left } : undefined;
    if (kv.compareExchange && (await kv.compareExchange(key, raw, value, workspace)) !== undefined) return;
    if (!value) await kv.delete(key, workspace); // an older host: only a key that holds nothing in time goes
  } catch { /* the next look sweeps again */ }
}
