// Frame layer math (pure, unit tested in geometry.test.ts).
//
// Every app iframe lives in one layer and is placed over its slot placeholder. The layer only ever writes a
// `transform` and a size, so a move is a compositor update and the iframe is never re-parented (which would
// reload it).
import type { Rect } from "../rect";

interface Box { left: number; top: number; right: number; bottom: number }

/**
 * Where a host goes inside the layer: the placeholder's box relative to the layer's box. Edges are rounded
 * (not sizes), like rect.ts, so neighbouring panes stay flush.
 */
export function placeIn(slot: Box, layer: Box): Rect {
  const x0 = Math.round(slot.left - layer.left), y0 = Math.round(slot.top - layer.top);
  const x1 = Math.round(slot.right - layer.left), y1 = Math.round(slot.bottom - layer.top);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/**
 * The corners of the box a frame sits in (a pane, the sidebar panel, a pop-up window), as computed by CSS. `radius` is
 * the box's bottom-left radius; `tl`/`tr`/`br`/`bl`, when known, are its four live corners (adjacent panes tighten
 * their facing corners, styles.css `.pane[data-pos]`). `bare`: the box draws no header, so the frame fills it entirely.
 */
export interface FrameCorners { radius: string; bare: boolean; tl?: string; tr?: string; br?: string; bl?: string }

/** A corner's radius, "0" for any spelling of zero. Fast zero-regex path for common "0", "0px", "14px". */
function corner(v: string | undefined): string {
  if (!v) return "0";
  const len = v.length;
  const s = v.charCodeAt(0) <= 32 || v.charCodeAt(len - 1) <= 32 ? v.trim() : v;
  if (!s || s === "0" || s === "0px" || s === "0.0px") return "0";
  // Rare non-standard zero spellings like "0.00px" or "0.0"
  if (s.charCodeAt(0) === 48 /* '0' */) {
    const n = parseFloat(s);
    if (n === 0 && (s.length === 1 || s.endsWith("px") || s.indexOf(".") === 1)) return "0";
  }
  return s;
}
/** Four corners as one `border-radius`, collapsed to a single value when they agree. */
function corners(tl: string, tr: string, br: string, bl: string): string {
  const c0 = corner(tl);
  const c1 = corner(tr);
  const c2 = corner(br);
  const c3 = corner(bl);
  return c0 === c1 && c0 === c2 && c0 === c3 ? c0 : `${c0} ${c1} ${c2} ${c3}`;
}

/**
 * The frame's `border-radius`. A frame over a lone view (`solo`, the zero-redundancy stage) has no corners whatever its
 * pane's radius. A bare pane's frame follows all four of the pane's corners; under a header only the bottom two.
 */
export function frameRadius(c: FrameCorners | null, solo = false): string {
  if (!c || solo) return "0";
  const bl = c.bl ?? c.radius, br = c.br ?? c.radius;
  if (c.bare) return corners(c.tl ?? c.radius, c.tr ?? c.radius, br, bl);
  return corners("0", "0", br, bl);
}

/**
 * A frame on a rounded sheet (a theme frame's stage, `.main` with `--frame-radius`). The iframe lives in the layer, not
 * inside the sheet, so the sheet's clip never reaches it: each of the slot's corners that lies on the sheet's corner
 * (within a pixel) takes the sheet's radius, the others keep the pane's own. `sheet` null or a zero radius: unchanged.
 */
export function onSheet(c: FrameCorners, slot: Rect, sheet: Rect | null, radius: string): FrameCorners {
  if (!sheet || corner(radius) === "0") return c;
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const l = near(slot.x, sheet.x), r = near(slot.x + slot.w, sheet.x + sheet.w);
  const t = near(slot.y, sheet.y), b = near(slot.y + slot.h, sheet.y + sheet.h);
  const tl = c.tl ?? c.radius, tr = c.tr ?? c.radius, br = c.br ?? c.radius, bl = c.bl ?? c.radius;
  return {
    ...c,
    tl: t && l ? radius : tl, tr: t && r ? radius : tr,
    br: b && r ? radius : br, bl: b && l ? radius : bl,
  };
}

/**
 * A frame's seam can be wider than the 1px gap between two panes (`--frame-seam-width`, centred on the grip): Poster's is a
 * 10px bar of ink. The app pages live in the layer, above the panes, so a slot that runs up to the gap would paint over the
 * bar. This trims a slot's left or right edge back to the bar's edge where a vertical seam (a grip's box, layer
 * coordinates) runs along it, and leaves every other slot, and every slot when the seam is the default 1px, exactly as it is.
 */
export function clearSeams(slot: Rect, seams: readonly Rect[], width: number): Rect {
  if (!(width > 1)) return slot;
  const half = width / 2;
  let left = slot.x;
  let right = slot.x + slot.w;
  for (const g of seams) {
    if (g.y >= slot.y + slot.h || g.y + g.h <= slot.y) continue;
    const mid = g.x + g.w / 2;
    if (Math.abs(right - mid) <= half) right = Math.min(right, Math.round(mid - half));
    else if (Math.abs(left - mid) <= half) left = Math.max(left, Math.round(mid + half));
  }
  if (left === slot.x && right === slot.x + slot.w) return slot;
  return { x: left, y: slot.y, w: Math.max(0, right - left), h: slot.h };
}

/**
 * The part of a pane's slot inside the stage (`.main`), which scrolls its panes when they stack on a narrow window. The
 * iframe lives in the layer, outside the stage's overflow, so without this a stacked pane paints past the stage's edge.
 * Returns the visible box and the `inset()` that cuts the slot to it, or null when the slot lies within the stage (half a
 * pixel of slack) or there is no stage.
 */
export function clipTo(slot: Rect, port: Rect | null): { box: Rect; inset: string } | null {
  if (!port) return null;
  const t = Math.max(0, port.y - slot.y), l = Math.max(0, port.x - slot.x);
  const b = Math.max(0, slot.y + slot.h - (port.y + port.h)), r = Math.max(0, slot.x + slot.w - (port.x + port.w));
  if (t <= 0.5 && l <= 0.5 && b <= 0.5 && r <= 0.5) return null;
  const box = { x: slot.x + l, y: slot.y + t, w: Math.max(0, slot.w - l - r), h: Math.max(0, slot.h - t - b) };
  return { box, inset: `${t}px ${r}px ${b}px ${l}px` };
}

/** A placeholder with no area shows nothing: its frame is hidden. */
export const hasArea = (r: Rect) => r.w >= 2 && r.h >= 2;

export interface Lift {
  /** The untransformed box of the transformed ancestor (the pane being dragged or settling), in layer coordinates. */
  box: Rect;
  /** Its computed transform (`matrix(…)`), not "none". */
  matrix: string;
}

/**
 * The host's CSS transform. Plain placement is a translate. Inside a transformed pane (drag tilt, settle) the
 * host must follow the pane's own transform around the pane's centre: with origin O = C − b,
 * O + b + M(p − O) = C + M(b + p − C), which is exactly where the pane draws that point.
 */
export function hostTransform(at: Rect, lift?: Lift | null): { transform: string; origin: string } {
  if (!lift || !lift.matrix || lift.matrix === "none") return { transform: `translate(${at.x}px, ${at.y}px)`, origin: "0px 0px" };
  const cx = lift.box.x + lift.box.w / 2, cy = lift.box.y + lift.box.h / 2;
  return { transform: `translate(${at.x}px, ${at.y}px) ${lift.matrix}`, origin: `${round2(cx - at.x)}px ${round2(cy - at.y)}px` };
}
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Where the placeholder sits, which decides the host's stacking (see layer.css). */
export type Stack = "pane" | "over" | "lifted" | "sidebar" | "sheet";

/**
 * z-index per stack. The layer has no stacking context of its own, so hosts sit in the shell's: over panes (auto)
 * and grips (3), over the sidebar (6) for the sidebar panel, over the sidebar sheet (45) for a panel shown in the
 * sheet, over a lifted pane (50). Everything the shell pops up (drop zones 40, menus 35, dialogs 40+, the
 * occlusion pictures 20, the palette 60, toasts 80) stays above pane frames. The tablet slide-over (labs.tabletrooms)
 * lies over the right pane: its pane is at 4, so its frame goes over the grips and the pane under it (5), under the sidebar.
 */
export function zFor(stack: Stack): number {
  switch (stack) {
    case "lifted": return 51;
    case "sheet": return 46;
    case "sidebar": return 7;
    case "over": return 5;
    default: return 1;
  }
}

/** Do two rects overlap by more than a hairline? */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
}

/** The size a hidden frame that was never placed gets (so it lays out once, at a plausible size). */
export function fallbackSize(main: Rect | null): Rect {
  if (main && hasArea(main)) return { x: main.x, y: main.y, w: main.w, h: main.h };
  return { x: 0, y: 0, w: 960, h: 640 };
}

/** Same geometry and transform: nothing to write. */
export function sameGeom(a: { r: Rect; t: string; o: string; z: number } | undefined, b: { r: Rect; t: string; o: string; z: number }): boolean {
  return !!a && a.r.x === b.r.x && a.r.y === b.r.y && a.r.w === b.r.w && a.r.h === b.r.h && a.t === b.t && a.o === b.o && a.z === b.z;
}
