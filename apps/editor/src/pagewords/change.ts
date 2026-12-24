// `editor.words.change.v1`: a person typed other words into a page they are building (the Browser, Labs `labsEditWords`), and the file that
// has them gets them. Looks in the files of the workspace folder for the one place that has the words as a whole piece, near the line the
// page's build named when it did. More than one, or none: nothing is written, and the answer says which. ./words is the pure half.
import { changeWords, findWords, flat, MAX_WORDS_CHARS, type Spot } from "./words";

export interface WordsAsk { was: string; now: string; /** The file the page's build names, and the line of the element. */ file?: string; line?: number; /** Only there: the way back of an earlier change. */ exact?: boolean }
export type WordsAnswer =
  | { state: "changed"; path: string; line: number }
  | { state: "several"; count: number; places: { path: string; line: number }[] }
  | { state: "none" };

export interface WordsDeps {
  /** Files that have these words in them, as `files.search.v1` answers. */
  search(query: string): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
}

const MAX_FILES = 120, MAX_CHARS = 1_500_000, NEAR_LINES = 60;
/** Made by a build, kept by a tool, or about the page and not the page: never where its words are written. */
const NOT_SOURCE = /(?:^|\/)(?:node_modules|dist|build|out|coverage|vendor|__tests__|__snapshots__|__mocks__|e2e|cypress|\.[^/]+)\/|\.(?:test|spec|stories|story|snap|min|d)\.[a-z]+$|\.(?:map|lock|log|svg|snap)$|(?:^|\/)(?:package-lock\.json|CHANGELOG\.md)$/i;
/** Which of the shorter one's folders are the end of the longer one's. */
const sameFile = (a: string, b: string): boolean => {
  const x = a.split("/").filter(Boolean).reverse(), y = b.split("/").filter(Boolean).reverse(), n = Math.min(x.length, y.length);
  return n > 0 && x.slice(0, n).every((p, i) => p === y[i]);
};
interface At { path: string; spot: Spot; text: string }

/** What to look for: the words as they are, then the longest of them, which finds them also when the code breaks the line or writes a mark otherwise. */
const queries = (was: string): string[] => {
  const words = was.split(" "), long = words.map((w) => /[\p{L}\p{N}]+/u.exec(w)?.[0] ?? "").sort((a, b) => b.length - a.length)[0] ?? "";
  return [...new Set([was, ...(long.length > 1 ? [long] : [])])];
};

export async function changeInFiles(raw: unknown, d: WordsDeps): Promise<WordsAnswer> {
  const a = (raw ?? {}) as Partial<Record<keyof WordsAsk, unknown>>;
  const was = typeof a.was === "string" ? flat(a.was) : "", now = typeof a.now === "string" ? flat(a.now) : "";
  if (!was || !now || was.length > MAX_WORDS_CHARS || now.length > MAX_WORDS_CHARS) throw new Error(`"was" and "now" must be words, at most ${MAX_WORDS_CHARS} characters`);
  const file = typeof a.file === "string" ? a.file.replace(/\\/g, "/").replace(/^\$\{workspace\}\/?/, "") : "", line = typeof a.line === "number" && a.line >= 1 ? Math.floor(a.line) : 0;
  const found: At[] = [], seen = new Set<string>();
  const look = async (path: string) => {
    if (seen.has(path) || seen.size >= MAX_FILES || NOT_SOURCE.test(path)) return;
    seen.add(path);
    const text = await d.read(path).catch(() => "");
    if (text.length > MAX_CHARS || text.includes("\0")) return;
    for (const spot of findWords(text, was, path)) found.push({ path, spot, text });
  };
  if (a.exact === true) { if (file) await look(file); }
  else for (const q of queries(was)) {
    const paths = await d.search(q);
    // The file the page named first, so that it is always among those that are read.
    for (const p of [...paths].sort((x, y) => Number(!!file && sameFile(y, file)) - Number(!!file && sameFile(x, file)))) await look(p);
    if (found.length) break;
  }
  const at = choose(found, file, line, a.exact === true);
  if (!at) return found.length ? { state: "several", count: found.length, places: found.slice(0, 5).map((f) => ({ path: f.path, line: f.spot.line })) } : { state: "none" };
  const next = changeWords(at.text, at.spot, was, now, at.path);
  // Written since it was read: somebody else is at work in it.
  if ((await d.read(at.path)) !== at.text) throw Object.assign(new Error("The file changed meanwhile. Nothing was written."), { code: "conflict" });
  if (next !== at.text) await d.write(at.path, next);
  return { state: "changed", path: at.path, line: at.spot.line };
}

/** The one place, or null when it is not sure. */
function choose(found: readonly At[], file: string, line: number, exact: boolean): At | null {
  if (found.length < 2 && !exact) return found[0] ?? null;
  const mine = file ? found.filter((f) => sameFile(f.path, file)) : [];
  // Two files with the same end of a path: which one is not known.
  if (new Set(mine.map((f) => f.path)).size > 1) return null;
  if (exact) return mine.find((f) => f.spot.line === line) ?? null;
  if (!line) return mine.length === 1 ? mine[0] ?? null : null;
  // The element opens on that line and its words stand on it or under it; words above it are further away than they look.
  const far = (f: At) => (f.spot.line >= line ? f.spot.line - line : (line - f.spot.line) * 4), near = [...mine].sort((x, y) => far(x) - far(y)), [first, second] = near;
  if (!first || (far(first) > NEAR_LINES && mine.length > 1)) return null;
  return second && far(second) === far(first) ? null : first;
}
