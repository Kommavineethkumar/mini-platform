// "Change it by pointing" inside the Terminal (CONTRACT § 5, "Pointing at an app's parts"): while the person points at parts of
// Mini, the shell asks what is under the pointer (or, for Tab and the arrows, for every named part on screen) and outlines the
// named part here instead of the whole pane. Keyed by the regions App.tsx marks for the layout editor (`data-mini-region`). Only
// the terminal screen has settings of the Terminal's own that shape it (Font size, which also sets how many rows and columns fit,
// then the font, the colour scheme and the cursor), so only it is named; the tab bar, the error banner and the session list have
// none, so they stay the pane.
import { mini, type MiniPoint, type PointPartDef } from "@mini/sdk";

export const TERMINAL_POINT_PARTS: Readonly<Record<string, PointPartDef>> = {
  screen: { label: "Terminal screen", section: "settings", row: "fontSize", rows: ["fontFamily", "scheme", "cursorStyle", "cursorBlink"] },
};

/** Name the Terminal's parts for pointing. Harmless with an SDK or shell that has no pointing: nothing is asked, nothing is sent. */
export function watchPointParts(point: Partial<MiniPoint> | undefined = (mini as { point?: MiniPoint }).point): () => void {
  return point?.parts?.(TERMINAL_POINT_PARTS) ?? (() => {});
}
