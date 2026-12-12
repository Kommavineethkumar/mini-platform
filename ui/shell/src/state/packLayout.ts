// A theme pack's layout (tier 2, first part): where the sidebar sits and how tight the controls are. It is applied once, at
// the moment a person chooses the pack, through the same signals and setters the Settings rows use — the way a Look is
// applied (state/looks.ts). After that the settings are the person's again: changing one does not fight the pack, and
// choosing "Mini" does not undo them. A hidden sidebar keeps its hover reveal and its shortcut, so a pack cannot lock
// anyone out of the app list.
// Leaf module: the caller passes the setters (the Settings row passes the store's), so this file imports no store.
import { packById, setThemePack, type PackDensity, type PackLayout, type PackNarrow, type PackSidebar } from "./themePack";
import { crossfade } from "./crossfade";

/** Under this width the window is narrow: the sidebar leaves the page's side (state/store.ts `sidebarMode`). */
export const NARROW_W = 800;
/** Whether a window this wide hides the sidebar. A pack whose narrow rule is `strip` keeps the rail on screen instead. */
export const narrowHides = (width: number, rule: PackNarrow | null): boolean => width < NARROW_W && rule !== "strip";

/** The setters a layout is applied through. */
export interface LayoutSetters { sidebar(mode: PackSidebar): void; density(d: PackDensity): void }

/** Apply the parts a pack names; a part it leaves out is left as the person has it. */
export function applyPackLayout(layout: PackLayout, to: LayoutSetters): void {
  if (layout.sidebar) to.sidebar(layout.sidebar);
  if (layout.density) to.density(layout.density);
}

/** Choose a pack as a person does in Settings: its colours go on, and its layout is applied once. */
export function choosePack(id: string | null, to: LayoutSetters): boolean {
  if (id !== null && !packById(id)) return false; // setThemePack's own check, made here because the change itself runs a frame later
  // Another pack redraws the whole window: it fades across rather than jumping (state/crossfade.ts).
  crossfade(() => {
    if (!setThemePack(id)) return;
    const pack = packById(id);
    if (pack) applyPackLayout(pack.layout, to);
  });
  return true;
}
