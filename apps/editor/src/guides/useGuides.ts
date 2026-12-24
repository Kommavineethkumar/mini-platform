// See how code is nested (Labs, `labsGuides`), the Editor's half: puts it in the buffer in front while the switch is on, and
// takes it out again when it goes off. Off, nothing of it is loaded.
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";

/** `front`: the file in front. */
export function useGuides(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null): void {
  const on = useLabSwitch("labsGuides");
  useEffect(() => {
    const core = loadedEditorCore(), v = view.current;
    if (!core || !v || !front) return;
    const has = () => { const x = core.guidesSlot.get(v.state); return Array.isArray(x) ? x.length > 0 : !!x; };
    if (!on) { if (has()) v.dispatch({ effects: core.guidesSlot.reconfigure([]) }); return; }
    let gone = false;
    void import("./guidesField").then(({ guides }) => {
      if (gone || view.current !== v || active.current !== front || has()) return;
      v.dispatch({ effects: core.guidesSlot.reconfigure(guides) });
    }, () => { /* the next file tries again */ });
    return () => { gone = true; };
  }, [on, front, view, active]);
}
