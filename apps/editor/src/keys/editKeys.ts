// The editing keys CodeMirror leaves out or does otherwise than people expect. The rest are its own (keys/list.ts names them).
import { toggleComment } from "@codemirror/commands";
import { selectSelectionMatches } from "@codemirror/search";
import { EditorSelection } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";
import { shapeNow } from "../indent/indentField";

/** Every place that says what is selected; with nothing selected, the word the caret is on. */
export function selectAllLike(view: EditorView): boolean {
  const { state } = view, { main } = state.selection;
  if (main.empty) {
    const word = state.wordAt(main.head);
    if (!word) return false;
    // Whole words only, as pressing Mod+D on a word goes from one to the next.
    const said = state.sliceDoc(word.from, word.to), text = state.doc.toString(), ranges = [];
    let at = 0;
    for (let i = text.indexOf(said); i >= 0; i = text.indexOf(said, i + said.length)) {
      const w = state.wordAt(i);
      if (w?.from !== i || w.to !== i + said.length) continue;
      if (ranges.length >= 1_000) return false; // CodeMirror's own limit; some of them would be worse than none
      if (i === word.from) at = ranges.length;
      ranges.push(EditorSelection.range(i, i + said.length));
    }
    view.dispatch({ selection: EditorSelection.create(ranges, at), userEvent: "select.search.matches" });
    return true;
  }
  return selectSelectionMatches(view);
}

export const editKeys = (cb: { onNoComment?(): void }): KeyBinding[] => [
  // Mini's window takes Mod+Shift+L for its Look panel before an app sees it, so the other key editors have for this is the one listed.
  { key: "Mod-F2", run: selectAllLike, preventDefault: true },
  { key: "Mod-Shift-l", run: selectAllLike, preventDefault: true },
  { key: "Mod-/", run: (view) => {
    if (toggleComment(view)) return true;
    // A file Mini knows and that has no comments (JSON): said here, or the key would open Mini's own list of shortcuts.
    if (!shapeNow(view.state).lang) return false;
    cb.onNoComment?.();
    return true;
  } },
];
