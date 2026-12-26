// How lines and outlines are drawn, read off a shape: a line's route, what stands at its ends, its width and its dash; a box's
// outline, corners, see-through fill and shadow. Pure and small, as everything that draws (render.ts, exportSvg.ts,
// exportSlides.ts), hits (spatial.ts) or routes (connector.ts) reads a style through here and nowhere else.
//
// The fields are additions to what a shape stored before them, and each stands beside a field an older Canvas knows, so that
// build draws the nearest thing it can: a curve is an elbow there, a dot at an end is an arrow, dotted is dashed, extra thick is
// thick. A value this build does not know reads as the plain one, and the shape stands.
import type { BoxShape, Connector, Corners, Mark, Weight } from "./model";

export const ROUTE_CHOICES = ["elbow", "curve", "straight"] as const;
export type RouteChoice = (typeof ROUTE_CHOICES)[number];
export const MARKS = ["arrow", "open", "hollow", "dot", "diamond", "bar", "cross"] as const satisfies readonly Mark[];
export const END_MARKS = ["none", ...MARKS] as const;
export type EndMark = (typeof END_MARKS)[number];
export const WEIGHTS = ["thin", "regular", "thick", "heavy"] as const satisfies readonly Weight[];
export const DASHES = ["solid", "dashed", "dotted"] as const;
export type Dash = (typeof DASHES)[number];
export const CORNER_CHOICES = ["square", "soft", "round"] as const;
export type CornerChoice = (typeof CORNER_CHOICES)[number];

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

// ------------------------------------------------------------------ lines

type LineLike = Pick<Connector, "route" | "curve" | "fromHead" | "toHead" | "fromMark" | "toMark" | "line" | "weight" | "dash">;

/** The route as a person picks it. `curve` counts beside an elbow only: a line an older Canvas made straight is straight. */
export const routeOf = (c: Pick<LineLike, "route" | "curve">): RouteChoice => (c.route === "elbow" && c.curve === true ? "curve" : c.route);

/** What stands at one end. The head says whether there is anything, as an older Canvas can take it off; the mark says what. */
export function markOf(c: Pick<LineLike, "fromHead" | "toHead" | "fromMark" | "toMark">, end: "from" | "to"): EndMark {
  if (c[`${end}Head`] !== "arrow") return "none";
  const mark = c[`${end}Mark`];
  return oneOf(MARKS, mark) ? mark : "arrow";
}

export const lineWeightOf = (c: Pick<LineLike, "line" | "weight">): Weight => (oneOf(WEIGHTS, c.weight) ? c.weight : c.line === "thick" ? "thick" : "regular");
/** A line is dashed when `line` says so; `dash` only says that the dashes are dots. */
export const lineDashOf = (c: Pick<LineLike, "line" | "dash">): Dash => (c.line !== "dashed" ? "solid" : c.dash === "dotted" ? "dotted" : "dashed");

/** How wide each weight is on the board, in canvas units: a line, and the outline of a box, whose plain one is thinner. */
export const LINE_PX: Readonly<Record<Weight, number>> = { thin: 1, regular: 1.5, thick: 3, heavy: 5 };
export const EDGE_PX: Readonly<Record<Weight, number>> = { thin: 1, regular: 2, thick: 3, heavy: 5 };
export const linePx = (c: Pick<LineLike, "line" | "weight">): number => LINE_PX[lineWeightOf(c)];

/** The dash and the gap of a stroke `width` wide. Dots are dashes of no length with round ends, so each is as wide as the stroke. */
export function dashOf(dash: Dash, width: number): number[] {
  if (dash === "dashed") return [4 * width, 3 * width];
  return dash === "dotted" ? [0.01, 2.4 * width] : [];
}

// ------------------------------------------------------------------ boxes

type BoxLike = Pick<BoxShape, "kind" | "w" | "h" | "weight" | "dash" | "corners" | "sheer" | "shadow">;

export const edgeWeightOf = (s: Pick<BoxLike, "weight">): Weight => (oneOf(WEIGHTS, s.weight) ? s.weight : "thin");
export const edgeDashOf = (s: Pick<BoxLike, "dash">): Dash => (s.dash === "dashed" || s.dash === "dotted" ? s.dash : "solid");
export const edgePx = (s: Pick<BoxLike, "weight">): number => EDGE_PX[edgeWeightOf(s)];
/** The dash of an outline: a thin one still has dashes long enough to read as dashes. */
export const edgeDash = (s: Pick<BoxLike, "weight" | "dash">, width: number, least = 1.5): number[] => dashOf(edgeDashOf(s), Math.max(width, least));

/** The kinds with square corners to round. The points of a diamond and a hexagon are where lines join them, so they stay. */
export const cornered = (s: Pick<BoxLike, "kind">): boolean => s.kind === "rect" || s.kind === "sticky";
export const cornerOf = (s: Pick<BoxLike, "kind" | "corners">): CornerChoice => (cornered(s) && (s.corners === "soft" || s.corners === "round") ? s.corners : "square");
const RADIUS: Readonly<Record<Corners, number>> = { soft: 10, round: 24 };
/** How far the corners are rounded, in canvas units: never past half of the shorter side. */
export const radiusOf = (s: Pick<BoxLike, "kind" | "corners" | "w" | "h">): number => {
  const c = cornerOf(s);
  return c === "square" ? 0 : Math.min(RADIUS[c], s.w / 2, s.h / 2);
};

/** Whether what is under the shape shows through its fill. */
export const isSheer = (s: Pick<BoxLike, "sheer">): boolean => s.sheer === true;
/** How strongly a see-through fill is painted: the colours are light washes already, and the neutral one is as solid as paper. */
export const sheerAlpha = (s: Pick<BoxShape, "fill" | "sheer">): number => (isSheer(s) && s.fill === "neutral" ? 0.5 : 1);
export const hasShadow = (s: Pick<BoxLike, "shadow">): boolean => s.shadow === true;
/** The soft shadow under a shape, in canvas units: how far down it falls and how soft its edge is. */
export const SHADOW = { drop: 5, blur: 16 } as const;
