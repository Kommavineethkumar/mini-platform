// The places a piece of text names: a stack trace, a CI log, what a compiler said, a few lines from a chat. Every file and line in
// it, in the text's order, with what the text says is wrong there. The words come from the same reader as Terminal's errors
// (./problems.ts); this one also keeps every frame of a trace, and reads paths of another computer ("C:\build\src\a.ts",
// "webpack:///./src/a.ts") as folders and a name, for an app to look for in its own. Pure: no DOM, no SDK. Import it by its path.
import { findProblems, flat, MAKE_IN, NOT_YOURS, PNPM_IN, type Problem, stripAnsi } from "./problems";
import { resolvePath } from "./resolvePath";

export interface TextPlace {
  /** With "/" between folders and in front, also when the text named it from a folder it does not say (`full` tells). */
  path: string;
  /** The text gave the whole way from the top of a computer. */
  full: boolean;
  /** "C:", when the text had one in front. */
  drive?: string;
  line: number;
  column?: number;
  /** What the text says of it; empty when it says nothing. */
  words: string;
  warning: boolean;
}
export interface TextPlaces { places: TextPlace[]; /** Frames in packages, a language's own files and the system. */ packages: number; /** There were more than `MAX_PLACES`, or the text was cut. */ more: boolean }

export const MAX_PLACES = 200;
/** Longer than this is a data file or a whole build: only its start is read. */
export const MAX_TEXT = 400_000;
const MAX_LINES = 8000, MAX_LINE = 2000, MAX_WORDS = 300;

const PACKAGES = /(?:^|\/)(?:\.venv|venv|vendor|\.yarn|\.pnpm|bower_components)\/|\/pkg\/mod\//;
const RUNTIME = /^\s*at (?:.*\()?(?:node:|<anonymous>|native\b|internal\/)|^\s*at (?:async )?(?:java|javax|jdk|sun|kotlin|scala|org\.junit|org\.springframework|java\.base)[./]/;

// ------------------------------------------------------------------ one line, as if it was printed here

const URL_AT = /https?:\/\/[^\s/()"']+\/([^\s?()"'#]*?)(?:\?[^\s:()"']*)?(?=:\d)/g;
/** Without a CI service's own words in front, and with paths as this computer would write them. */
function plain(raw: string): { line: string; drive?: string } {
  let l = stripAnsi(raw.slice(0, MAX_LINE)).trimEnd(), drive: string | undefined;
  l = l.replace(/^[^\t]*\t[^\t]*\t(?=\uFEFF?\d{4}-\d\d-\d\dT)/, "").replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(/^##\[\w+\]/, "");
  const note = /^::(error|warning)\s[^:]*?file=([^,:]+),line=(\d+)(?:[^:]*?,col(?:umn)?=(\d+))?[^:]*::(.*)$/.exec(l);
  if (note) l = `${note[2]}:${note[3]}:${note[4] ?? 1}: ${note[1]}: ${note[5]}`;
  l = l.replace(/^(?:Error|Warning): (?=[^\s:()]+(?:\(\d+,\d+\): |:\d+:\d+))/, "");
  if (l.includes("://")) {
    l = l.replace(/webpack(?:-internal)?:\/\/(?:[^\s/()]*\/)(?:\([\w-]+\)\/)?(?:\.\/)?/g, "").replace(/file:\/\/(?=\/)/g, "").replace(/\/(?=[A-Za-z]:\/)/g, "").replace(URL_AT, (_, p: string) => `/${p.replace(/^@fs\/+/, "")}`);
  }
  if (/[A-Za-z]:[\\/]/.test(l)) {
    l = l.replace(/(?<!\w)([A-Za-z]):((?:\\+[^\\:|"<>*?]+)+|\/(?!\/)[^:|"<>*?]*)/g, (_, d: string, p: string) => { drive ??= `${d.toUpperCase()}:`; return p.replace(/\\+/g, "/"); });
  }
  if (l.includes("\\")) l = l.replace(/(?<![\w\\/:])(?:\.{1,2}\\+)?(?:[\w@.+-]+\\+)+[\w@.+-]+\.[A-Za-z]\w{0,9}(?=["']?(?::|\(\d|, line|#L))/g, (p) => p.replace(/\\+/g, "/"));
  return { line: l, ...(drive ? { drive } : {}) };
}

// ------------------------------------------------------------------ where a line names a place

interface Seen { name: string; line: string; column?: string; /** The function a frame is in. */ inside?: string; rest?: string }
const NAME = String.raw`(?:[^\s:|"'${"`"}<>()=,;]*\/)?(?:[^\s:|"'${"`"}<>()=,;\/]+\.[A-Za-z]\w{0,9}|(?:Make|Docker|Gem|Rake|Just)file)`;
const AT = String.raw`["'${"`"}”]?(?::(\d{1,7})(?::(\d{1,7}))?(?![\d.]*\.\d)|\((\d{1,7})(?:,\s?(\d{1,7}))?(?:,\s?\d+)*\)|#L(\d{1,7})(?:C(\d{1,7}))?|(?::|,)? ?(?:on |at )?line (\d{1,7})(?:[,:]? col(?:umn)?\.? (\d{1,7}))?)`;
const ANY = new RegExp(`(?<![\\w/@.\\\\-])(${NAME})${AT}`, "g");
const PYTHON = /^\s*File ["“]([^"”<>]+)["”], line (\d+)(?:, in (.+))?/;
const JAVA = /^\s*at (?:[\w.$-]+@?[\w.]*\/)?((?:[\w$]+\.)+)([\w$<>]+)\((\w+\.(?:java|kt|scala|groovy)):(\d+)\)/;
/** Between "(" and ")", so a folder in brackets of its own ("app/(shop)/page.tsx") is read whole. */
const FRAME = /^\s*(?:at|❯)\s+(?:async\s+)?(?:(.*?)\s+\()?([^\s()][^"<>|]*?\.[A-Za-z]\w{0,9}):(\d+)(?::(\d+))?\)?$/;
const TSC = /^(\S[^:|"<>]*?\.[A-Za-z]\w{0,9})(?:\((\d+),(\d+)\)|:(\d+):(\d+) -)(?=:? (?:error|warning)\b)/;
const ESLINT_FILE = /^(\S[^:|"<>]*\.[A-Za-z]\w{0,9})$/, ESLINT_ROW = /^\s+(\d+):(\d+)\s+(?:error|warning)\s+(\S.*)$/;
const GO_FRAME = /^\s+(\/[^\s:]+\.go):(\d+)(?: \+0x[\da-f]+)?$/, GO_IN = /^([\w./*()-]+)\(.*\)$/;

function seenIn(l: string, header: string | null, before: string): Seen[] {
  const row = header === null ? null : ESLINT_ROW.exec(l);
  if (row && header !== null) return [{ name: header, line: row[1] ?? "", column: row[2], rest: row[3] }];
  let m = PYTHON.exec(l);
  if (m) return [{ name: m[1] ?? "", line: m[2] ?? "", inside: m[3] }];
  m = JAVA.exec(l);
  if (m) return [{ name: `${(m[1] ?? "").split(".").slice(0, -2).map((s) => `${s}/`).join("")}${m[3]}`, line: m[4] ?? "", inside: `${(m[1] ?? "").split(".").at(-2)}.${m[2]}` }];
  m = GO_FRAME.exec(l);
  if (m) return [{ name: m[1] ?? "", line: m[2] ?? "", inside: GO_IN.exec(before)?.[1] }];
  m = FRAME.exec(l);
  if (m) return [{ name: m[2] ?? "", line: m[3] ?? "", column: m[4], inside: m[1] }];
  m = TSC.exec(l);
  if (m) return [{ name: m[1] ?? "", line: m[2] ?? m[4] ?? "", column: m[3] ?? m[5], rest: l.slice(m[0].length) }];
  const all = [...l.matchAll(ANY)];
  return all.map((a) => ({
    name: a[1] ?? "", line: a[2] ?? a[4] ?? a[6] ?? a[8] ?? "", column: a[3] ?? a[5] ?? a[7] ?? a[9],
    // What follows it, else what stands in front of it; with several in one sentence, the sentence.
    rest: all.length > 1 ? l : [l.slice((a.index ?? 0) + a[0].length), l.slice(0, a.index)].find((s) => /\p{L}{2}/u.test(s)) ?? "",
  }));
}

const tidy = (s: string) => s.replace(/^[\s:,;)\]|\-–—>"'`]+/, "").replace(/[\s:,(\-–—|"'`]+$/, "").replace(/\s+/g, " ").slice(0, MAX_WORDS);

// ------------------------------------------------------------------ the text

export function placesInText(text: string): TextPlaces {
  const cut = text.length > MAX_TEXT, raw = text.slice(0, MAX_TEXT).split(/\r\n?|\n/), lines = raw.slice(0, MAX_LINES).map(plain);
  let more = cut || raw.length > MAX_LINES;
  const said = new Map<string, Problem[]>();
  // From the top, because the text does not say which folder it was printed in: `full` keeps that it is not known.
  for (const { file, problem } of flat(findProblems(lines.map((l) => l.line), { command: "", cwd: "/" }))) {
    const key = `${file.path}:${problem.line}`;
    said.set(key, [...(said.get(key) ?? []), problem]);
  }
  const places: TextPlace[] = [], seen = new Set<string>();
  let packages = 0, header: string | null = null, folder: string | null = null, before = "";
  const made: (string | null)[] = [];
  for (const { line: l, drive } of lines) {
    const make = MAKE_IN.exec(l), pnpm = PNPM_IN.exec(l);
    if (make || pnpm) {
      if (pnpm) folder = pnpm[1] ?? folder;
      else if (make?.[1] === "Entering") { made.push(folder); folder = make[2] ?? folder; }
      else folder = made.pop() ?? null;
      continue;
    }
    if (RUNTIME.test(l)) { packages++; continue; }
    const found = seenIn(l, header, before);
    if (!ESLINT_ROW.test(l)) header = ESLINT_FILE.exec(l)?.[1] ?? null;
    if (l.trim()) before = l.trim();
    for (const s of found) {
      const at = Number(s.line), column = Number(s.column ?? 0), name = s.name.trim();
      if (!Number.isSafeInteger(at) || at < 1 || !name || name.length > 400) continue;
      if (NOT_YOURS.test(name) || PACKAGES.test(name)) { packages++; continue; }
      const full = name.startsWith("/") || folder !== null, path = resolvePath(name, folder ?? "/"), known = said.get(`${path}:${at}`);
      const p = known?.find((x) => x.col === column) ?? known?.[0];
      const words = p?.message ?? (s.inside ? `In ${s.inside.replace(/^(?:async|new) /, "").slice(0, 80)}` : tidy(s.rest ?? ""));
      const key = `${path}:${at}:${words}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (places.length >= MAX_PLACES) { more = true; continue; }
      places.push({ path, full, ...(drive ? { drive } : {}), line: at, ...(column > 0 ? { column } : {}), words, warning: p?.kind === "warning" });
    }
  }
  return { places, packages, more };
}

/** "cart.ts, line 11". */
export const placeName = (p: Pick<TextPlace, "path" | "line">): string => `${p.path.split("/").pop()}, line ${p.line}`;
