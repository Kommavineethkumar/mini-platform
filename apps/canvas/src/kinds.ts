// The kind registry: what the app knows about each kind of box, in one table. The lists and lookups the rest of the
// app uses (names, a new shape's colours and size, the tool that draws it) are read from it, so adding a kind is
// one entry here. A board can hold a kind this build does not know; the lookups below answer for those too.
import type { Fill } from "./model";
import { MORE_KINDS, MORE_SHAPES, type MoreKind } from "./moreShapes";
import { recallStickyColour } from "./stickyColour";

export interface KindDef {
  /** What the kind is called, wherever the app names one. */
  name: string;
  /** A new shape's colours. */
  fill: Fill;
  stroke: Fill;
  /** The size a click (not a drag) of the tool gives. */
  size: { w: number; h: number };
  /**
   * The tool that draws it: its label and its one-key shortcut. A kind of the library (LibraryPanel.tsx) has no key and no
   * place in the toolbar's menu; a drawing has three tools of its own (`INK_TOOLS`).
   */
  tool?: { label: string; key: string };
}

/** The library's own shapes, as kinds. */
const MORE = Object.fromEntries(MORE_KINDS.map((k) => { const { name, colour, size } = MORE_SHAPES[k]; return [k, { name, fill: colour, stroke: colour, size, tool: { label: name, key: "" } }]; })) as Record<MoreKind, Required<KindDef>>;

/** Kinds that are a box: placed at x, y with a size and a turn. Their order here is the order the app lists them. */
export const KINDS = {
  rect: { name: "Rectangle", fill: "accent", stroke: "accent", size: { w: 120, h: 90 }, tool: { label: "Rectangle", key: "r" } },
  ellipse: { name: "Ellipse", fill: "ok", stroke: "ok", size: { w: 100, h: 100 }, tool: { label: "Ellipse", key: "o" } },
  text: { name: "Text", fill: "none", stroke: "none", size: { w: 200, h: 40 }, tool: { label: "Text", key: "t" } },
  frame: { name: "Frame", fill: "neutral", stroke: "neutral", size: { w: 400, h: 300 }, tool: { label: "Frame", key: "f" } },
  diamond: { name: "Diamond", fill: "progress", stroke: "progress", size: { w: 120, h: 100 }, tool: { label: "Diamond", key: "d" } },
  pill: { name: "Pill", fill: "accent", stroke: "accent", size: { w: 140, h: 56 }, tool: { label: "Pill", key: "p" } },
  hexagon: { name: "Hexagon", fill: "private", stroke: "private", size: { w: 140, h: 100 }, tool: { label: "Hexagon", key: "h" } },
  cylinder: { name: "Cylinder", fill: "neutral", stroke: "neutral", size: { w: 100, h: 120 }, tool: { label: "Cylinder", key: "y" } },
  sticky: { name: "Sticky note", fill: "progress", stroke: "none", size: { w: 160, h: 160 }, tool: { label: "Sticky note", key: "s" } },
  // Its cells are in a field of its own, and its size follows from them (table.ts).
  table: { name: "Table", fill: "neutral", stroke: "neutral", size: { w: 420, h: 152 }, tool: { label: "Table", key: "g" } },
  ...MORE,
  // A picture by name (art.ts): an icon is drawn in its fill's own colour, a sticker in its own.
  icon: { name: "Icon", fill: "neutral", stroke: "none", size: { w: 56, h: 56 }, tool: { label: "Icon", key: "" } },
  sticker: { name: "Sticker", fill: "none", stroke: "none", size: { w: 88, h: 88 }, tool: { label: "Sticker", key: "" } },
  // A pen or highlighter stroke (ink/ink.ts). Drawn by hand, never placed at a size.
  drawing: { name: "Drawing", fill: "none", stroke: "neutral", size: { w: 100, h: 60 } },
} satisfies Record<string, KindDef>;

export type BoxKind = keyof typeof KINDS;
/** The kinds a tool places as a box, by a click or by dragging out its size: all but a drawing. */
export type PlacedKind = Exclude<BoxKind, "drawing">;
export const BOX_KINDS = Object.keys(KINDS) as readonly BoxKind[];
export const PLACED_KINDS = BOX_KINDS.filter((k): k is PlacedKind => k !== "drawing");

/** The tools that draw by hand, and the one that rubs it out. They share one place in the toolbar. */
export const INK_TOOLS = [
  { value: "pen", label: "Pen", key: "b" },
  { value: "highlighter", label: "Highlighter", key: "m" },
  { value: "eraser", label: "Eraser", key: "x" },
] as const;
export type InkTool = (typeof INK_TOOLS)[number]["value"];
export const isInkTool = (t: string): t is InkTool => t === "pen" || t === "highlighter" || t === "eraser";

const perKind = <T>(of: (def: KindDef) => T) => Object.fromEntries(BOX_KINDS.map((k) => [k, of(KINDS[k])])) as Record<BoxKind, T>;

/** What each kind is called, wherever the app names one. */
export const KIND_NAME: Record<BoxKind | "connector", string> = { ...perKind((d) => d.name), connector: "Connector" };
const BASE_FILL: Record<BoxKind, { fill: Fill; stroke: Fill }> = perKind((d) => ({ fill: d.fill, stroke: d.stroke }));
/** A new shape's colours from a tool. A sticky takes the colour last given to a sticky on this device (stickyColour.ts). */
export const DEFAULT_FILL: Record<BoxKind, { fill: Fill; stroke: Fill }> = { ...BASE_FILL };
Object.defineProperty(DEFAULT_FILL, "sticky", { enumerable: true, get: () => ({ fill: recallStickyColour() ?? BASE_FILL.sticky.fill, stroke: BASE_FILL.sticky.stroke }) });
export const DEFAULT_SIZE: Record<BoxKind, { w: number; h: number }> = perKind((d) => ({ ...d.size }));

/** Whether this build knows the kind. Own keys only: `constructor` and `__proto__` are not kinds. */
export const isKnownKind = (kind: string): kind is BoxKind | "connector" => Object.hasOwn(KIND_NAME, kind);
const isBoxKind = (kind: string): kind is BoxKind => Object.hasOwn(KINDS, kind);
/** The kind's name, or the stored kind itself for one this build does not know. */
export const kindName = (kind: string): string => (isKnownKind(kind) ? KIND_NAME[kind] : kind);
/** A new shape's colours; a kind this build does not know is coloured as a rectangle. */
export const defaultFillOf = (kind: string): { fill: Fill; stroke: Fill } => BASE_FILL[isBoxKind(kind) ? kind : "rect"];

/** One button of the toolbar: what it selects, what it is called, and its one-key shortcut. */
export interface ToolEntry { value: "select" | PlacedKind | "connector" | InkTool; label: string; key: string }
/** The toolbar, in order: select, each kind of box that has a key, the connector, then drawing by hand. */
export const TOOL_ENTRIES: ToolEntry[] = [
  { value: "select", label: "Select", key: "v" },
  ...PLACED_KINDS.filter((value) => KINDS[value].tool.key).map((value) => ({ value, ...KINDS[value].tool })),
  { value: "connector", label: KIND_NAME.connector, key: "l" },
  ...INK_TOOLS,
];
