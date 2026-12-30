// Finding your way in a long file: the functions, classes, headings and keys of a text with where each one ends, so a line can
// be told what it is inside of. Built on "Go to a part"'s reading (../parts/parts); a language that has no rule there is read by
// its indents (../guides/model). Pure: no view, no Editor.
import { nameOf } from "../guides/model";
import { leadOf } from "../indent/convert";
import type { Indent } from "../indent/detect";
import type { Lang } from "../langs/names";
import { type PartKind, type Tree, parents, partRule, partsOf } from "../parts/parts";

export type SectionKind = "heading" | "function" | "class" | "type" | "group" | "selector" | "key";
export interface Section {
  name: string;
  kind: SectionKind;
  /** Where its name is. */
  from: number;
  /** Where it begins and ends. */
  start: number;
  end: number;
  depth: number;
  /** The one it sits in, or -1. */
  parent: number;
  /** 1-based, the line its name is on. */
  line: number;
}

/** What a kind is called, for a tooltip and a screen reader. */
export const KIND_NAME: Record<SectionKind, string> = { heading: "Heading", function: "Function", class: "Class", type: "Type", group: "Group", selector: "Selector", key: "Key" };
/** The sign drawn for a kind: letters, so they say something without a colour. */
export const KIND_SIGN: Record<SectionKind, string> = { heading: "#", function: "ƒ", class: "C", type: "T", group: "{}", selector: ".", key: "K" };

/** More than this and nothing is worked out: the text is data, not something a person finds their way in by names. */
const MAX_SECTIONS = 6_000;

const BEFORE = /^(?:(?:export|default|declare|abstract|public|private|protected|internal|static|final|sealed|open|data|async|unsafe|partial|const|pub(?:\([^)]*\))?)\s+)*/;
const WORD = /^(class|struct|trait|impl|object|protocol|extension|actor|record|interface|type|enum|union|namespace|module|mod|package)(?![\w$])/;

/** What a piece of code is, by the words it begins with. */
export function kindOf(rule: PartKind | null, text: string): SectionKind {
  if (rule === "heading" || rule === "selector" || rule === "key") return rule;
  const word = WORD.exec(text.trimStart().replace(BEFORE, ""))?.[1];
  if (!word) return "function";
  if (word === "namespace" || word === "module" || word === "mod" || word === "package") return "group";
  return word === "interface" || word === "type" || word === "enum" || word === "union" ? "type" : "class";
}

interface Line { from: number; to: number; text: string }
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  for (let at = 0; at <= text.length;) { const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl; out.push({ from: at, to: end, text: text.slice(at, end) }); if (nl < 0) break; at = nl + 1; }
  return out;
}
/** The line a position is on, from 0. */
function lineIndex(lines: readonly Line[], pos: number): number {
  let lo = 0, hi = lines.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((lines[mid]?.from ?? 0) <= pos) lo = mid; else hi = mid - 1; }
  return lo;
}

/** The sections of `text`, in the file's order. `shape`: how the file is indented, and its language. */
export function sectionsOf(text: string, name: string, tree: Tree | null, shape: { indent: Indent; lang: Lang }): Section[] {
  const rule = partRule(name);
  if (rule?.kind === "column") return [];
  if (!rule) return NO_NAMES.has(shape.lang) ? [] : byIndent(text, shape.indent.size);
  const parts = partsOf(text, name, tree);
  if (!parts.length || parts.length > MAX_SECTIONS) return [];
  const lines = linesOf(text), up = parents(parts), ext = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase();
  // Without a tree a part goes on until the next one that is no deeper: one look back over the open ones, not one per pair.
  const until = new Array<number>(parts.length).fill(text.length), open: number[] = [];
  parts.forEach((p, i) => {
    while (open.length && (parts[open.at(-1) ?? 0]?.depth ?? 0) >= p.depth) until[open.pop() ?? 0] = p.start;
    open.push(i);
  });
  return parts.map((p, i): Section => {
    let end = p.to ?? until[i] ?? text.length;
    if (p.to === undefined) {
      const first = lineIndex(lines, p.start);
      // A terminal heading also owns the final empty line; a following heading owns its own start.
      const boundary = rule.kind === "heading" && end === text.length ? end : end - 1;
      let last = Math.max(first, lineIndex(lines, Math.max(p.start, boundary)));
      if (ext === "py" || ext === "pyi") last = pythonEnd(lines, lineIndex(lines, p.from), last);
      else if (ext === "go") last = goEnd(lines, first, last);
      // A heading keeps the empty lines before the next one: who writes there is still under it.
      if (rule.kind !== "heading") while (last > first && !lines[last]?.text.trim()) last--;
      end = lines[last]?.to ?? end;
    }
    const at = lines[p.line - 1];
    return { name: p.name, kind: kindOf(rule.kind, rule.kind === "code" ? text.slice(p.start, Math.min(p.start + 200, at?.to ?? text.length)) || p.name : p.name), from: p.from, start: p.start, end: Math.max(end, p.from), depth: p.depth, parent: up[i] ?? -1, line: p.line };
  });
}

/** A `def` ends before the first line that is no further in than it, brackets of its own signature aside. */
function pythonEnd(lines: readonly Line[], first: number, last: number): number {
  const own = leadOf(lines[first]?.text ?? "", 4).cols;
  let end = first;
  for (let i = first + 1; i <= last; i++) {
    const text = lines[i]?.text ?? "";
    if (!text.trim()) continue;
    if (leadOf(text, 4).cols <= own && !/^\s*[)\]}]/.test(text)) break;
    end = i;
  }
  return end;
}
/** A Go function or type ends at the bracket at the edge of the line, or on its own line. */
function goEnd(lines: readonly Line[], first: number, last: number): number {
  if (!/[{(]\s*(?:\/\/.*)?$/.test(lines[first]?.text ?? "")) return first;
  for (let i = first + 1; i <= last; i++) if (/^[})]/.test(lines[i]?.text ?? "")) return i;
  return last;
}

/** Kinds of file that have no functions or classes to name. */
const NO_NAMES = new Set<Lang>([null, "markdown", "json", "jsonc", "css", "html", "xml", "yaml", "toml", "ini", "diff", "ignore", "sql", "makefile", "dockerfile", "nginx"]);
/** How many lines a signature may go on for. */
const SIGNATURE = 12;

/** For a language with no reading of its own: what is named and has something further in under it. */
export function byIndent(text: string, tabSize: number): Section[] {
  const lines = linesOf(text), out: Section[] = [], open: { at: number; cols: number }[] = [];
  let lastFull = 0;
  const close = (cols: number, line: number, closer: boolean) => {
    while (open.length && (open.at(-1)?.cols ?? -1) >= cols) {
      const o = open.pop(), s = o && out[o.at];
      if (s && o) s.end = lines[closer && o.cols === cols ? line : lastFull]?.to ?? s.end;
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i] as Line, { cols, chars } = leadOf(l.text, tabSize), code = l.text.slice(chars);
    if (!code) continue;
    // `) {` and a `{` alone go on with what is above them.
    if (/^(?:[)\]]|\{)/.test(code) && open.length && open.at(-1)?.cols === cols && !/^[)\]]\s*;?\s*$/.test(code)) { lastFull = i; continue; }
    const closer = /^(?:[}\])]|end\b|fi\b|done\b|esac\b)/.test(code);
    close(cols, i, closer);
    lastFull = i;
    if (closer) continue;
    let tail = code;
    if (/[({,]\s*$|\)\s*$/.test(code) && !/\{\s*$/.test(code)) for (let j = i + 1; j < Math.min(lines.length, i + SIGNATURE); j++) {
      const next = lines[j]?.text ?? "", lead = leadOf(next, tabSize), rest = next.slice(lead.chars);
      if (!rest) break;
      if (lead.cols < cols || (lead.cols === cols && !/^[)\]{]/.test(rest))) break;
      if (lead.cols === cols) { tail = rest; break; }
    }
    const name = nameOf(code, tail);
    if (!name) continue;
    if (out.length >= MAX_SECTIONS) return [];
    const parent = open.at(-1);
    out.push({ name, kind: kindOf(null, code), from: l.from + chars + Math.max(0, code.indexOf(name.split(".").at(-1) ?? name)), start: l.from, end: l.to, depth: open.length, parent: parent ? parent.at : -1, line: i + 1 });
    open.push({ at: out.length - 1, cols });
  }
  close(-1, lines.length - 1, false);
  return out;
}

/** The sections around a position, the outermost first, as places in `list`. */
export function chainAt(list: readonly Section[], pos: number): number[] {
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid]?.start ?? Infinity) <= pos) lo = mid + 1; else hi = mid; }
  let at = lo - 1;
  while (at >= 0 && (list[at]?.end ?? -1) < pos) at = list[at]?.parent ?? -1;
  const out: number[] = [];
  for (; at >= 0; at = list[at]?.parent ?? -1) out.unshift(at);
  return out;
}

/** The ones that stand beside `at`, itself included; the outermost for -1. */
export const besideOf = (list: readonly Section[], at: number): number[] => { const up = at < 0 ? -1 : list[at]?.parent ?? -1; return list.flatMap((s, i) => (s.parent === up ? [i] : [])); };

/** One line that stays at the top: which section, and how far it has been pushed up by the end of what it names (0 to -height). */
export interface Kept { at: number; push: number }

/**
 * The lines that stay at the top of the view. `y`: how far the text is scrolled; `height`: of a line; `top` and `bottom`: where
 * a position's line is drawn. The one that is ending is pushed out by its own last line, so nothing jumps.
 */
export function keptAt(list: readonly Section[], y: number, height: number, max: number, where: { at(y: number): number; top(pos: number): number; bottom(pos: number): number }): Kept[] {
  const out: Kept[] = [];
  for (let i = 0; i < max; i++) {
    const edge = y + i * height, chain = chainAt(list, where.at(edge + 1)).filter((n) => { const s = list[n]; return !!s && where.bottom(s.end) > where.bottom(s.from) + 1; });
    const at = chain[i], s = at === undefined ? undefined : list[at];
    if (s === undefined || at === undefined || where.top(s.from) >= edge) break;
    // Another one took this place meanwhile: it is not inside what is already kept.
    if (i > 0 && chain[i - 1] !== out[i - 1]?.at) break;
    const left = where.bottom(s.end) - edge;
    out.push({ at, push: Math.min(0, left - height) });
    if (left < height) break;
  }
  return out;
}
