// Between the two folders: dragged, moved with the arrow keys, and back to equal halves with a double-click or Enter.
import { heldPart } from "./keep";

const STEP = 0.05;
export function Divider({ part, onPart, names: [left, right] }: { part: number; onPart(part: number): void; names: [string, string] }) {
  const move = (to: number, keep: boolean, area: HTMLElement) => {
    const next = heldPart(to, area.clientWidth);
    // While it is dragged only the style moves; the view hears about it once, at the end.
    area.style.setProperty("--two-part", String(next));
    if (keep) onPart(next);
  };
  const drag = (e: PointerEvent) => {
    const bar = e.currentTarget as HTMLElement, area = bar.parentElement;
    if (e.button !== 0 || !area) return;
    e.preventDefault(); bar.focus(); bar.setPointerCapture?.(e.pointerId);
    const box = area.getBoundingClientRect(), began = e.clientX;
    let last = part, moved = false;
    const go = (m: PointerEvent) => { if (!moved && Math.abs(m.clientX - began) < 3) return; moved = true; last = (m.clientX - box.left) / box.width; move(last, false, area); };
    const end = () => { bar.removeEventListener("pointermove", go); bar.removeEventListener("pointerup", end); bar.removeEventListener("pointercancel", end); if (moved) move(last, true, area); };
    bar.addEventListener("pointermove", go); bar.addEventListener("pointerup", end); bar.addEventListener("pointercancel", end);
  };
  const keyed = (e: KeyboardEvent) => {
    const area = (e.currentTarget as HTMLElement).parentElement, to = { ArrowLeft: part - STEP, ArrowRight: part + STEP, Home: 0, End: 1, Enter: 0.5 }[e.key];
    if (to === undefined || !area || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); move(to, true, area);
  };
  const share = Math.round(part * 100);
  // biome-ignore lint/a11y/useSemanticElements: a divider the person moves is a focusable separator, which <hr> cannot be
  return <div class="two-divider" role="separator" aria-orientation="vertical" aria-label="Width of the two folders" tabIndex={0} aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-valuetext={`${left} ${share}%, ${right} ${100 - share}%`}
    title="Drag to change the widths. Double-click for equal halves." onPointerDown={drag} onKeyDown={keyed} onDblClick={(e) => { const area = e.currentTarget.parentElement; if (area) move(0.5, true, area); }} />;
}
