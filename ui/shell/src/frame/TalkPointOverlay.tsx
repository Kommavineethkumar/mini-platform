// Talk and point (Labs, docs/superpowers/specs/2026-12-09-talk-and-point-design.md): while Voice listens and `labs.talkpoint` is on, a
// layer over Mini's window (under the top band, so the island's Done and Mute stay pressable) where a click drops a numbered pin and a
// press-drag draws a loop in red ink around an area. Native pages draw above the shell's DOM, so it holds the occlusion like Lasso's
// capture layer does (frame/LassoCapture.tsx). state/talkPointLive.ts does the work; Esc takes the last mark back.
import { computed } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Portal, useOverlayHold } from "@mini/kit";
import { labTalkpoint } from "../state/labSignals";
import { lassoCapturing } from "../state/lassoCapture";
import { phase as layoutEditPhase } from "../state/layoutEdit";
import { isRuntimeWindow, islandOpen } from "../state/store";
import { BAND_H } from "../state/island";
import { extendPath, markLabel, pathD, type Pt, type ShellMark } from "../state/talkPoint";
import { escapeTalkMark, markFrom, talkMarks, talkTarget, voiceLive } from "../state/talkPointLive";
import { pointPhase } from "./layoutEdit/point";
import { takeover } from "./voice/hostState";
import "./talkPoint.css";

export const TALK_HINT = "Click to pin, draw to capture · Esc undoes";
/** Added to the hint while an Agent pane on screen will take the words (state/talkPoint.ts `agentTarget`). */
export const TALK_TO_PANE = "Goes to the Agent pane";

/** The layer is up: the lab is on, Voice listens, this is the main window, and nothing else is taking the pointer (Lasso's capture, pointing, the layout editor, the voice stage). */
export const talkPointActive = computed(() =>
  labTalkpoint.value && voiceLive.value.listening && !isRuntimeWindow && takeover.value !== "stage" && !lassoCapturing.value && pointPhase.value === "off" && layoutEditPhase.value === "off");

export function TalkPointOverlay() {
  return talkPointActive.value ? <Portal><MarkLayer /></Portal> : null;
}

function MarkLayer() {
  useOverlayHold("talk-point"); // native pages are swapped for pictures while this is up, so the layer sits above them
  const [path, setPath] = useState<Pt[] | null>(null);
  const drawing = useRef<Pt[] | null>(null);
  const marks = talkMarks.value;
  const hint = talkTarget.value ? `${TALK_HINT} · ${TALK_TO_PANE}` : TALK_HINT;
  const vp = () => ({ w: window.innerWidth, h: window.innerHeight });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (escapeTalkMark(e)) { e.preventDefault(); e.stopPropagation(); } };
    const onBlur = () => { drawing.current = null; setPath(null); }; // the window lost focus mid-loop: no half-drawn mark
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("blur", onBlur); };
  }, []);

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    drawing.current = [{ x: e.clientX, y: e.clientY }];
    setPath(drawing.current);
  };
  const move = (e: PointerEvent) => {
    if (!drawing.current) return;
    const next = extendPath(drawing.current, { x: e.clientX, y: e.clientY });
    if (next !== drawing.current) { drawing.current = next; setPath(next); }
  };
  const up = (e: PointerEvent) => {
    const p = drawing.current;
    if (!p) return;
    drawing.current = null;
    setPath(null);
    markFrom(extendPath(p, { x: e.clientX, y: e.clientY }), vp());
  };
  const cancel = () => { drawing.current = null; setPath(null); };

  return (
    <div class="tp" data-yield={islandOpen.value ? "" : undefined} style={{ top: `${BAND_H}px` }} role="application" aria-label={`Talk and point. ${hint.replaceAll(" · ", ". ")}.`} aria-describedby="tp-hint"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onContextMenu={(e) => e.preventDefault()}>
      <svg class="tp-ink" aria-hidden="true" style={{ top: `${-BAND_H}px`, height: `calc(var(--vvh) + ${BAND_H}px)` }}>
        {marks.map((m) => (m.path ? <path key={m.n} d={pathD(m.path)} /> : null))}
        {path && path.length > 1 && <path class="live" d={pathD(path)} />}
      </svg>
      <ul class="tp-marks" aria-label="Marks">
        {marks.map((m) => <MarkView key={m.n} m={m} />)}
      </ul>
      <div id="tp-hint" class="tp-hint" role="status">{hint}</div>
    </div>
  );
}

function MarkView({ m }: { m: ShellMark }) {
  // A pin sits on its point; a region's number and tag sit at the loop's top right corner.
  const x = m.kind === "pin" ? m.box.x : m.box.x + m.box.w;
  const y = m.box.y - BAND_H;
  const tag = m.kind !== "region" ? null : m.capturing ? null : m.picture ? "Captured" : "No picture";
  // The number and its tag are centred on that place: at the window's edge they move in, so neither is cut.
  const half = tag ? 56 : 14, left = Math.max(half, Math.min(x, window.innerWidth - half)), top = Math.max(14, Math.min(y, window.innerHeight - BAND_H - 14));
  return (
    <li class={`tp-mark ${m.kind}${m.kind === "pin" && m.picture ? " pic" : ""}`} style={{ left: `${left}px`, top: `${top}px` }} aria-label={markLabel(m)} title={m.note ?? m.on}>
      <span class="tp-n" aria-hidden="true">{m.n}</span>
      {tag && <span class={`tp-tag${m.picture ? "" : " quiet"}`} aria-hidden="true">{tag}</span>}
    </li>
  );
}
