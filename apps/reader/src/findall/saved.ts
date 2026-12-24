// The text of the workspace's PDFs, kept so a second search does not read them again. In the Reader's own storage on this device,
// by workspace: a line for each PDF (what it is called, its size and time, and what came of reading it) and its pages' text beside
// it, in parts the storage can hold. A line counts only while the file has the size and time it was read at; a PDF that is gone
// from the folder takes its text with it at the next search. The text is the PDF's words and nothing the person did.
// Pure but for the storage passed in: the view and the worker both read it.
import type { FoundPdf } from "../home/folderPdfs";
import { isBlockedPath, isPdfPath } from "../policy";

export const WORDS_PREFIX = "mini.reader.words.v1:";
const headsOf = (ws: string) => `${WORDS_PREFIX}${encodeURIComponent(ws)}:h:`;
const partKey = (ws: string, path: string, n: number) => `${WORDS_PREFIX}${encodeURIComponent(ws)}:t:${pathHash(path)}:${n}`;
const headKey = (ws: string, path: string) => `${headsOf(ws)}${pathHash(path)}`;

/** `none`: no text in it, a scan. `locked`: it needs a password. */
export type Outcome = "text" | "none" | "locked";
export interface Head {
  path: string; size: number; mtime: number; outcome: Outcome;
  title: string;
  parts: number; chars: number;
  /** Only its first pages were read: it is longer than what is kept of one PDF. */
  cut?: true;
}
export interface Words { outcome: Outcome; title: string; pages: string[]; cut?: true }

/** Kept of one PDF, and of all of them together (letters). Past the second, a PDF is still searched, but read again each time. */
export const DOC_CHARS = 4_000_000, ALL_CHARS = 60_000_000;
/** Bytes of one stored part: the storage holds at most 1 MiB in one value. */
const PART_BYTES = 400_000;
/** The host answers at most this many rows for one prefix. */
export const MAX_HEADS = 2000;

/** A key as short as the storage wants it, however long the path. A clash is seen by the path in the value. */
function pathHash(path: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < path.length; i++) { const c = path.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

export interface WordsKv {
  get<T>(key: string, workspace?: string): Promise<T | null | undefined>;
  getPrefix?<T>(prefix?: string, limit?: number, workspace?: string): Promise<{ key: string; value: T }[]>;
  set?(key: string, value: unknown, workspace?: string): Promise<unknown>;
  delete?(key: string, workspace?: string): Promise<unknown>;
}

const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function readHead(v: unknown): Head | null {
  const h = v as Partial<Head> | null;
  if (!h || typeof h !== "object" || typeof h.path !== "string" || !isPdfPath(h.path) || isBlockedPath(h.path)) return null;
  if (!count(h.size) || typeof h.mtime !== "number" || !count(h.parts) || !count(h.chars) || !(h.outcome === "text" || h.outcome === "none" || h.outcome === "locked")) return null;
  return { path: h.path, size: h.size, mtime: h.mtime, outcome: h.outcome, title: typeof h.title === "string" ? h.title.slice(0, 200) : "", parts: h.parts, chars: h.chars, ...(h.cut ? { cut: true as const } : {}) };
}

export const sameFileAs = (h: Pick<Head, "size" | "mtime">, p: Pick<FoundPdf, "size" | "mtime">): boolean => h.size === p.size && h.mtime === p.mtime;

/** What is kept of this workspace's PDFs, by path. Empty with a storage that cannot list. */
export async function loadHeads(kv: WordsKv, ws: string): Promise<Map<string, Head>> {
  const rows = kv.getPrefix ? await kv.getPrefix<unknown>(headsOf(ws), MAX_HEADS, ws) : [];
  return new Map(rows.flatMap(({ value }) => { const h = readHead(value); return h ? [[h.path, h] as const] : []; }));
}

/** The kept text of one PDF, or null when any part of it is missing or of another version of the file: it is read again then. */
export async function loadPages(kv: WordsKv, ws: string, h: Head): Promise<string[] | null> {
  const parts = await Promise.all(Array.from({ length: h.parts }, (_, n) => kv.get<{ path?: unknown; size?: unknown; mtime?: unknown; pages?: unknown }>(partKey(ws, h.path, n), ws)));
  const pages: string[] = [];
  for (const p of parts) {
    if (!p || p.path !== h.path || p.size !== h.size || p.mtime !== h.mtime || !Array.isArray(p.pages)) return null;
    for (const t of p.pages) pages.push(typeof t === "string" ? t : "");
  }
  return pages;
}

const utf8 = (s: string): number => { let n = 2; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 128 ? (c === 34 || c === 92 ? 2 : 1) : c < 2048 ? 2 : 3; } return n; };

/** Keep what came of reading a PDF. The parts first and the line that names them last, so one cut short is never taken for whole. */
export async function savePages(kv: WordsKv, ws: string, file: FoundPdf, w: Words, was: Head | undefined): Promise<Head> {
  const parts: string[][] = [];
  let bytes = PART_BYTES;
  for (const t of w.outcome === "text" ? w.pages : []) {
    const n = utf8(t) + 1;
    if (bytes + n > PART_BYTES) { parts.push([]); bytes = 0; }
    parts[parts.length - 1]?.push(t);
    bytes += n;
  }
  const { path, size, mtime } = file;
  const head: Head = { path, size, mtime, outcome: w.outcome, title: w.title.slice(0, 200), parts: parts.length, chars: w.pages.reduce((n, t) => n + t.length, 0), ...(w.cut ? { cut: true as const } : {}) };
  for (const [n, pages] of parts.entries()) await kv.set?.(partKey(ws, path, n), { path, size, mtime, pages }, ws);
  await kv.set?.(headKey(ws, path), head, ws);
  for (let n = parts.length; n < (was?.parts ?? 0); n++) await kv.delete?.(partKey(ws, path, n), ws);
  return head;
}

/** Let go of a PDF that is not in the folder any more. */
export async function dropPages(kv: WordsKv, ws: string, h: Head): Promise<void> {
  await kv.delete?.(headKey(ws, h.path), ws);
  for (let n = 0; n < h.parts; n++) await kv.delete?.(partKey(ws, h.path, n), ws);
}
