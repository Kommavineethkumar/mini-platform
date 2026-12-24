// Files the person brought to Mini, handed to this app (CONTRACT § 5, "Files the person brings"). On Mini's page "Bring your things"
// they choose files, Mini says which app each is for, and only their press sends one here:
//
//   mini.files.onBrought((files) => { openImport(files.map((f) => f.file)); });
//
// Show them in the app's own import window, as if the person had chosen them there: a preview first, and nothing is added before they
// say so. Return `{ ok: false, reason }`, in plain words, when they cannot be taken now; Mini shows the reason. What is in a file is
// not checked by anybody: read it as any file from outside.
import { parsePagesAnswer, type PagesAnswer } from "./pages";

/** Shell → app command name. No manifest declares it, so only the shell sends it. */
export const FILES_BROUGHT = "files.brought";
/** The most files, and bytes in all, that are handed over at once. */
export const BROUGHT_MAX = 5000;
export const BROUGHT_BYTES = 1024 * 1024 * 1024;
/** How long the files wait for a view that is still opening to say that it takes them. */
export const BROUGHT_WAIT_MS = 10_000;

export interface BroughtFile {
  file: File;
  /** Where it was in the folder or ZIP it came from ("Trip/Day 1.md"), or just its name. For showing and matching only. */
  path: string;
}
export type BroughtAnswer = PagesAnswer;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const ODD = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
/** A path that stays inside the folder it came from, or null. */
const safePath = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= 1000 && !ODD.test(v) && !v.startsWith("/") && !v.includes("\\") && !v.split("/").includes("..") ? v : null;

/**
 * What was handed over, or null when it is not what the shell sends: 1 to 5,000 real files, together at most 1 GB. A path that is not
 * a plain one gives way to the file's name. Any other field is left out. The shell runs the same check before it sends.
 */
export function parseBrought(raw: unknown): BroughtFile[] | null {
  const list = raw && typeof raw === "object" ? (raw as { files?: unknown }).files : null;
  if (!Array.isArray(list) || list.length === 0 || list.length > BROUGHT_MAX) return null;
  const out: BroughtFile[] = [];
  let bytes = 0;
  for (const one of list) {
    const { file, path } = (one && typeof one === "object" ? one : {}) as { file?: unknown; path?: unknown };
    if (typeof File === "undefined" || !(file instanceof File)) return null;
    bytes += file.size;
    if (bytes > BROUGHT_BYTES) return null;
    out.push({ file, path: safePath(path) ?? file.name });
  }
  return out;
}

export interface MiniFiles {
  /**
   * `fn(files)` when the person hands this app files from "Bring your things". Files that come while the view is still opening wait for
   * it. Return nothing, or `{ ok: true }`, once your import window has them. Returns the stop function.
   */
  onBrought(fn: (files: BroughtFile[]) => unknown): () => void;
}
export interface FilesRuntime {
  api: MiniFiles;
  /** `files.brought` from the shell. */
  heard(raw: unknown): Promise<BroughtAnswer>;
}

export function makeFiles(waitMs: number = BROUGHT_WAIT_MS): FilesRuntime {
  let taker: ((files: BroughtFile[]) => unknown) | null = null;
  const waiting = new Set<() => void>();
  return {
    api: {
      onBrought(fn) {
        taker = fn;
        for (const go of [...waiting]) go();
        return () => { if (taker === fn) taker = null; };
      },
    },
    async heard(raw) {
      const files = parseBrought(raw);
      if (!files) return { ok: false, reason: "" };
      if (!taker) await new Promise<void>((done) => {
        const go = () => { clearTimeout(timer); waiting.delete(go); done(); };
        const timer = setTimeout(go, waitMs);
        waiting.add(go);
      });
      if (!taker) return { ok: false, reason: "" };
      try {
        const said = await taker(files);
        return said && typeof said === "object" && (said as { ok?: unknown }).ok === false ? parsePagesAnswer(said) : { ok: true };
      } catch (e) {
        console.error("[mini] files.onBrought listener failed", e);
        return { ok: false, reason: "" };
      }
    },
  };
}
