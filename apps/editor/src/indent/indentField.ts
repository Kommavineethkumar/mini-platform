// A file's own indentation in CodeMirror: what Tab, Enter and the menu write, how wide a tab is drawn, pasted code laid out
// where it lands, and the whole file turned from one kind into another as one Undo step.
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { ensureSyntaxTree, indentUnit, syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, type Extension, Facet, StateEffect } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import type { Lang } from "../langs/names";
import { convertIndent, leadOf } from "./convert";
import { type Indent, indentUnitOf } from "./detect";
import { landing, pasteAsIs, reindent } from "./paste";

export interface Shape { indent: Indent; lang: Lang }
const shapeOf = Facet.define<Shape, Shape>({ combine: (v) => v[0] ?? { indent: { tabs: false, size: 2 }, lang: null } });
export const shapeNow = (state: EditorState): Shape => state.facet(shapeOf);

export const indentCompartment = new Compartment();
export const indentExtension = (s: Shape): Extension => [shapeOf.of(s), indentUnit.of(indentUnitOf(s.indent)), EditorState.tabSize.of(s.indent.size)];

/** The file was turned into this indentation; Undo turns the menu back with the text. */
const turned = StateEffect.define<{ to: Indent; was: Indent }>();

export interface IndentCallbacks {
  /** The file's indentation was changed with its text, or that was undone. */
  onTurned?(view: EditorView, to: Indent): void;
  /** An empty file got its first text from a paste. */
  onFilled?(view: EditorView): void;
}

/** Every line's indentation written the `to` way, as one Undo step. How many lines changed. */
export function convertFile(view: EditorView, from: Indent, to: Indent): number {
  const changes = convertIndent(view.state.doc.toString(), from, to);
  view.dispatch({ changes, effects: turned.of({ to, was: shapeNow(view.state).indent }), annotations: isolateHistory.of("full"), userEvent: "format" });
  return changes.length;
}

/** More than this is a file dropped in, not a piece of code moved. */
const PASTE_MAX = 400_000;
const TREE_MS = 30;
const TEXT = /comment|string|template|heredoc|docstring/i;

/** Whether `pos` is inside a text or a comment, where white space is part of what is written. */
function inText(state: EditorState, pos: number): boolean {
  for (let n: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (/interpolation/i.test(n.name)) return false;
    if (TEXT.test(n.name) && n.from < pos && n.to >= pos) return true;
  }
  return false;
}

const nearest = (state: EditorState, line: number, dir: 1 | -1): string | null => {
  for (let n = line, left = 200; n >= 1 && n <= state.doc.lines && left > 0; n += dir, left--) { const { text } = state.doc.line(n); if (text.trim()) return text; }
  return null;
};

function settle(u: ViewUpdate, cb: IndentCallbacks): void {
  const { view, startState: was, state } = u, { indent, lang } = shapeNow(state);
  if (!was.doc.toString().trim()) { cb.onFilled?.(view); return; }
  if (pasteAsIs(lang) || was.selection.ranges.length !== 1) return;
  let from = -1, to = -1, parts = 0;
  u.changes.iterChanges((_a, _b, f, t) => { from = f; to = t; parts++; });
  if (parts !== 1 || to - from > PASTE_MAX || inText(was, was.selection.main.from)) return;
  const line = state.doc.lineAt(from), last = state.doc.lineAt(to), pasted = state.sliceDoc(from, to);
  if (line.number === last.number) return;
  const lead = state.sliceDoc(line.from, from), alone = !lead.trim(), before = leadOf(lead, indent.size).cols;
  let target: number | null = before;
  if (alone && !before) {
    const after = state.sliceDoc(to, last.to);
    // A whole line put above another one goes as far in as that one.
    target = after.trim() ? leadOf(after, indent.size).cols : landing(nearest(state, line.number - 1, -1), nearest(state, last.number + 1, 1), indent);
  }
  if (target === null) return;
  const keep = new Set<number>();
  // Inside a text over several lines the white space is the text's own; Python's are mostly notes that belong to the code.
  const tree = lang === "python" ? null : ensureSyntaxTree(state, to, TREE_MS);
  if (tree?.topNode.type.name !== "Document") for (let n = line.number + 1; tree && n <= last.number; n++) {
    const at = state.doc.line(n).from;
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(at, 1); node; node = node.parent) if (/String|Heredoc/.test(node.name) && node.from < at && node.to > at) { keep.add(n - line.number); break; }
  }
  const changes = reindent(pasted, { alone, before, target }, indent, lang, keep).map((c) => ({ from: from + c.from, to: from + c.to, insert: c.insert }));
  // A step of its own: one Undo gives the text as it was copied.
  if (changes.length) view.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "format.paste" });
}

/** Goes after every other listener: what it changes is told to all of them after the paste itself. */
export function indentListener(cb: IndentCallbacks): Extension {
  // Only a real paste: a seam's own changes (App.tsx) say `input.paste` too, and must stay exactly as they were sent.
  const pasting = new WeakSet<EditorView>();
  return [
    invertedEffects.of((tr) => tr.effects.filter((e) => e.is(turned)).map((e) => turned.of({ to: e.value.was, was: e.value.to }))),
    EditorView.domEventHandlers({ paste: (_e, view) => { pasting.add(view); setTimeout(() => pasting.delete(view)); return false; } }),
    EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(turned)) cb.onTurned?.(u.view, e.value.to);
      if (u.docChanged && pasting.has(u.view) && u.transactions.length === 1 && u.transactions[0]?.isUserEvent("input.paste")) { pasting.delete(u.view); settle(u, cb); }
    }),
  ];
}
