// The time line itself: one line for the metric, the usual range behind it, the stretches that stand out, the highest point, and
// hatching where nothing was recorded. The whole drawing is one slider: point at a moment, press to stay at it, or use the arrows.
import { textScaleNow } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Box, innerH, innerW, niceBytes, niceMax, ticks, yAt } from "../core/chart";
import { amountOf, cutTo, highest, type Metric, runs, type Stretch, say, slotsIn, timeTicks, type Unusual, type Usual } from "./read";
import { type Gap, midOf, type Slot } from "./record";

const HEIGHT = 208, MIN_LEFT = 44;
const f = (n: number) => Math.round(n * 10) / 10;

export function useWidth(least: number) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(640);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.max(least, el.clientWidth || 640));
    measure();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(el);
    return () => watch?.disconnect();
  }, []);
  return { box, w };
}

/** `M…L…` along the slots, and the same closed down to `base`. */
export function pathOf(slots: readonly Slot[], m: Metric, x: (t: number) => number, y: (v: number) => number, base: number): { line: string; area: string } {
  const pts = slots.flatMap((s) => { const v = amountOf(s, m); return v === null ? [] : [`${f(x(midOf(s)))} ${f(y(v))}`]; });
  if (pts.length < 2) return { line: "", area: "" };
  const at = (p: string | undefined) => (p ?? "0").split(" ")[0];
  return { line: `M${pts.join("L")}`, area: `M${at(pts[0])} ${f(base)}L${pts.join("L")}L${at(pts[pts.length - 1])} ${f(base)}Z` };
}

export function Hatch({ id }: { id: string }) {
  return <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line class="tl-hatch" x1="0" x2="0" y1="0" y2="6" /></pattern>;
}

interface Props {
  slots: readonly Slot[]; /** `why`: written over it instead of "Nothing recorded" (part/model.ts). */ gaps: readonly (Gap & { why?: string })[]; shown: Stretch; metric: Metric; usual: Usual | null; unusual: readonly Unusual[];
  /** The moment being read, and the one it is compared with. */
  at: Slot | null; pin: Slot | null;
  /** The person's limit for this figure, and the times it was passed (alerts/). */
  limit?: number | null; over?: readonly { from: number; to: number | null }[];
  label: string; words: string;
  /** What the keys do, for somebody who hears it. */
  hint?: string;
  /** The moment is the latest one, which moves on by itself. */
  latest: boolean;
  onPoint(t: number | null): void;
  /** Stay at a moment (a press). */
  onStay(t: number): void;
  onKey(key: string): boolean;
}

export function Chart({ slots, gaps, shown, metric, usual, unusual, at, pin, limit = null, over = [], label, hint = "Use the arrow keys to go from moment to moment, and Enter to compare.", words, latest, onPoint, onStay, onKey }: Props) {
  const { box, w } = useWidth(260);
  const [left, setLeft] = useState(MIN_LEFT);
  const b: Box = { w, h: HEIGHT, left, right: 10, top: 24, bottom: 24 };
  const here = useMemo(() => slotsIn(slots, shown), [slots, shown.from, shown.to]);
  const holes = cutTo(gaps, shown), peak = metric === "disk" ? null : highest(here, metric), letters = Math.max(1, textScaleNow());
  const top = useMemo(() => {
    const used = here.reduce((n, s) => Math.max(n, amountOf(s, metric) ?? 0), usual?.high ?? 0);
    // The limit is in the picture while that leaves the line itself room to be read.
    const most = limit !== null && limit <= used * 2.5 ? Math.max(used, limit) : used;
    return metric === "cpu" ? niceMax(most * 1.04, 10) : niceBytes(most * 1.04, 64 * 1024 ** 2);
  }, [here, metric, usual?.high, limit]);
  const x = (t: number) => b.left + ((t - shown.from) / Math.max(1, shown.to - shown.from)) * innerW(b), y = (v: number) => yAt(b, v, top), base = b.top + innerH(b);
  const lines = runs(here, gaps).map((run) => ({ run, ...pathOf(run, metric, x, y, base) }));
  const timeOf = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return null;
    const t = shown.from + ((((clientX - r.left) / r.width) * w - b.left) / innerW(b)) * (shown.to - shown.from);
    return Math.min(shown.to, Math.max(shown.from, t));
  };
  // The left gutter fits the widest value as it is drawn, with larger text too (as in LineChart).
  useLayoutEffect(() => {
    let widest = 0;
    for (const t of box.current?.querySelectorAll<SVGTextElement>("text.y") ?? []) widest = Math.max(widest, typeof t.getComputedTextLength === "function" ? t.getComputedTextLength() : 0);
    const need = Math.max(MIN_LEFT, Math.ceil(widest) + 12);
    if (need !== left) setLeft(need);
  });
  const v = at ? amountOf(at, metric) : null, pv = pin ? amountOf(pin, metric) : null, inside = (s: Slot | null) => s !== null && midOf(s) >= shown.from && midOf(s) <= shown.to;
  // While the keyboard is here, the latest moment moving on by itself is not a new value: a screen reader would read it every minute.
  const [focused, setFocused] = useState(false), told = useRef(words);
  if (!focused || !latest) told.current = words;
  const px = peak ? x(midOf(peak)) : 0, i = at ? here.indexOf(at) : -1;
  return (
    <div class="lc tl-chart" ref={box} role="slider" tabIndex={0} aria-label={`${label}. ${hint}`}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={i < 0 ? 100 : Math.round((i / Math.max(1, here.length - 1)) * 100)} aria-valuetext={told.current} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onPointerMove={(e) => { if (e.pointerType !== "touch") onPoint(timeOf(e.clientX)); }} onPointerLeave={() => onPoint(null)}
      onClick={(e) => { const t = timeOf(e.clientX); if (t !== null) onStay(t); }}
      onKeyDown={(e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey && onKey(e.key)) e.preventDefault(); }}>
      <svg viewBox={`0 0 ${w} ${HEIGHT}`} width={w} height={HEIGHT} aria-hidden="true">
        <defs><Hatch id="tl-gap" /></defs>
        {usual && metric !== "disk" && <rect class="tl-usual" x={b.left} width={innerW(b)} y={y(usual.high)} height={Math.max(2, y(usual.low) - y(usual.high))} />}
        {ticks(top, 4).map((g) => (
          <g key={g}>
            <line class="grid" x1={b.left} x2={w - b.right} y1={y(g)} y2={y(g)} />
            <text class="axis y" x={b.left - 8} y={y(g) + 3.5} text-anchor="end">{say(g, metric).replace(/\.0(?=\D|$)/, "")}</text>
          </g>
        ))}
        {holes.map((g) => {
          const x0 = x(g.from), wide = Math.max(1.5, x(g.to) - x0);
          return <g key={g.from}><rect class={g.why ? "tl-away" : "tl-gap"} x={x0} width={wide} y={b.top} height={innerH(b)} fill={g.why ? undefined : "url(#tl-gap)"} />{wide > (g.why ? 140 : 112) * letters && <text class="axis tl-gap-t" x={x0 + wide / 2} y={b.top + innerH(b) / 2 + 3} text-anchor="middle">{g.why ?? "Nothing recorded"}</text>}</g>;
        })}
        {timeTicks(shown, innerW(b) / (78 * letters), innerW(b) / (42 * letters)).map((k) => {
          const tx = x(k.t), side = tx < b.left + 22 ? "start" : tx > w - b.right - 22 ? "end" : "middle";
          return <g key={k.t}><line class="tl-tick" x1={tx} x2={tx} y1={base} y2={base + 4} /><text class="axis" x={tx} y={HEIGHT - 6} text-anchor={side}>{k.label}</text></g>;
        })}
        {lines.map(({ run, line, area }) => line
          ? <g key={run[0]?.from}><path class="area" d={area} fill="var(--s1)" /><path class="line" d={line} stroke="var(--s1)" /></g>
          : run[0] && amountOf(run[0], metric) !== null && <circle key={run[0].from} class="tl-alone" cx={x(midOf(run[0]))} cy={y(amountOf(run[0], metric) ?? 0)} r={2.25} />)}
        {unusual.map((u) => {
          const part = here.filter((s) => s.from >= u.from && s.to <= u.to), { line } = pathOf(part, metric, x, y, base);
          const one = part.length === 1 ? part[0] : undefined;
          return line ? <path key={`u${u.from}`} class="line tl-odd" d={line} /> : one ? <circle key={`u${u.from}`} class="tl-odd-1" cx={x(midOf(one))} cy={y(amountOf(one, metric) ?? 0)} r={3.5} /> : null;
        })}
        {limit !== null && limit <= top && <line class="tl-limit" x1={b.left} x2={w - b.right} y1={y(limit)} y2={y(limit)} />}
        {over.map((e) => {
          const x0 = Math.max(b.left, x(e.from)), x1 = Math.min(w - b.right, x(e.to ?? shown.to));
          return x1 >= b.left && x0 <= w - b.right ? <g key={`a${e.from}`} class="tl-over"><rect x={x0} width={Math.max(4, x1 - x0)} y={base - 4} height={4} rx={2} /><circle cx={x0 + 2} cy={base - 2} r={4.5} /></g> : null;
        })}
        {pin && inside(pin) && <g class="tl-pin"><line x1={x(midOf(pin))} x2={x(midOf(pin))} y1={b.top} y2={base} />{pv !== null && <circle cx={x(midOf(pin))} cy={y(pv)} r={4} />}</g>}
        {at && inside(at) && <g><line class="cross" x1={x(midOf(at))} x2={x(midOf(at))} y1={b.top} y2={base} />{v !== null && <circle class="dot" cx={x(midOf(at))} cy={y(v)} r={4.5} fill="var(--s1)" />}</g>}
        {peak && <g class="tl-peak"><circle cx={px} cy={y(amountOf(peak, metric) ?? 0)} r={3.5} /><text class="axis" x={px} y={Math.max(12, y(amountOf(peak, metric) ?? 0) - 9)} text-anchor={px < b.left + 60 ? "start" : px > w - b.right - 60 ? "end" : "middle"}>Highest {say(amountOf(peak, metric) ?? 0, metric)}</text></g>}
      </svg>
    </div>
  );
}

const STRIP = 40;
/** The whole record, small, with the time on screen marked: drag it, press beside it, or use the arrows. */
export function Strip({ slots, gaps, whole, shown, metric, label, onMove }: { slots: readonly Slot[]; gaps: readonly Gap[]; whole: Stretch; shown: Stretch; metric: Metric; label: string; onMove(to: number): void }) {
  const { box, w } = useWidth(200), size = shown.to - shown.from, all = Math.max(1, whole.to - whole.from);
  const grab = useRef<number | null>(null);
  const x = (t: number) => ((t - whole.from) / all) * w;
  const drawn = useMemo(() => {
    const top = slots.reduce((n, s) => Math.max(n, amountOf(s, metric) ?? 0), 1), y = (v: number) => STRIP - 2 - (v / top) * (STRIP - 8);
    return runs(slots, gaps).map((r) => pathOf(r, metric, x, y, STRIP));
  }, [slots, gaps, metric, w, whole.from, whole.to]);
  useEffect(() => () => { grab.current = null; }, []);
  const timeOf = (clientX: number) => { const r = box.current?.getBoundingClientRect(); return whole.from + ((clientX - (r?.left ?? 0)) / Math.max(1, r?.width ?? 1)) * all; };
  // An hour in a week is a hair: the mark stays wide enough to see and to take.
  const wide = Math.max(12, x(shown.to) - x(shown.from) - 1.5), mark = Math.min(w - wide - 0.75, Math.max(0.75, x(shown.from) + 0.75));
  const room = Math.max(1, all - size), step: Record<string, number> = { ArrowLeft: -size / 4, ArrowDown: -size / 4, ArrowRight: size / 4, ArrowUp: size / 4, PageDown: -size, PageUp: size, Home: -all, End: all };
  return (
    <div class="tl-strip" ref={box} role="slider" tabIndex={0} aria-label="Time shown, in the whole record" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(((shown.from - whole.from) / room) * 100)} aria-valuetext={label}
      onPointerDown={(e) => {
        const t = timeOf(e.clientX), inside = x(t) >= mark && x(t) <= mark + wide;
        grab.current = inside ? shown.to - t : size / 2;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        if (!inside) onMove(t + size / 2);
      }}
      onPointerMove={(e) => { if (grab.current !== null) onMove(timeOf(e.clientX) + grab.current); }}
      onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
      onKeyDown={(e) => { const by = step[e.key]; if (by !== undefined && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); onMove(shown.to + by); } }}>
      <svg viewBox={`0 0 ${w} ${STRIP}`} width={w} height={STRIP} aria-hidden="true">
        <defs><Hatch id="tl-gap-s" /></defs>
        {gaps.map((g) => <rect key={g.from} class="tl-gap" x={x(g.from)} width={Math.max(1, x(g.to) - x(g.from))} y={0} height={STRIP} fill="url(#tl-gap-s)" />)}
        {drawn.map((d, i) => <g key={i}><path class="tl-strip-a" d={d.area} /><path class="tl-strip-l" d={d.line} /></g>)}
        <rect class="tl-off" x={0} width={Math.max(0, x(shown.from))} y={0} height={STRIP} /><rect class="tl-off" x={x(shown.to)} width={Math.max(0, w - x(shown.to))} y={0} height={STRIP} />
        <rect class="tl-win" x={mark} width={wide} y={0.75} height={STRIP - 1.5} rx={6} />
      </svg>
    </div>
  );
}
