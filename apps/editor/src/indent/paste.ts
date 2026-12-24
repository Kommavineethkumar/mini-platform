// Pasted code, moved to where it lands: the block keeps its own shape, starts as far in as the place it was put, and its steps
// become the file's own. No imports but how indentation is written.
import { type LineChange, leadAs, leadOf } from "./convert";
import { detectIndent, type Indent } from "./detect";
import type { Lang } from "../langs/names";

/** Kinds of text where white space is the writer's own, or means nothing. */
export const pasteAsIs = (lang: Lang): boolean => lang === null || lang === "markdown" || lang === "diff" || lang === "ignore" || lang === "ini";

const CLOSES = /^(?:[})\]]|<\/|(?:end|fi|done|esac)\b)/;

/** How the pasted lines step in: by their own look, or by the smallest difference between two of them. */
function stepOf(lines: readonly string[], lang: Lang, file: Indent): Indent {
  const seen = detectIndent(lines.join("\n"), lang);
  if (seen) return seen.tabs ? { tabs: true, size: file.tabs ? file.size : seen.size } : seen;
  if (lines.some((l) => l.startsWith("\t"))) return { tabs: true, size: 4 };
  const cols = [...new Set(lines.slice(1).filter((l) => l.trim()).map((l) => leadOf(l, 1).cols))].sort((a, b) => a - b);
  const least = Math.min(...cols.slice(1).map((c, i) => c - (cols[i] ?? 0)));
  return least >= 2 && least <= 8 ? { tabs: false, size: least } : file.tabs ? { tabs: false, size: 4 } : file;
}

/** A first line that the next one goes on from, and a next one that says so. */
const ON = /[,=+\-*\\&|]\s*$/, FROM = /^(?:[.?:]|&&|\|\|)/;
const OPENS = /[{([:>]\s*$|\b(?:do|then)\s*$/;
const ONE: Indent = { tabs: false, size: 1 };

/**
 * The lines of `pasted` (as they are in the file, so the first one is without the text before it) laid out from `target`
 * columns in. `alone`: nothing but white space stands before it on its first line, `before` columns of it. `keep`: lines
 * (from 0) that are inside a text and stay as they are. Offsets are into `pasted`; nothing is changed where it is not sure.
 */
export function reindent(pasted: string, at: { alone: boolean; before: number; target: number }, file: Indent, lang: Lang, keep: ReadonlySet<number> = new Set()): LineChange[] {
  // In YAML the text after a dash is lined up with it, so columns are kept one by one.
  const lines = pasted.split("\n"), yaml = lang === "yaml", step = yaml ? ONE : stepOf(lines, lang, file), own = yaml ? ONE : file;
  const all = lines.map((l, i) => { const { cols, chars } = leadOf(l, yaml ? file.size : step.size); return { i, l, cols, chars, code: l.slice(chars).trimEnd() }; });
  const full = all.filter((x) => x.code && !keep.has(x.i)), first = full[0], rest = full.slice(1);
  if (!first || lines.length < 2 || (!rest.length && !at.alone)) return [];
  // How far in the block was where it came from. Copied from its first letter on, its first line no longer says; then the
  // line that is least far in does, unless every line hangs from the first.
  let base = first.cols;
  if (first.i === 0 && first.cols === 0 && rest.length) {
    const least = Math.min(...rest.map((x) => x.cols)), next = rest[0], hangs = next?.cols === least && !CLOSES.test(next.code);
    if (hangs && least > 0 && (ON.test(first.code) || FROM.test(next.code))) return [];
    const inward = yaml ? (/^-\s/.test(first.code) && !/^-\s/.test(next?.code ?? "") ? 2 : /:$/.test(first.code) ? 2 : 0) : OPENS.test(first.code) ? step.size : 0;
    base = hangs ? Math.max(0, least - inward) : least;
  }
  const out: LineChange[] = [];
  let pos = 0;
  for (const x of all) {
    const from = pos;
    pos += x.l.length + 1;
    if (!x.code || keep.has(x.i) || (x.i === 0 && !at.alone)) continue;
    // The first line follows the white space that is already there.
    const lead = x.i === 0 ? leadAs(Math.max(0, at.target - at.before), own, own) : leadAs(at.target, own, own) + leadAs(Math.max(0, x.cols - base), step, own);
    if (lead !== x.l.slice(0, x.chars)) out.push({ from, to: from + x.chars, insert: lead });
  }
  return out;
}

/**
 * How far in a block lands on a line that does not say (the caret stands at its very start). `above`, `under`: the nearest
 * lines with something on them. Null when it could be either of two places, and then the block stays as it is.
 */
export function landing(above: string | null, under: string | null, file: Indent): number | null {
  const a = above === null ? 0 : leadOf(above, file.size).cols, u = under === null ? null : leadOf(under, file.size).cols;
  if (above !== null && OPENS.test(above.trimEnd())) return a + file.size;
  if (u !== null && under !== null && CLOSES.test(under.trimStart())) return u + file.size;
  return u === a ? a : null;
}
