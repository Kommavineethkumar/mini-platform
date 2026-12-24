// A file the person brought into Mini and chose this app for ("Bring something in", CONTRACT § 5 `file.bring`). The shell
// hands the file itself to the app's open view, which then does what its own import does with a chosen file: it shows what
// it found and asks before anything is saved. The hand-off may arrive more than once for one press (the shell asks again
// until the view answers), so each `id` is taken once.
//
//   useEffect(() => onBroughtFile(mini, (file) => { void readChosen(file); }), []);
//
// An import that takes several files at once (a folder of notes, a few calendars) listens with `onBroughtFiles` instead, and gets each
// with its place in the folder or ZIP it came from. What is in a file is checked by nobody: read it as any file from outside.

export const BRING_FILE = "file.bring";
/** The most files, and bytes in all, that are handed over at once. */
export const BROUGHT_MAX = 5000;
export const BROUGHT_BYTES = 1024 * 1024 * 1024;

export interface BroughtFile {
  file: File;
  /** Where it was in the folder or ZIP it came from ("Trip/Day 1.md"), or just its name. For showing and matching only. */
  path: string;
}
export interface BroughtAnswer {
  taken: boolean;
  /** Not taken: why, in words for the person. */
  why?: string;
  /** Not taken yet: the view is still getting ready, and the shell asks again. */
  later?: true;
}

// A Blob from another window's realm is not this realm's `File`, so it is known by what it can do.
const isFile = (v: unknown): v is File => {
  const f = v as Partial<File> | null | undefined;
  return !!f && typeof f === "object" && typeof f.name === "string" && typeof f.size === "number" && typeof f.arrayBuffer === "function";
};
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const ODD = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
/** A path that stays inside the folder it came from, or null. */
const plainPath = (v: unknown): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= 1000 && !ODD.test(v) && !v.startsWith("/") && !v.includes("\\") && !v.split("/").includes("..") ? v : null;

/**
 * The files of `file.bring {file, files?}`, or null when it is not what the shell sends: 1 to 5,000 real files, together at most 1 GB. A
 * path that is not a plain one gives way to the file's name. The shell runs the same check before it sends.
 */
export function parseBrought(input: unknown): BroughtFile[] | null {
  const { file, files } = (input && typeof input === "object" ? input : {}) as { file?: unknown; files?: unknown };
  if (files === undefined) return isFile(file) && file.size <= BROUGHT_BYTES ? [{ file, path: plainPath(file.name) ?? "File" }] : null;
  if (!Array.isArray(files) || !files.length || files.length > BROUGHT_MAX) return null;
  const out: BroughtFile[] = [];
  let bytes = 0;
  for (const one of files) {
    const { file: f, path } = (one && typeof one === "object" ? one : {}) as { file?: unknown; path?: unknown };
    if (!isFile(f)) return null;
    bytes += f.size;
    if (bytes > BROUGHT_BYTES) return null;
    out.push({ file: f, path: plainPath(path) ?? plainPath(f.name) ?? "File" });
  }
  return out;
}

/** Hands each `id` over once: `take` answers for it, and an id that was taken is taken. */
function once<T>(read: (input: unknown) => T | null, take: (what: T) => unknown): (input: unknown) => BroughtAnswer {
  const seen: string[] = [];
  return (input) => {
    const id = (input as { id?: unknown } | null | undefined)?.id, what = read(input);
    if (!what) return { taken: false, why: "No file came with it." };
    if (typeof id === "string" && seen.includes(id)) return { taken: true };
    const why = take(what);
    if (why === false) return { taken: false, later: true };
    if (typeof why === "string") return { taken: false, why };
    if (typeof id === "string") { seen.push(id); if (seen.length > 8) seen.shift(); }
    return { taken: true };
  };
}

/**
 * Answers `file.bring {id, file}`: `take` gets the file. It gives back `false` when the view cannot take one yet (its data is
 * still being read), or a sentence saying why it cannot take one at all.
 */
export const broughtFile = (take: (file: File) => unknown): ((input: unknown) => BroughtAnswer) =>
  once((input) => { const f = (input as { file?: unknown } | null | undefined)?.file; return isFile(f) ? f : null; }, take);
/** The same for every file that came: one, or all of a folder. */
export const broughtFiles = (take: (files: BroughtFile[]) => unknown): ((input: unknown) => BroughtAnswer) => once(parseBrought, take);

type Host = { handle?: (name: string, fn: (input: unknown) => unknown) => () => void };
const listen = (m: Host, answer: (input: unknown) => BroughtAnswer): (() => void) => { try { return m.handle?.(BRING_FILE, answer) ?? (() => {}); } catch { return () => {}; } };

/** Take files the person brings in, for as long as a view is up. Gives back the way to stop. Outside Mini it does nothing. */
export const onBroughtFile = (m: Host, take: (file: File) => unknown): (() => void) => listen(m, broughtFile(take));
export const onBroughtFiles = (m: Host, take: (files: BroughtFile[]) => unknown): (() => void) => listen(m, broughtFiles(take));
