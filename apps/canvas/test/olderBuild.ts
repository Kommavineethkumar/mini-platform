// The shape validator of the Canvas build before a connector could carry `line` (commit 3d7ce6090), kept word for
// word (but for two casts the linter asks for) so tests can stand in for a teammate who has not updated: that build refuses a connector with any key it does
// not know. Do not bring it up to date; it is a record of what an older build does.
import { validPos } from "../src/fractional";
import { FILLS, HEADS, MAX_TEXT, MIND_DIRS, ROUTES, SHAPE_KINDS, SIDES, attached, isShapeId, type BoxShape, type End, type Fill, type Head, type MindDir, type Route, type Side, type ShapeKind } from "../src/model";
import { momentCheck } from "../src/history";

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const CONNECTOR_KEYS: ReadonlySet<string> = new Set(["kind", "parent", "from", "to", "route", "fromHead", "toHead", "stroke", "text"]);
const own = (o: object) => Object.keys(o).sort().join();

function validEnd(e: unknown): boolean {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  const v = e as Record<string, unknown>;
  if ("shape" in v) return own(v) === "shape,side" && isShapeId(v.shape) && (v.side === "auto" || SIDES.includes(v.side as Side));
  return own(v) === "x,y" && finite(v.x) && finite(v.y);
}

/** A connector is checked field by field and may carry nothing else: a box field left on one would be read as geometry by an older build. */
function validConnector(id: string, c: Record<string, unknown>): string | null {
  for (const k of Object.keys(c)) if (!CONNECTOR_KEYS.has(k)) return `a connector has no ${k}`;
  if (!validEnd(c.from) || !validEnd(c.to)) return "an end is {shape, side} or {x, y}";
  const from = c.from as End, to = c.to as End;
  if (attached(from) && (from.shape === id || (attached(to) && to.shape === from.shape))) return "a connector joins two different shapes";
  if (attached(to) && to.shape === id) return "a connector joins two different shapes";
  if (!ROUTES.includes(c.route as Route)) return "unknown route";
  if (!HEADS.includes(c.fromHead as Head) || !HEADS.includes(c.toHead as Head)) return "unknown arrowhead";
  if (c.stroke === "none" || !FILLS.includes(c.stroke as Fill)) return "unknown stroke";
  if (c.text !== undefined && (typeof c.text !== "string" || c.text.length > MAX_TEXT)) return "the text is too long";
  return null;
}

/** The room's `validate`: a teammate's malformed write must not break the canvas. */
export function olderValidShape(id: string, value: unknown): string | null {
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
  return null;
}

function validMind(m: unknown): boolean {
  if (!m || typeof m !== "object" || Array.isArray(m)) return false;
  const { dir, folded } = m as Record<string, unknown>;
  return (dir === undefined || MIND_DIRS.includes(dir as MindDir)) && (folded === undefined || typeof folded === "boolean");
}

/** The older build's history validator: today's moment format, the older build's shapes. */
export const olderValidMoment = momentCheck(olderValidShape);
