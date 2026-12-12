// One island as a controller in the palette (labs.islandcc, state/islandControlsStore.ts): the visible way to open the control
// centre, for anyone who does not press and hold, and while the Pointer tail stands in for the island's pill. Spread into
// frame/commands.ts. Listed only while the lab is on; run by name while it is off (a stale menu), it does nothing.
import { labIslandControls } from "../state/labSignals";
import { openControls } from "../state/islandControlsStore";
import { paletteOpen } from "../state/store";

export const CC_OPEN = "islandcc.open";

export const CC_COMMANDS: Record<string, () => void> = {
  // After the palette has closed and given focus back, so the control centre keeps it.
  [CC_OPEN]: () => { if (!labIslandControls.peek()) return; paletteOpen.value = false; setTimeout(() => { openControls(); }, 0); },
};

export const CC_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: CC_OPEN, title: "Open the island controls", sub: "Mic, Do Not Disturb, Presenting and Pause all, in the island's place", keywords: ["island", "control centre", "control center", "controls", "mic", "do not disturb", "presenting", "pause all", "resume all", "labs"], icon: "gear", available: () => labIslandControls.value },
];
