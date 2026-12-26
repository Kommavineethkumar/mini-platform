// The shape of a recording: small in the list, and over the player, where it is also how to get to any place in it.
import { useMemo, useRef, useState } from "preact/hooks";
import type { Ref } from "preact";
import { clock, type Mark, type Recording, spokenClock, wave } from "./model";

const path = (heights: readonly number[]): string => heights.map((h, i) => { const half = Math.max(0.03, h * 0.46); return `M${i + 0.5} ${(0.5 - half).toFixed(3)}V${(0.5 + half).toFixed(3)}`; }).join("");
const Shape = ({ heights }: { heights: readonly number[] }) => <svg viewBox={`0 0 ${heights.length} 1`} preserveAspectRatio="none" aria-hidden="true"><path d={path(heights)} vector-effect="non-scaling-stroke" /></svg>;

export function SmallWave({ r }: { r: Pick<Recording, "parts"> }) {
  const heights = useMemo(() => wave(r.parts, 28), [r.parts]);
  return <span class="rc-small"><Shape heights={heights} /></span>;
}

const STEP = 5000, PAGE = 30_000;
/** `line`: the element whose `--at` (0..1) says how far it is, set while it plays without drawing anything again. */
export function SeekWave({ r, marks, hits, at, line, onSeek }: { r: Recording; marks: readonly Mark[]; hits: readonly number[]; at(): number; line: Ref<HTMLDivElement>; onSeek(ms: number): void }) {
  const heights = useMemo(() => wave(r.parts, 150), [r.parts]);
  const box = useRef<HTMLDivElement>(null), [over, setOver] = useState<number | null>(null), drag = useRef(false);
  const place = (e: PointerEvent) => { const b = box.current?.getBoundingClientRect(); return b?.width ? Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * r.ms : 0; };
  const key = (e: KeyboardEvent) => {
    const by: Record<string, number> = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP, PageDown: -PAGE, PageUp: PAGE };
    const to = e.key === "Home" ? 0 : e.key === "End" ? r.ms : by[e.key] === undefined ? null : at() + (by[e.key] ?? 0);
    if (to === null || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    onSeek(Math.max(0, Math.min(r.ms, to)));
  };
  const pc = (ms: number) => `${((ms / Math.max(1, r.ms)) * 100).toFixed(3)}%`;
  return (
    <div class="rc-seek" ref={line} dir="ltr">
      <div ref={box} class="rc-shape" role="slider" tabIndex={0} aria-label="Place in the recording" aria-valuemin={0} aria-valuemax={Math.round(r.ms / 1000)} aria-valuenow={Math.round(at() / 1000)} aria-valuetext={`${spokenClock(at())} of ${spokenClock(r.ms)}`} onKeyDown={key}
        onPointerDown={(e) => { if (e.button) return; drag.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); onSeek(place(e)); }}
        onPointerMove={(e) => { const to = place(e); setOver(to); if (drag.current) onSeek(to); }}
        onPointerUp={() => { drag.current = false; }} onPointerCancel={() => { drag.current = false; setOver(null); }} onPointerLeave={() => { if (!drag.current) setOver(null); }}>
        <Shape heights={heights} />
        <span class="rc-played"><Shape heights={heights} /></span>
        <i class="rc-head" />
        {hits.map((h) => <i key={h} class="rc-hit" style={{ left: pc(h) }} />)}
        {over !== null && <span class="rc-over num" style={{ left: pc(over) }} aria-hidden="true">{clock(over)}</span>}
      </div>
      {marks.length > 0 && <div class="rc-ticks" aria-hidden="true">{marks.map((m) => <i key={m.id} data-c={m.color} style={{ left: pc(m.start), width: pc(Math.max(m.end - m.start, r.ms * 0.006)) }} />)}</div>}
    </div>
  );
}
