// Suggestions as you write (Labs, `labsFinishLine`), the CodeMirror half: faint words after the caret, and the keys that take them.
// They are drawn, never in the document. Any other key, a press or a moved caret puts them away; typing what they say goes on in them.
import { completionStatus } from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from "@codemirror/view";
import { nextWord } from "./model";
import { finishSlot } from "./slot";

interface Ghost { at: number; text: string }
const put = StateEffect.define<string | null>();

class GhostWidget extends WidgetType {
  constructor(readonly text: string) { super(); }
  override eq(o: GhostWidget): boolean { return o.text === this.text; }
  toDOM(): HTMLElement { const el = document.createElement("span"); el.className = "cm-finish"; el.textContent = this.text; el.setAttribute("aria-hidden", "true"); return el; }
  override ignoreEvent(): boolean { return false; }
}

const field = StateField.define<Ghost | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(put)) return e.value ? { at: tr.state.selection.main.head, text: e.value } : null;
    if (!value) return null;
    if (!tr.docChanged) return tr.selection && tr.state.selection.main.head !== value.at ? null : value;
    // Typed on as suggested: what is left of it stays, with nothing asked again.
    let next: Ghost | null = null, only = true;
    tr.changes.iterChanges((from, to, _a, _b, ins) => {
      const t = ins.toString();
      if (from === value.at && to === from && value.text.startsWith(t) && only) next = value.text.length > t.length ? { at: from + t.length, text: value.text.slice(t.length) } : null; else next = null;
      only = false;
    });
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => (v ? Decoration.set(Decoration.widget({ widget: new GhostWidget(v.text), side: 1 }).range(v.at)) : Decoration.none)),
});
/** Not under the list of words: that one was asked for, and its keys are its own. */
const shown = (state: EditorState): Ghost | null => { const g = state.field(field, false) ?? null; return g && completionStatus(state) === null ? g : null; };
export const ghostNow = (state: EditorState): string | null => shown(state)?.text ?? null;
export function putGhost(view: EditorView, text: string | null): void { if (view.state.field(field, false) !== undefined && (text || view.state.field(field, false))) view.dispatch({ effects: put.of(text) }); }

function take(view: EditorView, part: (text: string) => string): boolean {
  const g = shown(view.state);
  if (!g) return false;
  const text = part(g.text), rest = g.text.slice(text.length), at = g.at + text.length;
  view.dispatch({ changes: { from: g.at, insert: text }, selection: { anchor: at }, effects: put.of(rest || null), userEvent: "input.complete", scrollIntoView: true });
  return true;
}

export interface FinishCalls {
  /** The text was typed in, or the caret went elsewhere (`typed` false). */
  onTurn(view: EditorView, typed: boolean): void;
  /** Escape put one away. */
  onLeave(): void;
}
const extension = (calls: FinishCalls, tabLeaves: (v: EditorView) => boolean): Extension => [
  field,
  Prec.highest(keymap.of([
    { key: "Tab", run: (v) => !tabLeaves(v) && take(v, (t) => t) },
    { key: "Mod-ArrowRight", run: (v) => take(v, nextWord) },
    { key: "Escape", run: (v) => { if (!shown(v.state)) return false; putGhost(v, null); calls.onLeave(); return true; } },
  ])),
  EditorView.updateListener.of((u) => {
    if (u.docChanged) calls.onTurn(u.view, u.transactions.some((tr) => tr.isUserEvent("input.type") || tr.isUserEvent("input.complete") || tr.isUserEvent("delete.backward")));
    else if (u.selectionSet || (u.focusChanged && !u.view.hasFocus)) calls.onTurn(u.view, false);
  }),
  ViewPlugin.define((view) => {
    const away = () => { putGhost(view, null); };
    view.contentDOM.addEventListener("blur", away);
    return { destroy: () => { view.contentDOM.removeEventListener("blur", away); } };
  }),
];
/** Into the buffer in front, or (null) out of it. */
export function finishIn(view: EditorView, calls: FinishCalls | null, tabLeaves: (v: EditorView) => boolean = () => false): void {
  const now = view.state.field(field, false) !== undefined;
  if (calls) view.dispatch({ effects: finishSlot.reconfigure(extension(calls, tabLeaves)) }); else if (now) view.dispatch({ effects: finishSlot.reconfigure([]) });
}
