// Every use of a name: which lines of a text have it as a whole word, in code, and which only say it in a comment or a string.
import { snippet } from "../search";
import { mask } from "./mask";
import { type Family, type Place, familyOf } from "./model";

export interface UseLine { line: number; col: number; text: string; ranges: [number, number][]; /** Only said here: in a comment or a string. */ said?: boolean; /** It is given a value here, as a language program says. */ set?: boolean }
export interface UseFile { path: string; lines: UseLine[]; /** There are more lines than are listed. */ more?: boolean }
export const MAX_LINES_PER_FILE = 200;
export const MAX_LINES = 2_000;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A name of a style sheet is written without its dot in a page, and its dashes belong to it. */
export const isStyle = (name: string): boolean => /^(--|[.#])/.test(name);
export function wordPattern(name: string, family: Family | null): RegExp {
  if (!isStyle(name)) return new RegExp(`(?<![\\p{L}\\p{N}_$])${esc(name)}(?![\\p{L}\\p{N}_$])`, "gu");
  return new RegExp(`(?<![\\w-])${esc(family === "css" || name.startsWith("--") ? name : name.slice(1))}(?![\\w-])`, "g");
}

/** Where `name` stands in `text`, each with whether it is only said there. For a style, a page's strings are where it is used. */
export function placesOf(path: string, text: string, name: string): { from: number; said: boolean }[] {
  const family = familyOf(path), re = wordPattern(name, family);
  if (!re.test(text)) return [];
  re.lastIndex = 0;
  const masked = family && family !== "md" ? mask(text, family, path) : text, style = isStyle(name) && family !== "css", out: { from: number; said: boolean }[] = [];
  for (const m of text.matchAll(re)) {
    const code = masked.startsWith(m[0], m.index);
    // In a script `card` alone is some other name; `"card"` is the style.
    if (style && !name.startsWith("--")) { if (!code && !isComment(text, masked, m.index)) out.push({ from: m.index, said: false }); continue; }
    out.push({ from: m.index, said: !code && !(style && !isComment(text, masked, m.index)) });
  }
  return out;
}
/** Blanked, and no quote opens before it on what is left of its line: a comment. */
function isComment(text: string, masked: string, at: number): boolean {
  for (let i = at; i >= 0; i--) { const c = masked[i]; if (c !== undefined && c !== " " && c !== "\n") return !/["'`]/.test(c); if (c === "\n" && text[i] === "\n" && /^\s*(\*|\/\/)/.test(text.slice(i + 1, i + 40))) return true; }
  return true;
}

/** The lines that hold those places, each once. */
export function linesOf(text: string, places: readonly { from: number; to?: number; said?: boolean }[], length: number, max = MAX_LINES_PER_FILE): { lines: UseLine[]; more: boolean } {
  const lines: UseLine[] = [];
  let line = 1, start = 0;
  for (let i = 0; i < places.length;) {
    const at = places[i]?.from ?? 0;
    for (let nl = text.indexOf("\n", start); nl >= 0 && nl < at; nl = text.indexOf("\n", start)) { line++; start = nl + 1; }
    const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl, own: [number, number][] = [];
    let said = true;
    for (; i < places.length && (places[i]?.from ?? 0) < end; i++) { const p = places[i]; if (p) { own.push([p.from - start, (p.to ?? p.from + length) - start]); if (!p.said) said = false; } }
    if (!own.length) { i++; continue; }
    if (lines.length >= max) return { lines, more: true };
    lines.push({ line, col: (own[0]?.[0] ?? 0) + 1, ...snippet(text.slice(start, end), own), ...(said ? { said } : {}) });
  }
  return { lines, more: false };
}
export function usesInText(path: string, text: string, name: string): UseFile | null {
  const places = placesOf(path, text, name);
  if (!places.length) return null;
  const { lines, more } = linesOf(text, places, isStyle(name) && familyOf(path) !== "css" && !name.startsWith("--") ? name.length - 1 : name.length);
  return { path, lines, ...(more ? { more } : {}) };
}

/** The rows as they are shown: where it is defined first, then each file, without the lines already shown as the definition. */
export function arrange(files: readonly UseFile[], defs: readonly Place[], quiet: boolean): { defs: (Place & { ranges: [number, number][] })[]; files: UseFile[]; hidden: number } {
  const isDef = new Set(defs.map((d) => `${d.path}:${d.line}`));
  let hidden = 0;
  const out: UseFile[] = [], own = new Map<string, UseLine>();
  for (const f of files) {
    const lines = f.lines.filter((l) => { const key = `${f.path}:${l.line}`; if (isDef.has(key)) { own.set(key, l); return false; } if (l.said && !quiet) { hidden++; return false; } return true; });
    if (lines.length) out.push({ ...f, lines });
  }
  return { defs: defs.map((d) => { const l = own.get(`${d.path}:${d.line}`); return { ...d, text: l?.text ?? d.text, ranges: l?.ranges ?? [] }; }), files: out, hidden };
}
