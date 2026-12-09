// "Change it by pointing" in the palette (labs.point, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on;
// run by name while it is off (a stale menu or shortcut), it does nothing.
import { paletteOpen } from "../../state/store";
import { canPoint, startPointing } from "./point";

export const POINT_COMMAND = "point.start";

export const POINT_COMMANDS: Record<string, () => void> = {
  [POINT_COMMAND]: () => { if (!canPoint()) return; paletteOpen.value = false; startPointing(); },
};

export const POINT_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: POINT_COMMAND, title: "Change it by pointing", sub: "Point at a part of Mini to see the settings that style it", keywords: ["point", "pointing", "change", "this", "part", "style", "look", "settings", "sidebar", "top bar", "island", "pane", "what is this", "labs"], icon: "wand", available: canPoint },
];
