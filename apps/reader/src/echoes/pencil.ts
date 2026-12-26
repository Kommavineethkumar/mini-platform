// Where your notes quote this PDF (Labs: `labsEchoes`): the pencil. A margin bracket as a careful hand draws one: straight, a
// little loose, its ends turned toward the words. The looseness comes from the mark's own key, so a bracket looks the same each
// time and two never quite match. Pure: a height in, an SVG path out.

/** The bracket's own width, in px. */
export const PENCIL_W = 7;

/** The same numbers for the same key, from -1 to 1. */
function sway(key: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < key.length; i++) a = Math.imul(a ^ key.charCodeAt(i), 16777619);
  return () => {
    a = Math.imul(a ^ (a >>> 15), 2246822519) + 0x9e3779b9;
    return (((a ^ (a >>> 13)) >>> 0) / 4294967295) * 2 - 1;
  };
}

const n = (v: number): string => String(Math.round(v * 10) / 10);

/** A bracket `h` px high, in a box PENCIL_W wide. */
export function bracket(key: string, h: number): string {
  const r = sway(key), x = 1.6, turn = Math.min(3, h / 5), steps = Math.max(1, Math.min(12, Math.round(h / 60)));
  let d = `M${n(PENCIL_W - 0.6 + r() * 0.4)} ${n(0.8 + r() * 0.4)}Q${n(x + 0.6)} ${n(0.9 + r() * 0.3)} ${n(x + r() * 0.4)} ${n(turn + 0.6)}`;
  const from = turn + 0.6, long = Math.max(0, h - 2 * from);
  let y = from;
  for (let i = 1; i <= steps; i++) {
    const to = from + (long * i) / steps;
    d += `Q${n(x + r() * 0.8)} ${n((y + to) / 2)} ${n(x + r() * 0.45)} ${n(to)}`;
    y = to;
  }
  return `${d}Q${n(x + 0.5)} ${n(h - 0.9 + r() * 0.3)} ${n(PENCIL_W - 0.4 + r() * 0.5)} ${n(h - 0.8 + r() * 0.4)}`;
}
