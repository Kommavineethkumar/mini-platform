// Spaces and folders of the sidebar in the command bar and on keys (state/spaces.ts; docs/design/spaces.md): go to a space by its name, by its
// place or one on, and make a space or a folder. Spread into frame/commands.ts.
import { NEXT_SPACE, PREV_SPACE, spaceGoCommand } from "../state/shortcutsModel";
import { spaceCount } from "../state/spaceCount";
import { canAddSpace, goToNthSpace, goToSpace, spaceAsk, spaces, spacesNow, stepSpaces } from "../state/spaces";
import { SPACE_JUMPS } from "../state/spacesModel";
import { paletteOpen } from "../state/store";

export const SPACE_PREFIX = "space:";
export const SPACE_NEW = "spaces.new";
export const FOLDER_NEW = "spaces.newFolder";
type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const run = (f: () => unknown) => () => { paletteOpen.value = false; f(); };
const words = ["space", "spaces", "sidebar", "pins", "pinned", "apps", "switch"];
const several = () => spaceCount.value > 1;

export const SPACES_COMMANDS: Record<string, () => void> = {
  [NEXT_SPACE]: run(() => stepSpaces(1)),
  [PREV_SPACE]: run(() => stepSpaces(-1)),
  [SPACE_NEW]: run(() => { if (canAddSpace()) spaceAsk.value = { kind: "space" }; }),
  [FOLDER_NEW]: run(() => { spaceAsk.value = { kind: "folder" }; }),
  ...Object.fromEntries(Array.from({ length: SPACE_JUMPS }, (_, i) => [spaceGoCommand(i + 1), run(() => goToNthSpace(i + 1))])),
};

export const SPACES_PALETTE_COMMANDS: Row[] = [
  { name: SPACE_NEW, title: "New space in the sidebar…", sub: "A set of pinned apps with its own name and colour", keywords: [...words, "new", "make", "create", "group", "profile"], icon: "plus", available: canAddSpace },
  { name: FOLDER_NEW, title: "New folder in the sidebar…", sub: "Keep a few apps together in one tile", keywords: ["folder", "sidebar", "pins", "pinned", "apps", "group", "new", "make", "create", "tidy"], icon: "folder", available: () => true },
  { name: NEXT_SPACE, title: "Next space", sub: "In the sidebar's order", keywords: [...words, "next"], icon: "right", available: several },
  { name: PREV_SPACE, title: "Previous space", sub: "In the sidebar's order", keywords: [...words, "previous", "back"], icon: "left", available: several },
  // On keys and in Settings › Shortcuts; the bar has each space by its name below.
  ...Array.from({ length: SPACE_JUMPS }, (_, i) => ({ name: spaceGoCommand(i + 1), title: `Space ${i + 1}`, get sub() { return spaces.value?.spaces[i]?.name ?? "In the sidebar's order"; }, keywords: [...words, "jump", "number", String(i + 1)], icon: "layers", available: () => false })),
];

/** A row for each space that is not in front. */
export function spacePaletteCommands(): Row[] {
  if (!several()) return [];
  const s = spacesNow();
  return s.spaces.filter((x) => x.id !== s.active).map((x) => ({
    name: `${SPACE_PREFIX}${x.id}`, title: `Go to space ${x.name}`, sub: "Its apps and folders in the sidebar", icon: x.icon, keywords: [...words, "go to", ...x.name.toLowerCase().split(/\s+/)], available: () => true,
  }));
}
export function runSpaceCommand(name: string): boolean {
  paletteOpen.value = false;
  return goToSpace(name.slice(SPACE_PREFIX.length));
}
