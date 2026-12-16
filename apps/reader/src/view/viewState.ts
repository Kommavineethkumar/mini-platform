import { NARROW_PX, type Fit, type Prefs, type Rotation, type ScrollMode, type SpreadMode, type Tool } from "../core";
import type { Size } from "./layout";

export interface ViewState {
  page: number;
  pages: number;
  fit: Fit;
  zoom: number;
  rotation: Rotation;
  scroll: ScrollMode;
  spread: SpreadMode;
  tool: Tool;
  presenting: boolean;
}

/** Whether the saved spread can show: not while presenting, and not in a pane under `NARROW_PX` wide. The one copy of the
 *  rule, for `viewOf` and for the Appearance popover, which shows the Side by side choices as unavailable when it says no. */
export function spreadsAllowed(pane: Size, presenting: boolean): boolean {
  return !presenting && pane.w >= NARROW_PX;
}

export function viewOf(prefs: Prefs, doc: { page: number; pages: number; rotation: Rotation }, pane: Size, presenting: boolean): ViewState {
  const view: ViewState = {
    page: doc.page, pages: doc.pages, rotation: doc.rotation,
    fit: prefs.fit, zoom: prefs.zoom, scroll: prefs.scroll, spread: prefs.spread, tool: prefs.tool, presenting,
  };
  if (presenting) { view.fit = "page"; view.zoom = 1; view.scroll = "page"; view.tool = "select"; }
  if (!spreadsAllowed(pane, presenting)) view.spread = "none";
  return view;
}

export function rotated(r: Rotation, dir: 1 | -1): Rotation {
  return ((r + dir * 90 + 360) % 360) as Rotation;
}
