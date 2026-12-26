/** biome-ignore-all lint/a11y/useSemanticElements: five stars are one choice, drawn as one row of pictures, which radio inputs cannot be */
// The two inputs a typed number is easier with than its digits: stars to press and a bar to pull. They are in an open row and in what
// opens over a cell. What comes out is a number; how the column writes it is kinds.ts.
import { Icon, Range } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";

/** Pressing the star it stands at takes the rating away. */
export function Rate({ n, label, onRate, field, auto }: { n: number | null; label: string; onRate: (n: number | null) => void; field?: number; /** The keyboard begins on it. */ auto?: boolean }) {
  const at = Math.ceil(n ?? 0), [over, setOver] = useState(0), box = useRef<HTMLSpanElement>(null), full = over || at;
  useEffect(() => { if (!auto) return; const frame = requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()); return () => cancelAnimationFrame(frame); }, []);
  const to = (next: number) => { onRate(next || null); requestAnimationFrame(() => box.current?.querySelectorAll<HTMLElement>("button")[Math.max(0, next - 1)]?.focus()); };
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const next = /^[0-5]$/.test(e.key) ? Number(e.key) : e.key === "ArrowRight" || e.key === "ArrowUp" ? Math.min(5, at + 1) : e.key === "ArrowLeft" || e.key === "ArrowDown" ? Math.max(0, at - 1) : e.key === "Delete" || e.key === "Backspace" ? 0 : null;
    if (next !== null) { e.preventDefault(); e.stopPropagation(); to(next); }
  };
  return (
    <span ref={box} class="rate" role="radiogroup" aria-label={label} onKeyDown={key} onPointerLeave={() => setOver(0)}>
      {[1, 2, 3, 4, 5].map((s) => <button key={s} type="button" role="radio" aria-checked={s === at} aria-label={`${s} of 5`} title={s === at ? "Take the rating away" : `${s} of 5`} tabIndex={s === Math.max(1, at) ? 0 : -1} data-field={s === Math.max(1, at) ? field : undefined} data-on={s <= full || undefined} data-over={over > 0 || undefined} onPointerEnter={(e) => { if (e.pointerType === "mouse") setOver(s); }} onClick={() => { setOver(0); onRate(s === at ? null : s); }}><Icon name="star" size={16} /></button>)}
    </span>
  );
}
/** It is kept when it is let go, not on the way there. */
export function Slide({ p, label, says, onSlide }: { p: number | null; label: string; says: (n: number) => string; onSlide: (n: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null), box = useRef<HTMLDivElement>(null), latest = useRef({ draft, onSlide });
  latest.current = { draft, onSlide };
  useEffect(() => { const el = box.current, on = () => { const { draft: d, onSlide: go } = latest.current; if (d !== null) go(d); setDraft(null); }; el?.addEventListener("change", on); return () => el?.removeEventListener("change", on); }, []);
  return <div ref={box} class="slide"><Range ariaLabel={label} value={Math.min(100, draft ?? p ?? 0)} step={5} format={says} showValue={draft !== null} onInput={(v) => { latest.current.draft = v; setDraft(v); }} /></div>;
}
