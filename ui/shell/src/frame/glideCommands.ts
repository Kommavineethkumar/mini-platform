// The palette's "Glide between apps" (lab `labs.glide`, frame/Glide.tsx). Asks for Glide through a signal, so the
// command list never loads the overlay.
import { announce } from "../state/announce";
import { columns } from "../state/layout";
import { labGlide } from "../state/labSignals";
import { layout } from "../state/store";
import { requestGlide } from "../state/glideStore";

/** Open Glide with the next view chosen; it stays until Return, a click or Escape. */
export function glideCommand(): void {
  if (!labGlide.value) { announce("Glide is off. Turn it on in Settings › Advanced › Labs."); return; }
  if (columns(layout.value).length < 2) { announce("Only one view is open, so there is nothing to glide to."); return; }
  // The palette is still closing and puts focus back as it goes: ask on the next frame, once its dialog is gone.
  requestAnimationFrame(() => requestGlide(1, false));
}

export const canGlide = (): boolean => labGlide.value && columns(layout.value).length >= 2;
