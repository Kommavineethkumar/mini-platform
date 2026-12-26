// Bold, Italic and Link for the words selected in a Markdown file, at the start of the bar that comes up for a selection.
import type { EditorView } from "@codemirror/view";
import { formatShortcut, ToolbarButton, ToolbarGroup, ToolbarSeparator } from "@mini/kit";
import { type EditorCore, loadedEditorCore } from "./editorCoreLazy";

export function TextMarkButtons({ view }: { view: { readonly current: EditorView | null } }) {
  // The words stay selected and the keyboard stays in the text, so a second mark or the link's address can follow at once.
  const run = (command: (core: EditorCore) => ReturnType<EditorCore["toggleMark"]>) => () => {
    const v = view.current, core = loadedEditorCore();
    if (!v || !core) return;
    command(core)(v);
    v.focus();
  };
  return (<>
    <ToolbarGroup label="Text">
      <ToolbarButton size="sm" label="Bold" title={`Bold (${formatShortcut("Mod+B")})`} glyph={<b aria-hidden="true">B</b>} onClick={run((core) => core.toggleMark("bold"))} />
      <ToolbarButton size="sm" label="Italic" title={`Italic (${formatShortcut("Mod+I")})`} glyph={<i aria-hidden="true">I</i>} onClick={run((core) => core.toggleMark("italic"))} />
      <ToolbarButton size="sm" label="Link" icon="link" onClick={run((core) => core.toggleLink)} />
    </ToolbarGroup>
    <ToolbarSeparator />
  </>);
}
