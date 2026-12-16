// Spotter: one search box over everything. Ranking is pure so the UI only has to render the groups.
export type Group = "Pages" | "Examples" | "Views" | "Files" | "Symbols" | "Actions";
export interface Candidate { id: string; group: Group; title: string; detail?: string; payload: unknown }
export type Ranked = Candidate & { score: number; marks: number[] };

export const GROUPS: Group[] = ["Pages", "Examples", "Views", "Files", "Symbols", "Actions"];

const START = 8, BOUNDARY = 5, CONSECUTIVE = 6, GAP = 1, HIT = 1;

const isBoundary = (text: string[], j: number): boolean => {
  if (j === 0) return true;
  const p = text[j - 1], c = text[j];
  return " -_/.\\".includes(p) || (p !== p.toUpperCase() && c !== c.toLowerCase()); // camelCase hump: aB
};

/**
 * Case-insensitive subsequence match. Dynamic programming over (query char, text position) so the best alignment wins, not the
 * leftmost one: "fb" in "foo_bar" marks the f and the b after the underscore. O(query x text).
 */
export function fuzzyScore(query: string, title: string): { score: number; marks: number[] } | null {
  // By character, not UTF-16 unit, so an emoji is one position: the UI indexes the marks the same way.
  const q = [...query].map((c) => c.toLowerCase());
  const text = [...title];
  const m = q.length, n = text.length;
  if (!m) return { score: 0, marks: [] };
  if (m > n) return null;
  const same = (i: number, j: number) => text[j].toLowerCase() === q[i];
  const dp: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < m; i++) {
    dp.push(new Array(n).fill(-Infinity));
    from.push(new Array(n).fill(-1));
    let run = -Infinity, runK = -1; // best dp[i-1][k] - GAP * (j - k - 1) over k <= j - 2
    for (let j = i; j < n; j++) {
      if (i > 0 && j >= 2) {
        if (dp[i - 1][j - 2] >= run) { run = dp[i - 1][j - 2]; runK = j - 2; }
        run -= GAP; // every candidate gets one more skipped character per step
      }
      if (!same(i, j)) continue;
      const here = HIT + (j === 0 ? START : isBoundary(text, j) ? BOUNDARY : 0);
      if (i === 0) { dp[i][j] = here; continue; }
      const adjacent = j >= 1 ? dp[i - 1][j - 1] + CONSECUTIVE : -Infinity;
      const [best, k] = adjacent >= run ? [adjacent, j - 1] : [run, runK];
      if (best > -Infinity) { dp[i][j] = best + here; from[i][j] = k; }
    }
  }
  let end = -1;
  for (let j = 0; j < n; j++) if (dp[m - 1][j] > -Infinity && (end < 0 || dp[m - 1][j] > dp[m - 1][end])) end = j;
  if (end < 0) return null;
  const marks: number[] = [];
  for (let i = m - 1, j = end; i >= 0; j = from[i][j], i--) marks.unshift(j);
  return { score: dp[m - 1][end] - n / 100, marks }; // among equals, the shorter text is the closer match
}

/** Groups in fixed order, empty ones dropped. A detail match ranks at half weight and has no marks (they index the title). */
export function rank(query: string, candidates: Candidate[], perGroup = 6): { group: Group; items: Ranked[] }[] {
  const q = query.trim();
  const out: { group: Group; items: Ranked[] }[] = [];
  for (const group of GROUPS) {
    const own = candidates.filter((c) => c.group === group);
    let items: Ranked[];
    if (!q) items = own.slice(0, perGroup).map((c) => ({ ...c, score: 0, marks: [] }));
    else {
      items = [];
      for (const c of own) {
        const t = fuzzyScore(q, c.title);
        const d = t ? null : c.detail ? fuzzyScore(q, c.detail) : null;
        if (t) items.push({ ...c, score: t.score, marks: t.marks });
        else if (d) items.push({ ...c, score: d.score / 2, marks: [] });
      }
      items = items.sort((a, b) => b.score - a.score).slice(0, perGroup); // stable: ties keep input order
    }
    if (items.length) out.push({ group, items });
  }
  return out;
}
