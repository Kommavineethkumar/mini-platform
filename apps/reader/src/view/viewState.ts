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

export function viewOf(prefs: Prefs, doc: { page: number; pages: number; rotation: Rotation }, pane: Size, presenting: boolean): ViewState {
  const view: ViewState = {
    page: doc.page, pages: doc.pages, rotation: doc.rotation,
    fit: prefs.fit, zoom: prefs.zoom, scroll: prefs.scroll, spread: prefs.spread, tool: prefs.tool, presenting,
  };
  if (presenting) { view.fit = "page"; view.zoom = 1; view.scroll = "page"; view.spread = "none"; view.tool = "select"; }
  if (pane.w < NARROW_PX) view.spread = "none";
  return view;
}

export function rotated(r: Rotation, dir: 1 | -1): Rotation {
  return ((r + dir * 90 + 360) % 360) as Rotation;
}
