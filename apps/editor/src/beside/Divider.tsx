// The divider between two sides of the editor's column (Labs, beside/ and twofiles/): dragged, moved with the arrow keys, and
// back to equal halves with a double-click or Enter. The area that holds it lays its sides out by `--beside-part`.
import { heldPart, STEP } from "./model";

/** `sides`: what is on the left and on the right, for the words a screen reader hears. */
export function Divider({ beside, label, sides: [left, right] }: { beside: { part: number; setPart(part: number, keep: boolean): void }; label: string; sides: [string, string] }) {
  const move = (part: number, keep: boolean, area: HTMLElement) => {
    const next = heldPart(part, area.clientWidth);
    // While it is dragged only the style moves; the Editor hears about it once, at the end.
    area.style.setProperty("--beside-part", String(next));
    if (keep) beside.setPart(next, true);
  };
  const drag = (e: PointerEvent) => {
    const bar = e.currentTarget as HTMLElement, area = bar.parentElement;
    if (e.button !== 0 || !area) return;
    e.preventDefault();
    bar.focus();
    bar.setPointerCapture?.(e.pointerId);
    const box = area.getBoundingClientRect();
    let last = beside.part;
    const moved = (m: PointerEvent) => { last = (m.clientX - box.left) / box.width; move(last, false, area); };
    const over = () => {
      bar.removeEventListener("pointermove", moved);
      bar.removeEventListener("pointerup", over);
      bar.removeEventListener("pointercancel", over);
      move(last, true, area);
    };
    bar.addEventListener("pointermove", moved);
    bar.addEventListener("pointerup", over);
    bar.addEventListener("pointercancel", over);
  };
  const keyed = (e: KeyboardEvent) => {
    const area = (e.currentTarget as HTMLElement).parentElement;
    const to = e.key === "ArrowLeft" ? beside.part - STEP : e.key === "ArrowRight" ? beside.part + STEP : e.key === "Home" ? 0 : e.key === "End" ? 1 : e.key === "Enter" ? 0.5 : undefined;
    if (to === undefined || !area) return;
    e.preventDefault();
    move(to, true, area);
  };
  const share = Math.round(beside.part * 100);
  // biome-ignore lint/a11y/useSemanticElements: a divider the person moves is a focusable separator, which <hr> cannot be
  return <div class="beside-bar" role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-valuetext={`${left} ${share}%, ${right} ${100 - share}%`} title="Drag to change the widths. Double-click for equal halves."
    onPointerDown={drag} onKeyDown={keyed} onDblClick={(e) => { const area = e.currentTarget.parentElement; if (area) move(0.5, true, area); }} />;
}
