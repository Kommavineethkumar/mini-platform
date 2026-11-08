// A small trend line for tiles and the compact status: 2 px line, a faint area wash, an end dot. The numbers beside it say the
// same thing in words, so the drawing is hidden from assistive technology.
import { areaPath, linePath, type Box } from "../core/chart";

export function Spark({ values, max, width = 120, height = 32 }: { values: number[]; max: number; width?: number; height?: number }) {
  if (values.length < 2) return <svg class="spark" width={width} height={height} aria-hidden="true" />;
  const b: Box = { w: width, h: height, left: 3, right: 5, top: 4, bottom: 4 };
  const last = values[values.length - 1]!;
  const cy = b.top + (height - b.top - b.bottom) - (Math.min(last, max) / (max || 1)) * (height - b.top - b.bottom);
  return (
    <svg class="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path class="area" d={areaPath(b, values, max)} fill="var(--s1)" />
      <path class="line" d={linePath(b, values, max)} stroke="var(--s1)" />
      <circle class="dot" cx={width - b.right} cy={cy} r={3.5} fill="var(--s1)" />
    </svg>
  );
}
