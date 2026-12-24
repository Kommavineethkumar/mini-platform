// Circle it in the palette (labs.circleit, state/circleitStore.ts): the typed twins of a loop and a strike, on the block at the
// cursor in the focused Notes or Editor pane. They put the same question as the pen (Do it / Not that) and act only on Do it.
// Spread into frame/commands.ts. Listed only while the lab is on and a Notes or Editor pane has focus; run by name while it
// is off (a stale menu or shortcut), each does nothing. Arrows and scribbles already have their twins: the ports and the
// cable's list. While the last ink command can still be undone (a short while after its prompt closed), the bar offers
// its Undo too.
import { labCircleIt } from "../state/labSignals";
import { INK_BLOCK_APPS, inkAtCaret, inkUndo, inkUndoKept } from "../state/circleitStore";
import { focused, paletteOpen } from "../state/store";

export const CIRCLE_PICK = "circleit.pick";
export const CIRCLE_CUT = "circleit.cut";
export const CIRCLE_UNDO = "circleit.undo";

const gated = (kind: "loop" | "strike") => () => { if (!labCircleIt.peek()) return; paletteOpen.value = false; void inkAtCaret(kind); };

export const CIRCLE_COMMANDS: Record<string, () => void> = {
  [CIRCLE_PICK]: gated("loop"),
  [CIRCLE_CUT]: gated("strike"),
  [CIRCLE_UNDO]: () => { if (!labCircleIt.peek()) return; paletteOpen.value = false; void inkUndo(); },
};

const WORDS = ["circle it", "ink", "pen", "paragraph", "list item", "line", "block", "notes", "editor", "labs"];
const inNotes = () => labCircleIt.value && INK_BLOCK_APPS.has(focused.value?.appId ?? "");
const canUndo = () => labCircleIt.value && !!inkUndoKept.value;

export const CIRCLE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: CIRCLE_PICK, title: "Pick the paragraph at the cursor", sub: "What a loop with the pen does: select the paragraph or list item in Notes, after you confirm", keywords: [...WORDS, "pick", "select", "loop", "circle"], icon: "edit", available: inNotes },
  { name: CIRCLE_CUT, title: "Cut the paragraph at the cursor", sub: "What a strike with the pen does: take it out of the note or file, after you confirm, with Undo", keywords: [...WORDS, "cut", "strike", "delete paragraph", "remove"], icon: "edit", available: inNotes },
  { name: CIRCLE_UNDO, title: "Undo the last pen command", sub: "Put back what the last cut, connect or disconnect changed, for a short while after it", keywords: [...WORDS, "undo", "put back", "uncut", "unplug", "plug back"], icon: "history", available: canUndo },
];
