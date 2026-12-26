// Extracts a structured `WorkBlueprint` from a connected Canvas flowchart selection.
// Pure and read-only: walks boxes (skipping hidden shapes and source lines) and connecting arrows
// between them, orders workflow stages topologically with reading-order tie-breaking, and converts
// diamond decision nodes (or branching `?` nodes) into live steering controls with stop markers.
// Returns `null` for plain notes or sketches with no workflow structure, so normal hand-offs stay untouched.
import { readWorkBlueprint, WORK_BLUEPRINT_LIMITS, type BlueprintControl, type BlueprintStage, type WorkBlueprint } from "@mini/sdk";
import { SOURCE_LINE } from "./fromLine";
import { cut, line, readingOrder, withoutVotes, type OutlineSource } from "./handoff";
import { isBox, type BoxKind, type Connector, type End, type ShapeId } from "./model";

interface FlowNode {
  id: ShapeId;
  kind: BoxKind;
  text: string;
  x: number;
  y: number;
}

interface FlowEdge {
  from: ShapeId;
  to: ShapeId;
  label: string;
}

const endShape = (e: End): ShapeId | null => ("shape" in e ? e.shape : null);

/**
 * Extract a `WorkBlueprint` from the selected Canvas shapes when they represent a flowchart
 * (>= 2 labeled nodes connected by >= 1 arrow, or containing a diamond decision node).
 */
export function extractFlowBlueprint(
  src: OutlineSource,
  selection: readonly ShapeId[],
  title: string,
): WorkBlueprint | null {
  const picked = new Set<ShapeId>();
  const walk = (id: ShapeId) => {
    const s = src.doc.get(id);
    if (!isBox(s) || s.hidden) return;
    if (s.kind === "frame") {
      for (const child of src.tree.children.get(id) ?? []) walk(child);
      return;
    }
    picked.add(id);
  };
  for (const id of selection) walk(id);

  const nodes = new Map<ShapeId, FlowNode>();
  for (const id of picked) {
    const s = src.doc.get(id);
    const b = src.bounds(id);
    if (!isBox(s) || !b) continue;
    const raw = typeof s.text === "string" ? (s.kind === "sticky" ? withoutVotes(s.text) : s.text) : "";
    const text = line(raw);
    if (!text) continue;
    if (s.kind === "text" && SOURCE_LINE.test(text)) continue;
    nodes.set(id, { id, kind: s.kind, text, x: b.x, y: b.y });
  }
  if (nodes.size < 2) return null;

  const edges: FlowEdge[] = [];
  for (const shape of src.doc.values()) {
    if (shape?.kind !== "connector") continue;
    const c = shape as Connector;
    if (c.hidden) continue;
    const from = endShape(c.from);
    const to = endShape(c.to);
    if (!from || !to || from === to || !nodes.has(from) || !nodes.has(to)) continue;
    edges.push({ from, to, label: typeof c.text === "string" ? line(c.text) : "" });
  }

  const hasDiamond = [...nodes.values()].some((n) => n.kind === "diamond");
  if (edges.length === 0 && !hasDiamond) return null;

  const outBy = new Map<ShapeId, FlowEdge[]>();
  const inBy = new Map<ShapeId, FlowEdge[]>();
  for (const id of nodes.keys()) {
    outBy.set(id, []);
    inBy.set(id, []);
  }
  for (const e of edges) {
    outBy.get(e.from)?.push(e);
    inBy.get(e.to)?.push(e);
  }

  // Decision nodes: diamonds, or nodes ending in `?` with >= 2 labeled outgoing branches.
  const decisionIds = new Set<ShapeId>();
  for (const node of nodes.values()) {
    if (node.kind === "diamond") {
      decisionIds.add(node.id);
      continue;
    }
    const labeledOut = (outBy.get(node.id) ?? []).filter((e) => e.label.length > 0);
    if (node.text.endsWith("?") && labeledOut.length >= 2) {
      decisionIds.add(node.id);
    }
  }

  const stageNodes = [...nodes.values()].filter((n) => !decisionIds.has(n.id));
  if (stageNodes.length < 2) return null;

  // Build stage-to-stage adjacency, bridging through decision nodes so topological ordering holds.
  const stageSet = new Set(stageNodes.map((n) => n.id));
  const nextStages = new Map<ShapeId, Set<ShapeId>>();
  const indeg = new Map<ShapeId, number>();
  for (const id of stageSet) {
    nextStages.set(id, new Set());
    indeg.set(id, 0);
  }
  const addStageEdge = (from: ShapeId, to: ShapeId) => {
    if (from === to || !stageSet.has(from) || !stageSet.has(to)) return;
    const set = nextStages.get(from);
    if (set && !set.has(to)) {
      set.add(to);
      indeg.set(to, (indeg.get(to) ?? 0) + 1);
    }
  };
  for (const e of edges) {
    if (stageSet.has(e.from) && stageSet.has(e.to)) {
      addStageEdge(e.from, e.to);
    } else if (stageSet.has(e.from) && decisionIds.has(e.to)) {
      for (const after of outBy.get(e.to) ?? []) {
        if (stageSet.has(after.to)) addStageEdge(e.from, after.to);
      }
    }
  }

  // Kahn's topological sort with reading-order tie breaking; cycles fall back to reading order.
  const posOf = (id: ShapeId) => nodes.get(id) ?? { x: 0, y: 0 };
  const byPos = (a: ShapeId, b: ShapeId) => readingOrder(posOf(a), posOf(b));
  const orderedIds: ShapeId[] = [];
  const remaining = new Set(stageSet);
  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) => (indeg.get(id) ?? 0) === 0).sort(byPos);
    const pick = ready[0] ?? [...remaining].sort(byPos)[0];
    if (!pick) break;
    remaining.delete(pick);
    orderedIds.push(pick);
    for (const next of nextStages.get(pick) ?? []) {
      if (remaining.has(next)) indeg.set(next, Math.max(0, (indeg.get(next) ?? 0) - 1));
    }
  }

  // Preceding stage of any decision node pauses for the person to check.
  const stopStages = new Set<ShapeId>();
  for (const decId of decisionIds) {
    for (const e of inBy.get(decId) ?? []) {
      if (stageSet.has(e.from)) stopStages.add(e.from);
    }
  }

  const stages: BlueprintStage[] = orderedIds.slice(0, WORK_BLUEPRINT_LIMITS.stages).flatMap((id) => {
    const node = nodes.get(id);
    if (!node) return [];
    return [{
      label: cut(node.text, WORK_BLUEPRINT_LIMITS.stageLabel),
      ...(stopStages.has(id) ? { stop: true } : {}),
    }];
  });

  const orderedDecisions = [...decisionIds].sort(byPos);
  const controls: BlueprintControl[] = [];
  for (const decId of orderedDecisions) {
    if (controls.length >= WORK_BLUEPRINT_LIMITS.controls) break;
    const node = nodes.get(decId);
    if (!node) continue;
    const label = cut(node.text.replace(/\?+$/, "").trim() || node.text, WORK_BLUEPRINT_LIMITS.controlLabel);
    const options: string[] = [];
    const seen = new Set<string>();
    const outgoing = [...(outBy.get(decId) ?? [])].sort((a, b) => readingOrder(posOf(a.to), posOf(b.to)));
    for (const e of outgoing) {
      if (!e.label) continue;
      const clean = cut(e.label, WORK_BLUEPRINT_LIMITS.option);
      const key = clean.toLowerCase();
      if (!seen.has(key) && options.length < WORK_BLUEPRINT_LIMITS.options) {
        seen.add(key);
        options.push(clean);
      }
    }
    if (options.length >= 2) {
      controls.push({ label, kind: "choice", options, start: options[0] });
    } else {
      controls.push({ label, kind: "toggle", start: true });
    }
  }

  const summary = `${stages.length} stages${controls.length ? ` and ${controls.length} decision ${controls.length === 1 ? "point" : "points"}` : ""} from Canvas`;
  return readWorkBlueprint({
    v: 1,
    source: "canvas",
    title: cut(line(title) || "Board workflow", WORK_BLUEPRINT_LIMITS.title),
    summary,
    stages,
    ...(controls.length ? { controls } : {}),
  });
}
