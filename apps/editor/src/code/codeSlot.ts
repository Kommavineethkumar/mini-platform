// Code help (Labs, `labsCode`): the place kept for it in every buffer's setup, empty while the lab is off. Part of the editor chunk;
// what goes in it (codeField.ts) is not.
import { Compartment, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export const codeSlot = new Compartment();
/** Put `extension` in the buffer on screen, or (null) take it out; nothing happens when it is so already. */
export function fillCodeSlot(view: EditorView, extension: Extension | null): void {
  const now = codeSlot.get(view.state), next = extension ?? [];
  if (now === undefined || now === next || (!extension && Array.isArray(now) && !now.length)) return;
  view.dispatch({ effects: codeSlot.reconfigure(next) });
}
