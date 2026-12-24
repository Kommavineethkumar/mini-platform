// Desk Tape in the palette (labs.tape, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab is on; run by
// name while it is off (a stale menu or shortcut), each does nothing.
import { labTape } from "../state/labs";
import { forgetTapeSpan, openTape, rewindOpen } from "../state/deskTapeStore";
import { paletteOpen } from "../state/store";

export const TAPE_REWIND = "tape.rewind";
export const TAPE_OPEN = "tape.open";
export const TAPE_FORGET_HOUR = "tape.forgetHour";
export const TAPE_FORGET_TODAY = "tape.forgetToday";

const run = (fn: () => void) => () => { if (!labTape.peek()) return; paletteOpen.value = false; fn(); };

export const TAPE_COMMANDS: Record<string, () => void> = {
  [TAPE_REWIND]: run(() => { rewindOpen.value = true; }),
  [TAPE_OPEN]: run(openTape),
  [TAPE_FORGET_HOUR]: run(() => { forgetTapeSpan("hour"); }),
  [TAPE_FORGET_TODAY]: run(() => { forgetTapeSpan("today"); }),
};

export const TAPE_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: TAPE_REWIND, title: "Rewind the desk", sub: "Scrub back through how the panes were arranged today and put the desk back", keywords: ["rewind", "desk", "tape", "time", "history", "scrub", "go back", "earlier", "layout", "arrangement", "undo", "labs"], icon: "history", available: () => labTape.value },
  { name: TAPE_OPEN, title: "Desk history", sub: "Earlier moments of your desk in the sidebar: layout and addresses, never what was in the panes", keywords: ["tape", "film", "time ribbon", "ribbon", "desk", "history", "moments", "labs"], icon: "history", available: () => labTape.value },
  { name: TAPE_FORGET_HOUR, title: "Delete the last hour of the desk history", sub: "Remove every desk moment from the last 60 minutes on this device", keywords: ["forget", "tape", "hour", "delete", "clear", "privacy", "desk history"], icon: "trash", available: () => labTape.value },
  { name: TAPE_FORGET_TODAY, title: "Delete today's desk history", sub: "Remove every desk moment since midnight on this device", keywords: ["forget", "tape", "today", "delete", "clear", "privacy", "desk history"], icon: "trash", available: () => labTape.value },
];
