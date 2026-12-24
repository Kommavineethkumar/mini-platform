// Pointer tail in the palette (labs.pointertail, state/pointerTailStore.ts): the visible way to unfurl it, for anyone who does
// not press and hold or know Shift+Esc. Spread into frame/commands.ts. Listed only while the tail is the status (the lab on, the
// window focused, not touch); run by name while it is not (a stale menu), it does nothing.
import { openTail, tailShown } from "../state/pointerTailStore";
import { labPointerTail } from "../state/labSignals";
import { paletteOpen } from "../state/store";

export const TAIL_UNFURL = "pointertail.unfurl";

export const TAIL_COMMANDS: Record<string, () => void> = {
  // After the palette has closed and given focus back, so the menu keeps it.
  [TAIL_UNFURL]: () => { if (!labPointerTail.peek() || !tailShown.peek()) return; paletteOpen.value = false; setTimeout(() => { openTail(); }, 0); },
};

export const TAIL_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: TAIL_UNFURL, title: "Show running work beside the pointer", sub: "What is running, each with Stop and Steer; an approval opens its usual card", keywords: ["unfurl the pointer tail", "pointer tail", "tail", "status", "running", "stop", "steer", "agent run", "download", "timer", "labs"], icon: "agent", available: () => labPointerTail.value && tailShown.value, shortcut: "Shift+Escape" },
];
