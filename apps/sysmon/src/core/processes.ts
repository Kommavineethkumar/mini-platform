// The Processes table's filter: what a person types narrows the table to the parts of Mini, or the processes inside them,
// whose name or role holds the words. A part whose own name matches keeps all of its processes.
import type { MetricsGroup } from "./types";

/** True when "/" should jump to the process filter: a bare "/" typed outside any text field. */
export function isFilterSlash(e: KeyboardEvent): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return false;
  const t = e.target as HTMLElement | null;
  return !t?.closest?.("input,textarea,select,[contenteditable],[contenteditable=''],[role=textbox]");
}

export function filterGroups(groups: MetricsGroup[], query: string, nameOf: (g: MetricsGroup) => string): MetricsGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups;
  const has = (s: string) => s.toLowerCase().includes(q);
  const out: MetricsGroup[] = [];
  for (const g of groups) {
    if (has(nameOf(g))) { out.push(g); continue; }
    const procs = g.procs.filter((p) => has(p.name) || has(p.role));
    if (procs.length) out.push({ ...g, procs });
  }
  return out;
}

/** How the Processes table is ordered: null keeps the order Mini reports. */
export type ProcSort = "cpu" | "memory" | "name" | null;

/** Parts of Mini in the chosen order, and each part's processes in the same order. Busiest first; names A to Z. */
export function sortGroups(groups: MetricsGroup[], by: ProcSort, nameOf: (g: MetricsGroup) => string): MetricsGroup[] {
  if (!by) return groups;
  const coll = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const cmp = <T extends { cpu: number; rssBytes: number }>(name: (x: T) => string) => (a: T, b: T) =>
    by === "cpu" ? b.cpu - a.cpu : by === "memory" ? b.rssBytes - a.rssBytes : coll.compare(name(a), name(b));
  return [...groups].sort(cmp(nameOf)).map((g) => ({ ...g, procs: [...g.procs].sort(cmp((p) => p.name)) }));
}
