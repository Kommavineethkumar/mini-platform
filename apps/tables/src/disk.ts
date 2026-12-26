// The files Tables reads and writes, through the host (`host.fs`), and the two ways it saves: over a file that must still be the
// one that was opened, and to a new name. A save never leaves half a file: everything is written to a hidden file beside the real
// one first, and one rename puts it in place (rename(2) and MoveFileEx are all or nothing). Pure but for the `Disk` it is given.
import { folderOf, joinPath } from "./policy";

/** The host reads and writes at most 10 MB of a file in one call (crates/mini-caps/src/fs.rs). Writes travel as base64 in one body, so they go in smaller parts. */
export const READ_PART = 10 * 1024 * 1024;
export const WRITE_PART = 6 * 1024 * 1024;
/** More than this is not read at all: the whole file is held in memory, twice while it is saved. */
export const MAX_BYTES = 100 * 1024 * 1024;

export interface Stat { exists: boolean; kind: "file" | "dir" | "symlink" | "other"; size: number; mtime: number; readonly: boolean }
export interface Entry { name: string; kind: Stat["kind"]; size: number; mtime: number }
/** `host.fs` with workspace-relative paths. Failures carry the host's `code`. */
export interface Disk {
  stat(path: string): Promise<Stat>;
  read(path: string, offset: number, length: number): Promise<{ bytes: Uint8Array; size: number }>;
  list(folder: string): Promise<Entry[]>;
  /** Makes a file that is not there yet, and fails when it is. */
  create(path: string, bytes: Uint8Array): Promise<void>;
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** `was` is what `stat` said when the file at `to` was read: the host replaces it only while that still holds. */
  rename(from: string, to: string, overwrite: boolean, was?: { size?: number; mtime?: number }): Promise<void>;
  remove(path: string): Promise<void>;
}

/** The file as it was last seen: what a watch or a look back compares with before it reads anything. */
export interface Stamp { size: number; mtime: number }

export class TooBig extends Error { constructor(readonly size: number) { super("too big"); } }
export class Stopped extends Error { constructor() { super("stopped"); this.name = "AbortError"; } }
/** The file grew, shrank or was written to between two parts of one read. */
class Moved extends Error { code = "conflict"; constructor() { super("The file was changing while Mini read it. Try again."); } }

export async function readAll(disk: Disk, path: string, o: { signal?: AbortSignal; onProgress?: (done: number) => void } = {}): Promise<Uint8Array> {
  const stop = () => { if (o.signal?.aborted) throw new Stopped(); };
  stop();
  const first = await disk.read(path, 0, READ_PART);
  stop();
  const { size } = first;
  if (size > MAX_BYTES) throw new TooBig(size);
  if (first.bytes.length === size) { o.onProgress?.(1); return first.bytes; }
  const out = new Uint8Array(size);
  out.set(first.bytes);
  for (let at = first.bytes.length; at < size;) {
    o.onProgress?.(at / size);
    const part = await disk.read(path, at, Math.min(READ_PART, size - at));
    stop();
    if (part.size !== size || !part.bytes.length) throw new Moved();
    out.set(part.bytes, at);
    at += part.bytes.length;
  }
  o.onProgress?.(1);
  return out;
}

export function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Whether the file on disk still holds exactly `bytes`. */
async function holds(disk: Disk, path: string, bytes: Uint8Array): Promise<boolean> {
  for (let at = 0; ;) {
    const part = await disk.read(path, at, READ_PART);
    if (part.size !== bytes.length || !same(part.bytes, bytes.subarray(at, at + part.bytes.length))) return false;
    at += part.bytes.length;
    if (at >= bytes.length) return true;
    if (!part.bytes.length) return false;
  }
}

/** A short name for a file's contents, to know the same file again another day. Not a secret, so not a cryptographic hash. */
export function fingerprint(bytes: Uint8Array): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i++) { const c = bytes[i]; a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + bytes.length.toString(36);
}

/** Why a save did not happen. `changed`: the file on disk is not the one that was opened. */
export type Refusal = "changed" | "gone" | "link" | "locked" | "taken" | "notAllowed" | "readOnly" | "full" | "exists" | "host" | "other";
export type Written = { ok: true; stamp: Stamp } | { ok: false; why: Refusal; error?: unknown; /** False when it is not known whether the file was replaced. */ untouched: boolean };

const codeOf = (e: unknown): string => { const c = (e as { code?: unknown } | null)?.code; return typeof c === "string" ? c : ""; };
const wordsOf = (e: unknown): string => { const m = (e as { message?: unknown } | null)?.message; return typeof m === "string" ? m : String(e); };

/** Which kind of failure the host's answer is. Its codes first; the operating system's own words (macOS, Linux, Windows) where the code says no more. */
/** The workspace has no folder. The host says "forbidden" for this too, which would read as a folder this computer keeps closed. */
export const isNoFolder = (e: unknown): boolean => {
  const d = (e as { detail?: { reason?: unknown; detail?: { reason?: unknown } } } | null)?.detail;
  return d?.reason === "no_workspace_folder" || d?.detail?.reason === "no_workspace_folder" || /workspace has no folder/i.test(String((e as { message?: unknown } | null)?.message ?? ""));
};
/** Words for a save with nowhere to go: who shows them offers to set up a folder, and saves once there is one. */
export const NO_FOLDER = "This workspace has no folder to save in yet.";

export function refusalOf(e: unknown): Refusal {
  const code = codeOf(e), said = wordsOf(e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "taken";
  if (code === "not_found") return "gone";
  if (code === "network_error" || code === "not_ready" || code === "timeout") return "host";
  if (code === "denied_by_rule" || code === "request_denied") return "notAllowed";
  if (code === "forbidden" && /read[- ](access|only)/i.test(said) && !/read-only file system/i.test(said)) return "notAllowed";
  if (/no space left|not enough space|dis[ck] quota/i.test(said)) return "full";
  if (/read-only file system|write protected/i.test(said) || code === "forbidden") return "readOnly";
  return "other";
}

const no = (why: Refusal, error?: unknown, untouched = true): Written => ({ ok: false, why, ...(error === undefined ? {} : { error }), untouched });
const random = (): string => Array.from(crypto.getRandomValues(new Uint8Array(9)), (n) => (n % 36).toString(36)).join("");

/** Writes `bytes` to a hidden file in `folder` and names it. Nothing is left behind when it fails. */
async function writeBeside(disk: Disk, folder: string, bytes: Uint8Array): Promise<string> {
  const temp = joinPath(folder, `.mini-tables-${random()}.tmp`);
  try {
    await disk.create(temp, bytes.subarray(0, WRITE_PART));
    for (let at = WRITE_PART; at < bytes.length; at += WRITE_PART) await disk.append(temp, bytes.subarray(at, at + WRITE_PART));
    const st = await disk.stat(temp);
    if (!st.exists || st.size !== bytes.length) throw new Error("Not all of the file could be written.");
    return temp;
  } catch (e) { await sweep(disk, temp); throw e; }
}
const sweep = (disk: Disk, temp: string): Promise<void> => disk.remove(temp).catch(() => { /* it was never made, or the folder cannot be reached: there is nothing more to do */ });

/**
 * Puts `next` in place of the file at `path`, only while it still holds exactly `was`. The bytes are compared, not only the size
 * and the time: another app may keep both. They are read before the long work and the size and time looked at again right before
 * the rename, which leaves the least room for someone else's save to be lost.
 */
export async function replaceFile(disk: Disk, path: string, was: Uint8Array, next: Uint8Array): Promise<Written> {
  let temp = "", put = false;
  try {
    const st = await disk.stat(path);
    if (!st.exists) return no("gone");
    if (st.kind === "symlink") return no("link"); // a rename would replace the link, not the file it leads to
    if (st.kind !== "file") return no("gone");
    if (st.readonly) return no("locked"); // so would a rename a file marked read-only
    if (st.size !== was.length || !(await holds(disk, path, was))) return no("changed");
    temp = await writeBeside(disk, folderOf(path), next);
    const again = await disk.stat(path);
    if (!again.exists || again.kind !== "file" || again.size !== st.size || again.mtime !== st.mtime) { await sweep(disk, temp); return no(again.exists ? "changed" : "gone"); }
    put = true;
    await disk.rename(temp, path, true, { size: st.size, mtime: st.mtime });
    const now = await disk.stat(path);
    return { ok: true, stamp: { size: now.size, mtime: now.mtime } };
  } catch (e) {
    if (!put) return no(refusalOf(e), e);
    // The host looked once more, with nothing in between, and somebody had saved it.
    if ((e as { detail?: { reason?: unknown } } | null)?.detail?.reason === "changed") { await sweep(disk, temp); return no("changed", e); }
    // The answer to the rename was lost or refused: look at the file itself before saying anything about it.
    try {
      if (await holds(disk, path, next)) { const now = await disk.stat(path); return { ok: true, stamp: { size: now.size, mtime: now.mtime } }; }
      await sweep(disk, temp);
      return no(refusalOf(e), e);
    } catch { return no(refusalOf(e), e, false); }
  }
}

/** Writes a new file. A name that is taken is never written over. */
export async function writeNew(disk: Disk, path: string, bytes: Uint8Array): Promise<Written> {
  let temp = "";
  try {
    if ((await disk.stat(path)).exists) return no("exists");
    temp = await writeBeside(disk, folderOf(path), bytes);
    await disk.rename(temp, path, false);
    const now = await disk.stat(path);
    return { ok: true, stamp: { size: now.size, mtime: now.mtime } };
  } catch (e) {
    if (temp) await sweep(disk, temp);
    return no(codeOf(e) === "conflict" ? "exists" : refusalOf(e), e);
  }
}
