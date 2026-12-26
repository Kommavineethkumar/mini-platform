// How a goal moved over its time: a line from where it began, with a dot for each time somebody said where it is, and a broken line at
// what is to be reached. The list under it holds the same as text, so for a screen reader the drawing is one image with a sentence.
import { useEffect, useRef, useState } from "preact/hooks";
import { dateWords, dayStart, plusDays } from "./days";
import { amount, bareAmount, startOf, sureOf, type Goal } from "./goals";

const HEIGHT = 168, TOP = 14, BOTTOM = 26, SIDE = 7, LETTER = 6.6;
/** With more dots than this they would run into each other: the line alone says it, and each shows where the pointer is. */
const DOTS_MAX = 30;

export function GoalChart({ g, now }: { g: Goal; now: number }) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(560), [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(() => { if (el.clientWidth) setWidth(el.clientWidth); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const m = g.measure;
  if (m.type === "done" || !g.said.length) return null;
  const from = Math.min(dayStart(g.from), g.said[0]?.at ?? Infinity), to = Math.max(dayStart(plusDays(g.to, 1)), g.last?.at ?? 0), start = startOf(m);
  const values = [start, m.target, ...g.said.map(s => s.value)], low = Math.min(...values), high = Math.max(...values);
  const room = Math.max(...[start, m.target].map(v => bareAmount(m, v).length)) * LETTER + 12, right = Math.max(120, width - room), base = HEIGHT - BOTTOM;
  const x = (t: number) => SIDE + (t - from) / (to - from) * (right - 2 * SIDE), y = (v: number) => TOP + (high - v) / (high - low) * (base - TOP);
  const dots = g.said.map(s => ({ s, x: x(s.at), y: y(s.value) })), first = { x: x(from), y: y(start) }, line = [first, ...dots], last = dots.at(-1), shown = at === null ? null : dots[at];
  const path = line.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "), today = x(Math.max(from, Math.min(now, to)));
  const nearest = (px: number) => dots.reduce((n, d, i) => Math.abs(d.x - px) < Math.abs((dots[n]?.x ?? 0) - px) ? i : n, 0);
  const said = `${g.title}, from ${amount(m, start)} to ${amount(m, g.now)}. The goal is ${amount(m, m.target)}.`;
  return <figure class="goal-chart" aria-label={said}>
    <figcaption aria-hidden="true">{shown ? <><strong>{amount(m, shown.s.value)}</strong> {dateWords(shown.s.at, now)}, {shown.s.name}. {sureOf(shown.s.sure).label}</> : <span class="muted">How it moved</span>}</figcaption>
    <div ref={box} class="goal-chart-box" onPointerMove={e => setAt(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setAt(null)}>
      <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
        <line class="goal-grid" x1={0} x2={right} y1={y(start)} y2={y(start)} /><text class="goal-axis" x={width} y={y(start)} text-anchor="end" dominant-baseline="middle">{bareAmount(m, start)}</text>
        <line class="goal-aim" x1={0} x2={right} y1={y(m.target)} y2={y(m.target)} /><text class="goal-axis goal-axis-aim" x={width} y={y(m.target)} text-anchor="end" dominant-baseline="middle">{bareAmount(m, m.target)}</text>
        {now > from && now < to && <line class="goal-today" x1={today} x2={today} y1={TOP} y2={base} />}
        {shown && <line class="goal-cross" x1={shown.x} x2={shown.x} y1={TOP} y2={base} />}
        {last && <polygon class="goal-area" points={`${first.x.toFixed(1)},${y(start).toFixed(1)} ${path} ${last.x.toFixed(1)},${y(start).toFixed(1)}`} />}
        <polyline class="goal-line" points={path} />
        {dots.map((d, i) => (dots.length <= DOTS_MAX || i === at || i === dots.length - 1) && <circle key={d.s.entry} class="goal-point" data-on={i === at ? "" : undefined} cx={d.x} cy={d.y} r={i === at ? 6 : 4} />)}
        <text class="goal-axis" x={0} y={HEIGHT - 7}>{dateWords(from, now)}</text>
        {now > from && now < to && today > 70 && today < right - 90 && <text class="goal-axis" x={today} y={HEIGHT - 7} text-anchor="middle">Today</text>}
        <text class="goal-axis" x={right} y={HEIGHT - 7} text-anchor="end">{dateWords(to - 1, now)}</text>
      </svg>
    </div>
  </figure>;
}

/** The same at a glance on the list of goals: no axes, no dots but the last. The words beside it say it. */
export function GoalSpark({ g }: { g: Goal }) {
  const m = g.measure, W = 84, H = 26;
  if (m.type === "done" || g.said.length < 2) return null;
  const start = startOf(m), values = [start, ...g.said.map(s => s.value)], low = Math.min(...values), high = Math.max(...values), from = Math.min(dayStart(g.from), g.said[0]?.at ?? Infinity), to = g.last?.at ?? from + 1;
  const pts = [{ t: from, v: start }, ...g.said.map(s => ({ t: s.at, v: s.value }))].map(p => ({ x: 3 + (p.t - from) / Math.max(1, to - from) * (W - 7), y: 4 + (high === low ? .5 : (high - p.v) / (high - low)) * (H - 8) })), last = pts.at(-1);
  return <svg class="goal-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><polyline class="goal-line" points={pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} />{last && <circle class="goal-point" cx={last.x} cy={last.y} r={3} />}</svg>;
}
