// The part of a file a line is in, in words: "in total", "near total", "under “Install”". Apart, so that a file is only read this
// closely (its language and syntax tree) when the card needs the name.
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { loadLang } from "../lang";
import { partAt, partRule, partsOf } from "../parts/parts";
import { langOf } from "../paths";

const TREE_MS = 300;

export async function partHere(name: string, text: string, line: number): Promise<string | undefined> {
  const rule = partRule(name);
  if (!rule || rule.kind === "column") return undefined;
  const lang = rule.tree ? await loadLang(langOf(name)) : null;
  const state = EditorState.create({ doc: text, ...(lang ? { extensions: lang } : {}) }), l = state.doc.line(Math.min(Math.max(1, line), state.doc.lines));
  const pos = l.from + (l.text.length - l.text.trimStart().length);
  const tree = rule.tree ? ensureSyntaxTree(state, l.to, TREE_MS) : null;
  if (rule.tree && !tree) return undefined;
  const parts = partsOf(state.doc.toString(), name, tree), part = parts[partAt(parts, l.to)];
  if (!part) return undefined;
  if (rule.kind === "heading") return `under “${part.name}”`;
  if (part.line === line) return `in ${part.name}`;
  // In it only when some piece of the code holds both the name and the line.
  for (let n = tree?.resolveInner(pos, 1) ?? null; n?.parent; n = n.parent) if (n.from <= part.from && n.to >= pos) return `in ${part.name}`;
  return `near ${part.name}`;
}
