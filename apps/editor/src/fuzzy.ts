// Fuzzy file-name matching for quick open (⌘P). Subsequence match with bonuses for word starts, runs and basename hits.

export interface Match { path: string; score: number; positions: number[] }

const SEP = new Set(["/", "-", "_", ".", " "]);

function matchIn(query: string, text: string, offset: number): { score: number; positions: number[] } | null {
  const q = query.toLowerCase();
  // Lowercased letter by letter, so `t` keeps the indices of `text`: a whole-string lowercase lengthens "İ" and shifts every later position.
  const whole = text.toLowerCase();
  const t = whole.length === text.length ? whole : Array.from(text, (ch) => { const low = ch.toLowerCase(); return low.length === ch.length ? low : ch; }).join("");
  // Backward matching gives each query character its latest viable spot. A word-start bonus must not skip past it.
  const latest = new Array<number>(q.length);
  let end = t.length - 1;
  for (let qi = q.length - 1; qi >= 0; qi--) {
    if (end < 0) return null;
    const found = t.lastIndexOf(q[qi], end);
    if (found < 0) return null;
    latest[qi] = found;
    end = found - 1;
  }
  const positions: number[] = [];
  let score = 0, ti = 0, prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    let found = -1;
    // prefer a word-start occurrence within a short lookahead, else the next occurrence
    const first = t.indexOf(c, ti);
    if (first < 0) return null;
    found = first;
    for (let k = first; k <= Math.min(latest[qi], first + 11); k++) {
      if (t[k] === c && (k === 0 || SEP.has(text[k - 1]) || (text[k] === text[k].toUpperCase() && text[k] !== text[k].toLowerCase()))) { found = k; break; }
    }
    positions.push(found + offset);
    if (found === prev + 1) score += 8; // consecutive
    if (found === 0 || SEP.has(text[found - 1])) score += 7; // word start
    score += 1 - Math.min(5, (found - ti)) * 0.4; // small penalty for gaps
    prev = found; ti = found + 1;
  }
  return { score, positions };
}

/** Score a path against a query; null when it does not match. Higher is better. */
export function fuzzy(query: string, path: string): Match | null {
  if (!query) return { path, score: 0, positions: [] };
  const slash = path.lastIndexOf("/");
  const base = path.slice(slash + 1);
  const inBase = matchIn(query, base, slash + 1);
  if (inBase) {
    let s = inBase.score + 30;
    if (base.toLowerCase() === query.toLowerCase()) s += 40;
    else if (base.toLowerCase().startsWith(query.toLowerCase())) s += 20;
    return { path, score: s - path.length * 0.02, positions: inBase.positions };
  }
  const inPath = matchIn(query, path, 0);
  return inPath ? { path, score: inPath.score - path.length * 0.02, positions: inPath.positions } : null;
}

const WORD_THERE = 40;
/** As `fuzzy`; and when the letters are not there in that order, with the space among them, each word by itself: "test search" finds "search.test.ts". */
function byWords(query: string, path: string): Match | null {
  const whole = fuzzy(query, path), words = query.split(/\s+/);
  if (whole || words.length < 2) return whole;
  // A word that stands there as it was typed says more than its letters here and there: "src" is the folder, not three letters of "search".
  const low = path.toLowerCase();
  const each = words.map((w) => {
    const m = fuzzy(w, path), at = low.length === path.length ? low.lastIndexOf(w.toLowerCase()) : -1;
    return m && at >= 0 ? { ...m, score: m.score + WORD_THERE, positions: Array.from(w, (_, i) => at + i) } : m;
  });
  if (!each.every((m) => m !== null)) return null;
  return { path, score: each.reduce((sum, m) => sum + m.score, 0) / each.length, positions: [...new Set(each.flatMap((m) => m.positions))].sort((a, b) => a - b) };
}

/**
 * What being in the project shown is worth. More than a long path costs, so of two files that match alike the project's comes first;
 * less than one more letter in a row or at the start of a word, so a better match elsewhere still wins.
 */
export const PROJECT_BOOST = 6;

/** `mine`: the files of the project shown (./desk/finding.ts), which come first among equals. */
export function rankFiles(paths: string[], query: string, limit = 50, mine?: (path: string) => boolean): Match[] {
  const out: Match[] = [];
  for (const p of paths) { const m = byWords(query.trim(), p); if (m) out.push(mine?.(p) ? { ...m, score: m.score + PROJECT_BOOST } : m); }
  out.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return out.slice(0, limit);
}
