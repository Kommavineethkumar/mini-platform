// Sidebar width detents (docs/design/continuous-sidebar-and-modular-surfaces.md § 2.4). Pure apart from the one signal,
// and it must not import the store: the grip (frame/sidebar/Grip.tsx) and the store's own clamp both stand on it.
//
// The pointer has three outcomes: a free width, a magnetic detent, or hide (a release below 160). The rail is a
// detent for the keyboard and the menu only, so a drag through 160–200 clamps at 200 as it always did.
import { signal } from "@preact/signals";

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 320;
export const SIDEBAR_HIDE_BELOW = 160;
export const SIDEBAR_RAIL = 68;
/** One arrow-key step, in px. */
export const SIDEBAR_STEP = 16;

export interface Detent { id: "rail" | "compact" | "default" | "comfortable"; width: number; label: string }
export const DETENTS: readonly Detent[] = [
  { id: "rail", width: SIDEBAR_RAIL, label: "Icons only" },
  { id: "compact", width: 212, label: "Compact" },
  { id: "default", width: 274, label: "Default" },
  { id: "comfortable", width: 300, label: "Comfortable" },
];
/** The detents a pointer drag is pulled to (everything but the rail). */
export const DRAG_DETENTS: readonly Detent[] = DETENTS.filter((d) => d.id !== "rail");
/** 220 must stay free: it is 8 px from 212. */
export const SNAP_RADIUS = 6;

/** The detent the grip is held in right now, for the tick mark and the announcement. Null when free or idle. */
export const sidebarDetent = signal<Detent["id"] | null>(null);

export const clampWidth = (w: number) => Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(w)));

/** Clamp to 200–320, then pull to a drag detent within `radius`. */
export function snapWidth(candidate: number, radius = SNAP_RADIUS): { width: number; detent: Detent | null } {
  const width = clampWidth(candidate);
  let best: Detent | null = null;
  for (const d of DRAG_DETENTS) {
    const dist = Math.abs(d.width - width);
    if (dist <= radius && (!best || dist < Math.abs(best.width - width))) best = d;
  }
  return best ? { width: best.width, detent: best } : { width, detent: null };
}

/** The next detent in a direction, from any width (keyboard, double-click). Includes the rail. Null past either end. */
export function stepDetent(width: number, dir: -1 | 1): Detent | null {
  if (dir > 0) return DETENTS.find((d) => d.width > width) ?? null;
  for (let i = DETENTS.length - 1; i >= 0; i--) if (DETENTS[i]!.width < width) return DETENTS[i]!;
  return null;
}

/** What a pointer release does: strictly below 160 hides the sidebar. */
export function releaseAction(candidate: number): "hide" | "keep" {
  return candidate < SIDEBAR_HIDE_BELOW ? "hide" : "keep";
}

/** The detent exactly at this width, if any. */
export const detentAt = (width: number): Detent | null => DETENTS.find((d) => d.width === width) ?? null;

/** `aria-valuetext` for the grip: "274 pixels, Default". */
export function widthText(width: number): string {
  const d = detentAt(width);
  return d ? `${width} pixels, ${d.label}` : `${width} pixels`;
}
