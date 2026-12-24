import { Icon } from "@mini/kit";
import type { JSX } from "preact";
import { jsonKind } from "../previewWords";

type JsonBudget = { nodes: number; truncated: boolean };
/** One value of a JSON file as a folding tree. `budget` is shared by the whole tree, so a huge file stays quick to draw. */
export function jsonNode(value: unknown, label: string, depth: number, budget: JsonBudget): JSX.Element | null {
  if (++budget.nodes > 500 || depth > 8) { budget.truncated = true; return null; }
  if (value === null || typeof value !== "object") return <div key={label} class="json-leaf"><span class="json-label">{label}</span><code>{JSON.stringify(value)}</code></div>;
  const isArray = Array.isArray(value);
  const entries: [string, unknown][] = isArray
    ? value.slice(0, 200).map((item, index) => [String(index), item])
    : Object.entries(value as Record<string, unknown>).slice(0, 200);
  const clipped = (isArray ? value.length : Object.keys(value).length) > entries.length;
  const kind = jsonKind(isArray, entries.length, clipped);
  if (!entries.length) return <div key={label} class="json-leaf"><span class="json-label">{label}</span><code>{isArray ? "[]" : "{}"}</code></div>;
  return <details key={label} class="json-node" open={depth === 0}>
    <summary><Icon name="right" size={12} /><span class="json-label">{label}</span><span class="json-kind">{kind}</span></summary>
    <div class="json-children">{entries.map(([key, child]) => jsonNode(child, key, depth + 1, budget))}{(clipped || budget.truncated) && <span class="json-truncated">More values omitted for safety</span>}</div>
  </details>;
}
