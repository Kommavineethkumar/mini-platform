// Cue sheet in the palette (labs.cuesheet; state/cueSheetStore.ts). Spread into frame/commands.ts. Listed only while the lab
// is on and you are in a Room; run by name while it is off (a stale menu), each does nothing. The sheet's own key, ⌘⇧G
// (Ctrl+Shift+G elsewhere; state/shortcutsModel.ts DEFAULT_KEYS, handled in frame/Frame.tsx), runs `cuesheet.go`: it opens
// the sheet, then steps to the next cue.
import { nextIndex, prevIndex } from "../state/cueSheet";
import { addCueFromDesk, closeCueSheet, cueKey, cueOpen, cueRoom, cueScrub, cueSheet, nextCue, prevCue, putDeskBack, startCueSheet } from "../state/cueSheetStore";
import { labCueSheet } from "../state/labs";
import { paletteOpen } from "../state/store";

export const CUE_OPEN = "cuesheet.open";
export const CUE_NEXT = "cuesheet.next";
export const CUE_PREV = "cuesheet.prev";
export const CUE_ADD = "cuesheet.add";
export const CUE_CLOSE = "cuesheet.close";
export const CUE_PUT_BACK = "cuesheet.putBack";
export const CUE_GO = "cuesheet.go";
/** The cue sheet's own key: ⌘⇧G on a Mac, Ctrl+Shift+G elsewhere (state/shortcutsModel.ts DEFAULT_KEYS). */
export const CUE_SHORTCUT = "Mod+Shift+G";

const run = (fn: () => void) => () => { if (!labCueSheet.peek() || !cueRoom.peek()) return; paletteOpen.value = false; fn(); };

export const CUESHEET_COMMANDS: Record<string, () => void> = {
  [CUE_OPEN]: run(() => { if (startCueSheet()) cueOpen.value = true; }),
  [CUE_NEXT]: run(() => { nextCue(); }),
  [CUE_PREV]: run(() => { prevCue(); }),
  [CUE_ADD]: run(() => { addCueFromDesk(); }),
  [CUE_CLOSE]: run(() => { closeCueSheet(); }),
  [CUE_PUT_BACK]: run(() => { putDeskBack(); }),
  // The key works outside a Room too, to say a cue sheet needs one.
  [CUE_GO]: () => { if (!labCueSheet.peek()) return; paletteOpen.value = false; cueKey(); },
};

const inRoom = () => !!cueRoom.value;
const KW = ["cue sheet", "cue", "meeting", "agenda", "labs"];

export const CUESHEET_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: CUE_OPEN, title: "Open the cue sheet", sub: "This Room's meeting as a run of cues: arrangements, briefs for the Agent and minutes", keywords: [...KW, "minutes", "open"], icon: "list", available: inRoom },
  { name: CUE_GO, title: "Cue sheet: open, then next cue", sub: "The cue sheet's key: the first press opens the sheet, each press after steps to the next cue", keywords: [...KW, "key", "shortcut", "open", "next", "go"], icon: "list",
    available: inRoom, shortcut: CUE_SHORTCUT },
  { name: CUE_NEXT, title: "Next cue", sub: "Set the desk to the next cue's arrangement, in one undo step", keywords: [...KW, "next", "forward", "advance", "start"], icon: "right",
    available: () => { const s = cueSheet.value; return inRoom() && !!s && cueScrub.value === null && (nextIndex(s) !== null); } },
  { name: CUE_PREV, title: "Previous cue", sub: "Set the desk back to the cue before", keywords: [...KW, "previous", "back"], icon: "left",
    available: () => { const s = cueSheet.value; return inRoom() && !!s && cueScrub.value === null && prevIndex(s) !== null; } },
  { name: CUE_ADD, title: "Add a cue from this desk", sub: "A new cue at the end, arranged as your panes are now", keywords: [...KW, "add", "new cue", "capture"], icon: "plus", available: inRoom },
  { name: CUE_CLOSE, title: "Close the cue sheet", sub: "End the meeting; the minutes stay with the Room", keywords: [...KW, "close", "end", "finish"], icon: "check",
    available: () => inRoom() && cueSheet.value?.live != null },
  { name: CUE_PUT_BACK, title: "Put my desk back", sub: "The panes you had before the meeting started", keywords: [...KW, "put back", "restore", "desk"], icon: "refresh",
    available: () => { const s = cueSheet.value; return inRoom() && !!s?.before && s.live === null; } },
];
