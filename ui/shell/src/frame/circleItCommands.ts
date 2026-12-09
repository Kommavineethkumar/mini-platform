// Circle it in the palette (labs.circleit, state/circleitStore.ts): the typed twins of a loop and a strike, on the block at the
// cursor in the focused Notes pane. They put the same question as the pen (Do it / Not that) and act only on Do it. Spread
// into frame/commands.ts. Listed only while the lab is on and a Notes pane has focus; run by name while it is off (a stale
// menu or shortcut), each does nothing. Arrows and scribbles already have their twins: the ports and the cable's list.
import { labCircleIt } from "../state/labSignals";
import { inkAtCaret } from "../state/circleitStore";
import { NOTES_APP } from "../state/cables";
import { focused, paletteOpen } from "../state/store";

export const CIRCLE_PICK = "circleit.pick";
export const CIRCLE_CUT = "circleit.cut";

const gated = (kind: "loop" | "strike") => () => { if (!labCircleIt.peek()) return; paletteOpen.value = false; void inkAtCaret(kind); };

export const CIRCLE_COMMANDS: Record<string, () => void> = {
  [CIRCLE_PICK]: gated("loop"),
  [CIRCLE_CUT]: gated("strike"),
};

const WORDS = ["circle it", "ink", "pen", "paragraph", "list item", "block", "notes", "labs"];
const inNotes = () => labCircleIt.value && focused.value?.appId === NOTES_APP;

export const CIRCLE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: CIRCLE_PICK, title: "Pick the paragraph at the cursor", sub: "What a loop with the pen does: select the paragraph or list item in Notes, after you confirm", keywords: [...WORDS, "pick", "select", "loop", "circle"], icon: "edit", available: inNotes },
  { name: CIRCLE_CUT, title: "Cut the paragraph at the cursor", sub: "What a strike with the pen does: take it out of the note, after you confirm, with Undo", keywords: [...WORDS, "cut", "strike", "delete paragraph", "remove"], icon: "edit", available: inNotes },
];
