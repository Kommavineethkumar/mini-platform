// The toolbar's tool glyphs: one small line drawing per tool, in the button's own ink (currentColor), so the chrome stays
// greyscale and follows the theme. The kit's icon set has no shapes, so they are drawn here. Each is decoration: the
// button's words (shown, or kept for screen readers on a narrow board) and its tooltip say what it is.
import type { JSX } from "preact";
import { DEFAULT_SIZE, type BoxKind, type ToolEntry } from "./kinds";
import { innerOf, isMoreKind, outlineOf } from "./moreShapes";
import { oval, roundRect, segsOf, segsText, type Seg } from "./segs";

const PATHS: Partial<Record<ToolEntry["value"] | "drawing", JSX.Element>> = {
  pen: <path d="M2.5 13.5l.9-3.4 7.4-7.4a1.3 1.3 0 0 1 1.8 0l.7.7a1.3 1.3 0 0 1 0 1.8l-7.4 7.4zM9.6 3.9l2.5 2.5" />,
  highlighter: <path d="M5.2 9.2l5-6.2 3.2 2.6-5 6.2-2.6.3zM5.8 12.1l-1.6 1.4H1.8l2.3-2.6M8 14h6" />,
  eraser: <path d="M6.2 13.5L2.6 9.9a1.2 1.2 0 0 1 0-1.7l5.6-5.6a1.2 1.2 0 0 1 1.7 0l3.5 3.5a1.2 1.2 0 0 1 0 1.7l-5.7 5.7zM5.4 5.4l5.2 5.2M6.2 13.5h7.3" />,
  drawing: <path d="M2.5 11.5c3-8 5.5-8 5.5-3.5s3 3.5 5.5-3.5" />,
  select: <path d="M4 2.5l8.5 5-3.7.9 2.2 4.1-1.6.9-2.2-4.1-2.6 2.6z" />,
  rect: <rect x="2.5" y="4" width="11" height="8" rx="1.5" />,
  ellipse: <ellipse cx="8" cy="8" rx="5.5" ry="5.5" />,
  text: <path d="M3.5 4V3h9v1M8 3v10M6 13h4" />,
  frame: <path d="M4.5 1.5v13M11.5 1.5v13M1.5 4.5h13M1.5 11.5h13" />,
  diamond: <path d="M8 2l6 6-6 6-6-6z" />,
  pill: <rect x="1.5" y="5" width="13" height="6" rx="3" />,
  hexagon: <path d="M5 2.5h6l3 5.5-3 5.5H5L2 8z" />,
  cylinder: <path d="M3 4c0-2 10-2 10 0v8c0 2-10 2-10 0zM3 4c0 2 10 2 10 0" />,
  sticky: <path d="M2.5 2.5h11v7l-4 4h-7zM13.5 9.5h-4v4" />,
  table: <path d="M2 3.5h12v9H2zM2 6.5h12M2 9.5h12M7 6.5v6" />,
  icon: <path d="M8 2.5v11M2.5 8h11M4.5 4.500l7 7M11.500 4.500l-7 7" />,
  sticker: <path d="M8 2.500a5.500 5.500 0 1 0 5.500 5.500c-3 0-5.500-2.500-5.500-5.500zM8 2.500l5.500 5.500" />,
  connector: <path d="M2.5 13.5l11-11M9 2.5h4.5V7" />,
};

/** The toolbar's own shapes as paths, for where they stand beside the library's. */
const USUAL: Partial<Record<string, (w: number, h: number) => Seg[]>> = {
  rect: (w, h) => roundRect(0, 0, w, h), pill: (w, h) => roundRect(0, 0, w, h, h / 2), ellipse: (w, h) => oval(w / 2, h / 2, w / 2, h / 2),
  diamond: (w, h) => segsOf(`M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`), hexagon: (w, h) => segsOf(`M${w / 4} 0H${w * 0.75}L${w} ${h / 2}L${w * 0.75} ${h}H${w / 4}L0 ${h / 2}Z`),
  cylinder: (w, h) => { const c = h * 0.15, a = `A${w / 2} ${c} 0 0 1`; return segsOf(`M0 ${c}${a} ${w} ${c}V${h - c}${a} 0 ${h - c}ZM${w} ${c}${a} 0 ${c}`); },
};
/** A shape as a path that fits `w` by `h`, as wide to its height as a new one is, with what is inside it. */
export function morePath(kind: BoxKind, w: number, h: number, x = 0, y = 0): string {
  const size = DEFAULT_SIZE[kind], k = Math.min(w / size.w, h / size.h), a = size.w * k, b = size.h * k, dx = x + (w - a) / 2, dy = y + (h - b) / 2;
  if (!isMoreKind(kind)) return segsText(USUAL[kind]?.(a, b) ?? [], dx, dy);
  return segsText(outlineOf(kind, a, b), dx, dy) + segsText(innerOf(kind, a, b), dx, dy);
}

/** A lock standing open, for what can be locked and for unlocking: the kit's closed lock with its shackle let go. */
export function OpenLock({ size = 14 }: { size?: number }) {
  return (
    <svg class="open-lock" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <rect width="18" height="11" x="3" y="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.6-2" />
    </svg>
  );
}

/** The glyph of a tool, 16 px square; of a kind this build does not know, a dashed box, as the board draws it. */
export function ToolIcon({ tool }: { tool: ToolEntry["value"] | (string & {}) }) {
  return (
    <svg class="tool-ico" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      {Object.hasOwn(PATHS, tool) ? PATHS[tool as keyof typeof PATHS] : isMoreKind(tool) ? <path d={morePath(tool, 12, 11, 2, 2.5)} /> : <rect x="2.5" y="3" width="11" height="10" stroke-dasharray="2 2" />}
    </svg>
  );
}
