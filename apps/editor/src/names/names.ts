// Find a name in the project: the functions, types, classes, components and headings whose name fits what is typed, best first.
import { fuzzy } from "../fuzzy";
import type { NameIndex } from "./index";
import { type Kind, distance, isTestPath, isVendorPath } from "./model";

export interface Found { name: string; kind: Kind; owner?: string; path: string; from: number; positions: number[]; score: number }
export const MAX_FOUND = 60;
/** How far each kind is put back: what people look for by name comes before what only has one. */
const BACK: Record<Kind, number> = { function: 0, component: 0, class: 0, type: 0, method: 2, macro: 1, module: 3, constant: 3, heading: 16, variable: 8, selector: 8, property: 14, value: 12 };

/** Whether the letters of `q` (small) come in this order in `s`, before anything is worked out about where. */
function inOrder(q: string, s: string): boolean {
  let i = 0;
  for (let j = 0; j < s.length && i < q.length; j++) { let c = s.charCodeAt(j); if (c >= 65 && c <= 90) c |= 32; if (c === q.charCodeAt(i) || (c > 127 && s[j]?.toLowerCase() === q[i])) i++; }
  return i === q.length;
}

/** `holds`: only names in these files, a project's (../desk/finding.ts). They are picked before the best are cut off. */
export function findNames(index: NameIndex, query: string, near: string, limit = MAX_FOUND, holds?: (path: string) => boolean): Found[] {
  const q = query.trim().replace(/\s+/g, " "), small = q.toLowerCase();
  if (!small) return [];
  const best: { name: string; score: number; positions: number[] }[] = [];
  for (const name of index.names()) {
    // One letter is in most names: it means the start of one.
    if (small.length === 1 ? name[0]?.toLowerCase() !== small : !inOrder(small, name)) continue;
    const m = fuzzy(q, name);
    if (m) best.push({ name, score: m.score + (name === q ? 10 : 0) - Math.max(0, name.length - q.length) * 0.15, positions: m.positions });
  }
  best.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  const out: Found[] = [];
  let taken = 0;
  for (const b of best) {
    if (taken >= limit * 5) break;
    const all = holds ? index.of(b.name).filter((h) => holds(h.path)) : index.of(b.name);
    if (all.length || !holds) taken++;
    for (const h of all) {
      if (h.weak && all.some((x) => !x.weak && x.kind === h.kind)) continue;
      out.push({ name: h.name, kind: h.kind, path: h.path, from: h.from, positions: b.positions, ...(h.owner ? { owner: h.owner } : {}), score: b.score - BACK[h.kind] - (h.local ? 5 : 0) - (isTestPath(h.path) ? 6 : 0) - (isVendorPath(h.path) ? 6 : 0) - Math.min(distance(near, h.path), 10) * 0.15 });
    }
  }
  out.sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.path.localeCompare(b.path) || a.from - b.from);
  const seen = new Set<string>();
  return out.filter((f) => { const k = `${f.path}\0${f.owner ?? ""}\0${f.name}\0${f.kind}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
}
