// One island as a controller (labs.islandcc; command.html#island): the control centre. It takes the island's own place in the top
// band, at the island's height, so it never covers a pane header. A toolbar of the shell's existing switches (Mic, Do Not
// Disturb, Presenting, Pause all / Resume all); the entries themselves stay in the card a click opens. Arrow keys move along it; Escape, Close or a press elsewhere folds it back into the island and gives focus back to the island.
import { useEffect, useRef } from "preact/hooks";
import { Icon, IconButton } from "@mini/kit";
import { ccBusy, ccControls, ccNote, ccOpen, closeControls, pressControl } from "../state/islandControlsStore";
import "./islandControls.css";

/** Where focus goes back to when the control centre folds: the island's own button, or the Island app's frame (its pill keeps
 *  its own focus inside it) when the app draws the island. */
const islandButton = () => document.querySelector<HTMLElement>(".island-wrap .island") ?? document.querySelector<HTMLElement>(".vi-host iframe");

export function IslandControls() {
  const ref = useRef<HTMLDivElement>(null);
  const open = ccOpen.value;
  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    const first = el?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    first?.focus();
    const outside = (e: PointerEvent) => { if (el && !el.contains(e.target as Node)) closeControls(); };
    document.addEventListener("pointerdown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      // Folding back from inside it: focus returns to the island, never to the page.
      if (el && (el.contains(document.activeElement) || document.activeElement === document.body)) requestAnimationFrame(() => islandButton()?.focus());
    };
  }, [open]);
  if (!open) return null;
  const controls = ccControls.value;
  const busy = ccBusy.value;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeControls(); return; }
    // The Enter that opened this is still held and repeating, and focus is now on the first switch: a repeat presses nothing
    // (it would start the microphone, or flip Do Not Disturb, over and over until the key is let go).
    if ((e.key === "Enter" || e.key === " ") && e.repeat) { e.preventDefault(); return; }
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
    // Right to left, the next switch is on the left.
    const fwd = ref.current && getComputedStyle(ref.current).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : (at + (e.key === fwd ? 1 : -1) + list.length) % list.length;
    list[next]?.focus();
    e.preventDefault();
  };
  return (
    <div ref={ref} class="isl-cc" role="toolbar" aria-label="Island controls" data-testid="island-controls" onKeyDown={onKey as never}>
      {controls.map((c) => (
        <button key={c.id} type="button" class="isl-cc-t" data-cc={c.id} aria-pressed={c.pressed} disabled={c.disabled || (c.id === "pause" && busy)}
          title={c.sub} aria-label={`${c.label}. ${c.sub}`} onClick={() => { void pressControl(c.id); }}>
          <Icon name={c.icon} size={13} /><span>{c.label}</span>
        </button>
      ))}
      <IconButton icon="x" label="Close controls" onClick={closeControls} />
      <span class="sr-only" role="status" aria-live="polite">{ccNote.value}</span>
    </div>
  );
}
