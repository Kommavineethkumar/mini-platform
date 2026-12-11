// AGT-07: where each node of a task graph sits when it is drawn as boxes. Pure: no DOM, no measuring.
//
// Nodes go into dependency layers, left to right: a node with no dependencies is in layer 0, and every other node sits
// one layer after the furthest of the nodes it depends on (its longest path from a start), so every arrow points to a
// later layer. Inside a layer, nodes are ordered by the average row of what they depend on (fewer crossing arrows),
// ties kept in the graph's own order. A dependency that names no node is ignored, and a loop (which `validateGraph`
// refuses before a graph is ever saved) is cut where it closes rather than looping here.

export interface LayoutNode {
  id: string;
  dependsOn: readonly string[];
}

export interface GraphLayout {
  /** Node ids per layer, left to right; each layer top to bottom. */
  layers: string[][];
  /** Each node's place: its layer and its row inside that layer. */
  place: Map<string, { layer: number; row: number }>;
  /** One arrow per known dependency, from the node depended on to the node that waits on it. */
  edges: { from: string; to: string }[];
}

export function layoutGraph(nodes: readonly LayoutNode[]): GraphLayout {
  const known = new Set(nodes.map((n) => n.id));
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const depsOf = new Map(nodes.map((n) => [n.id, n.dependsOn.filter((d, i, all) => d !== n.id && known.has(d) && all.indexOf(d) === i)]));
  const deps = (id: string) => depsOf.get(id) ?? [];

  const layerOf = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const seen = layerOf.get(id);
    if (seen !== undefined) return seen;
    if (visiting.has(id)) return -1; // a loop: this edge is cut
    visiting.add(id);
    let layer = 0;
    for (const d of deps(id)) layer = Math.max(layer, depth(d) + 1);
    visiting.delete(id);
    layerOf.set(id, layer);
    return layer;
  };
  for (const n of nodes) depth(n.id);

  const layers: string[][] = [];
  for (const n of nodes) {
    const layer = layerOf.get(n.id) ?? 0;
    while (layers.length <= layer) layers.push([]);
    layers[layer]?.push(n.id);
  }

  const place = new Map<string, { layer: number; row: number }>();
  layers.forEach((ids, layer) => {
    if (layer > 0) {
      const weight = new Map(ids.map((id) => {
        const rows = deps(id).map((d) => place.get(d)?.row).filter((r): r is number => r !== undefined);
        return [id, rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : Number.POSITIVE_INFINITY];
      }));
      const w = (id: string) => weight.get(id) ?? Number.POSITIVE_INFINITY;
      const o = (id: string) => order.get(id) ?? 0;
      ids.sort((a, b) => (w(a) === w(b) ? o(a) - o(b) : w(a) < w(b) ? -1 : 1));
    }
    ids.forEach((id, row) => { place.set(id, { layer, row }); });
  });

  const edges: GraphLayout["edges"] = [];
  for (const n of nodes) for (const d of deps(n.id)) {
    if ((layerOf.get(d) ?? 0) < (layerOf.get(n.id) ?? 0)) edges.push({ from: d, to: n.id });
  }
  return { layers, place, edges };
}

/**
 * The node keyboard focus moves to from `id`: ArrowRight / ArrowLeft go to the next or previous layer (to the first node
 * there that this one waits on or that waits on it, otherwise the nearest row), ArrowDown / ArrowUp to the next or
 * previous node in the same layer, Home / End to the first node of the first layer and the last node of the last.
 * Undefined when the key does not move focus or there is nowhere to go.
 */
export function stepLayout(layout: GraphLayout, id: string, key: string): string | undefined {
  const first = layout.layers[0]?.[0];
  const lastLayer = layout.layers[layout.layers.length - 1] ?? [];
  const last = lastLayer[lastLayer.length - 1];
  if (key === "Home") return first !== id ? first : undefined;
  if (key === "End") return last !== id ? last : undefined;
  const at = layout.place.get(id);
  if (!at) return undefined;
  const layer = layout.layers[at.layer] ?? [];
  if (key === "ArrowDown") return layer[at.row + 1];
  if (key === "ArrowUp") return at.row > 0 ? layer[at.row - 1] : undefined;
  if (key !== "ArrowRight" && key !== "ArrowLeft") return undefined;
  const forward = key === "ArrowRight";
  const next = layout.layers[at.layer + (forward ? 1 : -1)];
  if (!next?.length) return undefined;
  const linked = next.find((other) => layout.edges.some((e) => (forward ? e.from === id && e.to === other : e.from === other && e.to === id)));
  return linked ?? next[Math.min(at.row, next.length - 1)];
}
