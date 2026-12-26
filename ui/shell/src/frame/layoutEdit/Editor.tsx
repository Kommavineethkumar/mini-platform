// The layout editor's components, loaded only while editing (LayoutEditHost.tsx imports this file on demand). Applying a saved
// layout never needs it: that is state/layoutEdit.ts and frameLink.ts.
import { askingDiscard, phase, saveOpen } from "../../state/layoutEdit";
import { Inspector } from "./Inspector";
import { DiscardDialog, SaveDialog } from "./SaveDialog";
import { ScopeOverlay } from "./ScopeOverlay";
import { ShellEditor } from "./ShellEditor";
import { EditToolbar, ScopeBar } from "./Toolbar";
import "./layoutEdit.css";

export default function Editor() {
  const ph = phase.value;
  if (ph === "off") return null;
  return (
    <div class="mle" data-mle-ui="" data-exit-host="">
      <ShellEditor />
      <ScopeOverlay />
      {ph === "scope" ? <ScopeBar /> : <EditToolbar />}
      {ph === "editing" && <Inspector />}
      {saveOpen.value && <SaveDialog />}
      {askingDiscard.value && <DiscardDialog />}
      <span class="sr-only" role="status" aria-live="polite">{ph === "scope" ? "Layout editor. Choose what to edit, then press Enter." : "Editing the layout. Escape goes back."}</span>
    </div>
  );
}
