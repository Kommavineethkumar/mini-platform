// "Copy as call", a pasted line performed on the real control (Labs: `labs.copycall`, design hub frontier.html#copy-as-call:
// "paste a line into Mini and it performs it with its Visible hands on the real controls", "the agent's hand moves to the
// control and presses it in front of you, so a line someone sent you is shown, not run in the dark").
//
// The palette's confirm step for a pasted line offers "Run it on the button" when a control on screen sends exactly the same
// call (same action, same input; palette/pastedControl.ts `exact`). That press is the person's yes, as Run is. Instead of
// running at once, Mini's hand moves from the confirm step to that control, rings it and says what it is about to press, and
// waits a moment so the person can see where the line acts and stop it. Then it presses: the control shows pressed and the call
// runs through the palette's own path (the same `runAction` as Run, as the person, with the host's usual approvals). Once it
// answered ok, the ring and note of PastedHand.tsx say where it ran.
//
// A pinned tile on the Dashboard counts too when the Dashboard named it as sending exactly this call (pastedDash.ts): the hand
// moves to the tile in the Dashboard's frame and the Dashboard only draws the marks; the run is still the palette's, never the
// Dashboard's.
//
// Stopping is easy and runs nothing: Stop, Escape (here or in an app's frame), any press elsewhere, the control going away or
// being switched off, the switch going off. Nothing here runs anything without that confirm press, and never a call other than
// the one the confirm step showed: a control that sends other values never gets the hand.
import "./pastedPerform.css";
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Portal, reducedMotion, useOverlayHold, useOverlayReady } from "@mini/kit";
import { labCopyCall } from "../state/labSignals";
import { announce } from "../state/announce";
import { toast } from "../state/store";
import { findControl, holdFrameDismiss, showPastedHand, type PastedRun } from "./PastedHand";

/** How long the hand takes to reach the control. */
export const TRAVEL_MS = 600;
/** From the confirm press to the hand's press: the time to see where it acts, and to stop it. */
export const PERFORM_MS = 1600;
/** How long the control shows pressed. */
export const PRESS_MS = 220;
/** How often the control is checked for still being there. */
const GONE_CHECK_MS = 250;

/** What the hand is about to do: `go` runs the call the confirm step showed and answers the host's status. */
interface Perform extends PastedRun { n: number; from: { x: number; y: number } | null; go: () => Promise<string | undefined> }

/** The hand on its way now, or null. */
export const pastedPerform = signal<Perform | null>(null);
let seq = 0;

/** Whether the hand can perform `run`: the switch is on and a control on screen sends exactly this call. */
export function canPerform(run: PastedRun): boolean {
  if (!labCopyCall.peek()) return false;
  return !!findControl(run)?.match.exact;
}

/**
 * After the confirm step's own press: send the hand to the control that sends `run` exactly, and run `go` when it presses.
 * `from` is where the hand starts (the confirm button). False, and nothing runs, when no such control is on screen.
 */
export function performPasted(run: PastedRun, go: () => Promise<string | undefined>, from?: DOMRect | null): boolean {
  if (!canPerform(run) || pastedPerform.peek()) return false;
  const at = from ? { x: from.left + from.width / 2, y: from.top + from.height / 2 } : null;
  pastedPerform.value = { ...run, go, from: at, n: ++seq };
  return true;
}

/** Mounted once per window, beside the ring of PastedHand.tsx. */
export function PastedPerformMount() {
  const p = pastedPerform.value;
  if (!p || !labCopyCall.value) return null;
  return <PerformHand key={p.n} p={p} />;
}

function PerformHand({ p }: { p: Perform }) {
  const [found] = useState(() => findControl(p));
  const [arrived, setArrived] = useState(false);
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => {
    let pressed = false;
    const clear = () => { if (pastedPerform.peek()?.n === p.n) pastedPerform.value = null; };
    const stop = (why: string) => {
      if (pressed) return;
      pressed = true; // a stopped hand never presses after
      clear();
      toast(why, { icon: "info" }); // the toast is said to screen readers too
    };
    if (!found?.match.exact) { stop("The button is no longer on screen, so the pasted line did not run."); return; }
    found.mark("perform", "");
    announce(`Mini's hand will press ${found.match.title} to run the pasted line. Press Escape to stop it.`);
    const raf = requestAnimationFrame(() => setArrived(true));
    const press = setTimeout(() => {
      if (pressed) return;
      if (!found.alive() || !labCopyCall.peek()) { stop("The button went away, so the pasted line did not run."); return; }
      pressed = true;
      found.mark("press", "");
      setTimeout(() => found.mark("press", null), PRESS_MS);
      clear();
      const run: PastedRun = { appId: p.appId, actionId: p.actionId, title: p.title, input: p.input };
      void p.go().then((status) => { if (status === "ok") showPastedHand(run); });
    }, PERFORM_MS);
    const watch = setInterval(() => { if (!found.alive()) stop("The button went away, so the pasted line did not run."); }, GONE_CHECK_MS);
    const stopped = () => stop("Stopped. The pasted line did not run.");
    stopRef.current = stopped;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); stopped(); } };
    const onDown = (e: Event) => { if (!(e.target as Element | null)?.closest?.(".pasted-perform-chip")) stopped(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    const release = holdFrameDismiss(stopped);
    return () => {
      // Unmounted before the press (the switch went off): nothing runs, now or later.
      pressed = true;
      clear();
      release();
      cancelAnimationFrame(raf);
      clearTimeout(press);
      clearInterval(watch);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      found.mark("perform", null);
    };
  }, []);
  if (!found?.match.exact) return null;
  const r = found.box();
  const to = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  return <HandAndNote title={found.match.title} anchor={r} from={p.from ?? to} to={to} arrived={arrived}
    onStop={() => stopRef.current()} />;
}

/** Width the note may take; it opens under its control like the ring's note. */
const NOTE_MAX = 340;

function HandAndNote({ title, anchor, from, to, arrived, onStop }: { title: string; anchor: DOMRect; from: { x: number; y: number }; to: { x: number; y: number }; arrived: boolean; onStop: () => void }) {
  useOverlayHold("pasted-perform");
  const ready = useOverlayReady();
  const still = reducedMotion();
  const at = arrived || still ? to : from;
  const max = Math.min(NOTE_MAX, window.innerWidth - 16);
  const place = anchor.right - max >= 8
    ? { left: "auto", right: Math.max(8, window.innerWidth - anchor.right) }
    : { left: Math.max(8, Math.min(anchor.left, window.innerWidth - max - 8)), right: "auto" };
  return (
    <Portal>
      <div class="pasted-perform-hand" aria-hidden="true" data-testid="pasted-perform-hand" data-arrived={arrived || still ? "1" : "0"}
        style={{ transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`, transitionDuration: still ? "0ms" : `${TRAVEL_MS}ms` }}>
        <Icon name="cursor" size={18} />
      </div>
      <fieldset class="mini-menu call-chip pasted-perform-chip" aria-label="Mini's hand is about to press a button" data-ready={ready ? "1" : "0"}
        data-testid="pasted-perform" style={{ ...place, top: anchor.bottom + 6, maxWidth: max }} onMouseDown={(e) => e.preventDefault()}>
        <div class="lbl">From the pasted line</div>
        <div class="pasted-hand-text">Mini's hand will press {title} to run the line. Nothing runs if you stop it.</div>
        <div><Button size="sm" onClick={onStop}>Stop</Button></div>
      </fieldset>
    </Portal>
  );
}
