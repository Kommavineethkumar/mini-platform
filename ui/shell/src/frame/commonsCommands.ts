// Standing in the Commons in the palette (labs.commons, state/labs.ts). Spread into frame/commands.ts. Listed only while the lab
// is on; run by name while it is off (a stale menu or shortcut), each does nothing. Its own key, ⌘⇧H (Ctrl+Shift+H), runs
// `commons.toggle` (frame/Frame.tsx; state/shortcutsModel.ts DEFAULT_KEYS, so Settings › Shortcuts can move it).
import { labCommons } from "../state/labs";
import { closeCommons, commonsKeptHere, commonsOpen, openCommons, resetCommons, setArrangement, toggleCommons } from "../state/commonsStore";
import { layoutMode } from "../state/layoutModeModel";
import { paletteOpen } from "../state/store";
import { ARRANGEMENTS, ARRANGEMENT_NAMES, type Arrangement } from "../state/commons";

export const COMMONS_OPEN = "commons.open";
export const COMMONS_CLOSE = "commons.close";
export const COMMONS_TOGGLE = "commons.toggle";
export const COMMONS_RESET = "commons.reset";
/** The Commons' key: ⌘⇧H on a Mac, Ctrl+Shift+H elsewhere (state/shortcutsModel.ts DEFAULT_KEYS). No shell or app key uses it. */
export const COMMONS_SHORTCUT = "Mod+Shift+H";
const arrangeName = (a: Arrangement) => `commons.arrange.${a}`;

/**
 * Is this press the Commons' key (⌘⇧H on a Mac, Ctrl+Shift+H elsewhere)? By the physical key, so the layout and Shift do not
 * change it; never a held key's repeat, a press still composing text, or one a page already took.
 */
export function isCommonsKey(e: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "defaultPrevented">, mac: boolean): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return e.code === "KeyH" && mod && e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && !e.defaultPrevented;
}

const run = (fn: () => void) => () => { if (!labCommons.peek()) return; paletteOpen.value = false; fn(); };

export const COMMONS_COMMANDS: Record<string, () => void> = {
  [COMMONS_OPEN]: run(() => { openCommons(); }),
  [COMMONS_CLOSE]: run(closeCommons),
  [COMMONS_TOGGLE]: run(toggleCommons),
  [COMMONS_RESET]: run(resetCommons),
  ...Object.fromEntries(ARRANGEMENTS.map((a) => [arrangeName(a), run(() => { if (openCommons()) setArrangement(a); })])),
};

export const COMMONS_PALETTE_COMMANDS: { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean; shortcut?: string }[] = [
  { name: COMMONS_OPEN, title: "Panes standing around you", sub: "The panes on screen stand around you; the one you face is the focused pane", keywords: ["commons", "stand in the commons", "stand", "around me", "arc", "ring", "wall", "turn", "spatial", "face a pane", "labs"], icon: "columns", available: () => labCommons.value && !commonsOpen.value && layoutMode.value === "shell", shortcut: COMMONS_SHORTCUT },
  { name: COMMONS_RESET, title: "Panes around you: reset how they stand", sub: "Forget how they stand in this Room and go back to an Arc, facing the focused pane", keywords: ["commons", "reset", "forget", "arrangement", "turn", "as at first", "room"], icon: "refresh", available: () => labCommons.value && commonsKeptHere.value },
  { name: COMMONS_CLOSE, title: "Back to the panes", sub: "Stop showing panes around you; every pane is where it was", keywords: ["commons", "back", "panes", "leave", "close"], icon: "lay2", available: () => labCommons.value && commonsOpen.value },
  ...ARRANGEMENTS.map((a) => ({
    name: arrangeName(a), title: `Panes around you: stand them in ${a === "arc" ? "an" : "a"} ${ARRANGEMENT_NAMES[a]}`, sub: a === "ring" ? "All the way round you; some cards stand behind you" : a === "wall" ? "Close together in front of you" : "A gentle curve in front of you",
    keywords: ["commons", a, "arrange", "cards", "stand"], icon: "columns", available: () => labCommons.value && layoutMode.value === "shell",
  })),
];
