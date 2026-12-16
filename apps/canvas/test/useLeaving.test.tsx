// @vitest-environment happy-dom
// The Layers pane leaves with a short slide instead of vanishing: kept a moment, marked as leaving and inert, then gone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { leavingProps, useLeaving, useLeavingValue, type Leaving } from "../src/useLeaving";

let el: HTMLElement;
const seen: Leaving[] = [];
function Probe({ open, ms }: { open: boolean; ms: number }) {
  const l = useLeaving(open, ms);
  seen.push(l);
  return l.mounted ? <div class="pane" {...leavingProps(l.leaving)}>Layers</div> : null;
}
const show = (open: boolean, ms = 140) => act(() => { render(<Probe open={open} ms={ms} />, el); });
const pane = () => el.querySelector(".pane");

beforeEach(() => { vi.useFakeTimers(); el = document.createElement("div"); document.body.append(el); seen.length = 0; });
afterEach(() => { render(null, el); el.remove(); vi.useRealTimers(); });

describe("useLeaving", () => {
  it("keeps a closed piece, marked as leaving and out of reach, until its exit has run", () => {
    show(true);
    expect(pane()?.hasAttribute("data-leaving")).toBe(false);
    seen.length = 0;
    show(false);
    // The very first closed render already has it leaving: no frame where it vanishes and comes back.
    expect(seen[0]).toEqual({ mounted: true, leaving: true });
    expect(pane()?.getAttribute("data-leaving")).toBe("");
    expect(pane()?.getAttribute("aria-hidden")).toBe("true");
    expect(pane()?.hasAttribute("inert")).toBe(true);
    act(() => { vi.advanceTimersByTime(139); });
    expect(pane()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(pane()).toBeNull();
  });

  it("goes at once with no exit time (less motion, or a close that must be instant)", () => {
    show(true, 0);
    seen.length = 0;
    show(false, 0);
    expect(seen.every((l) => !l.mounted)).toBe(true);
    expect(pane()).toBeNull();
  });

  it("goes at once when the exit time drops to 0 mid-close", () => {
    show(true);
    show(false);
    expect(pane()).not.toBeNull();
    show(false, 0);
    expect(pane()).toBeNull();
  });

  it("comes straight back when opened again while leaving, and the old exit does not take it", () => {
    show(true);
    show(false);
    act(() => { vi.advanceTimersByTime(60); });
    show(true);
    expect(pane()?.hasAttribute("data-leaving")).toBe(false);
    expect(pane()?.hasAttribute("inert")).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    expect(pane()).not.toBeNull();
  });

  it("never shows a piece that was never open", () => {
    show(false);
    expect(pane()).toBeNull();
    act(() => { vi.advanceTimersByTime(500); });
    expect(seen.every((l) => !l.mounted)).toBe(true);
  });
});

describe("useLeavingValue", () => {
  function Notice({ text, ms = 140 }: { text: string | null; ms?: number }) {
    const n = useLeavingValue(text, ms);
    return n.value === null ? null : <p class="notice" {...leavingProps(n.leaving)}>{n.value}</p>;
  }
  const say = (text: string | null, ms?: number) => act(() => { render(<Notice text={text} ms={ms} />, el); });
  const notices = () => [...el.querySelectorAll(".notice")];

  it("keeps the last words while it leaves, then goes", () => {
    say("Deleted 1 shape");
    say(null);
    expect(notices().map((n) => [n.textContent, n.hasAttribute("data-leaving")])).toEqual([["Deleted 1 shape", true]]);
    act(() => { vi.advanceTimersByTime(140); });
    expect(notices()).toHaveLength(0);
  });

  it("lets a new value take the place of a leaving one at once, never two, and keeps it", () => {
    say("Deleted 1 shape");
    say(null);
    say("Deleted 2 shapes");
    expect(notices().map((n) => [n.textContent, n.hasAttribute("data-leaving")])).toEqual([["Deleted 2 shapes", false]]);
    act(() => { vi.advanceTimersByTime(500); });
    expect(notices().map((n) => n.textContent)).toEqual(["Deleted 2 shapes"]);
  });

  it("goes at once with no exit time, and an old value never comes back", () => {
    say("Saved as board.png", 0);
    say(null, 0);
    expect(notices()).toHaveLength(0);
    say(null);
    expect(notices()).toHaveLength(0);
  });
});
