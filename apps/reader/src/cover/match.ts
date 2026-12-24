// Cover details in a PDF: finds a name or a word wherever it stands, whatever its case, accents, hyphens, ligatures or line
// breaks. The same rules look through the finished copy, so what was found to cover is what is looked for afterwards. Pure.

/** Letters that have no accent to take off, but that people type without it. */
const PLAIN: Record<string, string> = { ł: "l", ø: "o", đ: "d", ð: "d", þ: "th", ß: "ss", æ: "ae", œ: "oe", ı: "i", ħ: "h", ŧ: "t", ŋ: "n", ς: "σ", ĸ: "k", ſ: "s" };
const MARK = /\p{M}/u, SOLID = /[\p{L}\p{N}]/u, CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
/** Joins pieces that may or may not belong together: counts as an edge of a word, and as nothing. */
export const SEAM = "\u200b";
/** The most that may stand between two letters of one name: a hyphen and a line break, a comma and a space. */
const MOST_BETWEEN = 4;

export const foldSign = (c: string): string => { let out = ""; for (const d of c.normalize("NFKD").toLowerCase()) if (!MARK.test(d)) out += PLAIN[d] ?? d; return out; };

export interface Folded {
  /** Letters and digits alone. */
  solid: string;
  /** For each: where it came from in the text, and whether anything (a space for one) stands before it. */
  from: number[]; to: number[]; gap: number[]; space: boolean[];
}
export function folded(text: string): Folded {
  const out: Folded = { solid: "", from: [], to: [], gap: [], space: [] }, all: string[] = [];
  let gap = 0, space = false, at = 0;
  for (const c of text) {
    const start = at;
    at += c.length;
    if (MARK.test(c) && all.length && !gap) { out.to[out.to.length - 1] = at; continue; }
    if (c === "\u00ad" || c === "\u200c" || c === "\u200d" || c === "\u2060" || c === "\ufeff") continue;
    const f = [...foldSign(c)].filter((d) => SOLID.test(d));
    if (!f.length) { gap++; if (/\s/.test(c) && c !== "\n") space = true; continue; }
    for (const [i, d] of f.entries()) for (let k = 0; k < d.length; k++) { all.push(d[k] as string); out.from.push(start); out.to.push(at); out.gap.push(i || k ? 0 : gap); out.space.push(i || k ? false : space); }
    gap = 0; space = false;
  }
  out.solid = all.join("");
  return out;
}

export interface Needle { text: string; solid: string; gap: number[] }
export function needle(text: string): Needle | null {
  const f = folded(text.trim().slice(0, 400));
  return f.solid ? { text: text.trim().replace(/\s+/g, " "), solid: f.solid, gap: f.gap } : null;
}
export interface Hit { from: number; to: number }
const digit = (c: string | undefined) => c !== undefined && c >= "0" && c <= "9";

/** Every place the name stands. It begins and ends where a word does, so "Ann" is not found in "Joanne". */
export function hits(f: Folded, look: Needle): Hit[] {
  const out: Hit[] = [], { solid } = look, size = solid.length;
  next: for (let i = f.solid.indexOf(solid); i >= 0; i = f.solid.indexOf(solid, i + 1)) {
    const edge = (k: number) => k <= 0 || k >= f.solid.length || (f.gap[k] ?? 0) > 0 || f.from[k] === f.from[k - 1] || CJK.test(f.solid[k] as string) || CJK.test(f.solid[k - 1] as string) || digit(f.solid[k]) !== digit(f.solid[k - 1]);
    if (!edge(i) || !edge(i + size)) continue;
    for (let k = 1; k < size; k++) {
      const gap = f.gap[i + k] ?? 0;
      if (gap > MOST_BETWEEN) continue next;
      // "Art" is not "a r t"; a number may be written in groups.
      if (f.space[i + k] && !look.gap[k] && !(digit(solid[k]) && digit(solid[k - 1]))) continue next;
    }
    out.push({ from: f.from[i] as number, to: f.to[i + size - 1] as number });
    i += size - 1;
  }
  return out;
}
export const has = (text: string, looks: readonly Needle[]): Needle | undefined => { if (!looks.length) return undefined; const f = folded(text); return looks.find((l) => hits(f, l).length > 0); };

/** Other ways the same person is written, each worth offering on its own: the surname first, an initial, one name alone. */
export function otherWays(name: string): string[] {
  const all = name.trim().split(/\s+/).filter((w) => /^\p{Lu}[\p{L}\p{M}'’.-]*$/u.test(w));
  if (all.length < 2 || all.length > 4 || all.length !== name.trim().split(/\s+/).length) return [];
  const first = all[0] as string, last = all[all.length - 1] as string;
  return [`${last}, ${all.slice(0, -1).join(" ")}`, ...(all.length > 2 ? [`${first} ${last}`] : []), `${[...first][0]} ${last}`, last, first].filter((w, i, a) => a.indexOf(w) === i && w !== name && folded(w).solid.length > 2);
}
