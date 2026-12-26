// Copy as text (Export menu): the words on the board as a plain outline, ready to paste into notes or a message.
// Frames become headings and what they hold is listed under them; shapes are read top to bottom, then left to right,
// as a person would read the board. Connectors and shapes with no words are left out.
import { tableLines, tableOf } from "./table";
import { isConnector, textOf, type Doc, type ParentId, type ShapeId, type Tree } from "./model";

/** The outline of the shapes in `ids` (the export's scope, frames with their contents), or "" when none has words. */
export function boardText(doc: Doc, tree: Tree, ids: readonly ShapeId[]): string {
  const keep = new Set(ids);
  const lines: string[] = [];
  const walk = (parent: ParentId, depth: number) => {
    const kids = (tree.children.get(parent) ?? []).filter((id) => keep.has(id));
    const at = (id: ShapeId) => {
      const s = doc.get(id) as { x?: unknown; y?: unknown } | undefined;
      return { x: typeof s?.x === "number" ? s.x : 0, y: typeof s?.y === "number" ? s.y : 0 };
    };
    kids.sort((a, b) => at(a).y - at(b).y || at(a).x - at(b).x);
    for (const id of kids) {
      const s = doc.get(id);
      if (!s || isConnector(s)) continue;
      const words = (textOf(s) ?? "").trim().replace(/\s*\n\s*/g, " ");
      const indent = "  ".repeat(depth);
      if (s.kind === "frame") {
        const before = lines.length;
        lines.push(`${indent}${words || "Frame"}`);
        walk(id, depth + 1);
        // A frame with nothing written in it and no name says nothing.
        if (lines.length === before + 1 && !words) lines.pop();
      } else if (tableOf(s)) {
        // A table is a line for each of its rows, under its name.
        const t = tableOf(s), rows = t ? tableLines(t) : [];
        if (words) lines.push(`${indent}${words}`);
        for (const r of rows) lines.push(`${indent}${words ? "  " : ""}${r}`);
      } else if (words) {
        lines.push(`${indent}- ${words}`);
        walk(id, depth + 1);
      }
    }
  };
  // Shapes whose parent is out of scope (a selection inside a frame) are read as if at the top.
  const roots = new Set<ParentId>(["root"]);
  for (const id of keep) { const p = tree.parents.get(id); if (p && p !== "root" && !keep.has(p)) roots.add(p); }
  for (const r of roots) walk(r, 0);
  return lines.join("\n");
}
