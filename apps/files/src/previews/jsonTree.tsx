import { Icon } from "@mini/kit";
import type { JSX } from "preact";
import { jsonKind } from "../previewWords";

/** More values, or deeper ones, are shown as text: all of it is there, and Find in this file goes through it. */
const MOST = 2000, DEEPEST = 24;

/** A JSON file as a folding tree, or null for one too long for it. It never leaves out a part of the file. */
export function jsonTree(root: unknown): JSX.Element | null {
  let nodes = 0;
  const node = (value: unknown, label: string, depth: number): JSX.Element | null => {
    if (++nodes > MOST || depth > DEEPEST) { nodes = MOST + 1; return null; }
    if (value === null || typeof value !== "object") return <div key={label} class="json-leaf"><span class="json-label">{label}</span><code>{JSON.stringify(value)}</code></div>;
    const isArray = Array.isArray(value), entries: [string, unknown][] = isArray ? value.map((item, index) => [String(index), item]) : Object.entries(value);
    if (nodes + entries.length > MOST) { nodes = MOST + 1; return null; }
    if (!entries.length) return <div key={label} class="json-leaf"><span class="json-label">{label}</span><code>{isArray ? "[]" : "{}"}</code></div>;
    return <details key={label} class="json-node" open={depth === 0}>
      <summary><Icon name="right" size={12} /><span class="json-label">{label}</span><span class="json-kind">{jsonKind(isArray, entries.length, false)}</span></summary>
      <div class="json-children">{entries.map(([key, child]) => node(child, key, depth + 1))}</div>
    </details>;
  };
  const tree = node(root, "root", 0);
  return nodes > MOST ? null : tree;
}
