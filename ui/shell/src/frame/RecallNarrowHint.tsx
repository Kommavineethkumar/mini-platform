// In the launcher's detail panel for a "Layouts I had" row: the way into the clue form (RecallClue.tsx), which is read later
// than this line about it (palette/late.ts).
import { Button, Kbd, formatShortcut } from "@mini/kit";

export function RecallNarrowHint({ onNarrow, thing = false, workspace }: { onNarrow: () => void; thing?: boolean; /** From the scoped search: the workspace the form starts in. */ workspace?: string }) {
  return (
    <div class="rcl-hint">
      {workspace
        ? <div class="muted">Not sure? Narrow it down by the apps that were open, roughly when, and the room, starting with only {workspace}. Press <Kbd>{formatShortcut("Tab")}</Kbd>.</div>
        : <div class="muted">Not sure? Narrow it down by the apps that were open, roughly when, and the room, or sketch where it was. Press <Kbd>{formatShortcut("Tab")}</Kbd>.</div>}
      {thing && <div class="muted"><Kbd>{formatShortcut("Enter")}</Kbd> opens it beside the pane you are in. <Kbd>{formatShortcut("Shift+Enter")}</Kbd> opens it here, in that pane's place.</div>}
      <div><Button size="sm" icon="search" onClick={onNarrow}>Narrow it down…</Button></div>
    </div>
  );
}
