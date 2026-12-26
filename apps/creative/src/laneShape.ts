// The lanes of a session as something that can be used again: in a saved template (saved.ts), or in another project (carry.ts).
//
// Only what is on the board goes along: each lane's id, name and colour, in order. Who made it and when stay behind, and so do the
// lanes that were taken off. A session nobody changed has no shape of its own, so what was kept before lanes could be changed, and
// what is kept from such a session, reads as the lanes of its kind.
import { hintWords, isColor, isOwnLane, LANE_LIMITS, laneEntryId, laneTitleProblem, lanesIn, layoutOf, type Color, type LaneWrite } from "./laneItems";
import { LANES, type Entry, type Item, type Kind, type Lane, type Person } from "./model";

export interface ShapeLane { id: string; title: string; color?: Color }

const KEYS = new Set(["id", "title", "color"]);
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Whether these can be the lanes of a session of this kind: a few, each once, with its own keys only. */
export function isShape(kind: Kind, x: unknown): x is ShapeLane[] {
  if (!Array.isArray(x) || x.length === 0 || x.length > LANE_LIMITS.lanes) return false;
  const base = new Set(LANES[kind].map((l) => l.id)), seen = new Set<string>();
  return x.every((l) => {
    if (!isRecord(l) || Object.keys(l).some((k) => !KEYS.has(k)) || typeof l.id !== "string" || seen.has(l.id) || !(base.has(l.id) || isOwnLane(l.id))) return false;
    seen.add(l.id);
    return typeof l.title === "string" && laneTitleProblem(l.title) === null && !/[\n\r]/.test(l.title) && (l.color === undefined || isColor(l.color));
  });
}

/** Whether these are just the lanes of their kind, as every session of it starts. */
const isPlain = (kind: Kind, lanes: readonly Lane[]): boolean =>
  lanes.length === LANES[kind].length && lanes.every((l, i) => { const b = LANES[kind][i]; return b?.id === l.id && b.title === l.title && !l.color; });

/** The lanes on a session's board. Undefined for the plain lanes of its kind. */
export function shapeOf(entries: Iterable<Entry<Item>>, kind: Kind): ShapeLane[] | undefined {
  const { lanes, own } = layoutOf(entries, kind);
  return !own || isPlain(kind, lanes) ? undefined : lanes.map((l) => ({ id: l.id, title: l.title, ...(l.color ? { color: l.color } : {}) }));
}

/** What gives a new session these lanes. A lane of its kind that is not among them is taken off, where Edit lanes can bring it back. */
export function shapeWrites(kind: Kind, shape: readonly ShapeLane[] | undefined, by: Person, at: number): LaneWrite[] {
  const [first] = shape ?? [];
  if (!shape || !first) return [];
  const here = new Set(shape.map((l) => l.id));
  const all = [...shape.map((l) => ({ ...l, gone: "" })), ...LANES[kind].filter((l) => !here.has(l.id)).map((l) => ({ id: l.id, title: l.title, gone: first.id }))];
  return all.map((l: ShapeLane & { gone: string }, i) => ({ id: laneEntryId(l.id), value: { t: "lane", title: l.title, color: l.color ?? "", pos: (i + 1) * 1000, gone: l.gone, by, at } }));
}

const NOBODY: Person = { id: "shape", name: "Shape" };
/** The lanes as a session with this shape has them; those of the kind without one. */
export const shapeLanes = (kind: Kind, shape?: readonly ShapeLane[]): readonly Lane[] => lanesIn(shapeWrites(kind, shape, NOBODY, 0), kind);

/** Whether a lane says only its name, so a step that works in it has nothing more to tell. */
export const isNamed = (l: Pick<Lane, "title" | "hint">): boolean => l.hint === hintWords(l.title);
