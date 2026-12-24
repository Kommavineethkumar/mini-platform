// The first lines of a definition, for the card beside a name: up to where it ends, or the most that fits. No imports.

const indentOf = (l: string): number => /^\s*/.exec(l)?.[0].length ?? 0;

/** The lines from `start` (from 0) on, without the indent they share. `more`: the definition goes on. */
export function excerpt(all: readonly string[], start: number, most: number): { lines: string[]; more: boolean } {
  const first = all[start] ?? "", own = indentOf(first), out = [first];
  let depth = 0, ended = false;
  const count = (l: string) => { for (const c of l) if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth--; };
  count(first);
  // A block by its indent (Python, YAML, a heading's text has none), or by its brackets.
  const byIndent = depth <= 0 && /:\s*(#.*)?$/.test(first);
  for (let i = start + 1; i < all.length; i++) {
    const l = all[i] ?? "", blank = !l.trim();
    if (depth <= 0 && (blank ? !byIndent : indentOf(l) <= own)) { ended = true; break; }
    if (out.length >= most) break;
    out.push(l);
    count(l);
  }
  if (start + out.length >= all.length) ended = true;
  while (out.length > 1 && !out.at(-1)?.trim()) out.pop();
  const shared = Math.min(...out.filter((l) => l.trim()).map(indentOf));
  return { lines: out.map((l) => l.slice(Number.isFinite(shared) ? shared : 0)), more: !ended };
}
