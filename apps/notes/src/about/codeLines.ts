// The lines of a file a note names, for `notes.about.v1` asked with `code: true`: the Editor shows beside a line which notes keep it.
// Pure, like ./match.ts, and read from the note's text alone:
//  - a piece of code kept from the Editor (code/block.ts writes it): a quoted block with its source line under it. Its text comes along,
//    so the lines can be found again after the file changed;
//  - the path with a line in running text: "src/prices.ts:12", "src/prices.ts:12-18", "src/prices.ts, line 12".

export interface CodeLines { line: number; to: number; text?: string }
/** Pieces of one note, and characters of code in one answer. */
export const MAX_PIECES = 8, MAX_CODE = 200_000;
const MAX_LINES = 2_000, MAX_LINE = 10_000_000;

const AFTER = /^(?::(\d{1,8})(?:-(\d{1,8}))?(?![\d:]*\w)|:(\d{1,8}):\d+|, (?:line (\d{1,8})|lines (\d{1,8})[–-](\d{1,8}))(?!\d))/;
const BEFORE = /(?:^|[\s([<>{"'`*_~|“‘«])$/, QUOTED = /^\s{0,3}>\s?(.*)$/, FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** The block of code right above a source line, or undefined when anything else is in its quote. */
function codeAbove(lines: readonly string[], source: number): string | undefined {
  const inner: string[] = [];
  for (let n = source - 1; n >= 0; n--) { const q = QUOTED.exec(lines[n] ?? "")?.[1]; if (q === undefined) break; inner.unshift(q); }
  while (inner.length && !inner[inner.length - 1]?.trim()) inner.pop();
  const mark = FENCE.exec(inner[0] ?? "")?.[1], close = FENCE.exec(inner[inner.length - 1] ?? "");
  if (!mark || inner.length < 3 || close?.[1]?.[0] !== mark[0] || (close?.[1]?.length ?? 0) < mark.length || close?.[2]?.trim()) return undefined;
  const code = inner.slice(1, -1).join("\n");
  return code.trim() ? code : undefined;
}

/** Each place `text` names in the file at `path`, once, in order. */
export function codeLines(text: string, path: string): CodeLines[] {
  const out: CodeLines[] = [], seen = new Set<string>(), lines = text.split(/\r\n?|\n/);
  lines.forEach((l, n) => {
    for (let at = l.indexOf(path); at >= 0 && out.length < MAX_PIECES; at = l.indexOf(path, at + 1)) {
      const m = BEFORE.test(l.slice(0, at)) ? AFTER.exec(l.slice(at + path.length)) : null;
      if (!m) continue;
      const line = Number(m[1] ?? m[3] ?? m[4] ?? m[5]), to = Number(m[2] ?? m[6] ?? line);
      if (line < 1 || to < line || to - line > MAX_LINES || to > MAX_LINE || seen.has(`${line}-${to}`)) continue;
      seen.add(`${line}-${to}`);
      const code = /^\s{0,3}>\s*—\s*Source:/.test(l) ? codeAbove(lines, n) : undefined;
      out.push({ line, to, ...(code ? { text: code } : {}) });
    }
  });
  return out;
}
