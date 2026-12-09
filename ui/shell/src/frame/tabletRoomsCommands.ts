// Rooms on a tablet in the palette (labs.tabletrooms, state/tabletRoomsStore.ts). Spread into frame/commands.ts. Listed only
// in the tablet mode, which is never on with the lab off; run by name outside it (a stale menu), each does nothing.
import { paletteOpen, tabletMode } from "../state/store";
import { openRoomsSheet, pinSlideIn, setSlide, slideOpen, slideView } from "../state/tabletRoomsStore";

const run = (fn: () => void) => () => { if (!tabletMode.peek()) return; paletteOpen.value = false; fn(); };

export const TABLET_SHEET = "tabletrooms.sheet";
export const TABLET_SLIDE = "tabletrooms.slide";

export const TABLET_COMMANDS: Record<string, () => void> = {
  [TABLET_SHEET]: run(() => { openRoomsSheet(); }),
  [TABLET_SLIDE]: run(() => { setSlide(); }),
  "tabletrooms.pinLeft": run(() => { pinSlideIn(0); }),
  "tabletrooms.pinRight": run(() => { pinSlideIn(1); }),
};

export const TABLET_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: TABLET_SHEET, title: "Show rooms as cards", sub: "Every room as the screen it makes; tap one to go there", keywords: ["rooms", "room", "cards", "sheet", "tablet", "switch room", "touch", "labs"], icon: "columns", available: () => tabletMode.value },
  { name: TABLET_SLIDE, title: "Show or hide the slide-over", sub: "The third pane waits on the right edge; bring it out or put it back", keywords: ["slide-over", "slide over", "third pane", "side card", "tablet", "rooms"], icon: "sidepanel", available: () => tabletMode.value && !!slideView() },
  { name: "tabletrooms.pinLeft", title: "Pin the slide-over in on the left", sub: "It takes the left pane's place; that pane waits in the slide-over", keywords: ["pin", "slide-over", "left", "tablet", "split"], icon: "pin", available: () => tabletMode.value && !!slideView() && slideOpen.value },
  { name: "tabletrooms.pinRight", title: "Pin the slide-over in on the right", sub: "It takes the right pane's place; that pane waits in the slide-over", keywords: ["pin", "slide-over", "right", "tablet", "split"], icon: "pin", available: () => tabletMode.value && !!slideView() && slideOpen.value },
];
