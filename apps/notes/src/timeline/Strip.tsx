// Over the timeline: how much was written when, from the oldest note to today, with the part that is on the screen lit. Pressing or
// dragging along it goes there; from the keyboard it is a slider.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { motionLevel } from "@mini/kit";
import { rowsIn, weekStart, type Layout } from "../cards/model";
import type { Ref } from "../ui/types";
import { barsOf, dayFor, ticksIn } from "./model";
import "./timeline.css";

/** Its height at the usual text size, with the room under it. timeline.css draws it as tall. */
export const STRIP = 66;
const words = (n: number) => (n ? `${n.toLocaleString()} ${n === 1 ? "note" : "notes"}` : "nothing");

export function Strip({ layout, scroller, width, over }: { layout: Layout; scroller: Ref<HTMLDivElement | null>; width: number; /** What the strip itself covers of the page. */ over: number }) {
  const row = useRef<HTMLDivElement>(null);
  // A day that is closed or has no cards on this look is not among them: the strip says what the page shows.
  const stops = useMemo(() => layout.sections.flatMap((s) => (s.stop ? [{ day: s.stop.day, notes: s.count, top: s.top }] : [])), [layout]);
  const bars = useMemo(() => barsOf(stops, Date.now(), weekStart()), [stops]);
  const most = Math.max(1, ...bars.map((b) => b.notes)), days = useMemo(() => stops.map((s) => s.day), [stops]);
  const ticks = useMemo(() => ticksIn(bars, width, 44), [bars, width]);
  const barAt = (day: number) => { let i = bars.length - 1; while (i > 0 && (bars[i]?.from ?? 0) > day) i--; return i; };

  // ---- what is on the screen
  const seenNow = (): [number, number] => {
    const el = scroller.current, top = el?.scrollTop ?? 0, tall = Math.max(120, (el?.clientHeight || 700) - over), r = rowsIn(layout.rows, top + 8, top + tall - 24);
    const of = (i: number | undefined) => layout.sections[layout.rows[i ?? 0]?.section ?? 0]?.stop?.day ?? Date.now();
    return [barAt(of(r?.[1])), barAt(of(r?.[0]))];
  };
  const [seen, setSeen] = useState<[number, number]>([bars.length - 1, bars.length - 1]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const look = () => { frame = 0; const next = seenNow(); setSeen((s) => (s[0] === next[0] && s[1] === next[1] ? s : next)); };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(look); };
    look();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [layout, bars, over]);

  // ---- going somewhere
  const go = (i: number, soft: boolean) => {
    const bar = bars[i], day = bar && dayFor(bar, days), to = stops.find((s) => s.day === day), el = scroller.current;
    if (!to || !el) return;
    if (soft && motionLevel() === "full" && Math.abs(to.top - el.scrollTop) < 4000) el.scrollTo({ top: to.top, behavior: "smooth" }); else el.scrollTop = to.top;
  };
  const [tip, setTip] = useState<number | null>(null);
  const held = useRef(false);
  const at = (e: PointerEvent) => { const r = row.current?.getBoundingClientRect(); return r?.width ? Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - r.left) / r.width) * bars.length))) : null; };
  const onDown = (e: PointerEvent) => {
    if (e.button) return;
    const i = at(e);
    if (i === null) return;
    held.current = true; row.current?.setPointerCapture?.(e.pointerId);
    setTip(i); go(i, true);
  };
  const onMove = (e: PointerEvent) => { const i = at(e); if (i === null || i === tip) return; setTip(i); if (held.current) go(i, false); };
  const leave = () => { if (!held.current) setTip(null); };
  const up = (e: PointerEvent) => { held.current = false; if (e.pointerType !== "mouse") setTip(null); };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    // From bar to bar with notes in it: the empty ones between have nowhere to go.
    const full = bars.flatMap((b, i) => (b.notes ? [i] : [])), here = seen[1], back = full.filter((i) => i < here), on = full.filter((i) => i > here);
    const to = ({ ArrowLeft: back.at(-1), ArrowDown: back.at(-1), ArrowRight: on[0], ArrowUp: on[0], PageDown: back.at(-4) ?? full[0], PageUp: on[3] ?? full.at(-1), Home: full[0], End: full.at(-1) } as Record<string, number | undefined>)[e.key];
    if (!/^(?:Arrow|Page|Home$|End$)/.test(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    if (to !== undefined) go(to, false);
  };
  const now = bars[seen[1]], shown = tip === null ? undefined : bars[tip];
  const pct = (i: number) => `${(i / Math.max(1, bars.length)) * 100}%`;
  return (
    <div class="tl-strip">
      <div ref={row} class="tl-bars" role="slider" tabIndex={0} aria-label="Go to a time" aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={Math.max(0, bars.length - 1)} aria-valuenow={seen[1]} aria-valuetext={now ? `${now.name}, ${words(now.notes)}` : undefined}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up} onPointerLeave={leave} onKeyDown={onKeyDown}>
        <span class="tl-seen" aria-hidden="true" style={{ left: pct(seen[0]), right: `calc(100% - ${pct(seen[1] + 1)})` }} />
        {bars.map((b, i) => <i key={b.from} aria-hidden="true" data-in={i >= seen[0] && i <= seen[1] ? "" : undefined} data-tip={i === tip ? "" : undefined} data-none={b.notes ? undefined : ""} style={{ "--h": b.notes ? Math.max(.14, Math.sqrt(b.notes / most)).toFixed(3) : "0" }} />)}
        {shown && tip !== null && <span class="tl-tip" aria-hidden="true" data-end={tip > bars.length * .8 ? "" : undefined} data-start={tip < bars.length * .2 ? "" : undefined} style={{ left: pct(tip + .5) }}>{shown.name}<span>{words(shown.notes)}</span></span>}
      </div>
      <div class="tl-ticks" aria-hidden="true">{ticks.map((t) => <span key={t.at} style={{ left: `${(t.at / Math.max(1, width)) * 100}%` }}>{t.words}</span>)}</div>
    </div>
  );
}

/** Beside a day's cards, or over them where the page is narrow: its date, and what begins or was left out before it. */
export function DayHead({ id, label, count, stop, beside }: { id: string; label: string; count: number; stop: NonNullable<Layout["sections"][number]["stop"]>; beside: boolean }) {
  const d = new Date(stop.day), today = label === "Today";
  return (
    <>
      {stop.quiet && <p class="tl-quiet">{stop.quiet}</p>}
      {stop.month && <h2 class="tl-month">{stop.month.name}<span class="cards-n">{stop.month.notes.toLocaleString()}<span class="sr-only"> {stop.month.notes === 1 ? "note" : "notes"}</span></span></h2>}
      <h3 class="tl-day" data-beside={beside ? "" : undefined} data-today={today ? "" : undefined}>
        <i class="tl-dot" aria-hidden="true" />
        {beside
          ? <span class="tl-date"><b class="tl-num" aria-hidden="true">{d.getDate()}</b><span class="tl-week" aria-hidden="true">{today ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" })}</span><span id={id} class="sr-only">{label}</span></span>
          : <><span id={id} class="cards-name">{label}</span><span class="cards-n">{count.toLocaleString()}</span></>}
      </h3>
    </>
  );
}
