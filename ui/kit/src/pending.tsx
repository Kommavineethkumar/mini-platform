// Loading feedback by how long the work has run (developer/ui-guidelines.md, "Loading"). A fast call shows nothing
// new, a slower one dims the control, then adds a spinner, then names the step: one ladder in code, so a call site
// does not pick its own threshold. `pendingStage` is the rule, `usePending` runs it on a clock, `BusyButton` draws
// it, and `useDelayed` holds back a spinner or skeleton while what was on screen stays.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Spinner } from "./components";
import { focusFree } from "./focusPlace";

/** The feedback ladder, in ms since the work started. Documented in developer/ui-guidelines.md "Loading". */
export const FEEDBACK_MS = { quiet: 100, spin: 1000, stage: 3000, reveal: 200 } as const;

/** idle: not working. quiet: block repeats, look unchanged. hold: look disabled. spin: add a spinner. stage: name the step. */
export type PendingStage = "idle" | "quiet" | "hold" | "spin" | "stage";

// The stages of running work in order; a level is an index into it.
const RUNNING = ["quiet", "hold", "spin", "stage"] as const;
type Level = 0 | 1 | 2 | 3;

/** Pure: the stage for work that has run `elapsedMs`. Negative or NaN counts as 0. Never returns "idle". */
export function pendingStage(elapsedMs: number, at: { quiet: number; spin: number; stage: number } = FEEDBACK_MS): PendingStage {
  // Written as "not yet reached", so NaN (which is never >= anything) lands in "quiet" with the negatives.
  if (!(elapsedMs >= at.quiet)) return "quiet";
  if (elapsedMs < at.spin) return "hold";
  if (elapsedMs < at.stage) return "spin";
  return "stage";
}

/** The stage of work that is `busy`, re-rendering only when the stage changes. */
export function usePending(busy: boolean, at?: { quiet?: number; spin?: number; stage?: number }): PendingStage {
  const quiet = at?.quiet ?? FEEDBACK_MS.quiet;
  const spin = at?.spin ?? FEEDBACK_MS.spin;
  const stage = at?.stage ?? FEEDBACK_MS.stage;
  const [level, setLevel] = useState<Level>(0);
  useEffect(() => {
    if (!busy) return;
    // A level only rises within a run, whatever order the caller's thresholds are in.
    const reach = (to: Level) => setLevel((now) => Math.max(now, to) as Level);
    const timers = [setTimeout(() => reach(1), quiet), setTimeout(() => reach(2), spin), setTimeout(() => reach(3), stage)];
    return () => {
      for (const t of timers) clearTimeout(t);
      setLevel(0);
    };
  }, [busy, quiet, spin, stage]);
  // "quiet" comes from `busy` itself, so the render that starts the work already blocks a repeat press.
  return busy ? RUNNING[level] : "idle";
}

/** True once `active` has been true for `delayMs` without a break; false at once when it ends. */
export function useDelayed(active: boolean, delayMs: number = FEEDBACK_MS.reveal): boolean {
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setDue(true), delayMs);
    return () => {
      clearTimeout(timer);
      setDue(false);
    };
  }, [active, delayMs]);
  return active && due;
}

const swallow = (e: MouseEvent) => e.preventDefault();

/**
 * A button that turns itself off while its work runs loses the keyboard in some engines, and the next Tab starts from the top of
 * the page. Once it is on again the keyboard goes back to it, unless the person has gone on meanwhile (another control, a press
 * on the page) or the button left with the work.
 */
function useFocusBack(off: boolean): void {
  const was = useRef(false);
  const from = useRef<Element | null>(null);
  // Read before this render turns the button off.
  if (off && !was.current) from.current = document.activeElement;
  useLayoutEffect(() => {
    if (!off) return;
    const press = (e: Event) => { if (!from.current?.contains(e.target as Node)) from.current = null; };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [off]);
  useLayoutEffect(() => {
    const over = was.current && !off;
    was.current = off;
    if (!over) return;
    const back = from.current;
    from.current = null;
    if (back instanceof HTMLElement && back !== document.body && back.isConnected && document.hasFocus() && focusFree()) back.focus({ preventScroll: true });
  }, [off]);
}

// The label slot once a stage label shows: both labels in one grid cell, so the slot is as wide as the wider and
// the button never shrinks at the swap. The original stays in the DOM, unseen and unread.
function StackedLabel({ was, now }: { was: ComponentChildren; now: string }) {
  return (
    <span style={{ display: "inline-grid" }}>
      <span aria-hidden="true" style={{ gridArea: "1 / 1", visibility: "hidden" }}>{was}</span>
      <span style={{ gridArea: "1 / 1" }}>{now}</span>
    </span>
  );
}

/**
 * The kit `Button` for an action that takes time. While `busy` it follows the ladder: a repeat press is ignored at
 * once, it dims from 100 ms, a spinner joins the label from 1 s, and from 3 s the label becomes `busyLabel`.
 */
export function BusyButton(props: Parameters<typeof Button>[0] & {
  /** The work is running. Repeat presses are ignored from the first frame. */
  busy: boolean;
  /** What to say from 3 s on, naming the step: "Installing…". Without it the spinner stays beside the label. */
  busyLabel?: string;
}) {
  const { busy, busyLabel, children, icon, onClick, disabled, ...rest } = props;
  const stage = usePending(busy);
  const working = stage !== "idle";
  const spinning = stage === "spin" || stage === "stage";
  const off = working && stage !== "quiet";
  useFocusBack(off);
  return (
    // A swallowed press is also `preventDefault`ed, so a submit button does not send its form twice.
    <Button {...rest} busy={working} icon={spinning ? undefined : icon} onClick={working ? swallow : onClick} disabled={disabled || off}>
      {/* Hidden from screen readers: aria-busy and the label already say it, and the spinner's own "Working" would join the button's name. */}
      {spinning && <span aria-hidden="true" style={{ display: "inline-flex" }}><Spinner size={12} color="currentColor" /></span>}
      {stage === "stage" && busyLabel ? <StackedLabel was={children} now={busyLabel} /> : children}
    </Button>
  );
}
