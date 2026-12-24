// Live code in a note (Labs, `labsCodeNotes`), the Editor's half: "Save to Notes" for the selected lines, and the light on the
// lines a note leads back to. The switch only decides whether the Editor offers the first; the way back always works.
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { useRef } from "preact/hooks";
import { selectionOf } from "../ask";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import { extname } from "../paths";
import { lightPlace } from "../placeLight";
import { codeCapture, keptLines, notKept, partName } from "./send";

/** The file in front, as its tab says. */
export interface FrontFile { path: string; name: string; lang?: string | null; draft?: boolean; unavailable?: boolean }

const picked = (state: EditorState, path: string) => {
  const s = selectionOf(state, path);
  return s && keptLines(state.doc, s.startLine, s.endLine);
};

export function useCodeNotes(view: { readonly current: EditorView | null }) {
  const on = useLabSwitch("labsCodeNotes"), busy = useRef(false);
  return {
    on,
    /** Why the selected lines can't be kept, or null. */
    why: (file: FrontFile): string | null => notKept(file, view.current && picked(view.current.state, file.path)),
    async send(file: FrontFile): Promise<void> {
      const state = view.current?.state, kept = state && picked(state, file.path);
      if (!state || !kept || busy.current || notKept(file, kept)) return;
      busy.current = true;
      try {
        // As the lines read now, saved or not.
        const to = codeCapture(file.path, kept, extname(file.name) || file.lang || undefined, await partName(file.path, state.doc.toString(), kept));
        if (to) mini.ui.openView(to); else mini.ui.toastError("These lines can't be kept in a note.");
      } catch { mini.ui.toastError("Could not open Notes. Try again."); } finally { busy.current = false; }
    },
  };
}

/** Light lines `line` to `to` of the open file for a moment. `stillThere`: whether the view still shows that file. */
export function lightLines(v: EditorView | null, line: number, to: number, stillThere: () => boolean): void {
  const core = loadedEditorCore();
  if (!core || !v || !stillThere()) return;
  const { doc } = v.state, last = doc.line(Math.min(Math.max(line, to), doc.lines));
  if (line > doc.lines) return;
  lightPlace(doc.line(line).from, last.to, (lit) => v.dispatch({ effects: core.placeLitEffect.of(lit) }), stillThere);
}
