// A row's live mini-chart (`spark` on a sidebar entry, CONTRACT § 3.4): a 2 px line with a faint area wash and an end dot.
// Drawn from the entry's numbers only; the title and subtitle carry the same values in words, so this is decoration for
// the eye and hidden from assistive technology. No animation: the app re-publishes the entry when the numbers change.
import type { SbEntry } from "../../state/sidebarModel";

const TINT: Record<string, string> = { accent: "var(--progress)", ok: "var(--ok)", warn: "var(--warn-ink)", danger: "var(--danger)" };

/** Points for a polyline in a `w` × `h` box, `pad` px inside it. The top of the box is `max` (default: the largest value, at least 1). */
export function sparkPoints(values: readonly number[], w: number, h: number, pad: number, max?: number): [number, number][] {
  const top = Math.max(max && max > 0 ? max : Math.max(...values), 1e-9);
  const n = values.length;
  return values.map((v, i) => [pad + (n === 1 ? 0 : (i * (w - 2 * pad)) / (n - 1)), h - pad - (Math.min(Math.max(v, 0), top) / top) * (h - 2 * pad)]);
}

export function Spark({ s, w = 44, h = 16 }: { s: NonNullable<SbEntry["spark"]>; w?: number; h?: number }) {
  if (s.values.length < 2) return null;
  const pts = sparkPoints(s.values, w, h, 2.5, s.max);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const [lx, ly] = pts[pts.length - 1]!;
  const area = `${pts[0]![0].toFixed(1)},${h} ${line} ${lx.toFixed(1)},${h}`;
  const color = TINT[s.tint ?? "accent"] ?? TINT.accent;
  return (
    <svg class="sb-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flex: "none", color }}>
      <polygon points={area} fill="currentColor" opacity={0.1} />
      <polyline points={line} fill="none" stroke="currentColor" stroke-width={2} stroke-linejoin="round" stroke-linecap="round" />
      <circle cx={lx} cy={ly} r={2.4} fill="currentColor" />
    </svg>
  );
}
