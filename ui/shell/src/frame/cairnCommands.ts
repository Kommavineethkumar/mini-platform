// Cairn in the palette (labs.cairn, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on; run by name
// while it is off (a stale menu or shortcut), it does nothing.
import { labCairn } from "../state/labs";
import { draftFor, paneInfo, stonesOpen } from "../state/cairnStore";
import { focused, paletteOpen, toast } from "../state/store";

export const CAIRN_OPEN = "cairn.open";
export const CAIRN_DRAFT = "cairn.draft";

/** The focused pane, when a stone can be drafted for it (an app's pane, not a shell page or a private one). */
const draftable = () => { const f = focused.value; const info = f ? paneInfo(f) : null; return !!info && !info.private; };

export const CAIRN_COMMANDS: Record<string, () => void> = {
  [CAIRN_OPEN]: () => { if (!labCairn.peek()) return; paletteOpen.value = false; stonesOpen.value = true; },
  [CAIRN_DRAFT]: () => {
    if (!labCairn.peek()) return;
    paletteOpen.value = false;
    const f = focused.peek();
    const info = f ? paneInfo(f) : null;
    if (!info || info.private) { toast(info?.private ? "Private panes never get a stone." : "There is no app pane here to leave a stone for.", { icon: "info" }); return; }
    const s = draftFor(info, "left");
    if (!s) { toast("You already kept a stone for this, or said it was not what you were doing today.", { icon: "info" }); return; }
    stonesOpen.value = true;
  },
};

export const CAIRN_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: CAIRN_OPEN, title: "Stones", sub: "Where you were and what you were about to do, drafted when you left a pane", keywords: ["stones", "stone", "cairn", "hand off", "handoff", "pick up", "where was i", "resume", "continue", "labs"], icon: "bookmark", available: () => labCairn.value },
  { name: CAIRN_DRAFT, title: "Leave a stone here", sub: "Draft a stone for this pane now; it stays on this computer until you keep it", keywords: ["stone", "cairn", "leave", "mark", "bookmark", "come back", "later", "labs"], icon: "bookmark", available: () => labCairn.value && draftable() },
];
