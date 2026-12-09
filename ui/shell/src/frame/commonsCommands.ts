// Standing in the Commons in the palette (labs.commons, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab
// is on; run by name while it is off (a stale menu), each does nothing.
import { labCommons } from "../state/labs";
import { closeCommons, commonsOpen, openCommons, setArrangement } from "../state/commonsStore";
import { layoutMode } from "../state/layoutModeModel";
import { paletteOpen } from "../state/store";
import { ARRANGEMENTS, ARRANGEMENT_NAMES, type Arrangement } from "../state/commons";

export const COMMONS_OPEN = "commons.open";
export const COMMONS_CLOSE = "commons.close";
const arrangeName = (a: Arrangement) => `commons.arrange.${a}`;

const run = (fn: () => void) => () => { if (!labCommons.peek()) return; paletteOpen.value = false; fn(); };

export const COMMONS_COMMANDS: Record<string, () => void> = {
  [COMMONS_OPEN]: run(() => { openCommons(); }),
  [COMMONS_CLOSE]: run(closeCommons),
  ...Object.fromEntries(ARRANGEMENTS.map((a) => [arrangeName(a), run(() => { if (openCommons()) setArrangement(a); })])),
};

export const COMMONS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  { name: COMMONS_OPEN, title: "Stand in the Commons", sub: "The panes on screen stand around you; the one you face is the focused pane", keywords: ["commons", "stand", "around me", "arc", "ring", "wall", "turn", "spatial", "face a pane", "labs"], icon: "columns", available: () => labCommons.value && !commonsOpen.value && layoutMode.value === "shell" },
  { name: COMMONS_CLOSE, title: "Back to the panes", sub: "Leave the Commons; every pane is where it was", keywords: ["commons", "back", "panes", "leave", "close"], icon: "lay2", available: () => labCommons.value && commonsOpen.value },
  ...ARRANGEMENTS.map((a) => ({
    name: arrangeName(a), title: `Commons: stand the cards in ${a === "arc" ? "an" : "a"} ${ARRANGEMENT_NAMES[a]}`, sub: a === "ring" ? "All the way round you; some cards stand behind you" : a === "wall" ? "Close together in front of you" : "A gentle curve in front of you",
    keywords: ["commons", a, "arrange", "cards", "stand"], icon: "columns", available: () => labCommons.value && layoutMode.value === "shell",
  })),
];
