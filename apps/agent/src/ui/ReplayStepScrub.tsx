// Replay (labs, app setting `labsReplay`): "Scrub the steps", one timeline of every tool step of the chat inside the
// world view (core/replay-timeline.ts). Dragging or arrowing along it picks a step, even in another turn (the turn
// scrubber follows), so the world view shows the files and apps right after that step. A step that left Mini is flagged
// on the track and named in the line under it before anything is pressed. It only moves the view: rewinding stays with
// the buttons that already ask first (Rewind files to here, Take back this step, the turn's Rewind to here).
import { Icon } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import { timelineLine, timelineValueText } from "../core/replay-timeline";
import type { WorldStep } from "../core/replay-world";
import { shownMasked } from "./numbersShown";

export interface ReplayStepScrubProps {
  /** Every tool step of the chat, in thread order (`worldSteps`). */
  steps: readonly WorldStep[];
  /** Where the world view stands, 0-based (`timelineIndex`); -1 before the first step. */
  at: number;
  /** Move the world view to just after this step. */
  onPick: (step: WorldStep) => void;
}

/** How far Page Up and Page Down move along the steps. */
const PAGE = 5;

export function ReplayStepScrub({ steps, at, onPick }: ReplayStepScrubProps) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<number | null>(null);
  const last = steps.length - 1;
  // A later render can follow a press before the new `at` arrives; the newest pick is what the arrows move from.
  const now = useRef(at);
  useLayoutEffect(() => { now.current = at; }, [at]);
  if (!steps.length) return null;

  const pick = (i: number) => {
    const n = Math.max(0, Math.min(last, i));
    const s = steps[n];
    if (!s || n === now.current) return;
    now.current = n;
    onPick(s);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const i = now.current;
    const n = e.key === "ArrowLeft" || e.key === "ArrowDown" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? i + 1
      : e.key === "PageDown" ? i - PAGE : e.key === "PageUp" ? i + PAGE : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (n === null) return;
    e.preventDefault();
    pick(n);
  };
  const fromPointer = (e: PointerEvent) => {
    const r = track.current?.getBoundingClientRect();
    if (!r?.width) return;
    pick(last <= 0 ? 0 : Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * last));
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current !== null) return;
    drag.current = e.pointerId;
    try { track.current?.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    fromPointer(e);
  };
  const onPointerMove = (e: PointerEvent) => { if (drag.current === e.pointerId) fromPointer(e); };
  const endDrag = (e: PointerEvent) => { if (drag.current === e.pointerId) drag.current = null; };

  // Round two hundred and thirty: the lines name each step with a card or routing number masked, before its title is cut.
  const named = steps.map((s) => ({ ...s, title: shownMasked(s.title) }));
  const pos = (i: number) => (last <= 0 ? 100 : (i / last) * 100);
  const flagged = steps.some((s) => s.undo === "outside");
  const fill = at < 0 ? 0 : pos(at) / 100;
  return (
    <div class="ag-replay-steps-scrub"
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
      <b>Scrub the steps</b>
      <div ref={track} role="slider" tabIndex={0} class="mk-rewind-track ag-replay-steps-track" aria-label="Steps of this chat"
        aria-valuemin={at < 0 ? 0 : 1} aria-valuemax={steps.length} aria-valuenow={at + 1} aria-valuetext={timelineValueText(named, at)}
        onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        <span class="mk-rewind-rail" aria-hidden="true" />
        <span class="mk-rewind-fill" aria-hidden="true" style={{ transform: `scaleX(${fill})` }} />
        {steps.map((s, i) => {
          const out = s.undo === "outside";
          return (
            <span key={s.id} class={`mk-rewind-tick${i <= at ? " on" : ""}${i === at ? " cur" : ""}${out ? " ag-replay-steps-flag" : ""}`} aria-hidden="true"
              title={timelineValueText(named, i)} data-step={s.id}
              style={{ left: `${pos(i)}%`, ...(out ? { background: "var(--warn-ink)" } : {}) }} />
          );
        })}
        {steps.map((s, i) => s.undo === "outside" && (
          <span key={`f:${s.id}`} aria-hidden="true" style={{ position: "absolute", top: 0, left: `${pos(i)}%`, transform: "translate(-50%, -60%)", color: "var(--warn-ink)", lineHeight: 0, pointerEvents: "none" }}>
            <Icon name="warn" size={12} />
          </span>
        ))}
        {at >= 0 && <span class="mk-rewind-thumb" aria-hidden="true" style={{ left: `${pos(at)}%` }} />}
      </div>
      <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }}>{timelineLine(named, at)}</div>
      {flagged && <span class="muted" style={{ fontSize: "var(--fs-meta)" }}><Icon name="warn" size={12} /> marks a step that can't be taken back. Rewind leaves it as it is.</span>}
    </div>
  );
}
