// A widget kept on screen (labs.keepwidget): where its card stands, where a move lands, what it steps aside for, and the list as it is
// stored. No signals, no DOM: unit-tested (keptModel.test.ts). The store is state/keptWidgets.ts, the card frame/KeptWidgets.tsx.
//
// A place is a corner and the distance from it, never a point of the window: in a window that grows or shrinks the card stays by its
// corner. What is stored is where the person put it. Keeping it inside a small window, and off what matters, is worked out at each
// drawing and never stored, so the card is back in its place when there is room again.
import { parseSidebarWidgets, type SidebarWidget } from "./widgetsModel";

/** The core setting: `{items: [{id, app, widget, input?, style?, size, folded?, place}]}`. */
export const KEPT_WIDGETS_KEY = "widgets.onScreen";
/** More than this and the cards are in the way of the work they are there for. */
export const KEPT_MAX = 2;
/** The space between a card and the edge of the stage, and between a card and what it stays clear of. */
export const KEPT_MARGIN = 12;
/** Let go of this near an edge, a card goes to it. */
export const SNAP = 48;
/** How far an arrow key moves a card. */
export const STEP = 24;

export type KeptSize = "s" | "m" | "l";
/** The corner a card belongs to, and how far from it (px, along the edges, past the margin). 0 and 0 is in the corner. */
export interface KeptPlace { h: "left" | "right"; v: "top" | "bottom"; x: number; y: number }
export interface KeptWidget extends Omit<SidebarWidget, "size"> { size: KeptSize; place: KeptPlace; /** Only its small pill shows. */ folded?: boolean }
export interface Box { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }

const corner = (v: KeptPlace["v"], h: KeptPlace["h"]): KeptPlace => ({ h, v, x: 0, y: 0 });
/** The corners in the order a new card takes them: notices rest at the bottom right, and an app's own buttons at the top. */
export const CORNERS: readonly { place: KeptPlace; label: string }[] = [
  { place: corner("bottom", "right"), label: "Bottom right" }, { place: corner("bottom", "left"), label: "Bottom left" },
  { place: corner("top", "right"), label: "Top right" }, { place: corner("top", "left"), label: "Top left" },
];
export const samePlace = (a: KeptPlace, b: KeptPlace): boolean => a.h === b.h && a.v === b.v && a.x === b.x && a.y === b.y;

const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(Math.max(lo, hi), n));

/** Where a card of `size` stands in `area` (the stage), in the area's own coordinates: whole inside it, whatever was stored. */
export function boxOf(p: KeptPlace, size: Size, area: Box): Box {
  const x = p.h === "left" ? area.x + KEPT_MARGIN + p.x : area.x + area.w - KEPT_MARGIN - p.x - size.w;
  const y = p.v === "top" ? area.y + KEPT_MARGIN + p.y : area.y + area.h - KEPT_MARGIN - p.y - size.h;
  return {
    x: clamp(x, area.x + KEPT_MARGIN, area.x + area.w - KEPT_MARGIN - size.w), y: clamp(y, area.y + KEPT_MARGIN, area.y + area.h - KEPT_MARGIN - size.h), w: size.w, h: size.h,
  };
}

/** The place of a card let go of at `box`: by the nearest corner, and at an edge when it is near one. `snap` 0 keeps it just there (the arrow keys). */
export function placeAt(box: Box, area: Box, snap = SNAP): KeptPlace {
  const left = box.x - area.x - KEPT_MARGIN, right = area.x + area.w - KEPT_MARGIN - box.x - box.w;
  const top = box.y - area.y - KEPT_MARGIN, bottom = area.y + area.h - KEPT_MARGIN - box.y - box.h;
  const at = (d: number): number => (d <= snap ? 0 : Math.round(d));
  const h = left < right ? "left" : "right", v = top < bottom ? "top" : "bottom";
  return { h, v, x: at(h === "left" ? left : right), y: at(v === "top" ? top : bottom) };
}

/** An arrow key on the header: one step, or with Shift all the way to that edge. Null for any other key. */
export function moveBy(key: string, far: boolean, box: Box, area: Box): KeptPlace | null {
  const d = far ? Math.max(area.w, area.h) : STEP;
  const [dx, dy] = key === "ArrowLeft" ? [-d, 0] : key === "ArrowRight" ? [d, 0] : key === "ArrowUp" ? [0, -d] : key === "ArrowDown" ? [0, d] : [0, 0];
  if (!dx && !dy) return null;
  const to = boxOf({ h: "left", v: "top", x: box.x + dx - area.x - KEPT_MARGIN, y: box.y + dy - area.y - KEPT_MARGIN }, box, area);
  return placeAt(to, area, 0);
}

/** "Bottom right", "Right edge" or "Near the top left", for the person who cannot see where it went. */
export function placeWords(p: KeptPlace): string {
  if (p.x === 0 && p.y === 0) return CORNERS.find((c) => samePlace(c.place, p))?.label ?? "";
  if (p.x === 0) return p.h === "left" ? "Left edge" : "Right edge";
  if (p.y === 0) return p.v === "top" ? "Top edge" : "Bottom edge";
  return `Near the ${p.v} ${p.h}`;
}

/** The first corner no other card has. */
export const freeCorner = (list: readonly Pick<KeptWidget, "place">[]): KeptPlace =>
  (CORNERS.find((c) => !list.some((w) => w.place.h === c.place.h && w.place.v === c.place.v)) ?? CORNERS[0] ?? { place: corner("bottom", "right") }).place;

const meets = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Off everything in `others` (a notice, the island's card, a message box, the window's own buttons, the other card), by the shortest
 * way that stays in the area. Where nothing is free it stands where it was put, and `clear` is false.
 */
export function stepAside(box: Box, others: readonly Box[], area: Box): { box: Box; clear: boolean } {
  const inWay = others.filter((o) => o.w > 0 && o.h > 0);
  const free = (b: Box): boolean => inWay.every((o) => !meets(b, o));
  if (free(box)) return { box, clear: true };
  const x0 = area.x + KEPT_MARGIN, x1 = area.x + area.w - KEPT_MARGIN - box.w, y0 = area.y + KEPT_MARGIN, y1 = area.y + area.h - KEPT_MARGIN - box.h;
  // The nearest free place touches something on each axis it moved along, so only those lines are looked at.
  const xs = [box.x, x0, x1, ...inWay.flatMap((o) => [o.x - KEPT_MARGIN - box.w, o.x + o.w + KEPT_MARGIN])].filter((x) => x >= x0 && x <= x1);
  const ys = [box.y, y0, y1, ...inWay.flatMap((o) => [o.y - KEPT_MARGIN - box.h, o.y + o.h + KEPT_MARGIN])].filter((y) => y >= y0 && y <= y1);
  let best: Box | null = null, least = Infinity;
  for (const x of xs) for (const y of ys) {
    const b = { ...box, x, y }, d = Math.abs(x - box.x) + Math.abs(y - box.y);
    if (d < least && free(b)) { best = b; least = d; }
  }
  return best ? { box: best, clear: true } : { box, clear: false };
}

/** Two cards side by side leave at least this much of the stage's width between them: an app's own buttons are in the middle. */
const FREE_WIDTH = 0.4;

/**
 * Whether a card of this size, with what the other one takes (`used`, px²), leaves two thirds of the stage to the app, and with the one
 * across from it (`across`, its width) room between the two. One that does not shows as its pill.
 */
export const roomFor = (size: Size, area: Box, used = 0, across = 0): boolean => size.w + 2 * KEPT_MARGIN <= area.w && size.h + 2 * KEPT_MARGIN <= area.h
  && used + size.w * size.h <= area.w * area.h / 3 && (!across || across + size.w <= area.w * (1 - FREE_WIDTH));

/** Where a card that steps aside goes: it stays where it stood while that is still clear, so what moves under it (the line being typed) does not have it move along at every step. */
export function asideFrom(wanted: Box, stood: Box | null, others: readonly Box[], area: Box): { box: Box; clear: boolean } {
  const to = stepAside(wanted, others, area);
  if (to.box === wanted || !stood) return to;
  const stay = stepAside(stood, others, area);
  return stay.clear && stay.box === stood ? stay : to;
}

// ---------------------------------------------------------------- as it is stored

const far = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 10_000) : 0);
function readPlace(v: unknown): KeptPlace | null {
  const p = v as Partial<KeptPlace> | null;
  if (!p || typeof p !== "object" || (p.h !== "left" && p.h !== "right") || (p.v !== "top" && p.v !== "bottom")) return null;
  return { h: p.h, v: p.v, x: far(p.x), y: far(p.y) };
}

/** Read leniently, as `sidebar.widgets` is: what is not a widget is dropped, and one without a place takes a free corner. */
export function parseKept(v: unknown): KeptWidget[] {
  const raw = (v as { items?: unknown } | null)?.items;
  const out: KeptWidget[] = [];
  for (const one of Array.isArray(raw) ? raw : []) {
    const [w] = parseSidebarWidgets([one]);
    if (!w || out.some((x) => x.id === w.id)) continue;
    const r = one as { size?: unknown; folded?: unknown; place?: unknown };
    out.push({ ...w, size: r.size === "s" || r.size === "l" ? r.size : "m", place: readPlace(r.place) ?? freeCorner(out), ...(r.folded === true ? { folded: true } : {}) });
    if (out.length >= KEPT_MAX) break;
  }
  return out;
}
export const serializeKept = (items: readonly KeptWidget[]) => ({ items: items.map((w) => ({ ...w })) });
