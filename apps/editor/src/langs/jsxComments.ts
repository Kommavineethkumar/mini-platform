// Which marks a comment takes in the markup of React files (.jsx, .tsx). CodeMirror goes by the piece of text that starts there, so
// taking a comment out of markup wrote a second one around it, and a line of an attribute got marks that are only right between tags.
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension, Prec } from "@codemirror/state";

const CODE = { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } };
const BETWEEN_TAGS = { commentTokens: { block: { open: "{/*", close: "*/}" } } };

/** Whether what starts at `pos` stands between two tags: a text, a tag in another tag, a `{…}`. Not a part of a tag itself, nor code inside a `{…}`. */
function betweenTags(state: EditorState, pos: number): boolean {
  let node = syntaxTree(state).resolveInner(pos, 1);
  if (node.name === "JSXText") return true;
  while (node.parent && node.parent.from === pos) node = node.parent;
  return node.from === pos && node.parent?.name === "JSXElement";
}

export const jsxComments: Extension = Prec.high(EditorState.languageData.of((state, pos) => {
  // The start of a line stands for what the line begins with, as the command comments from there.
  const line = state.doc.lineAt(pos), first = line.from + (line.text.length - line.text.trimStart().length);
  return [betweenTags(state, pos < first && first < line.to ? first : pos) ? BETWEEN_TAGS : CODE];
}));
