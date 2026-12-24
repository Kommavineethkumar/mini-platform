// A ViewSpec as plain text: what the Agent and "Copy" get instead of pixels.
import type { ViewSpec } from "./views";

export function specToText(spec: ViewSpec, maxRows = 40): string {
  const more = (n: number) => (n > maxRows ? [`… ${n - maxRows} more`] : []);
  switch (spec.kind) {
    case "text": return spec.text;
    case "code": return spec.source;
    case "list": return [...spec.rows.slice(0, maxRows).map((r) => (r.detail ? `${r.label} — ${r.detail}` : r.label)), ...more(spec.rows.length)].join("\n");
    case "table": return [spec.columns.join(" | "), ...spec.rows.slice(0, maxRows).map((r) => r.cells.join(" | ")), ...more(spec.rows.length)].join("\n");
    case "tree": {
      const lines: string[] = [];
      const walk = (nodes: { label: string; detail?: string; children?: () => typeof nodes }[], depth: number) => {
        for (const n of nodes) {
          if (lines.length >= maxRows) return;
          lines.push(`${"  ".repeat(depth)}${n.label}${n.detail === undefined ? "" : `: ${n.detail}`}`);
          if (depth < 2 && n.children) walk(n.children(), depth + 1);
        }
      };
      walk(spec.roots, 0);
      return lines.join("\n");
    }
    case "graph": {
      const label = new Map(spec.nodes.map((n) => [n.id, n.label]));
      return [`${spec.nodes.length} nodes, ${spec.edges.length} edges`, ...spec.edges.slice(0, maxRows).map((e) => `${label.get(e.from)} → ${label.get(e.to)}`), ...more(spec.edges.length)].join("\n");
    }
    case "bars": return [...spec.items.slice(0, maxRows).map((i) => `${i.label}: ${i.n}${spec.unit ?? ""}`), ...more(spec.items.length)].join("\n");
    case "line": return [["", ...spec.series.map((x) => x.name)].join(" | "), ...spec.points.slice(0, maxRows).map((p, i) => [p.label, ...spec.series.map((x) => x.values[i] ?? "")].join(" | ")), ...more(spec.points.length)].join("\n");
    case "treemap": return [...spec.items.slice(0, maxRows).map((i) => `${i.label}: ${i.size}`), ...more(spec.items.length)].join("\n");
  }
}
