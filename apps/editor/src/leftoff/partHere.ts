// The part of a file a line is in, with the word that is true of it: in, near, or under a heading. Apart, so that a file is only read this
// closely (its language and syntax tree) when the card needs the name.
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { loadLang } from "../lang";
import { partAt, partRule, partsOf } from "../parts/parts";
import { langOf } from "../paths";
import type { LeftOff } from "./model";

const TREE_MS = 300;

export async function partHere(name: string, text: string, line: number): Promise<NonNullable<LeftOff["edit"]>["part"]> {
  const rule = partRule(name);
  if (!rule || rule.kind === "column") return undefined;
  const lang = rule.tree ? await loadLang(langOf(name)) : null;
  const state = EditorState.create({ doc: text, ...(lang ? { extensions: lang } : {}) }), l = state.doc.line(Math.min(Math.max(1, line), state.doc.lines));
  const pos = l.from + (l.text.length - l.text.trimStart().length);
  const tree = rule.tree ? ensureSyntaxTree(state, l.to, TREE_MS) : null;
  if (rule.tree && !tree) return undefined;
  const parts = partsOf(state.doc.toString(), name, tree), part = parts[partAt(parts, l.to)];
  if (!part) return undefined;
  if (rule.kind === "heading") return { word: "under", name: part.name };
  if (part.line === line) return { word: "in", name: part.name };
  // In it only when some piece of the code holds both the name and the line.
  for (let n = tree?.resolveInner(pos, 1) ?? null; n?.parent; n = n.parent) if (n.from <= part.from && n.to >= pos) return { word: "in", name: part.name };
  return { word: "near", name: part.name };
}
