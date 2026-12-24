// Ask this folder (Labs): read a folder's text files, within limits and until told to stop. It only reads. Pure but for what it is
// handed (list a folder, read a file).
import { isImage } from "../core";
import { walk, type Ended, type ListedEntry } from "../space/walk";
import { makeDoc, type Doc } from "./find";
import { split } from "./split";

export interface GatherLimits { items: number; depth: number; ms: number; at: number; files: number; file: number; total: number }
/** A file over 1 MB is data more than words. 10 MB of text is about five thousand pages. */
export const GATHER: GatherLimits = { items: 6000, depth: 16, ms: 20_000, at: 6, files: 1500, file: 1024 * 1024, total: 10 * 1024 * 1024 };

export interface Library {
  docs: Doc[];
  /** PDF, Word and other documents, which Files does not read. */
  documents: number;
  big: number;
  /** Text files that could not be read. */
  failed: number;
  /** Folders that could not be looked into. */
  shut: number;
  ended: Ended | "files";
}
/** What was read before, by path, kept while a file has the same size and time. */
export type Kept = Map<string, { size: number; doc: Doc | undefined }>;

export interface GatherIo {
  list(folder: string): Promise<{ entries: readonly (ListedEntry & { mtime?: number | null })[] }>;
  /** The file as text, or nothing when it is not text. */
  read(path: string): Promise<string | undefined>;
  stopped(): boolean;
  progress?(files: number): void;
  now?(): number;
  /** Let the window draw. */
  breathe?(): Promise<void>;
}

const DOCUMENTS = new Set("pdf doc docx docm rtf odt pages xls xlsx xlsm ods numbers ppt pptx odp key epub mobi".split(" "));
const NOT_TEXT = new Set(("ico heic heif tif tiff psd ai sketch fig mp3 m4a wav flac ogg aac mp4 mov avi mkv webm zip gz tgz bz2 xz 7z rar tar dmg iso exe msi dll so dylib app bin dat db sqlite " +
  "woff woff2 ttf otf eot class jar wasm o a pyc lock map svg parquet").split(" "));
/** Made by a machine for a machine: long, and never what a person asks about. */
const MADE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$|\.min\.(js|css)$/i;
const SKIPPED = new Set(["node_modules", "bower_components", "target", "dist", "__pycache__", "venv", "site-packages"]);
const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

export type FileKind = "text" | "document" | "other";
export const kindOf = (path: string): FileKind => {
  const extension = extensionOf(path);
  return DOCUMENTS.has(extension) ? "document" : NOT_TEXT.has(extension) || isImage(path) || MADE.test(path) ? "other" : "text";
};

export async function gather(root: string, io: GatherIo, kept: Kept = new Map(), limits: GatherLimits = GATHER): Promise<Library> {
  const now = io.now ?? (() => Date.now()), began = now(), times = new Map<string, number>();
  const seen = await walk(root, {
    stopped: io.stopped, now,
    list: async (folder) => {
      const { entries } = await io.list(folder);
      for (const e of entries) if (e.kind === "file") times.set(e.path, e.mtime ?? 0);
      return { entries: entries.filter((e) => e.kind !== "dir" || !SKIPPED.has(e.name)) };
    },
  }, limits);
  const out: Library = { docs: [], documents: 0, big: 0, failed: 0, shut: seen.failed, ended: seen.ended };
  const todo = seen.files.filter(({ path, size }) => {
    const kind = kindOf(path);
    if (kind === "document") out.documents++;
    if (kind !== "text" || !size) return false;
    if (size > limits.file) { out.big++; return false; }
    return true;
  });
  const still = new Set(todo.map((f) => f.path));
  for (const path of [...kept.keys()]) if (!still.has(path)) kept.delete(path);
  let total = 0, drawn = now();
  for (let i = 0; i < todo.length; i += limits.at) {
    if (io.stopped()) { out.ended = "stopped"; break; }
    if (i >= limits.files || total >= limits.total) { out.ended = "files"; break; }
    if (now() - began >= limits.ms) { out.ended = "time"; break; }
    const docs = await Promise.all(todo.slice(i, i + limits.at).map(async ({ path, size }) => {
      total += size;
      const mtime = times.get(path) ?? 0, had = kept.get(path);
      if (had && had.size === size && had.doc?.mtime === mtime) return had.doc;
      try {
        const text = await io.read(path);
        const doc = text === undefined ? undefined : makeDoc(path, mtime, split(path, text));
        kept.set(path, { size, doc });
        return doc;
      } catch { out.failed++; return undefined; }
    }));
    for (const doc of docs) if (doc?.units.length) out.docs.push(doc);
    if (now() - drawn > 80) { io.progress?.(out.docs.length); await io.breathe?.(); drawn = now(); }
  }
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What was looked at, in words, and what was not. */
export function lookedWords(library: Library): string {
  const parts = [`Looked in ${plural(library.docs.length, "text file")}.`];
  if (library.ended === "stopped") parts[0] = `Stopped after ${plural(library.docs.length, "text file")}.`;
  else if (library.ended !== "all") parts[0] = `Looked in the first ${plural(library.docs.length, "text file")}. This folder holds more, so try a folder inside it for the rest.`;
  if (library.documents) parts.push(`${plural(library.documents, "PDF, Word or similar file", "PDF, Word and similar files")} ${library.documents === 1 ? "was" : "were"} not read.`);
  if (library.big) parts.push(`${plural(library.big, "file")} over 1 MB ${library.big === 1 ? "was" : "were"} left out.`);
  if (library.failed + library.shut) parts.push(`${plural(library.failed + library.shut, "item")} could not be read.`);
  return parts.join(" ");
}
