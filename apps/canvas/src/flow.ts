// Follow the flow (Labs, `labsFlow`, off by default): select a shape in a diagram and the board shows where it leads.
// Dots travel along every connector downstream of it, in the way its arrows point, each shape it reaches wears a small
// step number (1 for the next shape, 2 for the one after), and the connectors that feed into it carry quieter dots
// coming in. A board has no other notion of order, so the arrows are the flow: a line with no arrows, or with one at
// each end, carries it both ways. Pure graph walking over the doc; the draw loop animates and the renderer draws.
import { isConnector, type Connector, type Doc, type ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsFlow`): only an explicit `true` turns it on. */
export const flowLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsFlow === true;

/** How far the walk goes: past this many steps a long chain stops being numbered, and stops carrying dots. */
export const FLOW_MAX_STEPS = 12;
/** A walk that reaches this many shapes stops there: a huge graph shows its nearest part, not a storm of dots. */
export const FLOW_MAX_SHAPES = 200;

/** How long the flow takes to ripple out one more step from the selection. */
export const FLOW_STEP_MS = 120;
/** How long a dot takes to travel one gap along a line. */
export const FLOW_TRAVEL_MS = 700;
/** How long the dots keep travelling after a selection, before they come to rest: an idle board goes quiet. */
export const FLOW_RUN_MS = 4200;

/** While the dots run, the rest of the board steps back to this much of its strength, so the path reads first. */
export const FLOW_HUSH = 0.4;
/** How long the rest of the board takes to step back, and to come forward again as the dots come to rest. */
export const FLOW_HUSH_IN_MS = 150;
export const FLOW_HUSH_OUT_MS = 400;

/**
 * How far the shapes off the path have stepped back, 0 (not at all) to 1 (all the way, to `FLOW_HUSH`), `age`
 * milliseconds after a selection: in quickly, held while the dots run, and back by the time they rest, so a board you
 * keep working on is never left dimmed. With reduced motion nothing fades.
 */
export function hushAt(age: number, still: boolean): number {
  if (still || !(age >= 0) || age >= FLOW_RUN_MS) return 0;
  const inT = Math.min(1, age / FLOW_HUSH_IN_MS), outT = Math.min(1, (FLOW_RUN_MS - age) / FLOW_HUSH_OUT_MS);
  const e = (x: number) => 1 - (1 - x) ** 3;
  return Math.min(e(inT), e(outT));
}

/** One way a connector carries the flow: from shape `from` to shape `to`, along its line forwards or backwards. */
export interface FlowHop { line: ShapeId; from: ShapeId; to: ShapeId; reverse: boolean }

/** Which ways a connector carries the flow between the two shapes it joins; none when an end is loose. */
export function hopsOf(id: ShapeId, c: Connector): FlowHop[] {
  if (!("shape" in c.from) || !("shape" in c.to)) return [];
  const a = c.from.shape, b = c.to.shape;
  if (a === b) return [];
  const fwd = c.toHead === "arrow", back = c.fromHead === "arrow", both = fwd === back;
  const out: FlowHop[] = [];
  if (fwd || both) out.push({ line: id, from: a, to: b, reverse: false });
  if (back || both) out.push({ line: id, from: b, to: a, reverse: true });
  return out;
}

/** What the flow from the selection looks like: connectors with dots and which way they go, and how far each shape is. */
export interface Flow {
  /** Connectors downstream of the selection: dots run along them, backwards along the line when `reverse`. */
  out: ReadonlyMap<ShapeId, { reverse: boolean; step: number }>;
  /** Connectors that lead into the selection, and the shape each comes from: quieter dots coming in. */
  in: ReadonlyMap<ShapeId, { reverse: boolean; from: ShapeId }>;
  /** Shapes downstream of the selection, by how many steps away the nearest path puts them (1 the next one). */
  steps: ReadonlyMap<ShapeId, number>;
}

export const NO_FLOW: Flow = { out: new Map(), in: new Map(), steps: new Map() };

/**
 * The flow from `starts`: a breadth-first walk along the connectors' arrows, so each shape gets its fewest steps
 * away. Shapes in the selection are step 0 and never numbered; connectors between two of them carry dots like any other.
 */
export function followFlow(doc: Doc, starts: readonly ShapeId[]): Flow {
  const begin = starts.filter((id) => doc.has(id) && !isConnector(doc.get(id)));
  if (!begin.length) return NO_FLOW;
  const ahead = new Map<ShapeId, FlowHop[]>(), behind = new Map<ShapeId, FlowHop[]>();
  for (const [id, s] of doc) {
    if (!isConnector(s)) continue;
    for (const h of hopsOf(id, s)) {
      if (!doc.has(h.from) || !doc.has(h.to)) continue;
      ahead.set(h.from, [...(ahead.get(h.from) ?? []), h]);
      behind.set(h.to, [...(behind.get(h.to) ?? []), h]);
    }
  }
  const start = new Set(begin), steps = new Map<ShapeId, number>(), out = new Map<ShapeId, { reverse: boolean; step: number }>();
  let wave = [...start], step = 0, reached = start.size;
  while (wave.length && step < FLOW_MAX_STEPS && reached < FLOW_MAX_SHAPES) {
    step++;
    const next: ShapeId[] = [];
    for (const id of wave) {
      for (const h of ahead.get(id) ?? []) {
        if (!out.has(h.line)) out.set(h.line, { reverse: h.reverse, step });
        if (start.has(h.to) || steps.has(h.to)) continue;
        steps.set(h.to, step);
        next.push(h.to);
        if (++reached >= FLOW_MAX_SHAPES) break;
      }
      if (reached >= FLOW_MAX_SHAPES) break;
    }
    wave = next;
  }
  const into = new Map<ShapeId, { reverse: boolean; from: ShapeId }>();
  for (const id of start) for (const h of behind.get(id) ?? []) if (!out.has(h.line) && !start.has(h.from)) into.set(h.line, { reverse: h.reverse, from: h.from });
  return { out, in: into, steps };
}

/** What a screen reader hears about the flow from the selection, or null when it leads nowhere and nothing feeds it. */
export function flowSummary(flow: Flow): string | null {
  const shapes = flow.steps.size, deepest = Math.max(0, ...flow.steps.values()), feeds = flow.in.size;
  if (!shapes && !feeds) return null;
  const lead = shapes ? `Leads to ${shapes} ${shapes === 1 ? "shape" : "shapes"}${deepest > 1 ? ` in ${deepest} steps` : ""}` : "Leads nowhere";
  return feeds ? `${lead}; ${feeds} ${feeds === 1 ? "line comes" : "lines come"} in.` : `${lead}.`;
}
