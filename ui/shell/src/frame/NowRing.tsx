// How far something is, as a thin ring round its picture. For the eye only: the words beside it say the percent or the time left.
import type { ComponentChildren } from "preact";

export function NowRing({ part, size, stroke, children }: { part?: number; size: number; stroke: number; children?: ComponentChildren }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return (
    <span class="now-ring" style={{ width: size, height: size }} aria-hidden="true">
      {part !== undefined && (
        <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <circle class="now-ring-t" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} />
          <circle class="now-ring-a" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} stroke-linecap="round" stroke-dasharray={`${c} ${c}`} stroke-dashoffset={c * (1 - Math.min(1, Math.max(0, part)))} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        </svg>
      )}
      <span class="now-ring-c">{children}</span>
    </span>
  );
}
