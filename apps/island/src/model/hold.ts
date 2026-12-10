// Press and hold on the docked pill (the shell's lab "One island as a controller", `labs.islandcc`): held for ISLAND_HOLD.ms
// without moving more than ISLAND_HOLD.slop, the shell opens its island control centre. The pill is drawn in this frame, so the
// shell cannot see the press; this times it by the shell's own rule and says only how the press went (`island.hold`): never
// where, never which key, never an entry. Only used while the shell's `island.state` says `hold: true`; otherwise a press on the
// pill is a click, as it always was.
import { ISLAND_HOLD, type IslandHoldPhase } from "@mini/sdk/island";

export type PillPress = "idle" | "pressing" | "held" | "moved";
/** How a press ended: a short press is a click (the card), a held one opened the controls, a moved one is neither. */
export type PillRelease = "click" | "held" | "moved" | "none";

export interface HoldTimers { set(fn: () => void, ms: number): unknown; clear(t: unknown): void }
const realTimers: HoldTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

export class PillHold {
  state: PillPress = "idle";
  private from: { x: number; y: number } | null = null;
  private timer: unknown = null;
  constructor(private readonly send: (phase: IslandHoldPhase) => void, private readonly timers: HoldTimers = realTimers) {}

  private stopTimer(): void { if (this.timer !== null) this.timers.clear(this.timer); this.timer = null; }

  /** Pressed (a pointer at `at`, or Enter with no point). A press that never ended is let go first. */
  down(at?: { x: number; y: number }): void {
    if (this.state !== "idle") this.cancel();
    this.state = "pressing";
    this.from = at ?? null;
    this.send("start");
    this.timer = this.timers.set(() => {
      this.timer = null;
      if (this.state !== "pressing") return;
      this.state = "held";
      this.send("held");
    }, ISLAND_HOLD.ms);
  }

  /** Moved while pressing: further than the slop and it is not a hold (nor a click). */
  move(at: { x: number; y: number }): void {
    if (this.state !== "pressing" || !this.from) return;
    if (Math.hypot(at.x - this.from.x, at.y - this.from.y) <= ISLAND_HOLD.slop) return;
    this.stopTimer();
    this.state = "moved";
    this.send("end");
  }

  /** Let go. */
  up(): PillRelease {
    const was = this.state;
    this.stopTimer();
    this.state = "idle";
    this.from = null;
    if (was === "pressing" || was === "held") this.send("end");
    return was === "pressing" ? "click" : was === "idle" ? "none" : was;
  }

  /** The press went away (the pointer left, the frame lost focus): returns what it had become. */
  cancel(): PillPress {
    const was = this.state;
    this.stopTimer();
    this.state = "idle";
    this.from = null;
    if (was === "pressing" || was === "held") this.send("end");
    return was;
  }
}

/** The parts of a pointer or key event the pill looks at. */
export interface PillPointer { button: number; clientX: number; clientY: number }
export interface PillKey { key: string; altKey: boolean; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; repeat: boolean; preventDefault(): void }

/**
 * The pill's handlers while a hold opens the shell's controls. A click (a short press, a short Enter) toggles the card; the
 * click that ends a held or dragged press does not. Losing the press (the pointer left, the frame lost focus to the controls)
 * lets go, and a click that still follows a hold is swallowed.
 */
export function pillPress(hold: PillHold, toggle: () => void) {
  let swallow = false;
  const lost = () => { if (hold.cancel() === "held") swallow = true; };
  return {
    lost,
    onPointerDown: (e: PillPointer) => { if (e.button !== 0) return; swallow = false; hold.down({ x: e.clientX, y: e.clientY }); },
    onPointerMove: (e: PillPointer) => { hold.move({ x: e.clientX, y: e.clientY }); },
    // A release after the press was already lost ("none") keeps what the loss decided.
    onPointerUp: () => { const r = hold.up(); if (r !== "none") swallow = r === "held" || r === "moved"; },
    onPointerCancel: lost,
    onPointerLeave: lost,
    // A long press on touch would open the system menu.
    onContextMenu: (e: { preventDefault(): void }) => { if (hold.state !== "idle" || swallow) e.preventDefault(); },
    onKeyDown: (e: PillKey) => {
      if (e.key !== "Enter" || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); // the button would click on Enter's way down: the click waits for the release
      if (!e.repeat) { swallow = false; hold.down(); }
    },
    onKeyUp: (e: PillKey) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (hold.up() === "click") toggle();
    },
    onClick: () => { if (swallow) { swallow = false; return; } toggle(); },
  };
}
