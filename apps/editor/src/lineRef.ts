// What people paste into Quick open: "src/a.ts:12" from a terminal, `File "src/a.py", line 12` from Python, "a.ts(12,5)" from a
// compiler, "a.ts#L12" from a web page, or a full path on this computer. Pure: it reads the words, `findFiles` finds the files.
import { rankFiles, type Match } from "./fuzzy";
import { WORKSPACE } from "./paths";

export interface LineRef {
  /** The file as it was written, tidied (no quotes, "./" or "file://"). Empty for ":12", which means the open file. */
  path: string;
  line?: number;
  column?: number;
}
export interface FileHit extends Match { line?: number; column?: number }

const NUM = String.raw`(\d{1,7})`;
/** The rest of a pasted message after the place: ": error TS2322 …", " - error …", ", in main". */
const REST = String.raw`(?:[:,;)\]\s].*|\.)?$`;
/** Ways to write a place in a file, the most telling first. Each gives the file, the line and sometimes the column. */
const FORMS: RegExp[] = [
  // File "src/a.py", line 12, in main
  new RegExp(String.raw`^file\s+["'“](.+?)["'”],?\s+line\s+${NUM}\b.*$`, "i"),
  // src/a.ts#L12, #L12C5, #L12-L18
  new RegExp(String.raw`^(.+?)#L${NUM}(?:C${NUM})?(?:-L?\d+(?:C\d+)?)?$`, "i"),
  // src/a.ts(12,5): error TS2322
  new RegExp(String.raw`^(.+?)\(${NUM}(?:\s?,\s?${NUM}(?:\s?,\s?\d+)*)?\)(?:[:\s].*)?$`),
  // src/a.ts line 12, src/a.ts, line 12, src/a.ts on line 12, column 5
  new RegExp(String.raw`^(.+?)[:,]?\s+(?:on\s+|at\s+)?lines?\s+${NUM}(?:\s?[-–]\s?\d+)?(?:[,:]?\s+col(?:umn)?\.?\s+${NUM})?${REST}`, "i"),
  // :12, src/a.ts:12, src/a.ts:12:5, src/a.ts:12-18, src/a.ts:12:5 - error …
  new RegExp(String.raw`^(.*?):${NUM}(?:[-–]\d+|:${NUM}(?:[-–]\d+)?)?${REST}`),
];
const QUOTES = /^["'“‘`<]+|["'”’`>]+$/g;
const PAIRS: Record<string, string> = { "(": ")", "[": "]", "<": ">", "“": "”", "‘": "’", '"': '"', "'": "'", "`": "`" };
const isAbsolute = (path: string) => /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/.test(path);

/** Without what a sentence, a stack trace or a compiler puts around a place: quotes, "at main (…)", " --> ". */
function unwrapped(text: string): string {
  if (text.length > 2 && PAIRS[text.charAt(0)] === text[text.length - 1]) return unwrapped(text.slice(1, -1).trim());
  const arrow = text.replace(/^(?:-->|❯|→|>)\s*/, "");
  const frame = /^at\s+(?:.*?\((.+)\)|(\S+:\d+(?::\d+)?))$/.exec(arrow);
  return (frame?.[1] ?? frame?.[2] ?? arrow).trim();
}

/** A path as the file list writes it: "/" between folders, no quotes, no "./" or "file://" in front. Never throws. */
function tidyPath(text: string): string {
  let path = text.trim().replace(QUOTES, "").trim();
  if (path.startsWith("(") && !path.includes(")")) path = path.slice(1);
  if (/^file:\/\//i.test(path)) {
    path = path.replace(/^file:\/\/(?:localhost)?/i, "");
    try { path = decodeURIComponent(path); } catch { /* not encoded: as it is */ }
    path = path.replace(/^\/(?=[a-zA-Z]:)/, "");
  }
  if (path.startsWith(`${WORKSPACE}/`)) path = path.slice(WORKSPACE.length + 1);
  if (/\\/.test(path)) path = path.replace(/\\/g, "/");
  return path.replace(/^(?:\.{1,2}\/+)+/, "");
}

/** Read what was typed or pasted. Always answers: with no line in it, `path` is the text itself, tidied. */
export function parseLineRef(input: string): LineRef {
  // Only the first line of a longer paste, so a whole trace still finds its first file.
  const text = unwrapped((input.split(/\r?\n/).find((l) => l.trim()) ?? "").trim());
  for (const form of FORMS) {
    const m = form.exec(text);
    if (!m) continue;
    const path = tidyPath(m[1] ?? "");
    // Nothing in front of the place means the open file, and only as ":12".
    if (!path && text[0] !== ":") continue;
    const line = Math.max(1, Number(m[2]));
    const column = m[3] ? Math.max(1, Number(m[3])) : undefined;
    return { path, line, ...(column ? { column } : {}) };
  }
  return { path: tidyPath(text) };
}

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/**
 * The files a pasted path means, best first: that very file, then one that ends in it (a tool that ran in a folder further in),
 * then one it ends in (a full path, or a tool that ran further out), then what the letters match as when typing a name.
 */
export function filesAt(files: readonly string[], path: string, limit = 40, mine?: (path: string) => boolean): Match[] {
  if (!path) return [];
  // Windows does not tell `C:\Work\A.ts` from `c:\work\a.ts`.
  const fold = /^[a-zA-Z]:\//.test(path) || path.startsWith("//") ? (s: string) => s.toLowerCase() : (s: string) => s;
  const want = fold(path);
  const exact: Match[] = [], inner: Match[] = [], outer: Match[] = [];
  for (const file of files) {
    const own = fold(file);
    if (own === want) exact.push({ path: file, score: 3, positions: range(0, file.length) });
    else if (own.endsWith(`/${want}`)) inner.push({ path: file, score: 2, positions: range(file.length - path.length, file.length) });
    else if (want.endsWith(`/${own}`)) outer.push({ path: file, score: 1, positions: range(0, file.length) });
  }
  inner.sort((a, b) => (mine ? Number(mine(b.path)) - Number(mine(a.path)) : 0) || a.path.length - b.path.length || a.path.localeCompare(b.path));
  // The longest one shares the most of the path, so it is the likeliest.
  outer.sort((a, b) => b.path.length - a.path.length);
  const sure = [...exact, ...inner, ...outer];
  if (isAbsolute(path)) return sure.slice(0, limit);
  const seen = new Set(sure.map((m) => m.path));
  return [...sure, ...rankFiles([...files], path, limit, mine).filter((m) => !seen.has(m.path))].slice(0, limit);
}

/** What Quick open lists before anything is typed: the open files, then those of the project shown, then the rest. */
export function filesFirst(files: readonly string[], open: readonly string[], limit = 30, mine?: (path: string) => boolean): string[] {
  const seen = new Set(open), rest = files.filter((f) => !seen.has(f));
  return [...open, ...(mine ? [...rest.filter(mine), ...rest.filter((f) => !mine(f))] : rest).slice(0, limit)];
}

/**
 * What Quick open lists for `query`. A name that really holds a ":" comes first as itself, without a line. `current` is the
 * file in front, which ":12" goes to. `mine`: the files of the project shown, first among equally good matches.
 */
export function findFiles(files: readonly string[], query: string, current?: string, limit = 40, mine?: (path: string) => boolean): FileHit[] {
  const typed = query.trim();
  if (!typed) return [];
  const ref = parseLineRef(typed);
  if (ref.line === undefined) {
    // An ordinary name is ranked as ever; only a path that was pasted with something around it is read as a path.
    return ref.path === typed && !isAbsolute(typed) ? rankFiles([...files], typed, limit, mine) : filesAt(files, ref.path, limit, mine);
  }
  const at = { line: ref.line, ...(ref.column ? { column: ref.column } : {}) };
  if (!ref.path) return current ? [{ path: current, score: 0, positions: [], ...at }] : [];
  // Every letter typed must be in the name, so this is empty unless a name really holds the ":" or "(".
  const asTyped = rankFiles([...files], typed, limit, mine);
  const seen = new Set(asTyped.map((m) => m.path));
  // "Error in src/a.ts:12": the words before the path are not part of it.
  const word = ref.path.slice(ref.path.lastIndexOf(" ") + 1), whole = filesAt(files, ref.path, limit, mine);
  return [...asTyped, ...(whole.length || word === ref.path ? whole : filesAt(files, word, limit, mine)).filter((m) => !seen.has(m.path)).map((m) => ({ ...m, ...at }))].slice(0, limit);
}
