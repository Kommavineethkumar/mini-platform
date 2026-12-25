// The code of a task (Labs, `labsTask`): the parts of a file (../parts/parts.ts) with the lines they run over, so changes inside one
// function or section can be one place, named after it. Loaded when a file is saved with something to keep.
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { loadLang } from "../lang";
import { langOf } from "../paths";
import { partRule, partsOf } from "../parts/parts";
import type { Span } from "./model";

type SyntaxNode = NonNullable<ReturnType<typeof ensureSyntaxTree>>["topNode"];
const TREE_MS = 300;
/** A longer file is not read this closely: its places have no names. */
const MAX_TEXT = 1_500_000;
/** What holds other parts rather than being one piece of work: two changes far apart in it stay two places. */
const HOLDS = /^(Class|Interface|Enum|Namespace|Impl|Trait|Mod)/, HOLDS_LINE = /^\s*class\b/;

/** `name`: the file's name, which says its kind. */
export async function spansOf(name: string, text: string): Promise<Span[]> {
  const rule = partRule(name);
  if (!rule || rule.kind === "column" || text.length > MAX_TEXT) return [];
  const lang = rule.tree ? await loadLang(langOf(name)) : null;
  const { doc } = EditorState.create({ doc: text }), tree = lang ? ensureSyntaxTree(EditorState.create({ doc, extensions: lang }), doc.length, TREE_MS) : null;
  if (rule.tree && !tree) return [];
  const plain = doc.toString(), parts = partsOf(plain, name, tree), lines = doc.toJSON();
  /** The last line before the next part that `ends` this one, without the empty ones. */
  const before = (i: number, ends: (depth: number) => boolean): number => {
    let to = (parts.slice(i + 1).find((p) => ends(p.depth))?.line ?? lines.length + 1) - 1;
    const line = parts[i]?.line ?? 1;
    while (to > line && !lines[to - 1]?.trim()) to--;
    return to;
  };
  return parts.map((p, i): Span => {
    const line = doc.lineAt(p.start).number, span = { name: p.name, line, depth: p.depth };
    if (tree) {
      const s = p.start + (/^\s*/.exec(plain.slice(p.start, p.from))?.[0].length ?? 0), node = outermost(tree.resolveInner(s, 1), s);
      const holds = rule.kind === "selector" ? (parts[i + 1]?.depth ?? 0) > p.depth : HOLDS.test(node.name);
      return { ...span, to: Math.max(line, doc.lineAt(node.to).number), ...(holds ? { holds: true as const } : {}) };
    }
    if (rule.kind === "heading") return { ...span, to: before(i, (depth) => depth <= p.depth) };
    if (/\.toml$/i.test(name)) return { ...span, to: before(i, () => true) };
    return { ...span, to: indented(lines, line), ...(HOLDS_LINE.test(lines[line - 1] ?? "") ? { holds: true as const } : {}) };
  });
}

/** The widest piece of the code that begins at `at`, the whole file aside. */
function outermost(from: SyntaxNode, at: number): SyntaxNode {
  let node = from;
  for (let up = node.parent; up?.parent && (up.from === at || node.from > at); up = up.parent) node = up;
  return node;
}

/** Where a part ends that goes on for as long as its lines are indented further than its first, or close a bracket. */
function indented(lines: readonly string[], line: number): number {
  const deep = (s: string) => s.length - s.trimStart().length, own = deep(lines[line - 1] ?? "");
  let to = line;
  for (let n = line + 1; n <= lines.length; n++) {
    const s = lines[n - 1] ?? "";
    if (!s.trim()) continue;
    if (deep(s) <= own && !(deep(s) === own && /^\s*[)\]}]/.test(s))) break;
    to = n;
  }
  return to;
}
