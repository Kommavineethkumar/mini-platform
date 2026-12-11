// "Change it by pointing" in the palette (labs.point, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on;
// run by name while it is off (a stale menu or shortcut), it does nothing.
//
// "Change this…" (the hub's "palette command 'Change this…'"; pointFocus.ts) opens the panel of the part the keyboard was in before
// the palette opened. It waits one frame after closing the palette, so focus is back where the person was when it looks.
import { paletteOpen } from "../../state/store";
import { canPoint, pointPhase, startPointing } from "./point";
import { changeThis } from "./pointFocus";

export const POINT_COMMAND = "point.start";
export const POINT_THIS_COMMAND = "point.this";

const later = (fn: () => void) => { if (typeof requestAnimationFrame === "function") requestAnimationFrame(fn); else setTimeout(fn, 16); };

export const POINT_COMMANDS: Record<string, () => void> = {
  [POINT_COMMAND]: () => { if (!canPoint()) return; paletteOpen.value = false; startPointing(); },
  [POINT_THIS_COMMAND]: () => { if (!canPoint()) return; paletteOpen.value = false; later(() => { changeThis(); }); },
};

export const POINT_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: POINT_COMMAND, title: "Change it by pointing", sub: "Point at a part of Mini to see the settings that style it", keywords: ["point", "pointing", "change", "this", "part", "style", "look", "settings", "sidebar", "top bar", "island", "pane", "what is this", "labs"], icon: "wand", available: canPoint },
  { name: POINT_THIS_COMMAND, title: "Change this…", sub: "Show the settings of the part you are working in, by the keyboard", keywords: ["change this", "this part", "here", "settings here", "focus", "keyboard", "part", "pane", "style", "point", "labs"], icon: "wand", available: () => canPoint() && pointPhase.value === "off" },
];
