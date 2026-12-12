// The shape validator of the Canvas build before it learned to keep shapes of a kind it does not know (model.ts at
// commit 928d55321), kept word for word (but for two casts the linter asks for) so tests can stand in for a teammate who has not updated: that build refuses
// a shape whose kind is not one of its ten. The list of kinds is frozen here with it. Do not bring it up to date; it
// is a record of what an older build does.
import { validPos } from "../src/fractional";
import { FILLS, HEADS, LINES, MAX_TEXT, MIND_DIRS, ROUTES, SIDES, attached, isShapeId, type BoxShape, type End, type Fill, type Head, type Line, type MindDir, type Route, type Side } from "../src/model";

type ShapeKind = "rect" | "ellipse" | "text" | "frame" | "diamond" | "pill" | "hexagon" | "cylinder" | "sticky" | "connector";
const SHAPE_KINDS: readonly ShapeKind[] = ["rect", "ellipse", "text", "frame", "diamond", "pill", "hexagon", "cylinder", "sticky", "connector"];

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const own = (o: object) => Object.keys(o).sort().join();

function validEnd(e: unknown): boolean {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  const v = e as Record<string, unknown>;
  if ("shape" in v) return own(v) === "shape,side" && isShapeId(v.shape) && (v.side === "auto" || SIDES.includes(v.side as Side));
  return own(v) === "x,y" && finite(v.x) && finite(v.y);
}

/** What only a box stores. On a connector these are refused: left there, one would be read as geometry or a fill. */
const BOX_ONLY: ReadonlySet<string> = new Set(["x", "y", "w", "h", "rot", "fill", "mind", "skip", "clip"]);

/**
 * A connector is checked field by field. A box's field on one is refused; a key this build does not know is let
 * through and kept, as it is on a box, so that a field a later build adds does not make this one refuse the whole
 * connector (DECISIONS D76). An unknown value of a field it does know is still refused.
 */
function validConnector(id: string, c: Record<string, unknown>): string | null {
  for (const k of Object.keys(c)) if (BOX_ONLY.has(k)) return `a connector has no ${k}`;
  if (!validEnd(c.from) || !validEnd(c.to)) return "an end is {shape, side} or {x, y}";
  const from = c.from as End, to = c.to as End;
  if (attached(from) && (from.shape === id || (attached(to) && to.shape === from.shape))) return "a connector joins two different shapes";
  if (attached(to) && to.shape === id) return "a connector joins two different shapes";
  if (!ROUTES.includes(c.route as Route)) return "unknown route";
  if (!HEADS.includes(c.fromHead as Head) || !HEADS.includes(c.toHead as Head)) return "unknown arrowhead";
  if (c.stroke === "none" || !FILLS.includes(c.stroke as Fill)) return "unknown stroke";
  if (c.line !== undefined && !LINES.includes(c.line as Line)) return "unknown line style";
  if (c.text !== undefined && (typeof c.text !== "string" || c.text.length > MAX_TEXT)) return "the text is too long";
  return null;
}

/** The room's `validate`: a teammate's malformed write must not break the canvas. */
export function tolerantBaselineValidShape(id: string, value: unknown): string | null {
  if (!isShapeId(id)) return "a shape id is <client>:<counter>";
  const s = value as Partial<BoxShape> | null;
  if (!s || typeof s !== "object" || Array.isArray(s)) return "a shape is an object";
  if (!SHAPE_KINDS.includes(s.kind as ShapeKind)) return "unknown shape kind";
  const p = s.parent;
  if (!p || typeof p !== "object" || !(p.id === "root" || isShapeId(p.id)) || !validPos(p.pos)) return "the parent is {id, pos}";
  if ((s.kind as ShapeKind) === "connector") return validConnector(id, s as Record<string, unknown>);
  if (![s.x, s.y, s.w, s.h, s.rot].every(finite) || (s.w as number) < 0 || (s.h as number) < 0) return "the geometry is not numbers";
  if (!FILLS.includes(s.fill as Fill) || !FILLS.includes(s.stroke as Fill)) return "unknown fill";
  if (s.text !== undefined && (typeof s.text !== "string" || s.text.length > MAX_TEXT)) return "the text is too long";
  if (s.mind !== undefined && !validMind(s.mind)) return "the mind map mark is {dir?, folded?}";
  if (s.skip !== undefined && typeof s.skip !== "boolean") return "skip is true or false";
  if (s.clip !== undefined && typeof s.clip !== "boolean") return "clip is true or false";
  return null;
}

function validMind(m: unknown): boolean {
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  const { dir, folded } = m as Record<string, unknown>;
  return (dir === undefined || MIND_DIRS.includes(dir as MindDir)) && (folded === undefined || typeof folded === "boolean");
}
