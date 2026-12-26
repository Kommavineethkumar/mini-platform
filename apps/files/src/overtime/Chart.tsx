// How the space changed (Labs): one line of counts over time. A pointer finds the nearest count, the arrow keys go from one to the next,
// and a press or Enter begins the comparison there. Every number is in the table under the chart too.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { HomeTone } from "@mini/kit";
import type { Clock } from "../finder/dates";
import { dayWords, nearest, plural, scaleOf, signed, sizeWords, tickWords, type Point } from "./model";

const HIGH = 216, TOP = 14, LOW = 26, RIGHT = 18;

/** The width a chart has to draw in. */
export function useWidth(first: number) {
  const box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(first);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => { if (el.clientWidth) setWide(el.clientWidth); };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { box, wide };
}
const line = (at: readonly [number, number][]) => at.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

export function Chart({ points, name, tone, since, clock, onSince }: { points: readonly Point[]; name: string; tone?: HomeTone; since: number; clock: Clock; onSince: (index: number) => void }) {
  const { box, wide } = useWidth(720), [at, setAt] = useState<number>(), [keys, setKeys] = useState(false);
  const last = points.length - 1, scale = useMemo(() => scaleOf(points.map((p) => p.value)), [points]);
  useEffect(() => { setAt(undefined); }, [points.length]);
  const ticks = scale.ticks.map((v) => ({ v, words: tickWords(v, (scale.ticks[1] as number) - (scale.ticks[0] as number)) }));
  // As much room as the longest of them takes.
  const LEFT = Math.max(...ticks.map((t) => t.words.length)) * 6.8 + 16;
  const from = points[0]?.at ?? 0, to = points[last]?.at ?? 1, room = Math.max(40, wide - LEFT - RIGHT), base = HIGH - LOW;
  const x = (t: number) => LEFT + ((t - from) / Math.max(1, to - from)) * room, y = (v: number) => base - ((v - scale.from) / (scale.to - scale.from)) * (base - TOP);
  const spots = points.map((p): [number, number] => [x(p.at), y(p.value)]), path = line(spots);
  // Days along the foot, as many as there is room for, each under a count of its own.
  const feet = useMemo(() => {
    const out: number[] = [], gap = 92;
    points.forEach((p, i) => { const px = x(p.at), before = out.length ? x((points[out.at(-1) as number] as Point).at) : Number.NEGATIVE_INFINITY; if (px - before >= gap && (i === last || x(to) - px >= gap)) out.push(i); });
    if (out.at(-1) !== last) out.push(last);
    return out;
  }, [points, wide, LEFT]);
  const start = points[since] as Point, here = at ?? (keys ? last : undefined), read = here === undefined ? undefined : points[here], spot = here === undefined ? undefined : spots[here];
  const dots = points.length <= 1 || room / points.length >= 14;
  const find = (e: { clientX: number; currentTarget: EventTarget | null }) => {
    const edge = (e.currentTarget as Element).getBoundingClientRect();
    return nearest(points, from + ((e.clientX - edge.left - LEFT) / room) * (to - from));
  };
  const step = (e: KeyboardEvent) => {
    const now = at ?? last, next = { ArrowLeft: now - 1, ArrowDown: now - 1, ArrowRight: now + 1, ArrowUp: now + 1, PageUp: now + 7, PageDown: now - 7, Home: 0, End: last }[e.key];
    if (next !== undefined) { e.preventDefault(); e.stopPropagation(); setKeys(true); setAt(Math.min(last, Math.max(0, next))); }
    else if ((e.key === "Enter" || e.key === " ") && now < last) { e.preventDefault(); e.stopPropagation(); onSince(now); }
  };
  const said = (p: Point) => `${dayWords(p.at, clock)}: ${p.partly ? "at least " : ""}${sizeWords(p.value)}, ${plural(p.files, "file")}`;
  return <div ref={box} class="over-plot mini-tone" data-tone={tone}>
    <div class="over-hit" role="slider" tabIndex={0} aria-label={`${name}, count by count`} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={last} aria-valuenow={at ?? last}
      aria-valuetext={said(points[at ?? last] as Point)} aria-description="Enter compares with the count you are on"
      onKeyDown={step} onFocus={(e) => setKeys((e.currentTarget as HTMLElement).matches(":focus-visible"))} onBlur={() => { setKeys(false); setAt(undefined); }}
      onPointerMove={(e) => { setKeys(false); setAt(find(e)); }} onPointerLeave={() => setAt(undefined)} onClick={(e) => { const i = find(e); if (i < last) onSince(i); }}>
      <svg width={wide} height={HIGH} aria-hidden="true">
        {ticks.map(({ v, words }) => <g key={v}><line class="over-grid" x1={LEFT} x2={wide - RIGHT} y1={y(v)} y2={y(v)} /><text class="over-tick" x={LEFT - 10} y={y(v)} dy=".32em" text-anchor="end">{words}</text></g>)}
        {last > 0 && since < last && <rect class="over-span" x={x(start.at)} y={TOP} width={Math.max(0, x(to) - x(start.at))} height={base - TOP} />}
        {scale.from === 0 && last > 0 && <path class="over-area" d={`${path}L${x(to)} ${base}L${x(from)} ${base}Z`} />}
        <path class="over-line" d={path} />
        {last > 0 && since < last && <line class="over-since" x1={x(start.at)} x2={x(start.at)} y1={TOP} y2={base} />}
        {read && spot && <line class="over-cross" x1={spot[0]} x2={spot[0]} y1={TOP} y2={base} />}
        {spots.map(([px, py], i) => dots || i === last || i === since || i === here || points[i]?.partly ? <circle key={points[i]?.at} class={`over-dot${points[i]?.partly ? " partly" : ""}`} cx={px} cy={py} r={i === here ? 5.5 : i === last || i === since ? 4.5 : 3} /> : null)}
        {feet.map((i) => <text key={i} class="over-tick" x={spots[i]?.[0]} y={HIGH - 7} text-anchor={i === last && last > 0 ? "end" : i === 0 && last > 0 ? "start" : "middle"} dx={i === last && last > 0 ? 10 : 0}>{dayWords((points[i] as Point).at, clock)}</text>)}
      </svg>
    </div>
    {read && spot && <div class={`over-tip${spot[1] < HIGH / 2 ? " low" : ""}`} aria-hidden="true" data-side={spot[0] > wide / 2 ? "left" : "right"} style={{ "--at": `${spot[0]}px` }}>
      <strong>{read.partly ? "At least " : ""}{sizeWords(read.value)}</strong><span>{dayWords(read.at, clock)}, {plural(read.files, "file")}</span>
      {here !== since && <span>{signed(read.value - start.value)} {read.at > start.at ? "since" : "against"} {dayWords(start.at, clock)}</span>}
      {(here as number) < last && here !== since && <span class="over-tip-do"><Icon name="history" size={11} /> {keys ? "Enter" : "Press"} to compare from here</span>}
    </div>}
  </div>;
}

/** The same line, small and without words: its own scale, so that the shape shows. */
export function Spark({ points, since }: { points: readonly Point[]; since: number }) {
  const values = points.map((p) => p.value), top = Math.max(...values), low = Math.min(...values), from = points[0]?.at ?? 0, span = Math.max(1, (points.at(-1)?.at ?? 1) - from);
  const y = (v: number) => top === low ? 14 : 25 - ((v - low) / (top - low)) * 22, x = (t: number) => ((t - from) / span) * 100, path = (all: readonly Point[]) => line(all.map((p): [number, number] => [x(p.at), y(p.value)]));
  return <svg class="over-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path class="before" d={path(points.slice(0, since + 1))} /><path d={path(points.slice(since))} /></svg>;
}
