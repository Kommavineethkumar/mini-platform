// Circle it (Labs: labs.circleit; state/circleitStore.ts): the ink trace while a pen draws, the prompt that says what Mini
// read (with Do it and Not that), and the pen in the shell's own window (strokes over app frames come from the frames). The
// prompt is a non-modal dialog: it takes the keyboard when it asks, is announced, and Escape is Not that. Nothing acts
// before Do it (or, on a loop, Ask the Agent about this, which only opens a draft). Mouse and touch are never read; a pen
// press on a control stays that control's. Once a result with Undo has closed, a small Undo stays where the prompt was
// for a short while, and ⌘Z (Ctrl+Z) does the same while the shell's focus is not in a field.
import { useEffect, useRef } from "preact/hooks";
import { Button, modPressed, useOverlayHold, formatShortcut, useLeaving } from "@mini/kit";
import { inkLeavesAlone } from "@mini/types/ink";
import { closeInk, inkAlt, inkDo, inkNotThat, inkPoints, inkPrompt, inkTrace, inkUndo, inkUndoKept, inkUndoKey } from "../state/circleitStore";
import { strokePath } from "../state/circleit";
import { labCircleIt } from "../state/labs";
import { focusFrontView } from "./focusReturn";
import "./circleIt.css";

/** A pen stroke drawn over the shell's own window (not over an app frame, whose SDK forwards its own). */
function useShellPen(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    let id: number | null = null;
    const pt = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "pen" || !e.isTrusted || e.button !== 0 || id !== null) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || inkLeavesAlone(el) || el.closest(".ink-prompt") || el.tagName === "IFRAME") return;
      e.preventDefault();
      id = e.pointerId;
      try { el.setPointerCapture?.(e.pointerId); } catch { /* a captured stroke is nicer, not needed */ }
      inkPoints("shell", "start", [pt(e)]);
    };
    const move = (e: PointerEvent) => { if (e.pointerId === id) { e.preventDefault(); inkPoints("shell", "move", [pt(e)]); } };
    const up = (e: PointerEvent) => { if (e.pointerId === id) { id = null; inkPoints("shell", "end", [pt(e)]); } };
    const cancel = (e: PointerEvent) => { if (e.pointerId === id) { id = null; inkPoints("shell", "cancel", []); } };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      if (id !== null) inkPoints("shell", "cancel", []);
    };
  }, [on]);
}

/** ⌘Z (Ctrl+Z) in the shell's own window undoes the kept ink command while the focus is not in a field. */
function useUndoKey(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => { if (inkUndoKey(e, modPressed(e), document.activeElement)) e.stopPropagation(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on]);
}

export function CircleIt() {
  const on = labCircleIt.value;
  const trace = inkTrace.value;
  const p = inkPrompt.value;
  const kept = inkUndoKept.value;
  const ref = useRef<HTMLElement>(null);
  const leaving = useLeaving(ref);
  useShellPen(on);
  useUndoKey(on && !!kept);
  // While Mini asks, native pages step aside so the prompt shows over them.
  useOverlayHold("circleit", !!p && (p.state === "ask" || p.state === "working"));
  // The prompt takes the keyboard when it asks (on Do it) and when a result can be undone (on Undo).
  useEffect(() => {
    if (!p || (p.state !== "ask" && !(p.state === "done" && p.undo))) return;
    ref.current?.querySelector<HTMLElement>(".ink-first")?.focus();
  }, [p?.id]);
  if (!on) return null;
  const leave = (fn: () => void) => () => { fn(); focusFrontView(); };
  return (
    <>
      {trace && trace.length > 1 && (
        <svg class="ink-trace" aria-hidden="true" data-testid="ink-trace"><path d={strokePath(trace)} /></svg>
      )}
      {p && (
        <section ref={leaving} class="ink-prompt" role="dialog" aria-modal="false" aria-labelledby="ink-prompt-title" aria-describedby="ink-prompt-detail" data-state={p.state}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(p.state === "ask" ? inkNotThat : closeInk)(); } }}>
          <p class="ink-prompt-kicker">{p.state === "ask" ? "Mini read" : p.state === "info" ? "Mini read nothing to do" : "Circle it"}</p>
          <h2 class="ink-prompt-title" id="ink-prompt-title">{p.title}</h2>
          <p class="ink-prompt-detail" id="ink-prompt-detail">{p.detail}</p>
          {p.twin && p.state === "ask" && <p class="ink-prompt-twin">{p.twin}</p>}
          <div class="ink-prompt-acts">
            {p.state === "ask" && <>
              <Button size="sm" kind="primary" class="ink-first" onClick={() => { void inkDo(); }}>{p.act ?? "Do it"}</Button>
              {p.alt && <Button size="sm" class="ink-alt" onClick={() => { void inkAlt(); }}>{p.alt}</Button>}
              <Button size="sm" kind="ghost" onClick={leave(inkNotThat)}>Not that</Button>
            </>}
            {p.state === "working" && <span class="ink-prompt-busy" role="status">Working…</span>}
            {p.state === "done" && <>
              {p.undo && <Button size="sm" class="ink-first" onClick={() => { void inkUndo(); }}>Undo</Button>}
              <Button size="sm" kind="ghost" onClick={leave(closeInk)}>Close</Button>
            </>}
            {p.state === "info" && <Button size="sm" kind="ghost" onClick={leave(closeInk)}>Close</Button>}
          </div>
        </section>
      )}
      {kept?.closed && !p && (
        <div class="ink-undo">
          <span class="ink-undo-what">{kept.what}</span>
          <Button size="sm" label={`Undo: ${kept.what}`} title={`Undo (${formatShortcut("Mod+Z")} outside a text field)`} onClick={() => { void inkUndo(); }}>Undo</Button>
        </div>
      )}
    </>
  );
}
