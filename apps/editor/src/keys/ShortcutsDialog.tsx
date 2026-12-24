// "Keyboard shortcuts" in More: the keys of everything the Editor lists (App.tsx `everyAction`), as this computer writes them, and the
// one choice about them: what Tab does.
import { useState } from "preact/hooks";
import { ActionKeys } from "@mini/kit/src/actions/ActionKeys";
import type { Action } from "@mini/kit/src/actions/model";
import { GROUPS } from "./list";
import "./keys.css";

export function ShortcutsDialog({ actions, tabLeaves, onTab, onClose }: { actions: readonly Action[]; /** Tab moves on to the next control now, instead of indenting. */ tabLeaves: boolean; onTab: () => void; onClose: () => void }) {
  const [leaves, setLeaves] = useState(tabLeaves);
  return (
    <ActionKeys actions={actions} groups={GROUPS} onClose={onClose}>
      <label class="ed-keys-tab"><input type="checkbox" checked={leaves} onChange={() => { onTab(); setLeaves(!leaves); }} />Tab leaves the code instead of indenting</label>
    </ActionKeys>
  );
}
