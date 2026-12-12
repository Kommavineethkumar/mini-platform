// Rehearsal in the palette (labs.rehearse, frame/Rehearse.tsx). Spread into frame/commands.ts. Listed only while the lab is on,
// and it brings the getting-started list back even after it was put away.
import { labRehearse } from "../state/labSignals";
import { paletteOpen } from "../state/store";
import { openRehearsal } from "./Rehearse";

export const REHEARSE_OPEN = "rehearse.open";

export const REHEARSE_COMMANDS: Record<string, () => void> = {
  [REHEARSE_OPEN]: () => {
    if (!labRehearse.peek()) return;
    paletteOpen.value = false;
    openRehearsal();
  },
};

export const REHEARSE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] = [
  {
    name: REHEARSE_OPEN,
    title: "Getting started",
    sub: "The short list of first steps, each shown done on your screen before you try it",
    keywords: ["getting started", "start", "onboarding", "tour", "first steps", "checklist", "rehearsal", "show me", "learn", "labs"],
    icon: "wand",
    available: () => labRehearse.value,
  },
];
