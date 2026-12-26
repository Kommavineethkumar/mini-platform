// The strip over a log: how many errors, warnings and lines there were over time, each on a scale of its own because a few
// errors among a million lines would not show. Dragging across it, or Shift and the arrow keys, shows only that stretch.
import { Icon, useFieldId } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { count, plural } from "./model";
import type { LogStore } from "./store";
import { clockWords, dayWords, momentWords, sameDay, stepWords, stretchWords, timelineOf } from "./timeline";

interface Props { store: LogStore; /** Grows as the log is read. */ size: number; from: number; to: number; onStretch(from: number, to: number): void }
const BAR = 5;

/** One lane as a single shape: a bar for each step, at least 2 pixels tall where there is anything. */
function lane(values: Uint32Array, most: number, w: number, h: number): string {
  let d = "";
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (!v) continue;
    const tall = Math.max(2, Math.round((v / most) * h)), x = (i * w).toFixed(2);
    d += `M${x} ${h}V${h - tall}h${Math.max(1, w - 1.5).toFixed(2)}V${h}z`;
  }
  return d;
}

export function TimeStrip({ store, size, from, to, onStretch }: Props) {
  const id = useFieldId("lg");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const line = useMemo(() => timelineOf(store, Math.max(12, Math.min(240, Math.floor(width / BAR)))), [store, size, store.from, store.to, width]);
  const [over, setOver] = useState<number | null>(null);
  /** The two ends of what is being marked, as bars. */
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  useEffect(() => { setCursor(null); setDrag(null); }, [line?.step, line?.start]);
  if (!line) return null;
  const n = line.all.length, w = width / n, days = !sameDay(store.from, store.to);
  const at = (x: number) => { const r = box.current?.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.floor((x - (r?.left ?? 0)) / w))); };
  const begin = (i: number) => line.start + i * line.step, finish = (i: number) => begin(i + 1) - 1;
  const apply = (a: number, b: number) => onStretch(begin(Math.min(a, b)), finish(Math.max(a, b)));
  const marked = drag ? [Math.min(drag.a, drag.b), Math.max(drag.a, drag.b)] as const : to ? [Math.max(0, Math.floor((from - line.start) / line.step)), Math.min(n - 1, Math.floor((to - line.start) / line.step))] as const : null;
  const told = over ?? cursor;
  const say = (i: number) => [line.errors[i] ? plural(line.errors[i] ?? 0, "error") : "", line.warnings[i] ? plural(line.warnings[i] ?? 0, "warning") : "", plural(line.all[i] ?? 0, "entry", "entries")].filter(Boolean).join(" · ");
  const place = (i: number) => (line.step === 1 ? momentWords(begin(i), days) : stretchWords(begin(i), finish(i) + (line.step >= 60 ? 1 : 0), days));
  const lanes = [
    { key: "errors", words: "Errors", icon: "danger", values: line.errors, most: line.most.errors, h: 22 },
    { key: "warnings", words: "Warnings", icon: "warn", values: line.warnings, most: line.most.warnings, h: 14 },
    { key: "all", words: "All", icon: "", values: line.all, most: line.most.all, h: 14 },
  ].filter((l) => l.most > 0);
  const words = drag && drag.a !== drag.b ? stretchWords(begin(marked?.[0] ?? 0), finish(marked?.[1] ?? 0), days) : told !== null ? `${place(told)}: ${say(told)}` : "";
  return <div class="lg-time">
    <div class="lg-lanes" aria-hidden="true">{lanes.map((l) => <span key={l.key} class={`lg-lane-n lg-${l.key}`} style={{ height: l.h }}>{l.icon && <Icon name={l.icon} size={12} />}<span class="lg-word">{l.words}</span></span>)}</div>
    <div ref={box} class="lg-strip" role="slider" tabIndex={0} aria-label="Lines over time" aria-describedby={`${id}-how`} aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={cursor ?? 0} aria-valuetext={cursor === null ? `${momentWords(store.from, days)} to ${momentWords(store.to, days)}` : words}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); const i = at(e.clientX); setDrag({ a: i, b: i }); setCursor(null); }}
      onPointerMove={(e) => { const i = at(e.clientX); setOver(i); if (drag && drag.b !== i) setDrag({ a: drag.a, b: i }); }}
      onPointerUp={() => { if (drag) { apply(drag.a, drag.b); setDrag(null); } }}
      onPointerCancel={() => setDrag(null)} onPointerLeave={() => setOver(null)} onBlur={() => { setCursor(null); setDrag(null); }}
      onKeyDown={(e) => {
        const move = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10 }[e.key], from0 = cursor ?? (marked ? marked[0] : n - 1);
        if (move !== undefined || e.key === "Home" || e.key === "End") {
          e.preventDefault();
          const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : Math.max(0, Math.min(n - 1, cursor === null ? from0 : from0 + (move ?? 0)));
          setCursor(next); setDrag(e.shiftKey ? { a: drag?.a ?? from0, b: next } : null);
        } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (drag) apply(drag.a, drag.b); else if (cursor !== null) apply(cursor, cursor); setDrag(null); }
        else if (e.key === "Escape" && (drag || to)) { e.preventDefault(); e.stopPropagation(); if (drag) setDrag(null); else onStretch(0, 0); }
      }}>
      {lanes.map((l) => <svg key={l.key} class={`lg-lane lg-${l.key}`} width={width} height={l.h} aria-hidden="true"><path d={lane(l.values, l.most, w, l.h)} /></svg>)}
      {marked && <><span class="lg-dim" style={{ left: 0, width: marked[0] * w }} /><span class="lg-dim" style={{ left: (marked[1] + 1) * w, right: 0 }} /><span class="lg-mark" style={{ left: marked[0] * w, width: Math.max(2, (marked[1] - marked[0] + 1) * w) }} /></>}
      {told !== null && !drag && <span class="lg-at" style={{ left: (told + 0.5) * w }} />}
    </div>
    <span class="lg-axis" data-told={words ? "" : undefined}>
      {words ? <span class="lg-told" role={cursor === null ? undefined : "status"}>{words}</span> : <><span>{days ? `${dayWords(store.from)}, ` : ""}{clockWords(store.from, !days)}</span><span class="lg-step">A bar is {stepWords(line.step)}</span><span>{days ? `${dayWords(store.to)}, ` : ""}{clockWords(store.to, !days)}</span></>}
    </span>
    <span id={`${id}-how`} class="sr-only">Arrow keys move along it, Shift and an arrow key marks a stretch, Enter shows only that stretch. {count(n)} steps.</span>
  </div>;
}
