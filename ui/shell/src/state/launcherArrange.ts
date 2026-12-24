// Where a launcher tile can be opened (docs/design/continuous-sidebar-and-modular-surfaces.md § 4.1): the four arrange
// targets, which of them an app can take right now and why not, and the geometry of a tile drag (the drop zones at the
// window's edges, the place among the pins). Pure: no store, no DOM. state/launcher.ts runs the chosen target.
// The targets say what they do in plain words: Open beside, Split, Open below, New window (they were called Attach Right,
// Split, Dock Bottom and Separate Window; the ids keep those names).
import type { Slot } from "@mini/types";
import type { ShellApp } from "../api/client";

export type ArrangeTarget = "attach-right" | "split" | "dock-bottom" | "window";
export interface ArrangeOption { id: ArrangeTarget; label: string; icon: string; shortcut: string; enabled: boolean; reason?: string }
export interface ArrangeContext {
  /** Columns open now. */
  paneCount: number;
  /** Columns this window has room for. */
  maxPanes: 1 | 2 | 3;
  /** Every slot the app's views offer. */
  slots: readonly Slot[];
  /** Can this window open another one (a browser can; a desktop build without multi-window cannot). */
  windows: boolean;
}

export const ARRANGE_TARGETS: readonly ArrangeTarget[] = ["attach-right", "split", "dock-bottom", "window"];
/** A tile is dragged once the pointer has moved this far. */
export const DRAG_THRESHOLD = 6;

/** Every slot an app's views offer (a view that declares none is a pane). */
export function appSlotsOf(app: Pick<ShellApp, "manifest">): Slot[] {
  const out = new Set<Slot>();
  for (const v of app.manifest.views ?? []) for (const s of v.slots ?? ["pane"]) out.add(s);
  // A view that can fill the page can also be a column (state/store.ts `withPane`).
  if (out.has("full-page")) out.add("pane");
  return [...out];
}
/** The app's first view that offers `slot`. */
export function viewForSlot(app: Pick<ShellApp, "manifest">, slot: Slot): string | undefined {
  return (app.manifest.views ?? []).find((v) => (v.slots ?? ["pane"]).includes(slot))?.id;
}

/** The four targets for `app`, in shortcut order. Unavailable ones stay in the list with the reason. */
export function arrangeOptions(app: Pick<ShellApp, "manifest">, ctx: ArrangeContext): ArrangeOption[] {
  const name = app.manifest.name;
  const full = ctx.paneCount >= ctx.maxPanes;
  const narrow = ctx.maxPanes === 1;
  const dock = ctx.slots.includes("dock");
  return [
    { id: "attach-right", label: full ? "Replace focused" : "Open beside", icon: full ? "columns" : "beside", shortcut: "1", enabled: true },
    { id: "split", label: "Split", icon: "split", shortcut: "2", enabled: !narrow, ...(narrow ? { reason: "This window is too narrow for two panes." } : {}) },
    { id: "dock-bottom", label: "Open below", icon: "dock", shortcut: "3", enabled: dock, ...(dock ? {} : { reason: `${name} cannot be shown in the dock.` }) },
    { id: "window", label: "New window", icon: "window", shortcut: "4", enabled: ctx.windows, ...(ctx.windows ? {} : { reason: "This version of the Mini window cannot open extra windows." }) },
  ];
}

// ---------------------------------------------------------------- drag geometry

export interface Zone { id: ArrangeTarget; left: number; top: number; width: number; height: number }
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The drop zones for a window of `w` × `h`: a strip on the right, a strip along the bottom, a box in the lower centre and a chip top-right. */
export function dropZones(w: number, h: number): Zone[] {
  const m = 16, chipH = 56;
  const rw = clamp(Math.round(w * 0.2), 132, 300);
  const bh = clamp(Math.round(h * 0.2), 84, 180);
  const right = w - m - rw;
  const bottom = h - m - bh;
  const sw = clamp(Math.round(w * 0.3), 160, 360);
  const sTop = Math.round(h * 0.56);
  return [
    { id: "window", left: right, top: m, width: rw, height: chipH },
    { id: "attach-right", left: right, top: m + chipH + 12, width: rw, height: Math.max(60, h - 2 * m - chipH - 12) },
    { id: "dock-bottom", left: m, top: bottom, width: Math.max(80, right - 2 * m), height: bh },
    { id: "split", left: Math.round((right + m) / 2 - sw / 2), top: sTop, width: sw, height: Math.max(48, bottom - 12 - sTop) },
  ];
}

/** The zone under a point, if any. */
export function zoneAt(x: number, y: number, w: number, h: number): ArrangeTarget | null {
  return dropZones(w, h).find((z) => x >= z.left && x <= z.left + z.width && y >= z.top && y <= z.top + z.height)?.id ?? null;
}

export interface TileRect { left: number; top: number; width: number; height: number }
/**
 * The place among the pins for a point over the pinned grid (`tiles` in order). A pin being moved takes the place of
 * the tile it is over; an app being pinned goes before or after that tile, by the tile's middle. Null outside every tile.
 */
export function pinIndexAt(tiles: readonly TileRect[], x: number, y: number, moving: boolean): number | null {
  for (let i = 0; i < tiles.length; i++) {
    const r = tiles[i]!;
    if (x < r.left || x > r.left + r.width || y < r.top || y > r.top + r.height) continue;
    return moving || x < r.left + r.width / 2 ? i : i + 1;
  }
  return null;
}
