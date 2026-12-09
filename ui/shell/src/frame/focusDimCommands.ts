// Focus dims the world in the palette (labs.focusdim, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is
// on; run by name while it is off (a stale menu or shortcut), each does nothing.
import { labFocusDim } from "../state/labSignals";
import { endFocus, focusDigest, focusRun, lightPane, openFocusSheet, showFocusDigest, startFocus } from "../state/focusDim";
import { focusLit } from "../state/focusDimSignals";
import { focusedId, paletteOpen } from "../state/store";

export const FOCUS_START = "focusdim.start";
export const FOCUS_START_NOW = "focusdim.startNow";
export const FOCUS_END = "focusdim.end";
export const FOCUS_LIGHT = "focusdim.light";
export const FOCUS_DIGEST = "focusdim.digest";

const gated = (run: () => void) => () => { if (!labFocusDim.peek()) return; paletteOpen.value = false; run(); };

export const FOCUS_DIM_COMMANDS: Record<string, () => void> = {
  [FOCUS_START]: gated(openFocusSheet),
  [FOCUS_START_NOW]: gated(() => { startFocus(); }),
  [FOCUS_END]: gated(() => { void endFocus("you"); }),
  [FOCUS_LIGHT]: gated(() => lightPane()),
  [FOCUS_DIGEST]: gated(showFocusDigest),
};

const WORDS = ["focus", "focus block", "dim", "dim the world", "scrim", "heads down", "deep work", "hold", "notices", "notifications", "labs"];

export const FOCUS_DIM_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: FOCUS_START, title: "Start a focus block…", sub: "Choose the pane to keep lit, how long and how dark; notices wait for the end", keywords: [...WORDS, "start", "begin"], icon: "eye", available: () => labFocusDim.value && !focusRun.value },
  { name: FOCUS_START_NOW, title: "Focus on this pane", sub: "Start a block with your last choices, keeping the focused pane lit", keywords: [...WORDS, "this pane", "now"], icon: "eye", available: () => labFocusDim.value && !focusRun.value },
  { name: FOCUS_END, title: "End the focus block now", sub: "Bring the light back and see what waited, each one press to open", keywords: [...WORDS, "end", "stop", "back"], icon: "eye", available: () => labFocusDim.value && !!focusRun.value },
  { name: FOCUS_LIGHT, title: "Light this pane instead", sub: "Keep the focused pane lit for the rest of the block", keywords: [...WORDS, "switch", "light", "move"], icon: "eye", available: () => labFocusDim.value && !!focusRun.value && !!focusedId.value && focusLit.value !== focusedId.value },
  { name: FOCUS_DIGEST, title: "What waited during the last block", sub: "The last focus block's digest: what waited for you and what was held", keywords: [...WORDS, "digest", "what did i miss", "missed", "summary"], icon: "history", available: () => labFocusDim.value && !focusRun.value && !!focusDigest.value },
];
